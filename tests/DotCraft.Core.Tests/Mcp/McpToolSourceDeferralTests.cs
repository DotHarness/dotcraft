using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed class McpToolSourceDeferralTests
{
    private static readonly ToolPlanningContext Context = new("thread-1", null, "/repo", "/repo/.craft", null, null, 1);

    [Fact]
    public async Task GetRegistrationsAsync_DefersAcrossServersWhenGlobalToolCountReachesThreshold()
    {
        var serverA = CreateCatalog("server-a", 6);
        var serverB = CreateCatalog("server-b", 5);
        var config = new AppConfig();
        config.Tools.DeferredLoading.DeferThreshold = 10;
        config.Tools.DeferredLoading.AlwaysLoadedTools = ["tool_0"];

        var source = new McpToolSource(null, config, [new StaticContributor(serverA, serverB)]);
        var registrations = await source.GetRegistrationsAsync(Context);

        Assert.Equal(11, registrations.Count);
        Assert.All(
            registrations.Where(r => r.Definition.Id.SourceToolId.Value == "tool_0"),
            r => Assert.Equal(ToolExposure.Direct, r.Exposure));
        Assert.All(
            registrations.Where(r => r.Definition.Id.SourceToolId.Value != "tool_0"),
            r => Assert.Equal(ToolExposure.Deferred, r.Exposure));
    }

    [Fact]
    public async Task GetRegistrationsAsync_HonorsMcpAlwaysLoadMetadataAboveThreshold()
    {
        var server = CreateCatalog("tracker", 11, alwaysLoadIndex: 3);
        var config = new AppConfig();
        config.Tools.DeferredLoading.DeferThreshold = 10;

        var source = new McpToolSource(null, config, [new StaticContributor(server)]);
        var registrations = await source.GetRegistrationsAsync(Context);

        Assert.Equal(11, registrations.Count);
        Assert.Equal(
            ToolExposure.Direct,
            registrations.Single(r => r.Definition.Id.SourceToolId.Value == "tool_3").Exposure);
        Assert.All(
            registrations.Where(r => r.Definition.Id.SourceToolId.Value != "tool_3"),
            r => Assert.Equal(ToolExposure.Deferred, r.Exposure));

        Assert.True(McpLiveToolCatalogReader.IsAlwaysLoad(new JsonObject { ["anthropic/alwaysLoad"] = true }));
        Assert.False(McpLiveToolCatalogReader.IsAlwaysLoad(new JsonObject { ["anthropic/alwaysLoad"] = false }));
        Assert.False(McpLiveToolCatalogReader.IsAlwaysLoad(null));
    }

    private static McpToolCatalog CreateCatalog(string name, int toolCount, int? alwaysLoadIndex = null)
    {
        var schema = JsonSerializer.SerializeToElement(new { type = "object", properties = new { } });
        var tools = Enumerable.Range(0, toolCount)
            .Select(i => new McpCatalogTool(
                $"tool_{i}",
                $"Tool {i} description",
                schema,
                ReturnSchema: null,
                new McpAppToolMetadata(null, McpAppVisibility.Model),
                new ToolPolicyHints(),
                new Dictionary<string, JsonElement>(),
                NamespaceDescription: null,
                AlwaysLoad: alwaysLoadIndex == i))
            .ToArray();

        return new McpToolCatalog(
            name,
            name,
            name,
            "workspace",
            tools,
            (id, rawName) => new ToolRuntimeBinding(
                new RuntimeBindingId($"mcp:{name}:{rawName}"),
                id,
                new AIFunctionToolRuntime(new DummyFunction(rawName)),
                ToolBindingLeases.AlwaysAvailable,
                $"mcp:{name}",
                1));
    }

    private sealed class StaticContributor(params McpToolCatalog[] catalogs) : IMcpToolCatalogContributor
    {
        public ValueTask<IReadOnlyList<McpToolCatalog>> GetCatalogsAsync(
            ToolPlanningContext context,
            McpClientManager? manager,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<IReadOnlyList<McpToolCatalog>>(catalogs);
    }

    private sealed class DummyFunction(string name) : AIFunction
    {
        public override string Name { get; } = name;

        protected override ValueTask<object?> InvokeCoreAsync(AIFunctionArguments arguments, CancellationToken cancellationToken) =>
            ValueTask.FromResult<object?>("ok");
    }
}
