# Configure model providers

DotCraft Harness ships built-in integrations for OpenAI, Anthropic, Google, OpenRouter, and DeepSeek. The host selects a provider and model through `AppConfig`, then passes the effective configuration to [`AddDotCraftHarness`](./).

## Configure OpenAI

Define a provider record and a model preference under the same stable provider ID:

```csharp
using DotCraft.Configuration;

const string providerId = "openai";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "gpt-5.1"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "OpenAI",
            Protocol = ModelProviderProtocols.OpenAIResponses,
            ApiKey = Environment.GetEnvironmentVariable("OPENAI_API_KEY")
                ?? throw new InvalidOperationException("Set OPENAI_API_KEY.")
        }
    }
};
```

Use `ModelProviderProtocols.OpenAIChatCompletions` for endpoints that implement the Chat Completions protocol, and `ModelProviderProtocols.OpenAIResponses` for the Responses protocol.

## Authenticate with a ChatGPT subscription

OpenAI providers accept a second authentication method. `AuthMethod = "chatgptOAuth"` replaces the static API key with the OpenAI Sign in with ChatGPT flow, authenticating requests with a ChatGPT subscription account:

```csharp
appConfig.Providers["openai"] = new AppConfig.ModelProviderConfig
{
    DisplayName = "OpenAI (ChatGPT)",
    Protocol = ModelProviderProtocols.OpenAIResponses,
    AuthMethod = ModelProviderAuthMethods.ChatGptOAuth
};
```

In this mode the provider resolves differently:

- The protocol must be an OpenAI protocol. `anthropic-messages` combined with `chatgptOAuth` throws a `ModelProviderConfigurationException` when the provider is resolved, and the effective protocol is always `openai-responses`.
- `ApiKey` and `EndPoint` are ignored. Requests go to the ChatGPT backend at `https://chatgpt.com/backend-api/codex`.
- Every request attaches a fresh access token from the token bundle stored as `auth.json` in the user data directory. Tokens refresh automatically, and a `401` first adopts credentials rotated by another process before refreshing at the issuer.

Sign-in happens once, outside provider configuration. `IOpenAIAuthService`, registered together with the OpenAI provider, runs the PKCE browser login through `LoginAsync` and persists the tokens. On a machine with the DotCraft app, `dotcraft auth login <provider-id>` does the same for a provider already configured with `chatgptOAuth`. Signing in never writes configuration; the account id and plan come from the stored tokens, and one sign-in serves every `chatgptOAuth` provider on the machine. Signing out with `LogoutAsync` or `dotcraft auth logout <provider-id>` deletes the tokens for all of them and leaves provider configuration unchanged.

## Configure Anthropic

Anthropic uses the same provider registry and preference structure:

```csharp
const string providerId = "anthropic";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "claude-sonnet-4-5"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "Anthropic",
            Protocol = ModelProviderProtocols.AnthropicMessages,
            ApiKey = Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY")
                ?? throw new InvalidOperationException("Set ANTHROPIC_API_KEY.")
        }
    }
};
```

An empty `EndPoint` selects the built-in default for the chosen protocol.

## Configure Google Gemini

Google uses the native Gemini Interactions API (`google-interactions`) with `https://generativelanguage.googleapis.com/v1` as the default endpoint:

```csharp
const string providerId = "google";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "gemini-4-hydrogen"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "Google",
            Protocol = ModelProviderProtocols.GoogleInteractions,
            ApiKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY")
                ?? throw new InvalidOperationException("Set GEMINI_API_KEY.")
        }
    }
};
```

Set `EndPoint` to `https://generativelanguage.googleapis.com/v1beta` when targeting preview models or `v1beta`-only features. Requests run statelessly with `store: false`, streaming thoughts and tool calls while replaying thought signatures across turns. A custom Runtime host registers this integration with `services.AddGoogleModelProvider()`.

## Configure OpenRouter

Harness includes the `openrouter` backend. A custom Runtime host calls
`services.AddOpenRouterModelProvider()` alongside its Runtime registration. Configure `BackendId`
as `openrouter`, `Protocol` as `auto`, and an API key or `openrouterOAuth` authentication.

Automatic routing selects a protocol supported by the model. Set a fixed `Protocol` to choose it explicitly.
`BackendSettings` accepts `order`, `only`, `ignore`, `sort`, `allow_fallbacks` and `require_parameters`.

From the repository root, run `dotnet run scripts/update-model-catalog.cs` to update the built-in
OpenRouter directory and official model base prices. Add `-- --pricing-only` to update base prices alone.

