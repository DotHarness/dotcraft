namespace DotCraft.Core.Telemetry;

/// <summary>Receives live runtime events and applies the host's content policy before exporting them.</summary>
public interface ITelemetryEventSink
{
    bool IsEnabled { get; }

    void Write(string name, IReadOnlyList<KeyValuePair<string, object?>> attributes);
}
