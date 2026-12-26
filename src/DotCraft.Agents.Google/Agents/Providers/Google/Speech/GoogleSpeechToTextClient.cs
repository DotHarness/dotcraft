using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal sealed class GoogleSpeechToTextClient(
    EffectiveModelRuntime runtime,
    HttpClient httpClient,
    bool ownsHttpClient,
    Func<Uri, string, CancellationToken, Task<WebSocket>> connect) : ISpeechToTextClient
{
    private const string RecordingUrl = "https://generativelanguage.googleapis.com/v1beta/interactions";
    private const string RecordingModel = "gemini-transcribe-1";

    private readonly ApiKeyGoogleInteractionsAuthStrategy _auth = new(runtime.ApiKey, isRemote: false);

    public async Task<SpeechToTextResponse> GetTextAsync(
        Stream audioSpeechStream,
        SpeechToTextOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        RequireApiKey();
        var mediaType = options?.AdditionalProperties?.GetValueOrDefault(ProviderSpeechToText.MediaTypeProperty) as string ?? "audio/wav";
        using var recording = new MemoryStream();
        await audioSpeechStream.CopyToAsync(recording, cancellationToken).ConfigureAwait(false);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(runtime.NetworkTimeoutSeconds));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, RecordingUrl);
            request.Content = JsonContent.Create(new
            {
                model = RecordingModel,
                store = false,
                input = new[] { new { type = "audio", data = recording.ToArray(), mime_type = mediaType } },
                generation_config = new { transcription_config = new { language_codes = Languages(options) } }
            });
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            request.Headers.TryAddWithoutValidation(IGoogleInteractionsAuthStrategy.ApiRevisionHeader, _auth.ApiRevision);
            await _auth.ApplyAsync(request, timeout.Token).ConfigureAwait(false);

            using var response = await httpClient.SendAsync(request, timeout.Token).ConfigureAwait(false);
            var body = await response.Content.ReadAsStringAsync(timeout.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                throw Failure(new GoogleInteractionsApiException("Transcription failed.", response.StatusCode, responseBody: body));
            return new SpeechToTextResponse(ReadText(body));
        }
        catch (Exception exception) when (
            exception is HttpRequestException or IOException
            || exception is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new SpeechToTextException(SpeechToTextFailure.Network, exception);
        }
    }

    public async IAsyncEnumerable<SpeechToTextResponseUpdate> GetStreamingTextAsync(
        Stream audioSpeechStream,
        SpeechToTextOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        RequireApiKey();
        var sampleRate = options?.SpeechSampleRate
            ?? throw new ArgumentException("Streaming transcription requires a sample rate.", nameof(options));
        await using var session = new GoogleTranscriptionSession(
            (uri, token) => connect(uri, runtime.ApiKey, token), Languages(options), audioSpeechStream, sampleRate, cancellationToken);
        await session.OpenAsync().ConfigureAwait(false);
        while (await session.ReadAsync().ConfigureAwait(false) is { } update)
            yield return update;
    }

    public object? GetService(Type serviceType, object? serviceKey = null) =>
        serviceKey is null && serviceType.IsInstanceOfType(this) ? this : null;

    public void Dispose()
    {
        if (ownsHttpClient)
            httpClient.Dispose();
    }

    // Without hints the models can drop a sentence after the speaker changes language, and they ignore some tags without a region.
    private static string[] Languages(SpeechToTextOptions? options) => options?.SpeechLanguage switch
    {
        null => [],
        "en" => ["en-US"],
        "zh-Hans" or "zh-Hans-CN" or "zh-CN" => ["cmn-Hans-CN", "en-US"],
        "ja" => ["ja-JP", "en-US"],
        "ko" => ["ko-KR", "en-US"],
        "es" => ["es-ES", "en-US"],
        "fr" => ["fr-FR", "en-US"],
        "de" => ["de-DE", "en-US"],
        var language => [language, "en-US"]
    };

    private void RequireApiKey()
    {
        if (string.IsNullOrWhiteSpace(runtime.ApiKey))
            throw new SpeechToTextException(SpeechToTextFailure.AuthRequired);
    }

    private static SpeechToTextException Failure(GoogleInteractionsApiException exception) =>
        new(GoogleInteractionsFailureClassifier.Instance.Classify(exception).Kind switch
        {
            ProviderFailureKind.Unauthorized => SpeechToTextFailure.AuthRequired,
            ProviderFailureKind.RateLimitExceeded or ProviderFailureKind.UsageLimitExceeded => SpeechToTextFailure.UsageLimit,
            _ => SpeechToTextFailure.Failed
        }, exception);

    private static string ReadText(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            if (document.RootElement.GetProperty("status").GetString() != "completed")
                throw new SpeechToTextException(SpeechToTextFailure.Failed);
            if (!document.RootElement.TryGetProperty("steps", out var steps))
                return string.Empty;
            return string.Concat(
                from step in steps.EnumerateArray()
                where step.GetProperty("type").GetString() == "model_output"
                from content in step.GetProperty("content").EnumerateArray()
                where content.GetProperty("type").GetString() == "text"
                select content.GetProperty("text").GetString()).Trim();
        }
        catch (Exception exception) when (exception is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            throw new SpeechToTextException(SpeechToTextFailure.Failed);
        }
    }
}
