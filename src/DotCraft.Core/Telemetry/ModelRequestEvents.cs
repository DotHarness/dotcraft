using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using DotCraft.Context;
using Microsoft.Extensions.AI;

namespace DotCraft.Core.Telemetry;

internal sealed class ModelRequestEvents(ITelemetryEventSink? sink)
{
    private readonly ConcurrentDictionary<string, PromptFingerprint> _previousByThread = new(StringComparer.Ordinal);

    internal ITelemetryEventSink? EnabledSink =>
        RuntimeTelemetry.EventSink ?? (sink is { IsEnabled: true } ? sink : null);

    internal void Forget(string threadId) => _previousByThread.TryRemove(threadId, out _);

    internal void ObservePrompt(
        ITelemetryEventSink sink,
        TelemetryEventContext context,
        IEnumerable<ChatMessage> messages,
        ChatOptions? options)
    {
        if (context.ThreadId is not { Length: > 0 } threadId)
            return;

        PromptFingerprint fingerprint;
        long length;
        int toolCount;
        try
        {
            (var systemPrompt, length) = FingerprintInstructions(messages, options?.Instructions);
            toolCount = options?.Tools?.Count ?? 0;
            var toolSchema = PromptRequestFingerprints.ComputeToolFingerprint(
                options?.Tools?.OrderBy(tool => tool.Name, StringComparer.Ordinal));
            fingerprint = new PromptFingerprint(systemPrompt, toolSchema);
        }
        catch (Exception)
        {
            // A provider tool declaration may fail when read; observation cannot block sampling.
            return;
        }

        while (true)
        {
            if (_previousByThread.TryGetValue(threadId, out var previous))
            {
                if (previous == fingerprint)
                    return;
                if (_previousByThread.TryUpdate(threadId, fingerprint, previous))
                    break;
            }
            else if (_previousByThread.TryAdd(threadId, fingerprint))
            {
                break;
            }
        }

        RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.system_prompt",
            new("system_prompt_hash", fingerprint.SystemPrompt),
            new("system_prompt_length", length),
            new("tool_schema_hash", fingerprint.ToolSchema),
            new("tool_count", toolCount));
    }

    private static (string Hash, long Length) FingerprintInstructions(IEnumerable<ChatMessage> messages, string? instructions)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        long length = 0;
        AppendText(instructions, part: 0);
        foreach (var message in messages)
        {
            if (message.Role == ChatRole.System || message.Role.Value == "developer")
            {
                AppendText(message.Role.Value, part: 1);
                foreach (var content in message.Contents)
                {
                    if (content is TextContent text)
                        AppendText(text.Text, part: 2);
                }
            }
        }
        return ("sha256:" + Convert.ToHexStringLower(hash.GetHashAndReset()), length);

        void AppendText(string? text, byte part)
        {
            if (string.IsNullOrEmpty(text))
                return;
            if (part != 1)
                length += text.Length;
            // Frame each UTF-8 field so different prompt/role boundaries cannot hash alike.
            var bytes = Encoding.UTF8.GetBytes(text);
            Span<byte> prefix = stackalloc byte[1 + sizeof(int)];
            prefix[0] = part;
            BinaryPrimitives.WriteInt32LittleEndian(prefix[1..], bytes.Length);
            hash.AppendData(prefix);
            hash.AppendData(bytes);
        }
    }

    private readonly record struct PromptFingerprint(string SystemPrompt, string ToolSchema);
}
