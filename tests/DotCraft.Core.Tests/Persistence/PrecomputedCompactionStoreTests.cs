using DotCraft.Persistence;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Persistence;

public sealed class PrecomputedCompactionStoreTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("dotcraft-compaction-").FullName;

    [Fact]
    public async Task CandidateAndThreadDeletionOnlyClearTheTargetCandidate()
    {
        using var database = new WorkspaceStateDatabase(_root);
        await using var threads = new ThreadStore(_root, database);
        var first = CreateThread("thread_first");
        var second = CreateThread("thread_second");
        await threads.SaveThreadAsync(first);
        await threads.SaveThreadAsync(second);
        var candidates = new PrecomputedCompactionStore(database);
        candidates.Save(first.Id, "first");
        candidates.Save(second.Id, "previous");
        candidates.Save(second.Id, "second");

        candidates.Delete(first.Id);
        Assert.Null(candidates.Load(first.Id));
        Assert.Equal("second", candidates.Load(second.Id));

        candidates.Save(first.Id, "replacement");
        threads.DeleteThread(first.Id);
        Assert.Null(candidates.Load(first.Id));
        Assert.Equal("second", candidates.Load(second.Id));
    }

    private SessionThread CreateThread(string id) => new()
    {
        Id = id,
        WorkspacePath = _root,
        OriginChannel = "test",
        Status = ThreadStatus.Active,
        CreatedAt = DateTimeOffset.UtcNow,
        LastActiveAt = DateTimeOffset.UtcNow
    };

    public void Dispose() => Directory.Delete(_root, recursive: true);
}
