using System.Buffers;
using System.IO.Pipelines;
using DotCraft.Agents;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.AppServer;

internal sealed class TranscriptionStream : IDisposable
{
    private static readonly TimeSpan MaxDuration = TimeSpan.FromMinutes(5);

    private readonly object _gate = new();
    private readonly Pipe _audio = new(new PipeOptions(pauseWriterThreshold: 0, useSynchronizationContext: false));
    private readonly CancellationTokenSource _cancellation;
    private readonly ISpeechToTextClient _client;
    private readonly int _sampleRate;
    private readonly Func<string, Task> _onText;
    private readonly Func<Task> _onStopRequested;
    private readonly List<string> _order = [];
    private readonly Dictionary<string, (string Text, bool Final)> _utterances = new(StringComparer.Ordinal);
    private long _remainingBytes;
    private bool _ended;
    private bool _malformed;

    public TranscriptionStream(
        string id,
        string providerId,
        ISpeechToTextClient client,
        int sampleRate,
        Func<string, Task> onText,
        Func<Task> onStopRequested,
        CancellationToken connectionClosed)
    {
        Id = id;
        ProviderId = providerId;
        _client = client;
        _sampleRate = sampleRate;
        _onText = onText;
        _onStopRequested = onStopRequested;
        _remainingBytes = (long)(MaxDuration.TotalSeconds * sampleRate) * sizeof(short);
        _cancellation = CancellationTokenSource.CreateLinkedTokenSource(connectionClosed);
        Completion = Task.Run(RunAsync);
    }

    public string Id { get; }

    public string ProviderId { get; }

    public Task<string> Completion { get; }

    public void Append(string data)
    {
        lock (_gate)
        {
            if (_ended)
                return;
            byte[] pcm;
            try
            {
                pcm = Convert.FromBase64String(data);
            }
            catch (FormatException)
            {
                pcm = [0];
            }

            if (pcm.Length % sizeof(short) != 0)
            {
                _malformed = true;
                EndAudio();
                _cancellation.Cancel();
                return;
            }

            var count = (int)Math.Min(pcm.Length, _remainingBytes);
            if (count == 0)
                return;
            _remainingBytes -= count;
            _audio.Writer.Write(pcm.AsSpan(0, count));
            _ = _audio.Writer.FlushAsync(CancellationToken.None);
        }
    }

    public async Task<string> FinishAsync(CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            EndAudio();
        }

        try
        {
            return await Completion.WaitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception) when (_malformed)
        {
            throw AppServerErrors.InvalidParams("The stream received audio that is not Base64 mono PCM16.");
        }
    }

    public void Cancel()
    {
        lock (_gate)
        {
            EndAudio();
            _cancellation.Cancel();
        }
    }

    public void Dispose()
    {
        Cancel();
        _ = Completion.ContinueWith(_ => _cancellation.Dispose(), TaskScheduler.Default);
    }

    private void EndAudio()
    {
        if (_ended)
            return;
        _ended = true;
        _audio.Writer.Complete();
    }

    private async Task<string> RunAsync()
    {
        try
        {
            using var client = _client;
            var options = new SpeechToTextOptions { SpeechSampleRate = _sampleRate };
            var live = string.Empty;
            await using var audio = _audio.Reader.AsStream();
            await foreach (var update in client.GetStreamingTextAsync(audio, options, _cancellation.Token).ConfigureAwait(false))
            {
                if (update.Kind == ProviderSpeechToText.StopRequested)
                {
                    await _onStopRequested().ConfigureAwait(false);
                }
                else if (TryStore(update) && Join(finalOnly: false) is var text && text != live)
                {
                    live = text;
                    await _onText(text).ConfigureAwait(false);
                }
            }

            return Join(finalOnly: true);
        }
        finally
        {
            lock (_gate)
                EndAudio();
        }
    }

    private bool TryStore(SpeechToTextResponseUpdate update)
    {
        var final = update.Kind == SpeechToTextResponseUpdateKind.TextUpdated;
        if (update.ResponseId is not { } id || !final && update.Kind != SpeechToTextResponseUpdateKind.TextUpdating)
            return false;
        if (!_utterances.TryGetValue(id, out var current))
            _order.Add(id);
        else if (current.Final && !final)
            return false;
        _utterances[id] = (update.Text, final);
        return true;
    }

    private string Join(bool finalOnly) => string.Join(' ', _order
        .Select(id => _utterances[id])
        .Where(utterance => utterance.Final || !finalOnly)
        .Select(static utterance => utterance.Text.Trim())
        .Where(static text => text.Length > 0));
}
