using DotCraft.Agents;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using Contract = DotCraft.Protocol.AppServer;

#pragma warning disable MEAI001

namespace DotCraft.AppServer;

internal sealed class TranscriptionRequestHandler(
    IAppServerTransport transport,
    AppServerConnection connection,
    ChatClientRegistry? clients,
    Func<AppConfig> readConfig,
    ILogger<TranscriptionRequestHandler>? logger) : IAppServerDomainHandler
{
    private const int MaxRecordingBytes = 10_000_000;
    private const int MaxStreams = 2;
    private const int MinSampleRate = 8_000;
    private const int MaxSampleRate = 192_000;

    private readonly CancellationToken _connectionClosed = CloseToken(connection);
    private readonly Dictionary<string, TranscriptionStream> _streams = new(StringComparer.Ordinal);

    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Contract.AppServerRpc.TranscriptionCreate, HandleCreateAsync);
        table.Map(Contract.AppServerRpc.TranscriptionStreamStart, HandleStart);
        table.Map(Contract.AppServerRpc.TranscriptionStreamFinish, HandleFinishAsync);
        table.Map(Contract.AppServerRpc.TranscriptionStreamCancel, HandleCancel);
    }

    public void RegisterNotifications(AppServerNotificationTable table) =>
        table.Map(Contract.AppServerRpc.TranscriptionStreamAppend, frame =>
        {
            if (frame is not { StreamId: { } id, Data: { } data })
                return;
            TranscriptionStream? stream;
            lock (_streams)
                _streams.TryGetValue(id, out stream);
            stream?.Append(data);
        });

    private async Task<AppServerTypedResult<Contract.TranscriptionResult>> HandleCreateAsync(
        AppServerTypedRequest<Contract.TranscriptionCreateParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        if (p.MimeType is not ("audio/wav" or "audio/webm"))
            throw AppServerErrors.InvalidParams("'mimeType' must be 'audio/wav' or 'audio/webm'.");
        var recording = DecodeRecording(p.Data);
        using var client = CreateClient(p.ProviderId, p.AccountId);
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct, _connectionClosed);
        try
        {
            using var audio = new MemoryStream(recording, writable: false);
            var response = await client.GetTextAsync(audio, new SpeechToTextOptions
            {
                SpeechLanguage = p.Language.IsSet ? p.Language.Value : null,
                AdditionalProperties = new() { [ProviderSpeechToText.MediaTypeProperty] = p.MimeType }
            }, cancellation.Token);
            return Text(response.Text);
        }
        catch (Exception exception) when (!cancellation.IsCancellationRequested)
        {
            throw MapFailure(exception, p.ProviderId, streamId: null);
        }
    }

    private Task<AppServerTypedResult<Contract.TranscriptionStreamStartResult>> HandleStart(
        AppServerTypedRequest<Contract.TranscriptionStreamStartParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        if (p.SampleRate is < MinSampleRate or > MaxSampleRate)
            throw AppServerErrors.InvalidParams($"'sampleRate' must be between {MinSampleRate} and {MaxSampleRate}.");
        var client = CreateClient(p.ProviderId, p.AccountId);
        var id = Guid.NewGuid().ToString("N");
        lock (_streams)
        {
            if (_streams.Count >= MaxStreams)
            {
                client.Dispose();
                throw AppServerErrors.InvalidRequest($"A connection can hold at most {MaxStreams} transcription streams.");
            }

            _streams.Add(id, new TranscriptionStream(
                id,
                p.ProviderId,
                client,
                new SpeechToTextOptions
                {
                    SpeechSampleRate = p.SampleRate,
                    SpeechLanguage = p.Language.IsSet ? p.Language.Value : null
                },
                text => transport.NotifyContractAsync(
                    Contract.AppServerRpc.TranscriptionStreamUpdated,
                    new Contract.TranscriptionStreamUpdatedNotification { StreamId = id, Text = text },
                    _connectionClosed),
                () => transport.NotifyContractAsync(
                    Contract.AppServerRpc.TranscriptionStreamStopRequested,
                    new Contract.TranscriptionStreamStopRequestedNotification { StreamId = id },
                    _connectionClosed),
                _connectionClosed));
        }

        return Task.FromResult(AppServerTypedResult<Contract.TranscriptionStreamStartResult>.FromResult(new() { StreamId = id }));
    }

    private async Task<AppServerTypedResult<Contract.TranscriptionResult>> HandleFinishAsync(
        AppServerTypedRequest<Contract.TranscriptionStreamParams> request,
        CancellationToken ct)
    {
        TranscriptionStream? stream;
        lock (_streams)
            _streams.TryGetValue(request.Params.StreamId, out stream);
        if (stream is null)
            throw UnknownStream();

        try
        {
            return Text(await stream.FinishAsync(ct));
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw AppServerErrors.InvalidRequest("The transcription stream was cancelled.");
        }
        catch (Exception exception) when (exception is not AppServerException && !ct.IsCancellationRequested)
        {
            throw MapFailure(exception, stream.ProviderId, stream.Id);
        }
        finally
        {
            if (stream.Completion.IsCompleted)
                Remove(stream.Id);
        }
    }

    private Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleCancel(
        AppServerTypedRequest<Contract.TranscriptionStreamParams> request,
        CancellationToken ct)
    {
        if (!Remove(request.Params.StreamId))
            throw UnknownStream();
        return Task.FromResult(AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new()));
    }

    private ISpeechToTextClient CreateClient(string providerId, Protocol.Optional<string> accountId)
    {
        var config = readConfig();
        if (!config.Providers.TryGetValue(providerId, out var provider))
            throw AppServerErrors.InvalidParams("Unknown provider.");
        if (clients is null || config.ModelService is not null || !ModelProviderResolver.ResolveTranscriptionSupport(provider))
            throw NotSupported();
        var runtime = ModelProviderResolver.ResolveProvider(config, providerId);
        return clients.GetProviderService<IProviderSpeechToText>(runtime)?
                   .CreateSpeechToTextClient(runtime, accountId.IsSet ? accountId.Value : null)
               ?? throw NotSupported();
    }

    private bool Remove(string streamId)
    {
        TranscriptionStream? stream;
        lock (_streams)
        {
            if (!_streams.Remove(streamId, out stream))
                return false;
        }

        stream.Dispose();
        return true;
    }

    private AppServerException MapFailure(Exception exception, string providerId, string? streamId)
    {
        var (code, message) = (exception as SpeechToTextException)?.Failure switch
        {
            SpeechToTextFailure.AuthRequired => ("authRequired", "Sign in to the speech provider again."),
            SpeechToTextFailure.UsageLimit => ("usageLimit", "The speech provider's usage limit is reached."),
            SpeechToTextFailure.Network => ("networkError", "The speech provider could not be reached."),
            _ => ("transcriptionFailed", "The speech provider could not transcribe the audio.")
        };
        logger?.LogWarning(
            "Transcription failed with {ErrorCode} for provider {ProviderId}, stream {StreamId} ({ExceptionType})",
            code, providerId, streamId, (exception.InnerException ?? exception).GetType().Name);
        return AppServerErrors.Transcription(code, message);
    }

    private static byte[] DecodeRecording(string? data)
    {
        if (data?.Length > (MaxRecordingBytes + 2) / 3 * 4)
            throw AppServerErrors.InvalidParams($"A recording must not exceed {MaxRecordingBytes} bytes.");
        try
        {
            var recording = Convert.FromBase64String(data ?? string.Empty);
            if (recording.Length is > 0 and <= MaxRecordingBytes)
                return recording;
        }
        catch (FormatException)
        {
        }

        throw AppServerErrors.InvalidParams($"'data' must be a Base64 recording of at most {MaxRecordingBytes} bytes.");
    }

    private static AppServerTypedResult<Contract.TranscriptionResult> Text(string text) =>
        AppServerTypedResult<Contract.TranscriptionResult>.FromResult(new() { Text = text });

    private static AppServerException UnknownStream() =>
        AppServerErrors.InvalidParams("Unknown transcription stream.");

    private static AppServerException NotSupported() =>
        AppServerErrors.Transcription("notSupported", "This provider cannot transcribe speech.");

    private static CancellationToken CloseToken(AppServerConnection connection)
    {
        var closed = new CancellationTokenSource();
        _ = connection.Closed.ContinueWith(_ => closed.Cancel(), TaskScheduler.Default);
        return closed.Token;
    }
}
