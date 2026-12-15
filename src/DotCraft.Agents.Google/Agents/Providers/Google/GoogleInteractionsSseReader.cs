using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed record GoogleInteractionResponseDiagnostic(
    string EventType,
    string? ResponseId,
    string? ModelId,
    string? Status,
    string? IncompleteReason,
    bool UsagePresent,
    string[] OutputTypes,
    int OutputTextLength,
    string? ContinuationToken = null);

internal sealed record GoogleInteractionErrorDiagnostic(
    string? ErrorCode,
    string Message,
    string ContentType,
    string? ResponseId,
    string? ModelId);

internal sealed class GoogleInteractionStreamHopState(int hopIndex, int initialToolCallIndex, string? startToken)
{
    public int HopIndex { get; } = hopIndex;
    public int NextToolCallIndex { get; set; } = initialToolCallIndex;
    public string? StartToken { get; } = startToken;
    public string? ContinuationToken { get; set; } = startToken;
    public string? TerminalStatus { get; set; }
    public bool ContentSinceCheckpoint { get; set; }
    public UsageDetails? HopUsage { get; set; }

    public bool RequiresContinuation =>
        string.Equals(TerminalStatus, "requires_continuation", StringComparison.Ordinal)
        && !string.IsNullOrEmpty(ContinuationToken)
        && !string.Equals(ContinuationToken, StartToken, StringComparison.Ordinal);
}

internal static class GoogleInteractionsSseReader
{
    public static async IAsyncEnumerable<ChatResponseUpdate> ReadStreamingAsync(
        Stream stream,
        string modelId,
        [EnumeratorCancellation] CancellationToken cancellationToken,
        Action<GoogleInteractionResponseDiagnostic>? onResponseDiagnostic = null,
        Action<GoogleInteractionErrorDiagnostic>? onErrorDiagnostic = null,
        UsageDetails? accumulatedUsage = null,
        GoogleInteractionStreamHopState? hopState = null)
    {
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, leaveOpen: true);
        var state = new StreamState(modelId, onResponseDiagnostic, onErrorDiagnostic, accumulatedUsage, hopState);
        var dataLines = new List<string>();

        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var line = await reader.ReadLineAsync(cancellationToken).ConfigureAwait(false);
            if (line is null)
                break;

            if (line.Length == 0)
            {
                if (dataLines.Count > 0)
                {
                    var payload = string.Join('\n', dataLines);
                    dataLines.Clear();
                    foreach (var update in ProcessPayload(payload, state))
                        yield return update;
                }
                continue;
            }

            if (line[0] == ':')
                continue;

