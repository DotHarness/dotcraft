using System.Runtime.CompilerServices;
using DotCraft.Persistence;
using Xunit;

namespace DotCraft.Tests.Persistence;

public sealed class SqlitePoolRetentionTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory();

    [Fact]
    public void WorkspaceInitialization_ReleasesCallerContext()
    {
        AssertCallerReleased(() => new WorkspaceStateDatabase(_root.FullName));
    }

    [Fact]
    public void ReadOnlyWorkspaceOpen_ReleasesCallerContext()
    {
        using var writer = new WorkspaceStateDatabase(_root.FullName);
        using var reader = new WorkspaceStateDatabase(_root.FullName, readOnly: true);
        AssertCallerReleased(reader.OpenConnection);
    }

    [Fact]
    public void UsageInitialization_ReleasesCallerContext()
    {
        AssertCallerReleased(() => new UsageStatisticsDatabase(_root.FullName));
    }

    private static void AssertCallerReleased(Func<IDisposable> open)
    {
        using var resource = OpenWithContext(open, out var caller);
        GC.Collect();
        Assert.False(caller.IsAlive);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static IDisposable OpenWithContext(Func<IDisposable> open, out WeakReference caller)
    {
        var context = new AsyncLocal<object?> { Value = new object() };
        caller = new WeakReference(context.Value);
        var resource = open();
        context.Value = null;
        return resource;
    }

    public void Dispose() => _root.Delete(recursive: true);
}
