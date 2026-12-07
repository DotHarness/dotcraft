using DotCraft.Configuration;
using DotCraft.Hub;
using Xunit;

namespace DotCraft.Tests.Configuration;

public sealed class ConfigurationServiceApplyTests
{
    [Fact]
    public async Task Write_AssignsChangedValuesOntoTheRuntimeInstance_AndRaisesOneEvent()
    {
        using var fixture = new ConfigurationServiceFixture(user: """{ "Hub": { "Port": 4100 } }""");
        var lsp = fixture.Monitor.Current.Tools.Lsp;
        var hub = fixture.Monitor.Current.GetSection<HubConfig>("Hub");
        Assert.Equal(4100, hub.Port);

        var result = await fixture.Service.WriteAsync(
            [
                ConfigurationServiceFixture.Edit("Tools.Lsp.Enabled", "true"),
                ConfigurationServiceFixture.Edit("Hub.Port", "4200"),
                ConfigurationServiceFixture.Edit("InstantInterruptEnabled", "true")
            ],
            filePath: null,
            expectedVersion: null,
            source: "config/batchWrite");

        Assert.Same(lsp, fixture.Monitor.Current.Tools.Lsp);
        Assert.True(lsp.Enabled);
        Assert.Same(hub, fixture.Monitor.Current.GetSection<HubConfig>("Hub"));
        Assert.Equal(4200, hub.Port);
        var change = Assert.Single(fixture.Events);
        Assert.Equal("config/batchWrite", change.Source);
        Assert.Equal(["Hub.Port", "Tools.Lsp.Enabled"], change.Regions.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task Write_DefaultAutoCompactWindow_AppliesLiveAndClearsToAuto()
    {
        using var fixture = new ConfigurationServiceFixture();
        var compaction = fixture.Monitor.Current.Compaction;

        await fixture.Service.WriteAsync([ConfigurationServiceFixture.Edit("Compaction.AutoCompactWindow", "400000")], null, null, "test");
        Assert.Equal(400_000, compaction.AutoCompactWindow);

        await Assert.ThrowsAsync<ConfigWriteException>(() => fixture.Service.WriteAsync(
            [ConfigurationServiceFixture.Edit("Compaction.AutoCompactWindow", "50000")], null, null, "test"));

        await fixture.Service.WriteAsync([ConfigurationServiceFixture.Edit("Compaction.AutoCompactWindow", null)], null, null, "test");
        Assert.Null(compaction.AutoCompactWindow);
    }

    [Fact]
    public async Task Write_RunsEachSubsystemHandlerOnceWithItsChangedKeyPaths()
    {
        using var fixture = new ConfigurationServiceFixture();
        var calls = new List<(string Subsystem, IReadOnlyList<string> KeyPaths)>();
        fixture.Service.RegisterSubsystemHandler("dreams", (keyPaths, _) =>
        {
            calls.Add(("dreams", keyPaths));
            return Task.CompletedTask;
        });
        fixture.Service.RegisterSubsystemHandler("lsp", (keyPaths, _) =>
        {
            calls.Add(("lsp", keyPaths));
            return Task.CompletedTask;
        });

        await fixture.Service.WriteAsync(
            [
                ConfigurationServiceFixture.Edit("Dreams.Enabled", "true"),
                ConfigurationServiceFixture.Edit("Dreams.MinSessionsSinceLastRun", "5"),
                ConfigurationServiceFixture.Edit("Memory.Enabled", "false"),
                ConfigurationServiceFixture.Edit("InstantInterruptEnabled", "false")
            ],
            filePath: null,
            expectedVersion: null,
            source: "test");

        var call = Assert.Single(calls);
        Assert.Equal("dreams", call.Subsystem);
        Assert.Equal(
            ["Dreams.Enabled", "Dreams.MinSessionsSinceLastRun", "Memory.Enabled"],
            call.KeyPaths.Order(StringComparer.Ordinal));
        Assert.False(fixture.Monitor.Current.Memory.Enabled);
        Assert.False(fixture.Monitor.Current.InstantInterruptEnabled);
    }

    [Theory]
    [InlineData("Bing", "Tools.Web.ExaApiKey")]
    [InlineData("DeepSeek", "Tools.Web.DeepSeekApiKey")]
    public async Task Write_WebSearchSettings_RebuildsThreadAgents(string provider, string keyPath)
    {
        using var fixture = new ConfigurationServiceFixture();
        IReadOnlyList<string>? keyPaths = null;
        fixture.Service.RegisterSubsystemHandler(ConfigurationSubsystems.ThreadAgents, (changed, _) =>
        {
            keyPaths = changed;
            return Task.CompletedTask;
        });

        await fixture.Service.WriteAsync(
            [
                ConfigurationServiceFixture.Edit("Tools.Web.SearchProvider", $"\"{provider}\""),
                ConfigurationServiceFixture.Edit(keyPath, "\"search-test\"")
            ],
            filePath: null,
            expectedVersion: null,
            source: "test");

        Assert.NotNull(keyPaths);
        Assert.Equal([keyPath, "Tools.Web.SearchProvider"], keyPaths.Order(StringComparer.Ordinal));
        Assert.Equal(provider, fixture.Monitor.Current.Tools.Web.SearchProvider);
    }

    [Fact]
    public async Task Write_WithoutEffectiveChange_RaisesNoEventAndRunsNoHandler()
    {
        using var fixture = new ConfigurationServiceFixture();
        var handlerCalls = 0;
        fixture.Service.RegisterSubsystemHandler("dreams", (_, _) =>
        {
            handlerCalls++;
            return Task.CompletedTask;
        });

        var result = await fixture.WriteAsync("Memory.Enabled", "true");

        Assert.Empty(fixture.Events);
        Assert.Equal(0, handlerCalls);
        Assert.True(ConfigurationServiceFixture.ReadFile(fixture.UserPath)["Memory"]!["Enabled"]!.GetValue<bool>());
    }

    [Fact]
    public void ReloadMetadata_HotFieldsAreReadAtUseTime_AndRestartsHaveARegisteredHandler()
    {
        string[] useTimeFields =
        [
            "Compaction.AutoCompactWindow",
            "Desktop.CustomFileHandlers",
            "InstantInterruptEnabled",
            "Memory.AutoExtract",
            "Memory.ConsolidationGuidance",
            "Memory.ExtractionGuidance",
            "Memory.ExtractionInterval",
            "Memory.Personal",
            "Memory.SaveGuidance",
            "Memory.Types",
            "ProjectDocMaxBytes",
            "Permissions.DefaultApprovalPolicy",
            "PromptSuggestions.Enabled",
            "SubAgent.MaxConcurrentSubAgents",
            "SubAgent.MaxDepth",
            "SubAgent.Models",
            "Telemetry.LogAgentResponses",
            "Telemetry.LogToolDetails",
            "Telemetry.LogUserPrompts",
            "Telemetry.ToolResult.MaxBytes",
            "Tools.Shell.Policy.Rules",
            "Worktrees.BranchPrefix"
        ];
        var fields = ConfigSchemaRegistrations.CreateDescriptorRegistry().Fields;

        Assert.Equal(
            useTimeFields.Order(StringComparer.Ordinal),
            fields.Where(f => f.Reload == ReloadBehavior.Hot).Select(f => f.KeyPath).Order(StringComparer.Ordinal));
        Assert.All(
            fields.Where(f => f.Reload == ReloadBehavior.SubsystemRestart),
            f => Assert.Contains(f.SubsystemKey, ConfigurationSubsystems.Keys));
    }

    [Fact]
    public async Task Write_SubAgentProviderPreferences_PersistsPerProviderAndValidates()
    {
        using var fixture = new ConfigurationServiceFixture(
            workspace: """{"SubAgent":{"ProviderPreferences":{"anthropic":{"Model":"claude-haiku-4-5"}}}}""");
        ConfigurationSubsystems.Register(fixture.Service, fixture.Monitor, new NoopThreadAgentRefresh(), skills: null, lsp: null, dreams: null, contextPages: null);
        var invalidations = 0;
        fixture.Service.RegisterSubsystemHandler(ConfigurationSubsystems.ThreadAgents, (_, _) =>
        {
            invalidations++;
            return Task.CompletedTask;
        });

        var written = await fixture.WriteAsync(
            "SubAgent.ProviderPreferences.openai",
            """{"Model":"gpt-4o-mini","Reasoning":{"Enabled":false,"Effort":"medium","Output":"full"},"Speed":"standard"}""");

        Assert.Equal(ConfigWriteStatus.Ok, written.Status);
        Assert.Equal("gpt-4o-mini", fixture.Monitor.Current.SubAgent.ProviderPreferences["openai"].Model);
        Assert.Equal("claude-haiku-4-5", fixture.Monitor.Current.SubAgent.ProviderPreferences["anthropic"].Model);
        var userPrefs = ConfigurationServiceFixture.ReadFile(fixture.UserPath)["SubAgent"]!["ProviderPreferences"]!.AsObject();
        Assert.True(userPrefs.ContainsKey("openai"));
        Assert.False(userPrefs.ContainsKey("anthropic"));
        Assert.Equal(1, invalidations);

        var ex = await Assert.ThrowsAsync<ConfigWriteException>(() =>
            fixture.WriteAsync("SubAgent.ProviderPreferences.openai", """{"Model":""}"""));
        Assert.Contains("SubAgent.ProviderPreferences.openai.Model", ex.Message, StringComparison.Ordinal);

        var nullDoc = System.Text.Json.Nodes.JsonNode.Parse("""{"SubAgent":{"ProviderPreferences":null}}""")!.AsObject();
        var nullEx = await Assert.ThrowsAsync<ConfigWriteException>(() =>
            fixture.Service.ReplaceLayerAsync(ConfigLayerType.Workspace, nullDoc, "test"));
        Assert.Contains("SubAgent.ProviderPreferences", nullEx.Message, StringComparison.Ordinal);
    }

    private sealed class NoopThreadAgentRefresh : DotCraft.Sessions.IThreadAgentRefreshService
    {
        public Task RefreshThreadAgentAsync(string threadId, CancellationToken ct = default) => Task.CompletedTask;
        public void InvalidateThreadAgents() { }
    }
}
