using DotCraft.Core.Telemetry;
using Microsoft.Extensions.Logging;

namespace DotCraft.Telemetry;

internal sealed class OpenTelemetryEventSink(TelemetryConfig config) : ITelemetryEventSink, IDisposable
{
    private const int ResponseMaxBytes = 65_536;
    private const string Redacted = "[REDACTED]";

    private readonly TelemetryPipeline _pipeline = new(config);

    public bool IsEnabled => _pipeline.Events is not null;

    public void Write(string name, IReadOnlyList<KeyValuePair<string, object?>> attributes)
    {
        if (_pipeline.Events is not { } logger)
            return;

        var logPrompt = name == "dotcraft.user_prompt" && config.LogUserPrompts;
        var logToolDetails = name == "dotcraft.tool_result" && config.LogToolDetails;
        var logResponse = name == "dotcraft.agent_response" && config.LogAgentResponses;
        var fields = new List<KeyValuePair<string, object?>>(attributes.Count + 2) { new("event.name", name) };
        foreach (var (key, value) in attributes)
        {
            switch (key)
            {
                case "event.name":
                    break;
                case "prompt":
                    fields.Add(new(key, logPrompt ? value : Redacted));
                    break;
                case "tool_arguments":
                    fields.Add(new(key, logToolDetails ? value : Redacted));
                    break;
                case "tool_output" when logToolDetails && value is string output:
                    var preview = Utf8Prefix(output, config.ToolResult.MaxBytes);
                    fields.Add(new(key, preview.Length < output.Length ? preview + " [TRUNCATED]" : preview));
                    break;
                case "tool_output":
                    fields.Add(new(key, Redacted));
                    break;
                case "response":
                    if (logResponse && value is string original)
                    {
                        var response = Utf8Prefix(original, ResponseMaxBytes);
                        fields.Add(new(key, response));
                        fields.Add(new("response_truncated", response.Length < original.Length));
                    }
                    else
                    {
                        fields.Add(new(key, Redacted));
                        fields.Add(new("response_truncated", false));
                    }
                    break;
                default:
                    fields.Add(new(key, value));
                    break;
            }
        }

        logger.Log(LogLevel.Information, new EventId(0, name), fields, exception: null, (_, _) => name);
    }

    private static string Utf8Prefix(string value, int byteLimit)
    {
        var offset = 0;
        foreach (var rune in value.EnumerateRunes())
        {
            byteLimit -= rune.Utf8SequenceLength;
            if (byteLimit < 0)
                return value[..offset];
            offset += rune.Utf16SequenceLength;
        }
        return value;
    }

    public void Dispose() => _pipeline.Dispose();
}