## Use a compatible endpoint

Set `EndPoint` when routing an OpenAI-compatible or Anthropic-compatible provider through another service:

```csharp
appConfig.Providers["company-models"] = new AppConfig.ModelProviderConfig
{
    DisplayName = "Company models",
    Protocol = ModelProviderProtocols.OpenAIChatCompletions,
    ApiKey = secretStore.Get("company-models"),
    EndPoint = "https://models.example.com/v1"
};

appConfig.ProviderId = "company-models";
appConfig.ProviderPreferences["company-models"] = new ModelPreference
{
    Model = "engineering-agent"
};
```

The endpoint must implement the protocol selected by `Protocol`. A custom provider ID names a configuration record. It does not define a new wire protocol — the built-in protocols above are the only choices.

## Select a model per Thread

A new Thread captures the effective workspace provider and model at creation time. Override them for that one Thread with `ThreadConfiguration`:

```csharp
var thread = await sessions.CreateThreadAsync(
    identity,
    new ThreadConfiguration
    {
        ProviderId = "anthropic",
        Model = "claude-sonnet-4-5"
    },
    ct: cancellationToken);
```

Later changes to the host configuration do not rewrite the model snapshot of existing Threads.

> [!TIP]
> Keep API keys outside workspace configuration. Resolve secrets in the host and construct the effective `AppConfig` immediately before composition.

## Provider registration

`AddDotCraftHarness` registers all built-in provider implementations idempotently, so repeated registration produces no duplicates.

A protocol can have only one `IModelProvider`. Multiple implementations for the same protocol throw during Runtime composition and the Host fails to start.

## Related docs

- [Configuration and paths](./configuration-paths) — how the application prepares the effective `AppConfig` before registration.
- [Threads and Turns](./threads-turns) — where a Thread captures its provider and model snapshot.

## Connect a model service

Set the connection on Harness options and select the provider ID and model through ordinary configuration. The service's providers join the ones in `AppConfig`, and each request goes to the service only when its provider came from there.

```csharp
using DotCraft.Agents.Remote;
using DotCraft.Harness;

builder.Services.AddDotCraftHarness(appConfig, options =>
{
    options.WorkspacePath = workspacePath;
    options.UserDataPath = userDataPath;
    options.ModelService = new ModelServiceConnection(
        new Uri("https://models.example/model-service/"),
        Environment.GetEnvironmentVariable("MODEL_SERVICE_TOKEN")!,
        Id: "team");
});
```

With an `Id`, a service provider's ID starts with it, such as `team:openai`. Without one, the provider keeps the ID it has on the service and replaces a local provider of the same name while connected.

Omit `options.ModelService` to use the `ModelService` section of the user configuration instead. `Endpoint` and `Token` are required, and `Id` and `DisplayName` are optional. Workspace configuration cannot set this section. Changes written through `config/batchWrite` apply without a restart. A connection set on the options takes precedence over the configured one.

Harness includes the remote transport. Native history, tools, retries, and session persistence remain in the Runtime. See [Deploy a model service](../../self-hosting/model-service) for provider configuration and client credentials.

## Embed the service

Reference `DotCraft.ModelService` in an ASP.NET Core host. Register `IModelServiceAccess` to authorize callers and provide upstream snapshots. The file implementation uses the CLI state directory:

```csharp
using DotCraft.ModelService;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<IModelServiceAccess>(new FileModelServiceAccess("model-state"));
builder.Services.AddDotCraftModelService();
var app = builder.Build();
app.MapDotCraftModelService();
await app.RunAsync();
```

If you implement `IModelServiceAccess`, resolve inference requests in `GetProviderAsync` using your configured providers and caller grants rather than the available-provider catalog. Return `null` for an unknown or forbidden provider. Throw `ModelServiceException` with status `503` and code `backend_unavailable` when an allowed provider cannot serve inference.

Service registration creates no workspace, Session, or tools. Implement `IModelServiceObserver` to receive completion, normalized usage, and nullable decimal `ModelServiceCall.CostUsd` for each HTTP call. The amount uses provider-reported USD when available, including zero, and otherwise estimates from the built-in model catalog with OpenAI service-tier pricing. A missing amount means the call could not be priced. Observer failures do not change model responses. For database subscriptions, bind one `OpenAIAuthManager` per credential identity and implement `IOpenAITokenStore`, including atomic `TryReplace` for rotation.
