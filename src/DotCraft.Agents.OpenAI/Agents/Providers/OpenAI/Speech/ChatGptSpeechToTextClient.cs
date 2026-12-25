using DotCraft.Auth.OpenAI;

namespace DotCraft.Agents;

internal sealed class ChatGptSpeechToTextClient(
    ChatGptSpeechAccount account,
    HttpClient httpClient,
    IChatGptResponsesWebSocketConnector connector,
    TimeSpan requestTimeout) : OpenAISpeechToTextClient(httpClient, requestTimeout)
{
    protected override string UploadUrl => OpenAIAuthConstants.ChatGptTranscribeUrl;

    protected override bool CanRefreshCredentials => true;

    protected override Task<List<KeyValuePair<string, string>>> CreateHeadersAsync(bool forceRefresh, CancellationToken cancellationToken) =>
        account.CreateHeadersAsync(forceRefresh, cancellationToken);

    protected override SpeechSocketSession CreateSession(Stream audio, int sampleRate, CancellationToken cancellationToken) =>
        new ChatGptDictationSession(account, connector, audio, sampleRate, cancellationToken);
}
