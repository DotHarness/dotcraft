using System.Diagnostics;
using System.Diagnostics.Metrics;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Core.Telemetry;

internal sealed class ModelCallTelemetry
{
    private static readonly Histogram<double> Duration = RuntimeTelemetry.Meter.CreateHistogram(
        "gen_ai.client.inference.duration", "s", advice: new InstrumentAdvice<double>
        {
            HistogramBucketBoundaries = [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92]
        });
    private static readonly InstrumentAdvice<long> TokenBuckets = new()
    {
        HistogramBucketBoundaries = [1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 262144, 1048576, 4194304, 16777216, 67108864]
    };
    private static readonly Histogram<long> OperationInputTokens = RuntimeTelemetry.Meter.CreateHistogram(
        "gen_ai.client.inference.operation.input_tokens", "{token}", null, null, TokenBuckets);
    private static readonly Histogram<long> OperationOutputTokens = RuntimeTelemetry.Meter.CreateHistogram(
        "gen_ai.client.inference.operation.output_tokens", "{token}", null, null, TokenBuckets);
    private static readonly Counter<long> InputTokens =
        RuntimeTelemetry.Meter.CreateCounter<long>("gen_ai.client.inference.usage.input_tokens", "{token}");
    private static readonly Counter<long> OutputTokens =
        RuntimeTelemetry.Meter.CreateCounter<long>("gen_ai.client.inference.usage.output_tokens", "{token}");
    private static readonly Counter<long> CacheReadTokens =
        RuntimeTelemetry.Meter.CreateCounter<long>("gen_ai.client.inference.usage.cache_read.input_tokens", "{token}");
    private static readonly Counter<long> CacheWriteTokens =
        RuntimeTelemetry.Meter.CreateCounter<long>("gen_ai.client.inference.usage.cache_write.input_tokens", "{token}");
    private static readonly Counter<long> ReasoningTokens =
        RuntimeTelemetry.Meter.CreateCounter<long>("gen_ai.client.inference.usage.reasoning.output_tokens", "{token}");
    private static readonly Counter<double> Cost =
        RuntimeTelemetry.Meter.CreateCounter<double>("dotcraft.cost.usage", "USD");
    private static readonly AsyncLocal<ActivityContext?> DetachedTurnParent = new();

    private readonly long _startedAt = Stopwatch.GetTimestamp();
    private readonly string _provider;
    private readonly string _model;
    private readonly ITelemetryEventSink? _eventSink;
    private readonly string _requestKind;
    private int? _httpStatus;
    private long? _inputTokens;
    private long? _outputTokens;
    private long _cachedInputTokens;
    private long _cacheWriteInputTokens;
    private long _reasoningOutputTokens;
    private decimal? _reportedCost;
    private bool _requiresReportedCost;
    private decimal _costMultiplier = 1m;
    private ChatFinishReason? _finishReason;
    private bool _hasProviderError;
    private bool _hasEffectiveOutput;

    internal static bool Enabled => RuntimeTelemetry.Activities.HasListeners() || Duration.Enabled || TokenMetricsEnabled || Cost.Enabled;

    private static bool TokenMetricsEnabled =>
        OperationInputTokens.Enabled || OperationOutputTokens.Enabled || InputTokens.Enabled || OutputTokens.Enabled
        || CacheReadTokens.Enabled || CacheWriteTokens.Enabled || ReasoningTokens.Enabled;

    internal static ActivityContext? TurnParent
    {
        get => RuntimeTelemetry.TurnActivityContext ?? DetachedTurnParent.Value;
        set => DetachedTurnParent.Value = value;
    }

