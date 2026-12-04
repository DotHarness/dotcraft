using System.Text.Json;
using DotCraft.Agents;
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
    public void ResolveDeferredMcpServerNames_ListsOnlyServersWithDeferredTools()
    {
        var registry = new DeferredToolActivationIndex(
            [
                new DeferredToolEntry(new DummyFunction("tool_a"), Source: "heavy-server"),
                new DeferredToolEntry(new DummyFunction("tool_b"), Source: "heavy-server"),
                new DeferredToolEntry(new DummyFunction("tool_c"), Source: "docs-server")
            ],
            DeferredToolLoadingMode.Simulated);

        Assert.Equal(["docs-server", "heavy-server"], AgentFactory.ResolveDeferredMcpServerNames(registry));
        Assert.Null(AgentFactory.ResolveDeferredMcpServerNames(new DeferredToolActivationIndex([], DeferredToolLoadingMode.Simulated)));
    }

    private static McpToolCatalog CreateCatalog(string name, int toolCount)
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
                NamespaceDescription: null))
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
