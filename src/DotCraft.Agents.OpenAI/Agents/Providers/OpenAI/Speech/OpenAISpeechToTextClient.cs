using System.Net;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

internal abstract class OpenAISpeechToTextClient(HttpClient httpClient, TimeSpan requestTimeout) : ISpeechToTextClient
{
    protected abstract string UploadUrl { get; }

    protected virtual string? UploadModel => null;

    protected virtual bool CanRefreshCredentials => false;

    protected abstract Task<List<KeyValuePair<string, string>>> CreateHeadersAsync(bool forceRefresh, CancellationToken cancellationToken);

    protected abstract SpeechSocketSession CreateSession(Stream audio, int sampleRate, CancellationToken cancellationToken);

    public async Task<SpeechToTextResponse> GetTextAsync(
        Stream audioSpeechStream,
        SpeechToTextOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var mediaType = options?.AdditionalProperties?.GetValueOrDefault(ProviderSpeechToText.MediaTypeProperty) as string ?? "audio/wav";
        using var recording = new MemoryStream();
        await audioSpeechStream.CopyToAsync(recording, cancellationToken).ConfigureAwait(false);
        var audio = recording.GetBuffer().AsMemory(0, (int)recording.Length);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(requestTimeout);
        try
        {
            var response = await UploadAsync(audio, mediaType, forceRefresh: false, timeout.Token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized && CanRefreshCredentials)
            {
                response.Dispose();
                response = await UploadAsync(audio, mediaType, forceRefresh: true, timeout.Token).ConfigureAwait(false);
            }

            using (response)
            {
                if (!response.IsSuccessStatusCode)
                    throw new SpeechToTextException(response.StatusCode switch
                    {
                        HttpStatusCode.Unauthorized => SpeechToTextFailure.AuthRequired,
                        HttpStatusCode.TooManyRequests => SpeechToTextFailure.UsageLimit,
                        _ => SpeechToTextFailure.Failed
                    });
                var body = await response.Content.ReadAsByteArrayAsync(timeout.Token).ConfigureAwait(false);
                return new SpeechToTextResponse(ReadText(body));
            }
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
        var sampleRate = options?.SpeechSampleRate
            ?? throw new ArgumentException("Streaming transcription requires a sample rate.", nameof(options));
        await using var session = CreateSession(audioSpeechStream, sampleRate, cancellationToken);
        await session.OpenAsync().ConfigureAwait(false);
        while (await session.ReadAsync().ConfigureAwait(false) is { } update)
            yield return update;
    }

    public object? GetService(Type serviceType, object? serviceKey = null) =>
        serviceKey is null && serviceType.IsInstanceOfType(this) ? this : null;

    public void Dispose()
    {
    }

    private async Task<HttpResponseMessage> UploadAsync(
        ReadOnlyMemory<byte> audio,
        string mediaType,
        bool forceRefresh,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, UploadUrl);
        foreach (var (name, value) in await CreateHeadersAsync(forceRefresh, cancellationToken).ConfigureAwait(false))
            request.Headers.TryAddWithoutValidation(name, value);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        var file = new ReadOnlyMemoryContent(audio);
        file.Headers.ContentType = new MediaTypeHeaderValue(mediaType);
        var form = new MultipartFormDataContent { { file, "file", mediaType == "audio/webm" ? "dotcraft.webm" : "dotcraft.wav" } };
        if (UploadModel is { } model)
            form.Add(new StringContent(model), "model");
        request.Content = form;
        return await httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
    }

    private static string ReadText(byte[] body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            if (document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty("text", out var text)
                && text.ValueKind == JsonValueKind.String)
                return text.GetString()!.Trim();
        }
        catch (JsonException)
        {
        }

        throw new SpeechToTextException(SpeechToTextFailure.Failed);
    }
}