            if (line.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                var value = line.Length > 5 && line[5] == ' ' ? line[6..] : line[5..];
                dataLines.Add(value);
            }
        }

        if (dataLines.Count > 0)
        {
            var payload = string.Join('\n', dataLines);
            foreach (var update in ProcessPayload(payload, state))
                yield return update;
        }

        if (!state.Completed)
            throw new IOException("Google Interactions stream ended before interaction.completed.");
    }

    public static ChatResponse ParseInteractionResponse(
        JsonElement root,
        string modelId,
        int hopIndex,
        out GoogleInteractionResponseDiagnostic diagnostic)
    {
        var responseId = ReadNonEmptyString(root, "id");
        var status = ReadNonEmptyString(root, "status") ?? "completed";
        var continuationToken = ReadNonEmptyString(root, "continuation_token");
        var resolvedModelId = ReadNonEmptyString(root, "model") is { } rawModel
            ? GoogleInteractionsEndpoint.NormalizeModelId(rawModel)
            : modelId;
        var contents = new List<AIContent>();
        var outputTypes = new HashSet<string>(StringComparer.Ordinal);
        var outputTextLength = 0;

        if (root.TryGetProperty("steps", out var steps) && steps.ValueKind == JsonValueKind.Array)
        {
            var stepIndex = 0;
            foreach (var step in steps.EnumerateArray())
            {
                if (ReadNonEmptyString(step, "type") is { } stepType)
                    outputTypes.Add(stepType);
                AppendCompletedStep(contents, step, hopIndex, stepIndex++, ref outputTextLength);
            }
        }

        var message = new ChatMessage(ChatRole.Assistant, contents);
        var response = new ChatResponse(message)
        {
            ResponseId = responseId,
            ModelId = resolvedModelId,
            FinishReason = MapFinishReason(status)
        };

        var usagePresent = root.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object;
        if (usagePresent)
            response.Usage = ParseUsage(usage);

        diagnostic = new GoogleInteractionResponseDiagnostic(
            EventType: "interaction.response",
            ResponseId: responseId,
            ModelId: resolvedModelId,
            Status: status,
            IncompleteReason: ResolveIncompleteReason(status),
            UsagePresent: usagePresent,
            OutputTypes: outputTypes.OrderBy(static t => t, StringComparer.Ordinal).ToArray(),
            OutputTextLength: outputTextLength,
            ContinuationToken: continuationToken);

        return response;
    }

    private static IEnumerable<ChatResponseUpdate> ProcessPayload(string payload, StreamState state)
    {
        if (string.IsNullOrWhiteSpace(payload) || string.Equals(payload.Trim(), "[DONE]", StringComparison.Ordinal))
            yield break;

        using var doc = JsonDocument.Parse(payload);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            yield break;

        var eventType = ReadString(root, "event_type");
        switch (eventType)
        {
            case "interaction.created":
            {
                if (root.TryGetProperty("interaction", out var interaction) && interaction.ValueKind == JsonValueKind.Object)
                {
                    state.ResponseId ??= ReadNonEmptyString(interaction, "id");
                    if (ReadNonEmptyString(interaction, "model") is { } createdModel)
                        state.ModelId = GoogleInteractionsEndpoint.NormalizeModelId(createdModel);
                }
                yield break;
            }

            case "interaction.status_update":
            {
                state.ResponseId ??= ReadNonEmptyString(root, "interaction_id");
                if (state.HopState is not null)
                {
                    if (ReadNonEmptyString(root, "status") is { } statusUpdate)
                        state.HopState.TerminalStatus = statusUpdate;
                    if (ReadNonEmptyString(root, "continuation_token") is { } checkpoint
                        && !string.Equals(checkpoint, state.HopState.ContinuationToken, StringComparison.Ordinal))
                    {
                        state.HopState.ContinuationToken = checkpoint;
                        state.HopState.ContentSinceCheckpoint = false;
                    }
                }
                if (root.TryGetProperty("usage", out var statusUsage) && statusUsage.ValueKind == JsonValueKind.Object)
                    state.FallbackUsage = ParseUsage(statusUsage);
                yield break;
            }

            case "step.start":
            {
                if (!root.TryGetProperty("index", out var indexProp) || !indexProp.TryGetInt32(out var index))
                    yield break;
                if (!root.TryGetProperty("step", out var step) || step.ValueKind != JsonValueKind.Object)
                    yield break;

                var stepType = ReadString(step, "type");
                if (!string.IsNullOrWhiteSpace(stepType))
                    state.OutputTypes.Add(stepType);
                if (stepType == "thought")
                {
                    var initialSignature = ReadString(step, "signature");
                    state.ActiveSteps[index] = new ActiveStep(StepKind.Thought, index)
                    {
                        Signature = initialSignature is not null ? new StringBuilder(initialSignature) : new StringBuilder()
                    };
                }
                else if (stepType == "model_output")
                {
                    state.ActiveSteps[index] = new ActiveStep(StepKind.ModelOutput, index);
                }
                else if (stepType == "function_call")
                {
                    var callId = ReadString(step, "id") ?? $"call_{index}";
                    var name = ReadString(step, "name") ?? string.Empty;
                    var toolIndex = state.NextToolCallIndex++;
                    if (state.HopState is not null)
                        state.HopState.NextToolCallIndex = state.NextToolCallIndex;
                    var active = new ActiveStep(StepKind.FunctionCall, index)
                    {
                        CallId = callId,
                        ToolName = name,
                        ToolCallIndex = toolIndex,
                        Arguments = new StringBuilder()
                    };
                    if (step.TryGetProperty("arguments", out var inlineArgs) && inlineArgs.ValueKind == JsonValueKind.Object)
                        active.InlineArguments = inlineArgs.Clone();
                    state.ActiveSteps[index] = active;

                    yield return CreateContentUpdate(state, new ToolCallArgumentsDeltaContent
                    {
                        ToolCallIndex = toolIndex,
                        ToolName = name,
                        CallId = callId,
                        ArgumentsDelta = string.Empty
                    });
                }
                yield break;
            }

            case "step.delta":
            {
                if (!root.TryGetProperty("index", out var indexProp) || !indexProp.TryGetInt32(out var index))
                    yield break;
                if (!state.ActiveSteps.TryGetValue(index, out var active))
                    yield break;
                if (!root.TryGetProperty("delta", out var delta) || delta.ValueKind != JsonValueKind.Object)
                    yield break;

                var deltaType = ReadString(delta, "type");
                if (deltaType == "text" && active.Kind == StepKind.ModelOutput)
                {
                    var text = ReadString(delta, "text");
                    if (!string.IsNullOrEmpty(text))
                    {
                        state.OutputTextLength += text.Length;
                        yield return CreateContentUpdate(state, new TextContent(text));
                    }
                }
                else if (deltaType == "thought_summary" && active.Kind == StepKind.Thought)
                {
                    if (delta.TryGetProperty("content", out var content)
                        && content.ValueKind == JsonValueKind.Object
                        && ReadString(content, "type") == "text")
                    {
                        var text = ReadString(content, "text");
                        if (!string.IsNullOrEmpty(text))
                        {
                            yield return CreateContentUpdate(state, CreateGroupedReasoning(text, protectedData: null, state.HopIndex, active.Index));
                        }
                    }
                }
                else if (deltaType == "thought_signature" && active.Kind == StepKind.Thought)
                {
                    var signatureChunk = ReadString(delta, "signature");
                    if (!string.IsNullOrEmpty(signatureChunk))
                        active.Signature?.Append(signatureChunk);
                }
                else if (deltaType == "arguments_delta" && active.Kind == StepKind.FunctionCall)
                {
                    var argsChunk = ReadString(delta, "arguments");
                    if (!string.IsNullOrEmpty(argsChunk))
                    {
                        active.Arguments?.Append(argsChunk);
                        yield return CreateContentUpdate(state, new ToolCallArgumentsDeltaContent
                        {
                            ToolCallIndex = active.ToolCallIndex,
                            ToolName = null,
                            CallId = null,
                            ArgumentsDelta = argsChunk
                        });
                    }
                }
                yield break;
            }

            case "step.stop":
            {
                if (!root.TryGetProperty("index", out var indexProp) || !indexProp.TryGetInt32(out var index))
                    yield break;
                if (!state.ActiveSteps.Remove(index, out var active))
                    yield break;

                if (active.Kind == StepKind.Thought)
                {
                    var signature = active.Signature?.ToString();
                    if (!string.IsNullOrEmpty(signature))
                        yield return CreateContentUpdate(state, CreateGroupedReasoning(string.Empty, signature, state.HopIndex, active.Index));
                }
                else if (active.Kind == StepKind.FunctionCall)
                {
                    var arguments = ParseFunctionArguments(active.Arguments?.ToString(), active.InlineArguments);
                    yield return CreateContentUpdate(state, new FunctionCallContent(
                        active.CallId ?? $"call_{index}",
                        active.ToolName ?? string.Empty,
                        arguments));
                }
                yield break;
            }

            case "interaction.completed":
            {
                state.Completed = true;
                if (!root.TryGetProperty("interaction", out var interaction) || interaction.ValueKind != JsonValueKind.Object)
                    yield break;

                state.ResponseId ??= ReadNonEmptyString(interaction, "id");
                if (ReadNonEmptyString(interaction, "model") is { } completedModel)
                    state.ModelId = GoogleInteractionsEndpoint.NormalizeModelId(completedModel);
                var status = ReadNonEmptyString(interaction, "status") ?? "completed";
                var continuationToken = ReadNonEmptyString(interaction, "continuation_token");
                var parsedUsage = interaction.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object
                    ? ParseUsage(usage)
                    : state.FallbackUsage;

                if (state.HopState is not null)
                {
                    state.HopState.TerminalStatus = status;
                    state.HopState.ContinuationToken = continuationToken;
                    state.HopState.ContentSinceCheckpoint = false;
                    state.HopState.HopUsage = parsedUsage;
                }

                state.OnResponseDiagnostic?.Invoke(new GoogleInteractionResponseDiagnostic(
                    EventType: "interaction.completed",
                    ResponseId: state.ResponseId,
                    ModelId: state.ModelId,
                    Status: status,
                    IncompleteReason: ResolveIncompleteReason(status),
                    UsagePresent: parsedUsage is not null,
                    OutputTypes: state.OutputTypes.OrderBy(static t => t, StringComparer.Ordinal).ToArray(),
                    OutputTextLength: state.OutputTextLength,
                    ContinuationToken: continuationToken));

                if (state.HopState?.RequiresContinuation == true)
                    yield break;

                if (status is not ("completed" or "requires_action" or "incomplete"))
                {
                    var errorMessage = $"Google Interaction ended with terminal status '{status}'.";
                    state.OnErrorDiagnostic?.Invoke(new GoogleInteractionErrorDiagnostic(
                        ErrorCode: status,
                        Message: errorMessage,
                        ContentType: "InteractionTerminalStatus",
                        ResponseId: state.ResponseId,
                        ModelId: state.ModelId));
                    throw new GoogleInteractionsApiException(
                        errorMessage,
                        providerErrorCode: status,
                        responseBody: payload);
                }

                var update = new ChatResponseUpdate(ChatRole.Assistant, [])
                {
                    ResponseId = state.ResponseId,
                    ModelId = state.ModelId,
                    FinishReason = MapFinishReason(status)
                };
                var finalUsage = MergeUsage(state.AccumulatedUsage, parsedUsage);
                if (finalUsage is not null)
                {
                    var usageContent = new UsageContent(finalUsage);
                    if (state.AccumulatedUsage is not null)
                        ProviderContextUsage.Attach(usageContent, null);
                    update.Contents.Add(usageContent);
                }

                yield return update;
                yield break;
            }

            case "error":
            {
                if (state.HopState is not null)
                {
                    state.HopState.TerminalStatus = "error";
                    state.HopState.ContinuationToken = null;
                }
                var errorMessage = root.TryGetProperty("error", out var errObj)
                    && errObj.ValueKind == JsonValueKind.Object
                    && ReadNonEmptyString(errObj, "message") is { } msg
                    ? msg
                    : "Google Interactions stream returned an error event.";
                var errorCode = root.TryGetProperty("error", out var codeObj) && codeObj.ValueKind == JsonValueKind.Object
                    ? ReadNonEmptyString(codeObj, "code") ?? ReadNonEmptyString(codeObj, "status")
                    : null;
                state.OnErrorDiagnostic?.Invoke(new GoogleInteractionErrorDiagnostic(
                    ErrorCode: errorCode,
                    Message: errorMessage,
                    ContentType: "SseErrorEvent",
                    ResponseId: state.ResponseId,
                    ModelId: state.ModelId));
                throw new GoogleInteractionsApiException(
                    errorMessage,
                    providerErrorCode: errorCode,
                    responseBody: payload);
            }
        }
    }

    private static void AppendCompletedStep(List<AIContent> contents, JsonElement step, int hopIndex, int stepIndex, ref int outputTextLength)
    {
        var type = ReadString(step, "type");
        switch (type)
        {
            case "thought":
            {
                var signature = ReadString(step, "signature");
                var sb = new StringBuilder();
                if (step.TryGetProperty("summary", out var summary) && summary.ValueKind == JsonValueKind.Array)
                {
                    foreach (var part in summary.EnumerateArray())
                    {
                        if (ReadString(part, "type") == "text" && ReadString(part, "text") is { } text)
                            sb.Append(text);
                    }
                }
                if (sb.Length > 0 || !string.IsNullOrEmpty(signature))
                    contents.Add(CreateGroupedReasoning(sb.ToString(), signature, hopIndex, stepIndex));
                break;
            }
            case "model_output":
            {
                if (step.TryGetProperty("content", out var parts) && parts.ValueKind == JsonValueKind.Array)
                {
                    foreach (var part in parts.EnumerateArray())
                    {
                        if (ReadString(part, "type") == "text" && ReadString(part, "text") is { } text)
                        {
                            outputTextLength += text.Length;
                            contents.Add(new TextContent(text));
                        }
                    }
                }
                break;
            }
            case "function_call":
            {
                var callId = ReadString(step, "id") ?? $"call_{stepIndex}";
                var name = ReadString(step, "name") ?? string.Empty;
                JsonElement? argsElement = step.TryGetProperty("arguments", out var args) && args.ValueKind == JsonValueKind.Object
                    ? args
                    : null;
                contents.Add(new FunctionCallContent(callId, name, ParseFunctionArguments(null, argsElement)));
                break;
            }
        }
    }

    private static TextReasoningContent CreateGroupedReasoning(string text, string? protectedData, int hopIndex, int stepIndex) =>
        new(text)
        {
            ProtectedData = protectedData,
            AdditionalProperties = new AdditionalPropertiesDictionary
            {
                [AgentResponseAggregation.ReasoningGroupKey] = hopIndex == 0 ? $"thought-{stepIndex}" : $"thought-h{hopIndex}-{stepIndex}"
            }
        };

    private static ChatResponseUpdate CreateContentUpdate(StreamState state, AIContent content)
    {
        if (state.HopState is not null)
            state.HopState.ContentSinceCheckpoint = true;
        return new ChatResponseUpdate(ChatRole.Assistant, [content])
        {
            ResponseId = state.ResponseId,
            ModelId = state.ModelId
        };
    }

    private static IDictionary<string, object?> ParseFunctionArguments(string? rawJson, JsonElement? inlineObject)
    {
        if (!string.IsNullOrWhiteSpace(rawJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(rawJson);
                if (doc.RootElement.ValueKind == JsonValueKind.Object)
                    return ToArgumentDictionary(doc.RootElement);
            }
            catch (JsonException)
            {
            }
        }

        if (inlineObject is { ValueKind: JsonValueKind.Object } obj)
            return ToArgumentDictionary(obj);

        return new Dictionary<string, object?>(StringComparer.Ordinal);
    }

    private static Dictionary<string, object?> ToArgumentDictionary(JsonElement obj)
    {
        var dict = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var prop in obj.EnumerateObject())
            dict[prop.Name] = prop.Value.Clone();
        return dict;
    }

    internal static UsageDetails? MergeUsage(UsageDetails? accumulated, UsageDetails? next)
    {
        if (accumulated is null)
            return next;
        if (next is null)
            return accumulated;

        return new UsageDetails
        {
            InputTokenCount = SumNullable(accumulated.InputTokenCount, next.InputTokenCount),
            CachedInputTokenCount = SumNullable(accumulated.CachedInputTokenCount, next.CachedInputTokenCount),
            OutputTokenCount = SumNullable(accumulated.OutputTokenCount, next.OutputTokenCount),
            ReasoningTokenCount = SumNullable(accumulated.ReasoningTokenCount, next.ReasoningTokenCount),
            TotalTokenCount = SumNullable(accumulated.TotalTokenCount, next.TotalTokenCount)
        };
    }

    private static long? SumNullable(long? left, long? right) =>
        left.HasValue || right.HasValue ? (left ?? 0) + (right ?? 0) : null;

    private static UsageDetails ParseUsage(JsonElement usage)
    {
        var input = ReadInt64(usage, "total_input_tokens");
        var cached = ReadInt64(usage, "total_cached_tokens");
        var output = ReadInt64(usage, "total_output_tokens");
        var thought = ReadInt64(usage, "total_thought_tokens");
        var total = ReadInt64(usage, "total_tokens");

        var combinedOutput = (output ?? 0) + (thought ?? 0);
        return new UsageDetails
        {
            InputTokenCount = input,
            CachedInputTokenCount = cached,
            OutputTokenCount = output.HasValue || thought.HasValue ? combinedOutput : null,
            ReasoningTokenCount = thought,
            TotalTokenCount = total ?? (input.HasValue ? input.Value + combinedOutput : null)
        };
    }

    private static ChatFinishReason MapFinishReason(string status) => status switch
    {
        "requires_action" => ChatFinishReason.ToolCalls,
        "incomplete" => ChatFinishReason.Length,
        _ => ChatFinishReason.Stop
    };

    private static string? ResolveIncompleteReason(string status) =>
        status is "completed" or "requires_action" ? null : status;

    private static string? ReadString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()
            : null;

    private static string? ReadNonEmptyString(JsonElement element, string name)
    {
        var value = ReadString(element, name);
        return string.IsNullOrWhiteSpace(value) ? null : value;
    }

    private static long? ReadInt64(JsonElement element, string name) =>
        element.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.Number && prop.TryGetInt64(out var value)
            ? value
            : null;

    private enum StepKind
    {
        Thought,
        ModelOutput,
        FunctionCall
    }

    private sealed class ActiveStep(StepKind kind, int index)
    {
        public StepKind Kind { get; } = kind;
        public int Index { get; } = index;
        public StringBuilder? Signature { get; init; }
        public string? CallId { get; init; }
        public string? ToolName { get; init; }
        public int ToolCallIndex { get; init; }
        public StringBuilder? Arguments { get; init; }
        public JsonElement? InlineArguments { get; set; }
    }

    private sealed class StreamState(
        string modelId,
        Action<GoogleInteractionResponseDiagnostic>? onResponseDiagnostic,
        Action<GoogleInteractionErrorDiagnostic>? onErrorDiagnostic,
        UsageDetails? accumulatedUsage,
        GoogleInteractionStreamHopState? hopState)
    {
        public string ModelId { get; set; } = modelId;
        public string? ResponseId { get; set; }
        public bool Completed { get; set; }
        public int HopIndex { get; } = hopState?.HopIndex ?? 0;
        public int NextToolCallIndex { get; set; } = hopState?.NextToolCallIndex ?? 0;
        public UsageDetails? AccumulatedUsage { get; } = accumulatedUsage;
        public GoogleInteractionStreamHopState? HopState { get; } = hopState;
        public UsageDetails? FallbackUsage { get; set; }
        public HashSet<string> OutputTypes { get; } = new(StringComparer.Ordinal);
        public int OutputTextLength { get; set; }
        public Dictionary<int, ActiveStep> ActiveSteps { get; } = [];
        public Action<GoogleInteractionResponseDiagnostic>? OnResponseDiagnostic { get; } = onResponseDiagnostic;
        public Action<GoogleInteractionErrorDiagnostic>? OnErrorDiagnostic { get; } = onErrorDiagnostic;
    }
}
