using DotCraft.Configuration;

namespace DotCraft.Sessions;

internal static class ThreadAutoCompactWindow
{
    public const int MinTokens = 100_000;

    public static void Validate(int? tokens)
    {
        if (tokens is < MinTokens)
            throw new ArgumentException($"autoCompactWindow must be at least {MinTokens} tokens.", "autoCompactWindow");
    }

    public static void ResetOnModelChange(ThreadConfiguration? previous, ThreadConfiguration next, AppConfig? config)
    {
        if (next.AutoCompactWindow is not null && !SameModel(previous, next, config))
            next.AutoCompactWindow = null;
    }

    // Stored ids may lack a provider or be aliases, so compare the runtimes they resolve to.
    private static bool SameModel(ThreadConfiguration? previous, ThreadConfiguration next, AppConfig? config)
    {
        if (string.Equals(previous?.ProviderId, next.ProviderId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(previous?.Model, next.Model, StringComparison.Ordinal))
            return true;
        if (previous is null || config is null)
            return false;
        try
        {
            var before = ModelProviderResolver.ResolveMain(config, previous.ProviderId, previous.Model);
            var after = ModelProviderResolver.ResolveMain(config, next.ProviderId, next.Model);
            return string.Equals(before.ProviderId, after.ProviderId, StringComparison.OrdinalIgnoreCase)
                && string.Equals(before.Model, after.Model, StringComparison.Ordinal);
        }
        catch (Exception error) when (error is ArgumentException or ModelProviderConfigurationException)
        {
            return false;
        }
    }
}
