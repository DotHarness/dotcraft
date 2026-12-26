using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using DotCraft.Plugins;

namespace DotCraft.Sessions;

/// <summary>
/// Shared JSON serialization options for Session Protocol types.
/// Handles polymorphic payload deserialization keyed on ItemType / SessionEventType.
/// </summary>
public static class SessionJsonOptions
{
    /// <summary>
    /// The canonical options used by Session Core for persisting Thread/Turn/Item data.
    /// Based on JsonSerializerOptions.Web (camelCase, case-insensitive) plus Session converters.
    /// </summary>
    public static readonly JsonSerializerOptions Default = BuildOptions();

    private static JsonSerializerOptions BuildOptions()
    {
        var opts = new JsonSerializerOptions(JsonSerializerOptions.Web)
        {
            TypeInfoResolver = new DefaultJsonTypeInfoResolver
            {
                Modifiers = { ConfigureLongText }
            }
        };
        opts.Converters.Add(new ModelReasoningEffortJsonConverter());
        opts.Converters.Add(new ReasoningOutputJsonConverter());
        opts.Converters.Add(new SessionItemConverter());
        opts.Converters.Add(new SessionEventConverter());
        return opts;
    }

    private static void ConfigureLongText(JsonTypeInfo info)
    {
        if (info.Type != typeof(PluginFunctionContentItem) && info.Type != typeof(ToolResultPayload)
            && info.Type != typeof(CommandExecutionPayload) && info.Type != typeof(ImageGenerationPayload)
            && info.Type != typeof(AgentMessagePayload) && info.Type != typeof(ReasoningContentPayload))
            return;

        foreach (var property in info.Properties)
        {
            if (property.Name is "text" or "dataBase64" or "aggregatedOutput" or "result")
                property.CustomConverter = SessionTextConverter.Instance;
        }
    }

    private sealed class SessionTextConverter : JsonConverter<string>
    {
        public static readonly SessionTextConverter Instance = new();

        public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
            reader.GetString();

        public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options)
        {
            // Bound temporary escape and UTF-8 buffers below the large object threshold even for fully escaped text.
            const int segmentLength = 2048;
            if (value.Length <= segmentLength)
            {
                writer.WriteStringValue(value);
                return;
            }

            var remaining = value.AsSpan();
            while (remaining.Length > segmentLength)
            {
                writer.WriteStringValueSegment(remaining[..segmentLength], isFinalSegment: false);
                remaining = remaining[segmentLength..];
            }
            writer.WriteStringValueSegment(remaining, isFinalSegment: true);
        }
    }
}

/// <summary>
/// Custom converter for SessionItem that deserializes Payload based on the ItemType field.
/// </summary>
internal sealed class SessionItemConverter : JsonConverter<SessionItem>
{
    private sealed class PersistedItem<TPayload>
    {
        public string? Id { get; init; }
        public string? TurnId { get; init; }
        [JsonConverter(typeof(StatusConverter))]
        public ItemStatus Status { get; init; }
        [JsonConverter(typeof(TimestampConverter))]
        public DateTimeOffset? CreatedAt { get; init; }
        [JsonConverter(typeof(TimestampConverter))]
        public DateTimeOffset? CompletedAt { get; init; }
        public string? InvocationOrigin { get; init; }
        public string? InvocationSourceId { get; init; }
        public bool? FreeformCall { get; init; }
        [JsonConverter(typeof(SessionPayloadConverterFactory))]
        public TPayload? Payload { get; init; }
        public bool ContentFromResult { get; init; }
    }

