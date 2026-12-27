using System.Text.Json;

namespace DotCraft.Configuration;

public static class ModelServiceConfiguration
{
    public const string KeyPath = nameof(AppConfig.ModelService);

    public static AppConfig.ModelServiceConfig? ReadStored(string userConfigPath)
    {
        try
        {
            if (AtomicConfigDocument.Value(AtomicConfigDocument.Read(userConfigPath), KeyPath)?.DeepClone() is not { } node)
                return null;
            AppConfig.ExpandEnvironmentVariables(node);
            return node.Deserialize<AppConfig.ModelServiceConfig>(AppConfig.SerializerOptions);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or InvalidDataException)
        {
            return null;
        }
    }

    /// <summary>Whether a provider id can come from this connection, judged without contacting the service.</summary>
    public static bool MaySupply(AppConfig.ModelServiceConfig? connection, string providerId) =>
        connection is not null
        && (string.IsNullOrWhiteSpace(connection.Id)
            || providerId.StartsWith(connection.Id.Trim() + ":", StringComparison.OrdinalIgnoreCase));

    /// <summary>Whether a provider id can come from a connection this change adds or gives a new credential, whose catalog is not known yet.</summary>
    internal static bool MayNewlySupply(AppConfig previous, AppConfig candidate, string providerId) =>
        (previous.ModelService?.Id != candidate.ModelService?.Id
            || previous.ModelService?.Endpoint != candidate.ModelService?.Endpoint
            || previous.ModelService?.Token != candidate.ModelService?.Token)
        && MaySupply(candidate.ModelService, providerId);

    public static string? Validate(AppConfig.ModelServiceConfig? connection)
    {
        if (connection is null)
            return null;
        if (!string.IsNullOrWhiteSpace(connection.Id) && !ProviderConfiguration.IsValidId(connection.Id))
            return $"'{KeyPath}.Id' must not contain '/', '\\', or ':'.";
        if (!Uri.TryCreate(connection.Endpoint?.Trim(), UriKind.Absolute, out var endpoint) || endpoint.Scheme is not ("http" or "https"))
            return $"'{KeyPath}.Endpoint' must be an absolute HTTP or HTTPS URI.";
        return string.IsNullOrWhiteSpace(connection.Token) ? $"'{KeyPath}.Token' is required." : null;
    }
}
