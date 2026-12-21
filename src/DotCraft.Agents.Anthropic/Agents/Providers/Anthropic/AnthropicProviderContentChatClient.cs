using System.Runtime.CompilerServices;
using System.Text.Json;
using Anthropic.Models.Beta.Messages;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class AnthropicProviderContentChatClient(
    IChatClient innerClient,
    bool allowUnsignedThinkingHistory) : DelegatingChatClient(innerClient)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var response = await base.GetResponseAsync(Rewrite(messages), options, cancellationToken);
        if (response is { RawRepresentation: BetaMessage message, Usage: { } usage }
            && message.Usage.RawData.TryGetValue("iterations", out var iterations)
            && AnthropicFallbackUsage.Read(iterations) is { } fallback)
        {
            fallback.Apply(usage);
            var totals = response.AdditionalProperties ??= new();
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
        await foreach (var update in base.GetStreamingResponseAsync(Rewrite(messages), options, cancellationToken))
        {
            if (update.RawRepresentation is BetaRawMessageStreamEvent { Value: BetaRawMessageDeltaEvent delta }
                && delta.Usage.RawData.TryGetValue("iterations", out var iterations))
                fallback = AnthropicFallbackUsage.Read(iterations);

            if (fallback is not null)
            {
                foreach (var usage in update.Contents.OfType<UsageContent>())
                {
                    fallback.Apply(usage.Details);
                    ProviderContextUsage.Attach(usage, fallback.Context);
                }
            }
            yield return update;
        }
    }

    private IReadOnlyList<ChatMessage> Rewrite(IEnumerable<ChatMessage> source)
    {
        var messages = source as IReadOnlyList<ChatMessage> ?? source.ToArray();
        List<ChatMessage>? rewritten = null;
        for (var index = 0; index < messages.Count; index++)
        {
            var message = messages[index];
            var next = Rewrite(message);
            if (!ReferenceEquals(next, message))
            {
                rewritten ??= [.. messages.Take(index)];
                if (next != null)
                    rewritten.Add(next);
            }
            else
                rewritten?.Add(message);
        }
        return rewritten ?? messages;
    }

    private ChatMessage? Rewrite(ChatMessage message)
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
