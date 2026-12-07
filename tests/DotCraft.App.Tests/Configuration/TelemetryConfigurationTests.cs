using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Telemetry;
using Xunit;

namespace DotCraft.Tests.Configuration;

public sealed class TelemetryConfigurationTests
{
    private const string UserConfig = """
        {
          "Telemetry": {
            "Exporter": { "Kind": "otlpHttp", "Endpoint": "https://user.test/v1/logs", "Headers": "authorization=user-secret" },
            "TraceExporter": "none",
            "LogUserPrompts": true,
            "ToolResult": { "MaxBytes": 1024 }
          }
        }
        """;

    private const string WorkspaceConfig = """
        {
          "telemetry": {
            "Exporter": { "Kind": "otlpGrpc", "Endpoint": "https://workspace.test", "Headers": "authorization=workspace-secret" },
            "LogUserPrompts": false,
            "LogToolDetails": true,
            "ToolResult": { "MaxBytes": 1 }
          }
        }
        """;

    [Fact]
    public void StartupAndRead_OnlyApplyUserTelemetry_AndMaskHeadersInBothLayers()
    {
        using var fixture = new ConfigurationServiceFixture(UserConfig, WorkspaceConfig);
        var startup = AppConfig.LoadWithGlobalFallback(
            fixture.WorkspacePath, fixture.UserPath, ConfigSchemaRegistrations.CreateDescriptorRegistry());
        var telemetry = startup.GetSection<TelemetryConfig>(TelemetryConfig.SectionKey);
        Assert.Equal("https://user.test/v1/logs", telemetry.Exporter!.Endpoint);
        Assert.Null(telemetry.TraceExporter);
        Assert.True(telemetry.LogUserPrompts);
        Assert.False(telemetry.LogToolDetails);
        Assert.Equal(1024, telemetry.ToolResult.MaxBytes);
        Assert.DoesNotContain("workspace.test", startup.ExtensionData!["Telemetry"].GetRawText());
        // An embedding host's typed reader is also safe when it hasn't supplied generated descriptors.
        Assert.False(Current(fixture).LogToolDetails);

        var read = fixture.Service.Read(includeLayers: true);
        Assert.Equal(ConfigLayerType.User, read.Origins["Telemetry.Exporter"].Type);
        Assert.Equal(ConfigLayerType.User, read.Origins["Telemetry.ToolResult.MaxBytes"].Type);
        Assert.DoesNotContain("Telemetry.LogToolDetails", read.Origins.Keys);
        Assert.Equal("***", read.Config["Telemetry"]!["Exporter"]!["Headers"]!.GetValue<string>());
        Assert.Equal("***", read.Layers![0].Config["Telemetry"]!["Exporter"]!["Headers"]!.GetValue<string>());
        Assert.Equal("***", read.Layers[1].Config["telemetry"]!["Exporter"]!["Headers"]!.GetValue<string>());
        Assert.DoesNotContain("user-secret", JsonSerializer.Serialize(read));
        Assert.DoesNotContain("workspace-secret", JsonSerializer.Serialize(read));
    }

    [Fact]
    public async Task WorkspaceRejectsEditsAndChangedReplacement_ButAllowsUnchangedMaskedTelemetry()
    {
        using var fixture = new ConfigurationServiceFixture(UserConfig, WorkspaceConfig);
        var error = await Assert.ThrowsAsync<ConfigWriteException>(() =>
            fixture.WriteAsync("telemetry.Exporter.Headers", "\"discard-me\"", filePath: fixture.WorkspacePath));
        Assert.Equal(ConfigWriteErrorCode.ConfigValidationError, error.Code);
        Assert.DoesNotContain("discard-me", error.Message);

        var replacement = fixture.Service.Read(includeLayers: true).Layers![1].Config;
        replacement["telemetry"]!["Exporter"]!["Endpoint"] = "https://another.test";
        error = await Assert.ThrowsAsync<ConfigWriteException>(() =>
            fixture.Service.ReplaceLayerAsync(ConfigLayerType.Workspace, replacement, "test"));
        Assert.Equal(ConfigWriteErrorCode.ConfigValidationError, error.Code);
        Assert.Equal("https://workspace.test",
            ConfigurationServiceFixture.ReadFile(fixture.WorkspacePath)["telemetry"]!["Exporter"]!["Endpoint"]!.GetValue<string>());

        replacement = fixture.Service.Read(includeLayers: true).Layers![1].Config;
        replacement["DebugMode"] = true;
        await fixture.Service.ReplaceLayerAsync(ConfigLayerType.Workspace, replacement, "test");
        Assert.Equal(["DebugMode"], Assert.Single(fixture.Events).Regions);
        Assert.Equal("authorization=workspace-secret",
            ConfigurationServiceFixture.ReadFile(fixture.WorkspacePath)["telemetry"]!["Exporter"]!["Headers"]!.GetValue<string>());
    }

    [Fact]
    public async Task UserEdits_UpdateTheContentSettingsAndPreserveHeadersThroughMaskedRoundTrips()
    {
        using var fixture = new ConfigurationServiceFixture(UserConfig, WorkspaceConfig);
        var telemetry = Current(fixture);
        var result = await fixture.WriteAsync("Telemetry.LogToolDetails", "true");
        Assert.Equal(ConfigWriteStatus.Ok, result.Status);
        Assert.True(telemetry.LogToolDetails);
        await fixture.WriteAsync("Telemetry.ToolResult.MaxBytes", "512");
        Assert.Equal(512, telemetry.ToolResult.MaxBytes);

        var replacement = fixture.Service.Read(includeLayers: true).Layers![0].Config;
        replacement["Telemetry"]!["LogAgentResponses"] = true;
        await fixture.Service.ReplaceLayerAsync(ConfigLayerType.User, replacement, "test");
        Assert.True(telemetry.LogAgentResponses);
        Assert.Equal("authorization=user-secret", telemetry.Exporter!.Headers);

        await fixture.WriteAsync("Telemetry.Exporter", "\"none\"");
        Assert.Null(telemetry.Exporter);
    }

    [Theory]
    [InlineData("Telemetry.ToolResult.MaxBytes", "0")]
    [InlineData("Telemetry.Exporter.Kind", "\"otlpJson\"")]
    [InlineData("Telemetry.Exporter.Endpoint", "\"not-a-collector-url\"")]
    [InlineData("Telemetry.Exporter.Headers", "{ \"malformed-secret\": true }")]
    [InlineData("Telemetry.Exporter", "\"not-an-exporter\"")]
    public async Task UserWrite_RejectsInvalidTelemetryWithoutExposingValues(string keyPath, string value)
    {
        using var fixture = new ConfigurationServiceFixture(UserConfig, WorkspaceConfig);
        var error = await Assert.ThrowsAsync<ConfigWriteException>(() => fixture.WriteAsync(keyPath, value));
        Assert.Equal(ConfigWriteErrorCode.ConfigValidationError, error.Code);
        Assert.DoesNotContain("malformed-secret", error.Message);
        Assert.DoesNotContain("user-secret", error.Message);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(UserConfig), ConfigurationServiceFixture.ReadFile(fixture.UserPath)));
    }

    private static TelemetryConfig Current(ConfigurationServiceFixture fixture) =>
        fixture.Monitor.Current.GetSection<TelemetryConfig>(TelemetryConfig.SectionKey);
}
