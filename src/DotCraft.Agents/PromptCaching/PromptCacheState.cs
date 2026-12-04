namespace DotCraft.Agents;

public sealed record PromptCacheMaintenanceScope(int SnapshotMessageCount);

public interface IPromptCacheStateInheritance
{
    bool TryInheritState(string sourceStateKey, string targetStateKey);
}

public sealed record PromptCacheStateOverride(
    string CacheStateKey,
    string? TraceSessionKey,
    PromptCacheMaintenanceScope? MaintenanceScope);

/// <summary>
/// Narrows remembered breakpoints to an internal state key so a maintenance fork and the main
/// conversation do not overwrite each other's remembered breakpoints.
/// </summary>
public static class PromptCacheStateScope
{
    private static readonly AsyncLocal<PromptCacheStateOverride?> Override = new();

    public static PromptCacheStateOverride? Current => Override.Value;

    public static IDisposable Use(
        string cacheStateKey,
        string? traceSessionKey = null,
        PromptCacheMaintenanceScope? maintenanceScope = null)
    {
        var previous = Override.Value;
        Override.Value = new PromptCacheStateOverride(
            cacheStateKey,
            string.IsNullOrWhiteSpace(traceSessionKey) ? null : traceSessionKey,
            maintenanceScope);
        return new Restore(previous);
    }

    private sealed class Restore(PromptCacheStateOverride? previous) : IDisposable
    {
        public void Dispose() => Override.Value = previous;
    }
}