    internal ModelCallTelemetry(
        EffectiveModelRuntime runtime,
        ChatOptions? options,
        ProviderRequestKind defaultKind,
        bool streaming,
        ITelemetryEventSink? eventSink = null,
        string? threadId = null,
        string? originChannel = null)
    {
        _provider = runtime.ProviderId;
        _model = string.IsNullOrWhiteSpace(options?.ModelId) ? runtime.Model : options.ModelId;
        _eventSink = eventSink;
        var identity = ProviderRequestContextScope.Current?.CurrentIdentity;
        var kind = defaultKind == ProviderRequestKind.Compaction ? defaultKind : identity?.RequestKind ?? defaultKind;
        _requestKind = kind switch
        {
            ProviderRequestKind.Compaction => "compaction",
            ProviderRequestKind.CacheWarm => "cache_warm",
            _ => "turn"
        };
        Span = RuntimeTelemetry.Activities.StartActivity($"chat {_model}", ActivityKind.Client, TurnParent ?? default);
        if (Span?.IsAllDataRequested != true && eventSink is null)
            return;

        var effort = runtime.ModelMetadata?.Reasoning is { SupportedEfforts.Count: 0 }
            ? null
            : ProviderReasoningOptions.Resolve(options);
        var ambient = RuntimeTelemetry.EventContext;
        if (threadId is not null && ambient?.ThreadId != threadId)
            ambient = null;
        var context = ambient ?? default;
        if (identity is not null && (threadId is null || identity.CurrentThreadId == threadId))
        {
            var isSubAgent = identity.ThreadSource == ThreadSourceKinds.SubAgent;
            context = new TelemetryEventContext(identity.CurrentThreadId,
                kind == ProviderRequestKind.Compaction ? ambient?.TurnId : identity.TurnId,
                isSubAgent ? "subagent" : "main", isSubAgent ? identity.ParentThreadId : null,
                identity.OriginChannel ?? ambient?.Channel, null, null, null);
        }
        else if (threadId is not null)
        {
            context = context with
            {
                ThreadId = threadId,
                AgentType = context.AgentType ?? "main",
                Channel = originChannel ?? context.Channel
            };
        }

        EventContext = context with
        {
            Provider = _provider,
            Model = _model,
            ReasoningEffort = effort is null or ProviderReasoningEffort.None ? null : effort.Value.ToToken()
        };

        if (Span is not { IsAllDataRequested: true } activity)
            return;

        activity.SetTag("gen_ai.conversation.id", EventContext.ThreadId);
        activity.SetTag("dotcraft.turn.id", EventContext.TurnId);
        activity.SetTag("dotcraft.agent.type", EventContext.AgentType);
        activity.SetTag("dotcraft.parent_thread.id", EventContext.ParentThreadId);
        activity.SetTag("dotcraft.channel", EventContext.Channel);
        activity.SetTag("dotcraft.reasoning.effort", EventContext.ReasoningEffort);
        activity.SetTag("dotcraft.request_kind", _requestKind);
        activity.SetTag("gen_ai.operation.name", "chat");
        activity.SetTag("gen_ai.provider.name", _provider);
        activity.SetTag("gen_ai.request.model", _model);
        activity.SetTag("gen_ai.request.stream", streaming);
        activity.SetTag("gen_ai.request.max_tokens", options?.MaxOutputTokens ?? runtime.MaxOutputTokens);
        activity.SetTag("gen_ai.request.temperature", options?.Temperature);
        activity.SetTag("gen_ai.request.top_p", options?.TopP);
        activity.SetTag("gen_ai.request.top_k", options?.TopK);
        activity.SetTag("gen_ai.request.frequency_penalty", options?.FrequencyPenalty);
        activity.SetTag("gen_ai.request.presence_penalty", options?.PresencePenalty);
        activity.SetTag("gen_ai.request.seed", options?.Seed);
        activity.SetTag("gen_ai.output.type", options?.ResponseFormat switch
        {
            ChatResponseFormatText => "text",
            ChatResponseFormatJson => "json",
            _ => null
        });
    }

    internal Activity? Span { get; }
    internal TelemetryEventContext EventContext { get; }
    internal string? ErrorType { get; set; }
    private string? ResponseModel { get; set; }
    private string? ResponseId { get; set; }
    private bool NeedsUsage => Span?.IsAllDataRequested == true || TokenMetricsEnabled || Cost.Enabled || _eventSink is not null;

