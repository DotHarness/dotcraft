namespace DotCraft.Tools;

public sealed class ThreadToolSourceCatalog
{
    private readonly Dictionary<string, IToolSource> _sources = new(StringComparer.Ordinal);

    public ThreadToolSourceCatalog(IEnumerable<IToolSource> sources)
    {
        ArgumentNullException.ThrowIfNull(sources);

        foreach (var source in sources)
        {
            var id = source.SourceId;
            if (string.IsNullOrWhiteSpace(id))
                throw new InvalidOperationException("A thread tool source must have a nonempty source ID.");
            if (!_sources.TryAdd(id, source))
                throw new InvalidOperationException($"Thread tool source '{id}' is registered more than once.");
        }
    }

    internal IReadOnlyList<IToolSource> Resolve(IReadOnlyList<string> sourceIds)
    {
        if (sourceIds.Count == 0)
            return [];

        var selected = new HashSet<string>(StringComparer.Ordinal);
        var sources = new IToolSource[sourceIds.Count];
        for (var index = 0; index < sourceIds.Count; index++)
        {
            var id = sourceIds[index];
            if (string.IsNullOrWhiteSpace(id))
                throw new ArgumentException("Thread tool source IDs must be nonempty.", nameof(sourceIds));
            if (!selected.Add(id))
                throw new ArgumentException($"Thread tool source '{id}' is selected more than once.", nameof(sourceIds));
            if (!_sources.TryGetValue(id, out var source))
                throw new InvalidOperationException($"Thread tool source '{id}' is not registered.");

            sources[index] = source;
        }

        return sources;
    }

    internal IEnumerable<IThreadScopedToolSource> GetRegisteredScopedSources(IReadOnlyList<string> sourceIds)
    {
        foreach (var id in sourceIds)
        {
            if (_sources.TryGetValue(id, out var source) && source is IThreadScopedToolSource scoped)
                yield return scoped;
        }
    }
}
