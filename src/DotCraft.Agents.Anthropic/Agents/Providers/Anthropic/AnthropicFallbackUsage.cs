using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed record AnthropicFallbackUsage(ProviderHttpUsage Total, ProviderContextUsage Context)
{
    public static bool HasFallback(JsonElement iterations) =>
        iterations.ValueKind == JsonValueKind.Array && iterations.EnumerateArray().Any(item =>
            item.ValueKind == JsonValueKind.Object && item.TryGetProperty("type", out var type)
            && type.ValueKind == JsonValueKind.String && type.ValueEquals("fallback_message"));

    public static AnthropicFallbackUsage? Read(JsonElement iterations)
    {
        long input = 0, output = 0, read = 0, write = 0;
        ProviderContextUsage? context = null;
        foreach (var item in iterations.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("type", out var type)
                || type.ValueKind != JsonValueKind.String
                || !(type.ValueEquals("message") || type.ValueEquals("fallback_message")))
                continue;
            if (!TryCount(item, "input_tokens", out var fresh) || !TryCount(item, "output_tokens", out var generated)
                || !TryCount(item, "cache_read_input_tokens", out var cached)
                || !TryCount(item, "cache_creation_input_tokens", out var created))
                return null;

            var consumed = fresh + cached + created;
            input += consumed;
            output += generated;
            read += cached;
            write += created;
            if (type.ValueEquals("fallback_message"))
                context = new ProviderContextUsage(consumed + generated, consumed);
        }
        return context is null ? null : new(new ProviderHttpUsage(input, output, read, write), context);
    }

    private static bool TryCount(JsonElement item, string key, out long count)
    {
        count = 0;
        return item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Number
            && value.TryGetInt64(out count) && count >= 0;
    }

    public void Apply(UsageDetails usage)
    {
        usage.InputTokenCount = Total.InputTokens;
        usage.OutputTokenCount = Total.OutputTokens;
        usage.TotalTokenCount = Total.InputTokens + Total.OutputTokens;
        usage.CachedInputTokenCount = Total.CachedInputTokens;
        (usage.AdditionalCounts ??= new())["CacheCreationInputTokens"] = Total.CacheWriteTokens;
    }
}
