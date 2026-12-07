using System.Diagnostics;
using System.Runtime.CompilerServices;
using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class ModelCallTelemetryChatClient(
    IChatClient innerClient,
    AppConfig config,
    EffectiveModelRuntime runtime,
    ProviderRequestKind defaultKind,
    ModelRequestEvents? events = null,
    string? threadId = null,
    string? originChannel = null) : DelegatingChatClient(innerClient)
{
    public override Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var sink = events?.EnabledSink;
        return sink is not null || ModelCallTelemetry.Enabled
            ? ObserveResponseAsync(messages, options, sink, cancellationToken)
            : base.GetResponseAsync(messages, options, cancellationToken);
    }

    private async Task<ChatResponse> ObserveResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options,
        ITelemetryEventSink? sink,
        CancellationToken cancellationToken)
    {
        if (sink is not null && messages is not IReadOnlyList<ChatMessage>)
            messages = [.. messages];
        var call = BeginCall(messages, options, streaming: false, sink);
        try
        {
            var response = await base.GetResponseAsync(messages, options, cancellationToken).ConfigureAwait(false);
            call.Observe(response);
            return response;
        }
        catch (Exception error)
        {
            call.ObserveFailure(error);
            throw;
        }
        finally
        {
            call.Stop(config);
        }
    }

    public override IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var sink = events?.EnabledSink;
        return sink is not null || ModelCallTelemetry.Enabled
            ? ObserveStreamAsync(messages, options, sink, cancellationToken)
            : base.GetStreamingResponseAsync(messages, options, cancellationToken);
    }

    private async IAsyncEnumerable<ChatResponseUpdate> ObserveStreamAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options,
        ITelemetryEventSink? sink,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        if (sink is not null && messages is not IReadOnlyList<ChatMessage>)
            messages = [.. messages];
        var call = BeginCall(messages, options, streaming: true, sink);
        IAsyncEnumerator<ChatResponseUpdate>? stream = null;
        var completed = false;
        try
        {
            try
            {
                stream = base.GetStreamingResponseAsync(messages, options, cancellationToken)
                    .GetAsyncEnumerator(cancellationToken);
            }
            catch (Exception error)
            {
                call.ObserveFailure(error);
                throw;
            }

            while (true)
            {
                if (call.Span is { } span)
                    Activity.Current = span;
                ChatResponseUpdate update;
                try
                {
                    if (!await stream.MoveNextAsync().ConfigureAwait(false))
                    {
                        completed = true;
                        yield break;
                    }
                    update = stream.Current;
                }
                catch (Exception error)
                {
                    call.ObserveFailure(error);
                    throw;
                }

                call.Observe(update);
                yield return update;
            }
        }
        finally
        {
            if (call.Span is { } span)
                Activity.Current = span;
            try
            {
                if (stream is not null)
                    await stream.DisposeAsync().ConfigureAwait(false);
            }
            catch (Exception error)
            {
                call.ObserveFailure(error);
                throw;
            }
            finally
            {
                if (!completed)
                    call.ErrorType ??= "stream_interrupted";
                call.Stop(config);
            }
        }
    }

    private ModelCallTelemetry BeginCall(
        IEnumerable<ChatMessage> messages, ChatOptions? options, bool streaming, ITelemetryEventSink? sink)
    {
        var call = new ModelCallTelemetry(runtime, options, defaultKind, streaming, sink, threadId, originChannel);
        if (sink is not null)
            events!.ObservePrompt(sink, call.EventContext, messages, options);
        return call;
    }
}