    public override SessionItem Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var type = SessionDiscriminator.Read<ItemType>(reader, nameof(SessionItem.Type));
        return type switch
        {
            ItemType.UserMessage => Read<UserMessagePayload>(ref reader, type, options),
            ItemType.AgentMessage => Read<AgentMessagePayload>(ref reader, type, options),
            ItemType.ReasoningContent => Read<ReasoningContentPayload>(ref reader, type, options),
            ItemType.CommandExecution => Read<CommandExecutionPayload>(ref reader, type, options),
            ItemType.ToolExecution => Read<ToolExecutionPayload>(ref reader, type, options),
            ItemType.ImageGeneration => Read<ImageGenerationPayload>(ref reader, type, options),
            ItemType.WebSearch => Read<WebSearchPayload>(ref reader, type, options),
            ItemType.ToolCall => Read<ToolCallPayload>(ref reader, type, options),
            ItemType.McpToolCall => Read<McpToolCallPayload>(ref reader, type, options),
            ItemType.DynamicToolCall => Read<DynamicToolCallPayload>(ref reader, type, options),
            ItemType.ToolResult => Read<ToolResultPayload>(ref reader, type, options),
            ItemType.ApprovalRequest => Read<ApprovalRequestPayload>(ref reader, type, options),
            ItemType.ApprovalResponse => Read<ApprovalResponsePayload>(ref reader, type, options),
            ItemType.UserInputRequest => Read<UserInputRequestPayload>(ref reader, type, options),
            ItemType.UserInputResponse => Read<UserInputResponsePayload>(ref reader, type, options),
            ItemType.Error => Read<ErrorPayload>(ref reader, type, options),
            ItemType.SystemNotice => Read<SystemNoticePayload>(ref reader, type, options),
            _ => throw new JsonException($"Unknown item type {type}.")
        };
    }

    private static SessionItem Read<TPayload>(ref Utf8JsonReader reader, ItemType type, JsonSerializerOptions options)
    {
        var stored = JsonSerializer.Deserialize<PersistedItem<TPayload>>(ref reader, options)!;
        object? payload = stored.Payload;
        if (stored.ContentFromResult && payload is ToolResultPayload { ContentItems: null } result)
            payload = result with { ContentItems = [new PluginFunctionContentItem { Text = result.Result }] };

        return new SessionItem
        {
            Id = stored.Id ?? string.Empty,
            TurnId = stored.TurnId ?? string.Empty,
            Type = type,
            Status = stored.Status,
            CreatedAt = stored.CreatedAt.GetValueOrDefault(),
            CompletedAt = stored.CompletedAt,
            InvocationOrigin = stored.InvocationOrigin,
            InvocationSourceId = stored.InvocationSourceId,
            FreeformCall = stored.FreeformCall == true,
            Payload = payload
        };
    }

    public override void Write(Utf8JsonWriter writer, SessionItem value, JsonSerializerOptions options)
    {
        var payload = value.Payload;
        var contentFromResult = false;
        if (value.Type == ItemType.ToolResult && payload is ToolResultPayload result
            && result.ContentItems is [{ Type: "text", Text: string text } content]
            && content is { DataBase64: null, Url: null, MediaType: null, ImageRef: null }
            && text == result.Result)
        {
            payload = result with { ContentItems = null };
            contentFromResult = true;
        }

        writer.WriteStartObject();
        writer.WriteString("id", value.Id);
        writer.WriteString("turnId", value.TurnId);
        writer.WriteString("type", Enum.GetName(value.Type));
        writer.WriteString("status", Enum.GetName(value.Status));
        writer.WriteString("createdAt", value.CreatedAt);
        if (value.CompletedAt.HasValue)
            writer.WriteString("completedAt", value.CompletedAt.Value);
        else
            writer.WriteNull("completedAt");
        if (value.InvocationOrigin is not null)
            writer.WriteString("invocationOrigin", value.InvocationOrigin);
        if (value.InvocationSourceId is not null)
            writer.WriteString("invocationSourceId", value.InvocationSourceId);
        if (value.FreeformCall)
            writer.WriteBoolean("freeformCall", true);

        writer.WritePropertyName("payload");
        if (payload is null)
            writer.WriteNullValue();
        else
            JsonSerializer.Serialize(writer, payload, payload.GetType(), options);
        if (contentFromResult)
            writer.WriteBoolean("contentFromResult", true);
        writer.WriteEndObject();
    }

    private sealed class StatusConverter : JsonConverter<ItemStatus>
    {
        public override ItemStatus Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) =>
            reader.ValueTextEquals(""u8) ? default : JsonSerializer.Deserialize<ItemStatus>(ref reader, options);

        public override void Write(Utf8JsonWriter writer, ItemStatus value, JsonSerializerOptions options) =>
            JsonSerializer.Serialize(writer, value, options);
    }

    private sealed class TimestampConverter : JsonConverter<DateTimeOffset?>
    {
        public override DateTimeOffset? Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) =>
            reader.TryGetDateTimeOffset(out var timestamp) ? timestamp : null;

        public override void Write(Utf8JsonWriter writer, DateTimeOffset? value, JsonSerializerOptions options) =>
            writer.WriteStringValue(value.GetValueOrDefault());
    }
}

internal sealed class SessionEventConverter : JsonConverter<SessionEvent>
{
    private sealed class PersistedEvent<TPayload>
    {
        public string? EventId { get; init; }
        public string? ThreadId { get; init; }
        public string? TurnId { get; init; }
        public string? ItemId { get; init; }
        public DateTimeOffset Timestamp { get; init; }
        [JsonConverter(typeof(SessionPayloadConverterFactory))]
        public TPayload? Payload { get; init; }
    }

