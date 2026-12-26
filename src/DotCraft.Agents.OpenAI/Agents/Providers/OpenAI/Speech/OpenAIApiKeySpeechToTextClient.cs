using DotCraft.Configuration;

namespace DotCraft.Agents;

internal sealed class OpenAIApiKeySpeechToTextClient(
    string apiKey,
    HttpClient httpClient,
    IChatGptResponsesWebSocketConnector connector,
    TimeSpan requestTimeout) : OpenAISpeechToTextClient(httpClient, requestTimeout)
{
    protected override string UploadUrl => ModelProviderDefaults.DefaultOpenAIEndpoint + "/audio/transcriptions";

    protected override string UploadModel => "gpt-transcribe";

    protected override Task<List<KeyValuePair<string, string>>> CreateHeadersAsync(bool forceRefresh, CancellationToken cancellationToken) =>
        Task.FromResult(CreateHeaders());

    protected override SpeechSocketSession CreateSession(Stream audio, int sampleRate, CancellationToken cancellationToken) =>
        new OpenAITranscriptionSession(CreateHeaders(), connector, audio, sampleRate, cancellationToken);

    private List<KeyValuePair<string, string>> CreateHeaders() => string.IsNullOrWhiteSpace(apiKey)
        ? throw new SpeechToTextException(SpeechToTextFailure.AuthRequired)
        :
        [
            new("Authorization", $"Bearer {apiKey}"),
            new("User-Agent", DotCraftUserAgentPipelinePolicy.UserAgentValue)
        ];
}
