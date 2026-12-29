using System.Runtime.CompilerServices;
using System.Text.Json;
using Anthropic.Models.Beta;
using Anthropic.Models.Beta.Messages;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class AnthropicProviderContentChatClient(
    IChatClient innerClient,
    string model,
    int? defaultMaxOutputTokens,
    bool allowUnsignedThinkingHistory) : DelegatingChatClient(innerClient)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var (history, prepared) = PrepareRequest(messages, options);
        var response = await base.GetResponseAsync(history, prepared, cancellationToken);
        ThrowIfGenerationFailed(response.FinishReason);
        foreach (var reply in response.Messages)
            CaptureHandovers(reply.Contents);

        if (response is { RawRepresentation: BetaMessage message, Usage: { } usage }
            && message.Usage.RawData.TryGetValue("iterations", out var iterations)
            && AnthropicFallbackUsage.HasFallback(iterations))
        {
            var totals = response.AdditionalProperties ??= new();
            RecordFallbackCost(totals, message.Usage.RawData);
            if (AnthropicFallbackUsage.Read(iterations) is not { } fallback)
                return response;
            fallback.Apply(usage);
            totals["input_tokens"] = fallback.Total.InputTokens - fallback.Total.CachedInputTokens - fallback.Total.CacheWriteTokens;
            totals["cache_read_input_tokens"] = fallback.Total.CachedInputTokens;
            totals["cache_creation_input_tokens"] = fallback.Total.CacheWriteTokens;
        }
        return response;
    }

    public override async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        AnthropicFallbackUsage? fallback = null;
        ChatFinishReason? finishReason = null;
        var (history, prepared) = PrepareRequest(messages, options);
        await foreach (var update in base.GetStreamingResponseAsync(history, prepared, cancellationToken))
        {
            CaptureHandovers(update.Contents);
            if (update.RawRepresentation is BetaRawMessageStreamEvent { Value: BetaRawMessageDeltaEvent delta }
                && delta.Usage.RawData.TryGetValue("iterations", out var iterations)
                && AnthropicFallbackUsage.HasFallback(iterations))
            {
                RecordFallbackCost(update.AdditionalProperties ??= new(), delta.Usage.RawData);
                fallback = AnthropicFallbackUsage.Read(iterations);
            }

            if (fallback is not null)
            {
                foreach (var usage in update.Contents.OfType<UsageContent>())
                {
                    fallback.Apply(usage.Details);
                    ProviderContextUsage.Attach(usage, fallback.Context);
                }
            }
            finishReason ??= update.FinishReason;
            yield return update;
        }
        ThrowIfGenerationFailed(finishReason);
    }

    private static void ThrowIfGenerationFailed(ChatFinishReason? reason)
    {
        var message = reason?.Value switch
        {
            "schema_enforcement_failed" => "Anthropic could not generate output matching the requested schema.",
            "server_timeout" => "Anthropic reached the server time limit before completing the response.",
            _ => null
        };
        if (message is null)
            return;

        var failure = new ProviderFailure(ProviderFailureKind.Other, ProviderErrorCode: reason?.Value) { Message = message };
        throw new ProviderFailureException(failure, new InvalidOperationException(message));
    }

    private static void RecordFallbackCost(AdditionalPropertiesDictionary properties, IReadOnlyDictionary<string, JsonElement> usage)
    {
        ProviderReportedCost.Require(properties);
        if (usage.TryGetValue("cost", out var cost) && cost.ValueKind == JsonValueKind.Number
            && cost.TryGetDecimal(out var amount) && amount >= 0)
            properties[ProviderReportedCost.Key] = amount;
    }

    private static void CaptureHandovers(IList<AIContent> contents)
    {
        for (var i = 0; i < contents.Count; i++)
        {
            if (contents[i].RawRepresentation is BetaFallbackBlock block)
                contents[i] = new ModelFallbackContent(block.From.Model.Raw(), block.To.Model.Raw(), block.RawData["trigger"]);
        }
    }

    internal ChatOptions? PrepareOptions(ChatOptions? options, bool replayFallback)
    {
        var fast = string.Equals(ProviderPipelineOptionsScope.Current?.InferenceSpeed, "Fast", StringComparison.OrdinalIgnoreCase);
        if (!fast && !replayFallback)
            return options;

        var prepared = options?.Clone() ?? new ChatOptions();
        var existingFactory = prepared.RawRepresentationFactory;
        prepared.RawRepresentationFactory = client =>
        {
            var raw = existingFactory?.Invoke(client);
            if (raw != null && raw is not MessageCreateParams)
                return raw;
            var request = raw as MessageCreateParams ?? new MessageCreateParams
            {
                Model = prepared.ModelId ?? model,
                MaxTokens = prepared.MaxOutputTokens ?? defaultMaxOutputTokens ?? AnthropicClientProvider.DefaultMaxOutputTokens,
                Messages = []
            };
            var betas = request.Betas?.ToList() ?? [];
            if (fast && !betas.Contains(AnthropicBeta.FastMode2026_02_01))
                betas.Add(AnthropicBeta.FastMode2026_02_01);
            if (replayFallback && !betas.Any(beta => beta.Raw().StartsWith("server-side-fallback-", StringComparison.Ordinal)))
                betas.Add(AnthropicBeta.ServerSideFallback2026_07_01);
            return fast
                ? request with { Betas = betas, Speed = Speed.Fast }
                : request with { Betas = betas };
        };
        return prepared;
    }

    private (IReadOnlyList<ChatMessage>, ChatOptions?) PrepareRequest(IEnumerable<ChatMessage> source, ChatOptions? options)
    {
        var replayFallback = false;
        var messages = source as IReadOnlyList<ChatMessage> ?? source.ToArray();
        List<ChatMessage>? rewritten = null;
        for (var index = 0; index < messages.Count; index++)
        {
            var message = messages[index];
            var next = Rewrite(message, ref replayFallback);
            if (!ReferenceEquals(next, message))
            {
                rewritten ??= [.. messages.Take(index)];
                if (next != null)
                    rewritten.Add(next);
            }
            else
                rewritten?.Add(message);
        }
        return (rewritten ?? messages, PrepareOptions(options, replayFallback));
    }

    private ChatMessage? Rewrite(ChatMessage message, ref bool replayFallback)
    {
        List<AIContent>? contents = null;
        for (var index = 0; index < message.Contents.Count; index++)
        {
            var content = message.Contents[index];
            var next = !allowUnsignedThinkingHistory && message.Role == ChatRole.Assistant
                && IsUnsignedThinking(content) ? null : Rewrite(content);
            if (!ReferenceEquals(next, content))
            {
                contents ??= [.. message.Contents.Take(index)];
                if (content is ModelFallbackContent)
                {
                    replayFallback = true;
                    contents.RemoveAll(AnthropicHistoryRewritePolicy.IsThinking);
                }
                if (next != null)
                    contents.Add(next);
            }
            else
                contents?.Add(content);
        }
        if (contents == null)
            return message;
        if (contents.Count == 0)
            return null;

        var rewritten = message.Clone();
        rewritten.Contents = contents;
        rewritten.RawRepresentation = null;
        return rewritten;
    }

    private static bool IsUnsignedThinking(AIContent content)
    {
        if (content.RawRepresentation is BetaContentBlockParam block)
        {
            return block.Json.TryGetProperty("type", out var type)
                && type.ValueKind == JsonValueKind.String && type.GetString() == "thinking"
                && (!block.Json.TryGetProperty("signature", out var signature)
                    || signature.ValueKind != JsonValueKind.String
                    || string.IsNullOrWhiteSpace(signature.GetString()));
        }
        return content is TextReasoningContent reasoning && string.IsNullOrWhiteSpace(reasoning.ProtectedData);
    }

    private static AIContent Rewrite(AIContent content)
    {
        if (content is ModelFallbackContent handover)
        {
            var block = new BetaFallbackBlockParam
            {
                From = new() { Model = handover.FromModel },
                To = new() { Model = handover.ToModel },
                Trigger = handover.Trigger
            };
            return new AIContent { RawRepresentation = new BetaContentBlockParam(block) };
        }

        if (content is DeferredToolReferenceContent reference)
        {
            return new TextContent(string.Empty)
            {
                RawRepresentation = new Block(new BetaToolReferenceBlockParam(reference.ToolName))
            };
        }

        if (content is FunctionResultContent result)
        {
            var rewrittenResult = RewriteResult(result.Result);
            var rewritten = ReferenceEquals(rewrittenResult, result.Result)
                ? result
                : new FunctionResultContent(result.CallId, rewrittenResult)
                {
                    AdditionalProperties = result.AdditionalProperties,
                    Exception = result.Exception,
                    RawRepresentation = result.RawRepresentation
                };
            return TryGetCacheTtl(result.AdditionalProperties, out var ttl)
                ? AnthropicPromptCacheDialect.Instance.MarkFunctionResult(
                    rewritten,
                    AnthropicPromptCacheDialect.Instance.CreateMarker(ttl))
                : rewritten;
        }

        if (content is TextContent text && TryGetCacheTtl(text.AdditionalProperties, out var textTtl))
        {
            return AnthropicPromptCacheDialect.Instance.MarkText(
                text,
                AnthropicPromptCacheDialect.Instance.CreateMarker(textTtl));
        }

        return content;
    }

    private static object? RewriteResult(object? result)
    {
        if (result is not IEnumerable<AIContent> contents)
            return result;
        var original = contents as IReadOnlyList<AIContent> ?? contents.ToArray();
        var rewritten = original.Select(Rewrite).ToArray();
        return rewritten.Where((item, index) => !ReferenceEquals(item, original[index])).Any()
            ? rewritten
            : result;
    }

    private static bool TryGetCacheTtl(AdditionalPropertiesDictionary? properties, out string? ttl)
    {
        ttl = null;
        if (properties == null || !properties.TryGetValue("cache_control", out var value))
            return false;
        if (value is IReadOnlyDictionary<string, object> marker
            && marker.TryGetValue("ttl", out var ttlValue))
            ttl = ttlValue?.ToString();
        return true;
    }
}