    internal void ObserveFailure(Exception error)
    {
        ErrorType ??= error.GetType().FullName;
        if (_eventSink is null)
            return;
        try
        {
            for (var current = error; current is not null; current = current.InnerException)
            {
                if (current is ProviderFailureException { Failure.HttpStatus: { } status })
                {
                    _httpStatus ??= status;
                    return;
                }
            }
            if (DefaultProviderFailureClassifier.TryReadStatusCode(error) is { } code && (int)code >= 400)
                _httpStatus ??= (int)code;
        }
        catch (Exception)
        {
            // A provider exception can expose an unreadable status property.
        }
    }

    internal void Observe(ChatResponse response)
    {
        ObserveResponse(response.ModelId, response.ResponseId, response.FinishReason, response.AdditionalProperties);
        foreach (var message in response.Messages)
        {
            foreach (var content in message.Contents)
                ObserveContent(content);
        }
        if (NeedsUsage && response.Usage is { } usage)
            AddUsage(usage, TokenUsageExtractor.FromResponse(response));
    }

    internal void Observe(ProviderNativeCompactionReplacement replacement)
    {
        ObserveResponse(replacement.ResponseModel, replacement.ResponseId, null, null);
        if (NeedsUsage && replacement.Usage is { } usage)
            AddUsage(usage, TokenUsageExtractor.FromUsageDetails(usage));
    }

    internal void Observe(ChatResponseUpdate update)
    {
        ObserveResponse(update.ModelId, update.ResponseId, update.FinishReason, update.AdditionalProperties);
        var needsUsage = NeedsUsage;
        foreach (var content in update.Contents)
        {
            if (content is UsageContent usage)
            {
                if (needsUsage)
                    AddUsage(usage.Details, TokenUsageExtractor.FromUsageContent(usage));
            }
            else
            {
                ObserveContent(content);
            }
        }
    }

    private void ObserveContent(AIContent content)
    {
        if (content is ErrorContent)
            _hasProviderError = true;
        else if (!_hasEffectiveOutput)
            _hasEffectiveOutput = content switch
            {
                UsageContent => false,
                TextContent text => !string.IsNullOrEmpty(text.Text),
                TextReasoningContent reasoning => ReasoningContentHelper.TryGetText(reasoning, out _),
                ToolCallArgumentsDeltaContent delta => !string.IsNullOrEmpty(delta.ArgumentsDelta)
                    || !string.IsNullOrWhiteSpace(delta.ToolName)
                    || !string.IsNullOrWhiteSpace(delta.CallId),
                FunctionCallContent call => !call.InformationalOnly,
                _ => true
            };
    }

    private void ObserveResponse(string? model, string? id, ChatFinishReason? finishReason, AdditionalPropertiesDictionary? properties)
    {
        ResponseModel = model ?? ResponseModel;
        ResponseId = id ?? ResponseId;
        _finishReason = finishReason ?? _finishReason;
        _hasEffectiveOutput |= finishReason == ChatFinishReason.Length;
        if (Cost.Enabled || _eventSink is not null)
        {
            _requiresReportedCost |= ProviderReportedCost.IsRequired(properties);
            _reportedCost = ProviderReportedCost.TryGet(properties) ?? _reportedCost;
            _costMultiplier = ProviderCostMultiplier.TryGet(properties) ?? _costMultiplier;
        }
    }

    private void AddUsage(UsageDetails details, TokenUsageSnapshot usage)
    {
        if (details.InputTokenCount is not null || usage.InputTokens > 0)
            _inputTokens = _inputTokens.GetValueOrDefault() + usage.InputTokens;
        if (details.OutputTokenCount is not null || usage.OutputTokens > 0)
            _outputTokens = _outputTokens.GetValueOrDefault() + usage.OutputTokens;
        _cachedInputTokens += usage.CachedInputTokens;
        _cacheWriteInputTokens += usage.CacheWriteInputTokens;
        _reasoningOutputTokens += usage.ReasoningOutputTokens;
    }

