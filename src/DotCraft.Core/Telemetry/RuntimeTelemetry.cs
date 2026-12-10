using System.Diagnostics;
using System.Diagnostics.Metrics;
using DotCraft.Configuration;
using DotCraft.Sessions;

namespace DotCraft.Core.Telemetry;

internal static class RuntimeTelemetry
{
    public const string Name = "DotCraft";
    public static readonly ActivitySource Activities = new(Name);
    public static readonly Meter Meter = new(Name);

    private static readonly Counter<long> Threads = Meter.CreateCounter<long>("dotcraft.thread.count", "{thread}");
    private static readonly Counter<long> Turns = Meter.CreateCounter<long>("dotcraft.turn.count", "{turn}");
    private static readonly Histogram<double> TurnDuration = Meter.CreateHistogram("gen_ai.invoke_agent.duration", "s", null, null,
        new InstrumentAdvice<double>
        {
            HistogramBucketBoundaries = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200, 21600, 43200, 86400]
        });
    private static readonly AsyncLocal<TurnScope?> CurrentTurn = new();

    internal static ActivityContext? TurnActivityContext => CurrentTurn.Value?.Activity?.Context;

    internal static void ApplyCommon(Activity? activity) => CurrentTurn.Value?.ApplyCommon(activity);

    internal static void RecordThreadStarted(SessionThread thread)
    {
        if (Threads.Enabled)
            Threads.Add(1, new("dotcraft.agent.type", AgentType(thread)), new("dotcraft.channel", thread.OriginChannel));
    }

    internal static string AgentType(SessionThread thread) => thread.Source.SubAgent is null ? "main" : "subagent";

    private static string? AgentName(SessionThread thread) =>
        thread.Source.SubAgent?.AgentRole is { Length: > 0 } role && role != SubAgentRoleNames.Default ? role : null;

    internal static TurnScope BeginTurn(
        SessionThread thread,
        SessionTurn turn,
        ITelemetryEventSink? sink = null,
        ActivityContext parentContext = default) =>
        new(thread, turn, CurrentTurn.Value, sink, parentContext);

    internal static ITelemetryEventSink? EventSink => CurrentTurn.Value?.Sink is { IsEnabled: true } sink ? sink : null;

    internal static TelemetryEventContext? EventContext => CurrentTurn.Value?.Context;

    internal static int ToolCalls => CurrentTurn.Value?.ToolCalls ?? 0;

    internal static void CountToolCall() => CurrentTurn.Value?.CountToolCall();

    internal static void WriteEvent(string name, params KeyValuePair<string, object?>[] fields)
    {
        if (CurrentTurn.Value is { Sink: { IsEnabled: true } sink } turn)
            WriteEvent(sink, turn.Context, name, fields);
    }

    internal static void WriteEvent(ITelemetryEventSink sink, TelemetryEventContext context,
        string name, params KeyValuePair<string, object?>[] fields)
    {
        var attributes = new List<KeyValuePair<string, object?>>(fields.Length + 8);
        context.AddTo(attributes);
        foreach (var field in fields)
        {
            if (field.Value is not null)
                attributes.Add(field);
        }

        try
        {
            sink.Write(name, attributes);
        }
        catch (Exception)
        {
            // Observation failures do not enter the Turn's failure path.
        }
    }

    internal sealed class TurnScope : IDisposable
    {
        private readonly SessionThread _thread;
        private readonly SessionTurn _turn;
        private readonly TurnScope? _previous;
        private readonly string? _agentName;
        private string? _provider;
        private string? _model;
        private string? _reasoning;
        private int _toolCalls;

        internal TurnScope(
            SessionThread thread,
            SessionTurn turn,
            TurnScope? previous,
            ITelemetryEventSink? sink,
            ActivityContext parentContext = default)
        {
            Sink = sink;
            _thread = thread;
            _turn = turn;
            _previous = previous;
            _provider = thread.Configuration?.ProviderId;
            _model = thread.Configuration?.Model;
            _agentName = AgentName(thread);
            Activity = Activities.StartActivity(_agentName is null ? "invoke_agent" : $"invoke_agent {_agentName}",
                ActivityKind.Internal, parentContext, startTime: turn.StartedAt);
            CurrentTurn.Value = this;
            Activity?.SetTag("gen_ai.operation.name", "invoke_agent");
            Activity?.SetTag("gen_ai.agent.name", _agentName);
            if (thread.Source.SubAgent is null)
                Activity?.SetTag("gen_ai.agent.invocation.root", true);
            ApplyCommon(Activity);
        }

        internal Activity? Activity { get; }

        internal ITelemetryEventSink? Sink { get; }

        internal int ToolCalls => Volatile.Read(ref _toolCalls);

        internal void CountToolCall() => Interlocked.Increment(ref _toolCalls);

        internal TelemetryEventContext Context => TelemetryEventContext.FromThread(_thread, _turn.Id) with
        {
            Provider = _provider,
            Model = _model,
            ReasoningEffort = _reasoning
        };

        internal void SetModel(string? provider, string? model, string? reasoning)
        {
            _provider = provider ?? _provider;
            _model = model ?? _model;
            _reasoning = reasoning;
            ApplyCommon(Activity);
        }

        internal void ApplyCommon(Activity? activity)
        {
            if (activity is null || !activity.IsAllDataRequested)
                return;

            activity.SetTag("gen_ai.conversation.id", _thread.Id);
            activity.SetTag("dotcraft.turn.id", _turn.Id);
            activity.SetTag("dotcraft.agent.type", AgentType(_thread));
            activity.SetTag("dotcraft.parent_thread.id", _thread.Source.SubAgent?.ParentThreadId);
            activity.SetTag("dotcraft.channel", _thread.OriginChannel);
            activity.SetTag("gen_ai.provider.name", _provider);
            activity.SetTag("gen_ai.request.model", _model);
            activity.SetTag("dotcraft.reasoning.effort", _reasoning);
        }

        public void Dispose()
        {
            try
            {
                if (_turn.CompletedAt is not { } completed)
                    return;

                var status = _turn.Status.ToString().ToLowerInvariant();
                var errorType = _turn.Status == TurnStatus.Failed ? _turn.ProviderError ?? status : null;
                if (Turns.Enabled || TurnDuration.Enabled)
                {
                    var tags = new TagList
                    {
                        { "dotcraft.turn.status", status },
                        { "dotcraft.agent.type", AgentType(_thread) }
                    };
                    if (_model is not null)
                        tags.Add("gen_ai.request.model", _model);
                    Turns.Add(1, tags);
                    tags.Add("gen_ai.operation.name", "invoke_agent");
                    if (_agentName is not null)
                        tags.Add("gen_ai.agent.name", _agentName);
                    if (_thread.Source.SubAgent is null)
                        tags.Add("gen_ai.agent.invocation.root", true);
                    if (errorType is not null)
                        tags.Add("error.type", errorType);
                    TurnDuration.Record(Math.Max(0, (completed - _turn.StartedAt).TotalSeconds), tags);
                }

                if (Activity is not { } activity)
                    return;

                activity.SetEndTime(completed.UtcDateTime);
                activity.SetTag("dotcraft.turn.status", status);
                if (_turn.Status == TurnStatus.Failed)
                {
                    activity.SetStatus(ActivityStatusCode.Error);
                    activity.SetTag("error.type", errorType);
                }

                if (_turn.TokenUsage is { } usage)
                {
                    activity.SetTag("gen_ai.usage.input_tokens", usage.InputTokens);
                    activity.SetTag("gen_ai.usage.output_tokens", usage.OutputTokens);
                    activity.SetTag("gen_ai.usage.cache_read.input_tokens", usage.CachedInputTokens);
                    activity.SetTag("gen_ai.usage.cache_write.input_tokens", usage.CacheWriteInputTokens);
                    activity.SetTag("gen_ai.usage.reasoning.output_tokens", usage.ReasoningOutputTokens);
                    activity.SetTag("dotcraft.cost_usd", (double?)usage.CostUsd);
                }
            }
            finally
            {
                CurrentTurn.Value = _previous;
                Activity?.Dispose();
            }
        }
    }
}
