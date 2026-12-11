using System.Text;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using DotCraft.Hub;
using DotCraft.Configuration;
using DotCraft.AppServer;
using DotCraft.Sessions.Wire;

namespace DotCraft.CLI;

/// <summary>
/// Internal JSON model-catalog bridge used by Desktop before a workspace is initialized.
/// </summary>
public static class ModelCatalogCliRunner
{
    private sealed class ProviderDraft
    {
        public string Id { get; set; } = "setup";
        public string DisplayName { get; set; } = string.Empty;
        public string Protocol { get; set; } = ModelProviderProtocols.OpenAIResponses;
        public string ApiKey { get; set; } = string.Empty;
        public string AuthMethod { get; set; } = ModelProviderAuthMethods.ApiKey;
        public string EndPoint { get; set; } = string.Empty;
        public string? BackendId { get; set; }
        public System.Text.Json.Nodes.JsonObject BackendSettings { get; set; } = new();
        public int? NetworkTimeoutSeconds { get; set; }
    }

    public static Task<int> RunAsync(CommandLineArgs args, CancellationToken cancellationToken) =>
        RunAsync(args, cancellationToken, HubPaths.ForCurrentUser(), Console.In, WriteAsync);

    internal static async Task<int> RunAsync(
        CommandLineArgs args,
        CancellationToken cancellationToken,
        HubPaths paths,
        TextReader input,
        Func<object, Task> writeResult)
    {
        try
        {
            var globalPath = paths.GlobalConfigPath;
            var config = AppConfig.Load(globalPath);
            string? providerId = args.SetupProviderId;
            if (args.ModelCatalogReadStdin)
                providerId = ApplyProviderDraft(config, await input.ReadToEndAsync(cancellationToken));

            var auth = new OpenAIAuthManager(new OpenAITokenStore(paths.CraftHomePath));
            using var resolver = new ModelBackendResolver(new ModelProviderRegistry([
                new OpenAIClientProvider(auth), new AnthropicClientProvider(), new GoogleClientProvider()]), new AuthCliRunner.NoContributions(),
                paths.CraftHomePath, [new OpenRouterBackend()]);
            if (config.Providers.ContainsKey(providerId ?? string.Empty))
            {
                await using var coordinator = new ProviderAuthenticationCoordinator(resolver);
                if (await coordinator.TryGetAuthenticatedAsync(config, providerId!, cancellationToken) == false)
                {
                    await writeResult(new { kind = "auth-required" });
                    return 0;
                }
            }
            var result = await ModelProviderCatalog.FetchAsync(
                config,
                resolver,
                providerId,
                cancellationToken: cancellationToken);
            if (!result.Success && !string.IsNullOrWhiteSpace(result.ErrorMessage))
            {
                await Console.Error.WriteLineAsync(result.ErrorMessage);
            }
            await writeResult(result.Success
                ? new
                {
                    kind = "success",
                    models = ProviderContractMapper.BuildModelCatalogItems(
                        config,
                        result.ProviderId,
                        result.Protocol,
                        result.EndPoint,
                        result.Models,
                        includeUltra: false)
                }
                : new
                {
                    kind = result.ErrorCode switch
                    {
                        ModelCatalogErrorCode.EndpointNotSupported => "unsupported",
                        ModelCatalogErrorCode.MissingApiKey => "missing-key",
                        _ => "error"
                    },
                    retryable = result.ErrorCode is ModelCatalogErrorCode.Network
                        or ModelCatalogErrorCode.Timeout
                        or ModelCatalogErrorCode.Unknown,
                    errorCode = result.ErrorCode.ToString(),
                    errorMessage = result.ErrorMessage
                });
            return 0;
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync(ex.Message);
            await writeResult(new { kind = "error", errorMessage = ex.Message });
            return 0;
        }
    }

    internal static string ApplyProviderDraft(AppConfig config, string json)
    {
        var draft = JsonSerializer.Deserialize<ProviderDraft>(json, new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        }) ?? throw new InvalidOperationException("Provider draft is required.");
        var providerId = string.IsNullOrWhiteSpace(draft.Id) ? "setup" : draft.Id.Trim();
        config.Providers[providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = draft.DisplayName,
            BackendId = draft.BackendId, BackendSettings = draft.BackendSettings,
            Protocol = draft.Protocol,
            ApiKey = draft.ApiKey,
            AuthMethod = draft.AuthMethod,
            EndPoint = draft.EndPoint,
            NetworkTimeoutSeconds = draft.NetworkTimeoutSeconds
        };
        return providerId;
    }

    private static async Task WriteAsync(object value)
    {
        var payload = Encoding.UTF8.GetBytes(
            JsonSerializer.Serialize(value, SessionWireJsonOptions.Default) + "\n");
        await using var output = Console.OpenStandardOutput();
        await output.WriteAsync(payload);
        await output.FlushAsync();
    }
}
