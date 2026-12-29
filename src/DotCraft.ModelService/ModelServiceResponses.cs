using System.Security.Cryptography;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using Microsoft.Extensions.Caching.Memory;

namespace DotCraft.ModelService;

internal sealed class ModelServiceResponses : IDisposable
{
    // Keeping WebSocket state here prevents a worker from carrying it across credential changes.
    private readonly MemoryCache _turns = new(new MemoryCacheOptions { SizeLimit = 4096 });

    public static bool Supports(Uri target, bool subscription)
    {
        var endpoint = subscription ? ModelProviderDefaults.ChatGptBackendEndpoint : ModelProviderDefaults.DefaultOpenAIEndpoint;
        return target.AbsoluteUri == endpoint + "/responses";
    }

    public void Configure(HttpRequestMessage request, ModelServiceCaller caller, ModelServiceProvider provider,
        ProviderConversationIdentity? conversation)
    {
        var subscription = provider.Runtime.IsChatGptOAuth;
        var identity = JsonSerializer.SerializeToUtf8Bytes(new[]
        {
            caller.Id, provider.Description.Id, conversation?.CurrentThreadId, conversation?.RootThreadId,
            Header(OpenAIAuthConstants.ThreadIdHeader), Header(OpenAIAuthConstants.SessionIdHeader),
            Header(OpenAIAuthConstants.InstallationIdHeader), Header(OpenAIAuthConstants.AccountIdHeader),
            request.Headers.Authorization?.Parameter
        });
        var sessionKey = Convert.ToHexString(SHA256.HashData(identity));
        ProviderConversationState? state = null;
        if (subscription && conversation?.TurnId is { Length: > 0 } turnId)
        {
            state = _turns.GetOrCreate((sessionKey, turnId), entry =>
            {
                entry.SetSize(1).SetSlidingExpiration(TimeSpan.FromMinutes(30));
                return new ProviderConversationState(conversation);
            })!;
            if (Header(OpenAIAuthConstants.TurnStateHeader) is { } supplied)
                state.TryCaptureContinuationState(supplied);
            else if (state.ContinuationState is { } captured)
                request.Headers.TryAddWithoutValidation(OpenAIAuthConstants.TurnStateHeader, captured);
        }

        OpenAIResponsesWebSocketTransport.ConfigureRequest(request, sessionKey, subscription, state);

        string? Header(string name) => request.Headers.TryGetValues(name, out var values) ? values.FirstOrDefault() : null;
    }

    public void Dispose() => _turns.Dispose();
}