    internal void Stop(AppConfig config)
    {
        var duration = Stopwatch.GetElapsedTime(_startedAt);
        if (_finishReason == ChatFinishReason.ContentFilter)
            ErrorType ??= "content_filter";
        else if (_hasProviderError && !_hasEffectiveOutput)
            ErrorType ??= "provider_error";
        var cost = _reportedCost;
        if ((Cost.Enabled || _eventSink is not null) && cost is null && !_requiresReportedCost
            && _inputTokens is { } billableInput && _outputTokens is { } billableOutput)
        {
            cost = ModelCostCalculator.Resolve(ModelCatalog.ResolvePricing(config, _model),
                new ProviderHttpUsage(billableInput, billableOutput, _cachedInputTokens, _cacheWriteInputTokens), _costMultiplier);
        }

        if (_eventSink is { } sink)
        {
            RuntimeTelemetry.WriteEvent(sink, EventContext, "dotcraft.api_request",
                new("request_kind", _requestKind),
                new("success", ErrorType is null),
                new("status_code", _httpStatus),
                new("duration_ms", duration.TotalMilliseconds),
                new("input_tokens", _inputTokens),
                new("output_tokens", _outputTokens),
                new("cached_input_tokens", _inputTokens is not null ? _cachedInputTokens : null),
                new("cache_write_input_tokens", _inputTokens is not null ? _cacheWriteInputTokens : null),
                new("reasoning_output_tokens", _outputTokens is not null ? _reasoningOutputTokens : null),
                new("cost_usd", cost is { } knownCost ? (double)knownCost : null),
                new("error", ErrorType));
        }

        if (Span is { } activity)
        {
            if (ErrorType is not null)
            {
                activity.SetStatus(ActivityStatusCode.Error);
                activity.SetTag("error.type", ErrorType);
            }

            if (activity.IsAllDataRequested)
            {
                activity.SetTag("gen_ai.response.id", ResponseId);
                activity.SetTag("gen_ai.response.model", ResponseModel);
                if (_finishReason is { } finishReason)
                    activity.SetTag("gen_ai.response.finish_reasons", new[] { finishReason.Value });
                activity.SetTag("gen_ai.usage.input_tokens", _inputTokens);
                activity.SetTag("gen_ai.usage.output_tokens", _outputTokens);
                if (_cachedInputTokens > 0)
                    activity.SetTag("gen_ai.usage.cache_read.input_tokens", _cachedInputTokens);
                if (_cacheWriteInputTokens > 0)
                    activity.SetTag("gen_ai.usage.cache_write.input_tokens", _cacheWriteInputTokens);
                if (_reasoningOutputTokens > 0)
                    activity.SetTag("gen_ai.usage.reasoning.output_tokens", _reasoningOutputTokens);
            }
            activity.Dispose();
        }

        if (Duration.Enabled || TokenMetricsEnabled)
        {
            TagList tags = new()
            {
                { "gen_ai.operation.name", "chat" },
                { "gen_ai.provider.name", _provider },
                { "gen_ai.request.model", _model }
            };
            if (ResponseModel is not null)
                tags.Add("gen_ai.response.model", ResponseModel);
            if (ErrorType is not null)
                tags.Add("error.type", ErrorType);
            Duration.Record(duration.TotalSeconds, tags);
            OperationInputTokens.Record(_inputTokens.GetValueOrDefault(), tags);
            OperationOutputTokens.Record(_outputTokens.GetValueOrDefault(), tags);
            AddTokens(ReasoningTokens, _reasoningOutputTokens, tags);
            tags.Add("gen_ai.token.modality", "unknown");
            AddTokens(InputTokens, _inputTokens.GetValueOrDefault(), tags);
            AddTokens(OutputTokens, _outputTokens.GetValueOrDefault(), tags);
            AddTokens(CacheReadTokens, _cachedInputTokens, tags);
            AddTokens(CacheWriteTokens, _cacheWriteInputTokens, tags);
        }

        if (Cost.Enabled && cost is { } known)
            Cost.Add((double)known, new("gen_ai.provider.name", _provider), new("gen_ai.request.model", _model));
    }

    private static void AddTokens(Counter<long> counter, long tokens, in TagList tags)
    {
        if (tokens > 0)
            counter.Add(tokens, tags);
    }
}
