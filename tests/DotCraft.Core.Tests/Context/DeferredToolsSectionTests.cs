using DotCraft.Context.WorldState;
using DotCraft.Sessions;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Tests.Context;

public sealed class DeferredToolsSectionTests
{
    private static readonly DeferredToolNamespaceCatalogEntry Tracker = new(
        "mcp__tracker",
        "Manage workspace items and queries.",
        ["mcp__tracker__read", "mcp__tracker__search"],
        DeferredToolDiscoveryChannel.CodeMode);

    private static readonly DeferredToolNamespaceCatalogEntry ClientActions = new(
        "client_actions",
        "Interactive client cards and prompts.",
        ["client_actions__CreateItem", "client_actions__DismissItem"],
        DeferredToolDiscoveryChannel.SearchTools);

    private readonly WorldState _world = WorldStateComposer.Build();

    [Fact]
    public void RendersGroupedChannelsWithDescriptionsAndToolNames()
    {
        var text = DeferredText(_world.RenderFull(Context([Tracker, ClientActions])));

        Assert.NotNull(text);
        Assert.Contains("CodeMode", text, StringComparison.Ordinal);
        Assert.Contains("mcp__tracker", text, StringComparison.Ordinal);
        Assert.Contains("Manage workspace items and queries.", text, StringComparison.Ordinal);
        Assert.Contains("mcp__tracker__read", text, StringComparison.Ordinal);
        Assert.Contains("SearchTools", text, StringComparison.Ordinal);
        Assert.Contains("client_actions__CreateItem", text, StringComparison.Ordinal);
    }

    [Fact]
    public void EmitsNothingWhenUnchangedAndRetractsOnceWhenCleared()
    {
        Assert.Null(DeferredText(_world.RenderFull(Context([]))));

        var first = _world.RenderFull(Context([Tracker]));
        Assert.NotNull(DeferredText(first));

        var unchanged = _world.Render(Context([Tracker]), first.Snapshot, sectionIdsInHistory: null);
        Assert.Null(DeferredText(unchanged));

        var cleared = _world.Render(Context([]), first.Snapshot, sectionIdsInHistory: null);
        Assert.NotNull(DeferredText(cleared));

        var stillEmpty = _world.Render(Context([]), cleared.Snapshot, sectionIdsInHistory: null);
        Assert.Null(DeferredText(stillEmpty));
    }

    [Fact]
    public void EmitsIncrementalDeltaWhenNamespacesChange()
    {
        var first = _world.RenderFull(Context([Tracker, ClientActions]));

        var docs = new DeferredToolNamespaceCatalogEntry(
            "mcp__docs",
            "Read internal documentation.",
            ["mcp__docs__fetch"],
            DeferredToolDiscoveryChannel.CodeMode);
        var second = _world.Render(Context([docs, ClientActions]), first.Snapshot, sectionIdsInHistory: null);
        var delta = DeferredText(second);

        Assert.NotNull(delta);
        Assert.Contains("mcp__docs__fetch", delta, StringComparison.Ordinal);
        Assert.Contains("Read internal documentation.", delta, StringComparison.Ordinal);
        Assert.Contains("mcp__tracker", delta, StringComparison.Ordinal);
        Assert.DoesNotContain("client_actions", delta, StringComparison.Ordinal);
    }

    [Fact]
    public void RestatesFullCatalogWhenPreviousStateIsUnknown()
    {
        var render = _world.Render(
            Context([Tracker]),
            previous: null,
            sectionIdsInHistory: new HashSet<string>(StringComparer.Ordinal) { DeferredToolsSection.SectionId });
        var text = DeferredText(render);

        Assert.NotNull(text);
        Assert.Contains("mcp__tracker__read", text, StringComparison.Ordinal);
        Assert.Contains("Manage workspace items and queries.", text, StringComparison.Ordinal);
    }

    [Fact]
    public void DegradesFromFullToNamesOnlyToNamespaceCountsUnderBudget()
    {
        var mediumEntries = Enumerable.Range(1, 25)
            .Select(i => new DeferredToolNamespaceCatalogEntry(
                $"mcp__srv{i:D2}",
                $"Server {i:D2} instructions " + new string('x', 160),
                [$"mcp__srv{i:D2}__read", $"mcp__srv{i:D2}__write"],
                DeferredToolDiscoveryChannel.CodeMode))
            .ToArray();

        var namesOnly = DeferredText(_world.RenderFull(Context(mediumEntries, contextWindowTokens: 100_000)))!;
        Assert.Contains("mcp__srv01__read", namesOnly, StringComparison.Ordinal);
        Assert.DoesNotContain("Server 01 instructions", namesOnly, StringComparison.Ordinal);

        var hugeEntries = Enumerable.Range(1, 40)
            .Select(i => new DeferredToolNamespaceCatalogEntry(
                $"mcp__big{i:D2}",
                $"Service {i:D2} summary.",
                Enumerable.Range(1, 15).Select(j => $"mcp__big{i:D2}__action_{j:D2}").ToArray(),
                DeferredToolDiscoveryChannel.CodeMode))
            .ToArray();

        var countsOnly = DeferredText(_world.RenderFull(Context(hugeEntries, contextWindowTokens: 100_000)))!;
        Assert.Contains("mcp__big01 (15 tools)", countsOnly, StringComparison.Ordinal);
        Assert.DoesNotContain("mcp__big01__action_01", countsOnly, StringComparison.Ordinal);
    }

    private static WorldStateContext Context(
        IReadOnlyList<DeferredToolNamespaceCatalogEntry> deferredTools,
        int? contextWindowTokens = null) => new()
    {
        Thread = new SessionThread { Id = "thread_test" },
        DeferredTools = deferredTools,
        ContextWindowTokens = contextWindowTokens
    };

    private static string? DeferredText(WorldStateRender render) =>
        render.Fragments.SingleOrDefault(fragment => fragment.SectionId == DeferredToolsSection.SectionId)?.Text;
}
