using System.Collections.Concurrent;
using DotCraft.Core.Telemetry;

namespace DotCraft.Tests.Telemetry;

internal sealed class RecordingTelemetryEventSink : ITelemetryEventSink
{
    internal ConcurrentQueue<(string Name, Dictionary<string, object?> Fields)> Events { get; } = new();

    public bool IsEnabled => true;

    public void Write(string name, IReadOnlyList<KeyValuePair<string, object?>> attributes) =>
        Events.Enqueue((name, attributes.ToDictionary(field => field.Key, field => field.Value)));
}