    public override SessionEvent Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var type = SessionDiscriminator.Read<SessionEventType>(reader, nameof(SessionEvent.EventType));
        return type switch
        {
            SessionEventType.ThreadCreated => Read<SessionThread>(ref reader, type, options),
            SessionEventType.ThreadResumed => Read<ThreadResumedPayload>(ref reader, type, options),
            SessionEventType.ThreadStatusChanged => Read<ThreadStatusChangedPayload>(ref reader, type, options),
            SessionEventType.ThreadQueueUpdated => Read<ThreadQueueUpdatedPayload>(ref reader, type, options),
            SessionEventType.TurnStarted or SessionEventType.TurnCompleted => Read<SessionTurn>(ref reader, type, options),
            SessionEventType.TurnFailed => Read<TurnFailedPayload>(ref reader, type, options),
            SessionEventType.TurnCancelled => Read<TurnCancelledPayload>(ref reader, type, options),
            SessionEventType.ItemStarted or SessionEventType.ItemCompleted
                or SessionEventType.ApprovalRequested or SessionEventType.ApprovalResolved
                or SessionEventType.UserInputRequested or SessionEventType.UserInputResolved =>
                Read<SessionItem>(ref reader, type, options),
            SessionEventType.ItemDelta => Read<Delta>(ref reader, type, options),
            SessionEventType.SubAgentProgress => Read<SubAgentProgressPayload>(ref reader, type, options),
            SessionEventType.UsageDelta => Read<UsageDeltaPayload>(ref reader, type, options),
            SessionEventType.TurnDiffUpdated => Read<TurnDiffUpdatedPayload>(ref reader, type, options),
            SessionEventType.SystemEvent => Read<SystemEventPayload>(ref reader, type, options),
            _ => throw new JsonException($"Unknown event type {type}.")
        };
    }

    private static SessionEvent Read<TPayload>(ref Utf8JsonReader reader, SessionEventType type, JsonSerializerOptions options)
    {
        var stored = JsonSerializer.Deserialize<PersistedEvent<TPayload>>(ref reader, options)!;
        return new SessionEvent
        {
            EventId = stored.EventId ?? string.Empty,
            EventType = type,
            ThreadId = stored.ThreadId ?? string.Empty,
            TurnId = stored.TurnId,
            ItemId = stored.ItemId,
            Timestamp = stored.Timestamp,
            Payload = stored.Payload is Delta delta ? delta.Value : stored.Payload
        };
    }

    public override void Write(Utf8JsonWriter writer, SessionEvent value, JsonSerializerOptions options)
    {
        writer.WriteStartObject();
        writer.WriteString("eventId", value.EventId);
        writer.WriteString("eventType", Enum.GetName(value.EventType));
        writer.WriteString("threadId", value.ThreadId);
        writer.WriteString("turnId", value.TurnId);
        writer.WriteString("itemId", value.ItemId);
        writer.WriteString("timestamp", value.Timestamp);

        writer.WritePropertyName("payload");
        JsonSerializer.Serialize(writer, value.Payload, options);
        writer.WriteEndObject();
    }

    [JsonConverter(typeof(DeltaConverter))]
    private sealed record Delta(object? Value);

    private sealed class DeltaConverter : JsonConverter<Delta>
    {
        public override Delta Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
            new(SessionDiscriminator.Find(reader, nameof(AgentMessageDelta.DeltaKind)) switch
            {
                "reasoningContent" => JsonSerializer.Deserialize<ReasoningContentDelta>(ref reader, options),
                "commandExecution" => JsonSerializer.Deserialize<CommandExecutionOutputDelta>(ref reader, options),
                "commandExecutionTerminalInteraction" => JsonSerializer.Deserialize<CommandExecutionTerminalInteraction>(ref reader, options),
                "toolCallArguments" => JsonSerializer.Deserialize<ToolCallArgumentsDelta>(ref reader, options),
                "agentMessage" => JsonSerializer.Deserialize<AgentMessageDelta>(ref reader, options),
                null => JsonSerializer.Deserialize<ToolExecutionProgressPayload>(ref reader, options),
                var kind => throw new JsonException($"Unknown delta kind '{kind}'.")
            });

        public override void Write(Utf8JsonWriter writer, Delta value, JsonSerializerOptions options) =>
            JsonSerializer.Serialize(writer, value.Value, options);
    }
}

// Isolate the nested payload's serializer stack so a small envelope needs no extra stack array.
internal sealed class SessionPayloadConverterFactory : JsonConverterFactory
{
    public override bool CanConvert(Type typeToConvert) => true;

    public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>
        (JsonConverter)Activator.CreateInstance(typeof(PayloadConverter<>).MakeGenericType(typeToConvert))!;

    private sealed class PayloadConverter<T> : JsonConverter<T>
    {
        public override T? Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) =>
            JsonSerializer.Deserialize<T>(ref reader, options);

        public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) =>
            JsonSerializer.Serialize(writer, value, value!.GetType(), options);
    }
}

internal static class SessionDiscriminator
{
    public static T Read<T>(Utf8JsonReader reader, string name) where T : struct, Enum =>
        MoveToValue(ref reader, name) ? JsonSerializer.Deserialize<T>(ref reader) : default;

    public static string? Find(Utf8JsonReader reader, string name) =>
        MoveToValue(ref reader, name) ? reader.GetString() : null;

    // Probe a copy so the typed reader can consume the entire object even if the payload comes first.
    private static bool MoveToValue(ref Utf8JsonReader reader, string name)
    {
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            var matches = reader.HasValueSequence || reader.ValueIsEscaped
                ? string.Equals(reader.GetString(), name, StringComparison.OrdinalIgnoreCase)
                : System.Text.Ascii.EqualsIgnoreCase(reader.ValueSpan, name);
            if (matches)
                return reader.Read();
            reader.Skip();
        }
        return false;
    }
}
