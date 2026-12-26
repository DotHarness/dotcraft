using DotCraft.Auth.OpenAI;

namespace DotCraft.Agents;

internal sealed class ChatGptSpeechAccount(
    IOpenAIAuthService auth,
    Func<bool, CancellationToken, Task<(string AccessToken, string? AccountId)>> readCredentials,
    Func<string?> readAccountId,
    string? accountId)
{
    private string? _accountId = accountId;

    public async Task<List<KeyValuePair<string, string>>> CreateHeadersAsync(bool forceRefresh, CancellationToken cancellationToken)
    {
        string token;
        string? current;
        try
        {
            (token, current) = await readCredentials(forceRefresh, cancellationToken).ConfigureAwait(false);
        }
        catch (OpenAIAuthException exception)
        {
            throw new SpeechToTextException(
                exception.Reason == OpenAIAuthFailureReason.Network ? SpeechToTextFailure.Network : SpeechToTextFailure.AuthRequired,
                exception);
        }

        _accountId ??= current;
        if (current != _accountId)
            throw new SpeechToTextException(SpeechToTextFailure.AuthRequired);

        List<KeyValuePair<string, string>> headers =
        [
            new("Authorization", $"Bearer {token}"),
            new(OpenAIAuthConstants.OriginatorHeader, OpenAIAuthConstants.Originator),
            new("User-Agent", DotCraftUserAgentPipelinePolicy.UserAgentValue)
        ];
        if (current is not null)
            headers.Add(new(OpenAIAuthConstants.AccountIdHeader, current));
        return headers;
    }

    public bool IsCurrent => auth.IsAuthenticated && readAccountId() == _accountId;

    public IDisposable Watch(Action changed) => new Subscription(this, changed);

    private sealed class Subscription : IDisposable
    {
        private readonly ChatGptSpeechAccount _account;
        private readonly Action _changed;

        public Subscription(ChatGptSpeechAccount account, Action changed)
        {
            _account = account;
            _changed = changed;
            account.Auth.LoggedIn += OnLoggedIn;
            account.Auth.LoggedOut += changed;
        }

        private void OnLoggedIn(OpenAIAuthStatus status)
        {
            if (!_account.IsCurrent)
                _changed();
        }

        public void Dispose()
        {
            _account.Auth.LoggedIn -= OnLoggedIn;
            _account.Auth.LoggedOut -= _changed;
        }
    }

    private IOpenAIAuthService Auth => auth;
}
