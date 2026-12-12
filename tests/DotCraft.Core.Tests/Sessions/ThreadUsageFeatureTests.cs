using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions;

public sealed class ThreadUsageFeatureTests
{
    [Fact]
    public void Of_NamesTheKindOfThread()
    {
        Assert.Equal("chat", ThreadUsageFeature.Of(Thread()));
        Assert.Equal("agentCreatedChat", ThreadUsageFeature.Of(Thread(source: ThreadSource.SpawnedFromThread("parent"))));
        Assert.Equal("automation", ThreadUsageFeature.Of(Thread(channel: "automations")));
        Assert.Equal("subagent", ThreadUsageFeature.Of(Thread(source: new ThreadSource { Kind = ThreadSourceKinds.SubAgent })));
        Assert.Equal("sideChat", ThreadUsageFeature.Of(Thread(internalKind: "side-chat", source: ThreadSource.SpawnedFromThread("parent"))));
        Assert.Equal("promptSuggestion", ThreadUsageFeature.Of(Thread(internalKind: "prompt-suggest", ephemeral: true)));
        Assert.Equal("commitMessage", ThreadUsageFeature.Of(Thread(channel: "commit-suggest")));
        Assert.Equal("dreams", ThreadUsageFeature.Of(Thread(internalKind: "dreams")));
    }

    private static SessionThread Thread(
        ThreadSource? source = null, string channel = "dotcraft-desktop", string? internalKind = null, bool ephemeral = false)
    {
        var thread = new SessionThread { Id = "thread", OriginChannel = channel, Source = source ?? ThreadSource.User(), Ephemeral = ephemeral };
        if (internalKind != null)
            thread.Metadata[ThreadVisibility.InternalMetadataKey] = internalKind;
        return thread;
    }
}
