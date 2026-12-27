using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Configuration;
using DotCraft.Harness;
using DotCraft.Hub;

namespace DotCraft.CLI;

internal static class ModelConnectionCliRunner
{
    private sealed record Draft(string? Id, string? DisplayName, string? Endpoint, string? Token, bool Replace = false);

    public static async Task<int> GetAsync(HubPaths paths, TextWriter output, CancellationToken cancellationToken)
    {
        if (ModelServiceConfiguration.ReadStored(paths.GlobalConfigPath) is not { } stored)
            return await WriteAsync(output, new { kind = "success" }).ConfigureAwait(false);
        var fetched = ModelServiceConfiguration.Validate(stored) is null
            ? await FetchAsync(stored, cancellationToken).ConfigureAwait(false)
            : new ModelServiceCatalogFetch(ProviderConnectionStatus.Unavailable);
        return await WriteAsync(output, Describe(stored, fetched)).ConfigureAwait(false);
    }

    public static async Task<int> ConnectAsync(
        HubPaths paths, TextReader input, TextWriter output, CancellationToken cancellationToken)
    {
        Draft? draft;
        try
        {
            draft = JsonSerializer.Deserialize<Draft>(
                await input.ReadToEndAsync(cancellationToken).ConfigureAwait(false), JsonSerializerOptions.Web);
        }
        catch (JsonException)
        {
            draft = null;
        }
        var connection = new AppConfig.ModelServiceConfig
        {
            Id = draft?.Id?.Trim() ?? string.Empty,
            DisplayName = draft?.DisplayName?.Trim() ?? string.Empty,
            Endpoint = draft?.Endpoint?.Trim() ?? string.Empty,
            Token = draft?.Token?.Trim() ?? string.Empty
        };
        if (connection.Id.Length == 0)
            return await FailAsync(output, "invalidConnection", "The connection id is required.").ConfigureAwait(false);
        if (ModelServiceConfiguration.Validate(connection) is { } problem)
            return await FailAsync(output, "invalidConnection", problem).ConfigureAwait(false);
        if (!draft!.Replace && HasAnother(AtomicConfigDocument.Read(paths.GlobalConfigPath), connection.Id))
            return await FailAnotherAsync(output).ConfigureAwait(false);

        var fetched = await FetchAsync(connection, cancellationToken).ConfigureAwait(false);
        if (fetched.Status == ProviderConnectionStatus.Unauthorized)
            return await FailAsync(output, "unauthorized", "The model service refused the credential.").ConfigureAwait(false);
        if (fetched.Status != ProviderConnectionStatus.Connected)
            return await FailAsync(output, "unavailable", "The model service did not answer.").ConfigureAwait(false);

        var conflict = false;
        AtomicConfigDocument.Update(paths.GlobalConfigPath, root =>
        {
            conflict = !draft.Replace && HasAnother(root, connection.Id);
            if (conflict)
                return;
            var stored = new JsonObject { ["Id"] = connection.Id };
            if (connection.DisplayName.Length > 0)
                stored["DisplayName"] = connection.DisplayName;
            stored["Endpoint"] = connection.Endpoint;
            stored["Token"] = connection.Token;
            root[AtomicConfigDocument.Key(root, ModelServiceConfiguration.KeyPath) ?? ModelServiceConfiguration.KeyPath] = stored;
        });
        return conflict
            ? await FailAnotherAsync(output).ConfigureAwait(false)
            : await WriteAsync(output, Describe(connection, fetched)).ConfigureAwait(false);
    }

    public static Task<int> DisconnectAsync(HubPaths paths, string id, TextWriter output)
    {
        var removed = false;
        AtomicConfigDocument.Update(paths.GlobalConfigPath, root =>
        {
            if (AtomicConfigDocument.Key(root, ModelServiceConfiguration.KeyPath) is { } key && StoredId(root) == id.Trim())
                removed = root.Remove(key);
        });
        return removed
            ? WriteAsync(output, new { kind = "success" })
            : FailAsync(output, "notConnected", "No model service with this id is connected.");
    }

    private static bool HasAnother(JsonObject root, string id) =>
        AtomicConfigDocument.Value(root, ModelServiceConfiguration.KeyPath) is not null && StoredId(root) != id;

    private static string? StoredId(JsonObject root) =>
        AtomicConfigDocument.Value(root, ModelServiceConfiguration.KeyPath) is JsonObject stored
            ? (AtomicConfigDocument.Value(stored, "Id") as JsonValue)?.GetValue<string>().Trim()
            : null;

    private static async Task<ModelServiceCatalogFetch> FetchAsync(
        AppConfig.ModelServiceConfig connection, CancellationToken cancellationToken)
    {
        using var transport = new RemoteProviderTransport(
            new ModelServiceConnection(new Uri(connection.Endpoint.Trim()), connection.Token.Trim(), connection.Id));
        return await RemoteModelConfiguration.FetchAsync(transport, cancellationToken).ConfigureAwait(false);
    }

    private static object Describe(AppConfig.ModelServiceConfig connection, ModelServiceCatalogFetch fetched) => new
    {
        kind = "success",
        connection = new
        {
            id = connection.Id,
            displayName = connection.DisplayName,
            endpoint = connection.Endpoint,
            state = JsonNamingPolicy.CamelCase.ConvertName(fetched.Status.ToString())
        },
        providers = (fetched.Catalog?.Providers ?? []).Select(provider => new
        {
            id = ModelServiceProtocol.RuntimeProviderId(connection.Id, provider.Id),
            displayName = string.IsNullOrWhiteSpace(provider.DisplayName) ? provider.Id : provider.DisplayName,
            protocol = provider.Protocol,
            backendId = provider.BackendId,
            hasApiKey = false,
            endPoint = provider.BackendId is null ? provider.Endpoint : string.Empty,
            authMethod = provider.AuthMethod
        })
    };

    private static Task<int> FailAnotherAsync(TextWriter output) =>
        FailAsync(output, "anotherConnection", "Another model service is already connected.");

    private static Task<int> FailAsync(TextWriter output, string errorCode, string errorMessage) =>
        WriteAsync(output, new { kind = "error", errorCode, errorMessage });

    private static async Task<int> WriteAsync(TextWriter output, object result)
    {
        await output.WriteLineAsync(JsonSerializer.Serialize(result, JsonSerializerOptions.Web)).ConfigureAwait(false);
        return 0;
    }
}
