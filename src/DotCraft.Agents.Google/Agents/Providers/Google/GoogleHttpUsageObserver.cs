namespace DotCraft.Agents;

public static class GoogleHttpUsageObserver
{
    public static IProviderHttpUsageObserver Create(bool eventStream) => CreateObserver(eventStream);

    public static IProviderHttpUsageObserver CreateAuto() => CreateObserver(null);

    private static IProviderHttpUsageObserver CreateObserver(bool? eventStream)
    {
        long input = 0, cached = 0, output = 0, thought = 0;
        Func<ProviderHttpUsage, string, long, ProviderHttpUsage?> update = (usage, name, value) =>
        {
            switch (name)
            {
                case "total_input_tokens": input = value; break;
                case "total_cached_tokens": cached = value; break;
                case "total_output_tokens": output = value; break;
                case "total_thought_tokens": thought = value; break;
                default: return null;
            }
            return usage with
            {
                InputTokens = input,
                CachedInputTokens = cached,
                OutputTokens = output + thought,
                ReasoningTokens = thought
            };
        };
        return eventStream.HasValue
            ? new JsonHttpUsageObserver(eventStream.Value, update)
            : JsonHttpUsageObserver.CreateAuto(update);
    }
}
