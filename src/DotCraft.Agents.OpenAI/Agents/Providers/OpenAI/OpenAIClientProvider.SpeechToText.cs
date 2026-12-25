using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

public sealed partial class OpenAIClientProvider
{
    ISpeechToTextClient IProviderSpeechToText.CreateSpeechToTextClient(EffectiveModelRuntime runtime, string? accountId)
    {
        var httpClient = HttpClientFor(runtime);
        var connector = _chatGptWebSocketConnector ?? ClientChatGptResponsesWebSocketConnector.Instance;
        var timeout = TimeSpan.FromSeconds(NormalizeNetworkTimeoutSeconds(runtime.NetworkTimeoutSeconds));
        if (!runtime.IsChatGptOAuth)
            return new OpenAIApiKeySpeechToTextClient(runtime.ApiKey, httpClient, connector, timeout);

        var account = new ChatGptSpeechAccount(
            _openAIAuthService!, GetChatGptCredentialsAsync, () => ResolveAccountId(runtime), NormalizeOptional(accountId));
        return new ChatGptSpeechToTextClient(account, httpClient, connector, timeout);
    }

    private async Task<(string AccessToken, string? AccountId)> GetChatGptCredentialsAsync(
        bool forceRefresh,
        CancellationToken cancellationToken)
    {
        var auth = _openAIAuthService!;
        var (token, accountId) = auth is OpenAIAuthManager manager
            ? await manager.GetAccessCredentialsAsync(forceRefresh, cancellationToken).ConfigureAwait(false)
            : (await auth.GetAccessTokenAsync(forceRefresh, cancellationToken).ConfigureAwait(false), auth.GetAccountId());
        return (token, NormalizeOptional(accountId));
    }
}
