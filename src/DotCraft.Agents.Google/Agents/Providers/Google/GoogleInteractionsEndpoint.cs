using DotCraft.Configuration;

namespace DotCraft.Agents;

internal static class GoogleInteractionsEndpoint
{
    public static Uri ResolveBaseUri(string? configuredEndpoint)
    {
        var raw = string.IsNullOrWhiteSpace(configuredEndpoint)
            ? ModelProviderDefaults.DefaultGoogleEndpoint
            : configuredEndpoint.Trim();

        if (!Uri.TryCreate(raw, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https"))
        {
            throw new ArgumentException($"Invalid Google Interactions endpoint '{configuredEndpoint}'.", nameof(configuredEndpoint));
        }

        if (string.Equals(uri.Host, "generativelanguage.googleapis.com", StringComparison.OrdinalIgnoreCase)
            && string.IsNullOrEmpty(uri.AbsolutePath.Trim('/')))
        {
            return new Uri($"{uri.GetLeftPart(UriPartial.Authority)}/v1");
        }

        return new Uri(raw.TrimEnd('/'));
    }

    public static Uri BuildOperationUri(Uri baseUri, string operation)
    {
        ArgumentNullException.ThrowIfNull(baseUri);
        var normalizedBase = baseUri.AbsoluteUri.TrimEnd('/');
        var normalizedOp = operation.TrimStart('/');
        return new Uri($"{normalizedBase}/{normalizedOp}");
    }

    public static string NormalizeModelId(string model)
    {
        var trimmed = model.Trim();
        return trimmed.StartsWith("models/", StringComparison.OrdinalIgnoreCase)
            ? trimmed["models/".Length..]
            : trimmed;
    }
}
