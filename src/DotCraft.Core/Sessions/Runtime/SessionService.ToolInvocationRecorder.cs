using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Mcp;
using DotCraft.Plugins;
using DotCraft.Tools;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    /// <inheritdoc />
    public async ValueTask RecordStartedAsync(
        ToolInvocationContext context,
        ToolRegistration registration,
        JsonObject arguments,
        CancellationToken cancellationToken = default)
    {
        traceCollector?.NoteToolCallSource(
            context.CallId,
            ToolUsageSource.FromProvenance(registration.Definition.Provenance));

        if (!TryResolveInvocationTurn(context, out var runtime, out var turnRuntime, out var turn))
            return;

        SessionItem item;
        SessionItem? commandExecutionItem = null;
        bool emitStarted;
        var channel = turnRuntime.EventChannel ?? runtime.Broker.CreateTurnChannel(turn.Id, runtimeGeneration: runtime.Generation);
        var memory = ResolveMemoryPresentation(
            registration.Definition,
            arguments,
            context.WorkspacePath,
            turnRuntime.Context?.Configuration);
        var skill = memory is null
            ? ResolveSkillPresentation(
                registration.Definition,
                arguments,
                context.WorkspacePath,
                runtime.SkillCatalogLoader ?? agentFactory.RuntimeContext.SkillsLoader)
            : null;
        lock (turn.ItemsLock)
        {
            // Ahead of this invocation, so a pending notice never splits a call from its result.
            RecordQueuedSystemNotices(context, turnRuntime, turn, channel);
            var existing = turn.Items.LastOrDefault(candidate => HasCallId(candidate, context.CallId));
            // Only this projection carries options derived from arguments, so a call already projected while streaming is announced again.
            emitStarted = existing is null
                || !HasTrustedProjection(existing)
                || memory is not null
                || skill is not null
                || ResolveTaskPresentationKind(registration.Definition.Presentation, arguments) is not null;
            item = existing ?? new SessionItem
            {
                Id = SessionIdGenerator.NewItemId(
                    turnRuntime.NextToolItemSequence?.Invoke() ?? turn.Items.Count + 1),
                TurnId = turn.Id,
                CreatedAt = DateTimeOffset.UtcNow
            };
            ApplyStartedProjection(
                item,
                registration,
                turnRuntime.ToolSnapshot?.ProviderFlatNames.GetValueOrDefault(registration.Definition.Name)
                    ?? throw new InvalidOperationException(
                        $"Missing flat provider alias for tool '{registration.Definition.Name}'."),
                context.SnapshotRevision,
                context.CallId,
                arguments,
                memory,
                skill);
            item.InvocationOrigin = context.Origin?.Kind;
            item.InvocationSourceId = context.Origin?.SourceItemId;
            if (existing is null)
                turn.Items.Add(item);
            turnRuntime.ToolInvocationItems[context.CallId] = item;
            commandExecutionItem = RegisterCommandExecutionForInvocation(
                context,
                registration,
                arguments,
                turn,
                turnRuntime);
        }

        if (emitStarted)
            channel.EmitItemStarted(item);
        if (commandExecutionItem is not null)
            channel.EmitItemStarted(commandExecutionItem);
        await PersistTurnItemsAsync(runtime.Thread, turn, materialize: false, cancellationToken).ConfigureAwait(false);
    }

    internal static SessionItem? RegisterCommandExecutionForInvocation(
        ToolInvocationContext context,
        ToolRegistration registration,
        JsonObject arguments,
        SessionTurn turn,
        TurnExecutionState turnRuntime)
    {
        var definition = registration.Definition;
        if (!IsTrustedShellExec(definition)
            || CommandExecutionRuntimeScope.Current is not { } commandRuntime)
        {
            return null;
        }

        var command = arguments["command"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(command))
            return null;

        var baseDirectory = turnRuntime.ToolLocation?.Directory ?? context.WorkspacePath;
        if (string.IsNullOrWhiteSpace(baseDirectory))
            return null;

        var workingDirectory = ToolLocation.ResolveWorkingDirectory(arguments["workingDir"]?.GetValue<string>(), baseDirectory);
        var source = "host";
        var shellRegistration = new PendingShellExecutionRegistration
        {
            CallId = context.CallId,
            Command = command,
            WorkingDirectory = workingDirectory,
            Source = source
        };
        if (!commandRuntime.TryRegisterPendingShellExecution(shellRegistration))
            return null;

        if (!commandRuntime.SupportsCommandExecutionStreaming)
            return null;

        var commandItem = new SessionItem
        {
            Id = SessionIdGenerator.NewItemId(
                turnRuntime.NextToolItemSequence?.Invoke() ?? turn.Items.Count + 1),
            TurnId = turn.Id,
            Type = ItemType.CommandExecution,
            Status = ItemStatus.Started,
            CreatedAt = DateTimeOffset.UtcNow,
            InvocationOrigin = context.Origin?.Kind,
            InvocationSourceId = context.Origin?.SourceItemId,
            Payload = new CommandExecutionPayload
            {
                CallId = context.CallId,
                Command = command,
                WorkingDirectory = workingDirectory,
                Source = source,
                Status = "inProgress",
                AggregatedOutput = string.Empty
            }
        };
        if (!commandRuntime.TryRegisterPending(new PendingCommandExecutionRegistration
            {
                CallId = context.CallId,
                Command = command,
                WorkingDirectory = workingDirectory,
                Source = source,
                Item = commandItem
            }))
        {
            return null;
        }

        turn.Items.Add(commandItem);
        return commandItem;
    }

    private static bool IsTrustedShellExec(ToolDefinition definition) =>
        definition.Id.Kind == ToolSourceKind.CoreNative
        && string.Equals(definition.Id.SourceToolId.Value, "Exec", StringComparison.Ordinal)
        && definition.Id.SourceId == "core-native";

    /// <inheritdoc />
    public async ValueTask RecordTerminalAsync(
        ToolInvocationContext context,
        ToolRegistration registration,
        ToolExecutionResult result,
        TimeSpan duration,
        CancellationToken cancellationToken = default)
    {
        if (!TryResolveInvocationTurn(context, out var runtime, out var turnRuntime, out var turn)
            || !turnRuntime.ToolInvocationItems.TryGetValue(context.CallId, out var startedItem)
            || !turnRuntime.TerminalToolInvocations.TryAdd(context.CallId, 0))
            return;

        var completedAt = DateTimeOffset.UtcNow;
        var durationMs = Math.Max(0L, (long)duration.TotalMilliseconds);
        var channel = turnRuntime.EventChannel ?? runtime.Broker.CreateTurnChannel(turn.Id, runtimeGeneration: runtime.Generation);
        if (!result.Success && IsTrustedShellExec(registration.Definition))
        {
            CommandExecutionTracker.CompletePendingFailureByCallId(
                context.CallId,
                result.Content ?? result.Error?.Message ?? "Command execution failed.");
        }
        lock (turn.ItemsLock)
        {
            switch (registration.ProjectionShape)
            {
            case ToolProjectionShape.McpLifecycle:
                if (startedItem.Payload is not McpToolCallPayload mcpStarted)
                    return;
                startedItem.Status = ItemStatus.Completed;
                startedItem.CompletedAt = completedAt;
                startedItem.Payload = CompleteMcpPayload(
                    mcpStarted,
                    result,
                    durationMs);
                channel.EmitItemCompleted(startedItem);
                break;
            case ToolProjectionShape.DynamicLifecycle:
                if (startedItem.Payload is not DynamicToolCallPayload dynamicStarted)
                    return;
                startedItem.Status = ItemStatus.Completed;
                startedItem.CompletedAt = completedAt;
                startedItem.Payload = CompleteDynamicPayload(
                    dynamicStarted,
                    result,
                    durationMs);
                channel.EmitItemCompleted(startedItem);
                break;
            case ToolProjectionShape.ImageGeneration:
                if (startedItem.Payload is not ImageGenerationPayload imageStarted)
                    return;
                startedItem.Status = ItemStatus.Completed;
                startedItem.CompletedAt = completedAt;
                startedItem.Payload = ImageGenerationProjection.Completed(imageStarted, result);
                channel.EmitItemCompleted(startedItem);
                break;
            case ToolProjectionShape.WebSearch:
                if (startedItem.Payload is not WebSearchPayload webSearchStarted)
                    return;
                startedItem.Status = ItemStatus.Completed;
                startedItem.CompletedAt = completedAt;
                startedItem.Payload = WebSearchProjection.Completed(webSearchStarted, result);
                channel.EmitItemCompleted(startedItem);
                break;
            case ToolProjectionShape.StandardPair:
                startedItem.Status = ItemStatus.Completed;
                startedItem.CompletedAt ??= completedAt;
                channel.EmitItemCompleted(startedItem);
                var resultItem = new SessionItem
                {
                    Id = SessionIdGenerator.NewItemId(
                        turnRuntime.NextToolItemSequence?.Invoke() ?? turn.Items.Count + 1),
                    TurnId = turn.Id,
                    Type = ItemType.ToolResult,
                    Status = ItemStatus.Completed,
                    CreatedAt = completedAt,
                    CompletedAt = completedAt,
                    InvocationOrigin = context.Origin?.Kind,
                    InvocationSourceId = context.Origin?.SourceItemId,
                    Payload = new ToolResultPayload
                    {
                        CallId = context.CallId,
                        Namespace = registration.Definition.Name.Namespace,
                        ToolName = registration.Definition.Name.Name,
                        ProviderFlatName = turnRuntime.ToolSnapshot?.ProviderFlatNames
                            .GetValueOrDefault(registration.Definition.Name)
                            ?? throw new InvalidOperationException(
                                $"Missing flat provider alias for tool '{registration.Definition.Name}'."),
                        ToolDefinitionId = registration.Definition.Id.ToString(),
                        RuntimeBindingId = registration.Binding.Id.Value,
                        BindingRevision = registration.Binding.Revision,
                        SnapshotRevision = context.SnapshotRevision,
                        Source = ToSessionProvenance(registration.Definition),
                        Presentation = startedItem.Payload is ToolCallPayload started
                            ? started.Presentation
                            : ToSessionPresentation(registration.Definition.Presentation),
                        DurationMs = durationMs,
                        Result = result.Content ?? result.Error?.Message ?? string.Empty,
                        ContentItems = ToModelContentItems(result.ContentItems, result.Content),
                        StructuredContent = ToJsonNode(result.StructuredContent),
                        Meta = ToJsonNode(result.Meta),
                        ErrorCode = result.Error?.Code,
                        ErrorMessage = result.Error?.Message,
                        Success = result.Success
                    }
                };
                turn.Items.Add(resultItem);
                channel.EmitItemStarted(resultItem);
                channel.EmitItemCompleted(resultItem);
                RecordTurnDiff(context, result, turnRuntime, channel);
                break;
            default:
                throw new InvalidOperationException($"Unknown tool projection shape '{registration.ProjectionShape}'.");
            }

            RecordQueuedSystemNotices(context, turnRuntime, turn, channel);
        }

        await PersistTurnItemsAsync(runtime.Thread, turn, materialize: false, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Records the system notices raised during this invocation, so a route the model changed divides
    /// the Turn where it changed instead of trailing the whole Turn.
    /// </summary>
    private void RecordQueuedSystemNotices(
        ToolInvocationContext context,
        TurnExecutionState turnRuntime,
        SessionTurn turn,
        SessionEventChannel channel)
    {
        var notices = DrainSystemNoticesIntoTurn(
            context.ThreadId,
            turn,
            turnRuntime.NextToolItemSequence
                ?? (() => SessionIdGenerator.LastItemSequence(turn.Items) + 1));
        foreach (var notice in notices)
        {
            channel.EmitItemStarted(notice);
            channel.EmitItemCompleted(notice);
        }
    }

    private static bool HasTrustedProjection(SessionItem item) => item.Payload switch
    {
        ToolCallPayload payload => !string.IsNullOrWhiteSpace(payload.ToolDefinitionId),
        McpToolCallPayload payload => !string.IsNullOrWhiteSpace(payload.ToolDefinitionId),
        DynamicToolCallPayload payload => !string.IsNullOrWhiteSpace(payload.ToolDefinitionId),
        ImageGenerationPayload => true,
        WebSearchPayload => true,
        _ => false
    };

    private void ApplyStartedProjection(
        SessionItem item,
        ToolRegistration registration,
        string providerFlatName,
        long snapshotRevision,
        string callId,
        JsonObject? arguments,
        MemoryPresentationMark? memory = null,
        SkillPresentationMark? skill = null)
    {
        item.Status = ItemStatus.Started;
        item.CompletedAt = null;
        var presentation = ToSessionPresentation(registration.Definition.Presentation, memory, skill, arguments);
        switch (registration.ProjectionShape)
        {
            case ToolProjectionShape.McpLifecycle:
                item.Type = ItemType.McpToolCall;
                item.Payload = new McpToolCallPayload
                {
                    Namespace = registration.Definition.Name.Namespace,
                    ToolName = registration.Definition.Name.Name,
                    ProviderFlatName = providerFlatName,
                    ToolDefinitionId = registration.Definition.Id.ToString(),
                    RuntimeBindingId = registration.Binding.Id.Value,
                    BindingRevision = registration.Binding.Revision,
                    SnapshotRevision = snapshotRevision,
                    McpGeneration = McpToolRouting.Generation(registration),
                    Source = ToSessionProvenance(registration.Definition),
                    Presentation = presentation,
                    McpAppResourceUri = GetMcpAppResourceUri(registration.Definition),
                    Server = McpToolRouting.ServerName(registration),
                    Origin = registration.Definition.Provenance.Origin ?? "workspace",
                    SourceToolId = registration.Definition.Id.SourceToolId.Value,
                    CallId = callId,
                    Arguments = arguments?.DeepClone().AsObject(),
                    Status = "inProgress"
                };
                break;
            case ToolProjectionShape.DynamicLifecycle:
                item.Type = ItemType.DynamicToolCall;
                item.Payload = new DynamicToolCallPayload
                {
                    Namespace = registration.Definition.Name.Namespace,
                    ToolName = registration.Definition.Name.Name,
                    ProviderFlatName = providerFlatName,
                    ToolDefinitionId = registration.Definition.Id.ToString(),
                    RuntimeBindingId = registration.Binding.Id.Value,
                    BindingRevision = registration.Binding.Revision,
                    SnapshotRevision = snapshotRevision,
                    Source = ToSessionProvenance(registration.Definition),
                    Presentation = presentation,
                    CallId = callId,
                    Arguments = arguments?.DeepClone().AsObject(),
                    Status = "inProgress"
                };
                break;
            case ToolProjectionShape.ImageGeneration:
                item.Type = ItemType.ImageGeneration;
                item.Payload = ImageGenerationProjection.Started(callId, arguments);
                break;
            case ToolProjectionShape.WebSearch:
                item.Type = ItemType.WebSearch;
                item.Payload = WebSearchProjection.Started(callId, arguments);
                break;
            case ToolProjectionShape.StandardPair:
                item.Type = ItemType.ToolCall;
                item.FreeformCall = registration.Definition.FreeformInput is not null;
                item.Payload = new ToolCallPayload
                {
                    Namespace = registration.Definition.Name.Namespace,
                    ToolName = registration.Definition.Name.Name,
                    ProviderFlatName = providerFlatName,
                    ToolDefinitionId = registration.Definition.Id.ToString(),
                    RuntimeBindingId = registration.Binding.Id.Value,
                    BindingRevision = registration.Binding.Revision,
                    SnapshotRevision = snapshotRevision,
                    Source = ToSessionProvenance(registration.Definition),
                    Presentation = presentation,
                    Arguments = arguments?.DeepClone().AsObject(),
                    CallId = callId
                };
                break;
            default:
                throw new InvalidOperationException($"Unknown tool projection shape '{registration.ProjectionShape}'.");
        }
    }

    private bool TryResolveInvocationTurn(
        ToolInvocationContext context,
        out ThreadRuntime runtime,
        out TurnExecutionState turnRuntime,
        out SessionTurn turn)
    {
        turn = null!;
        turnRuntime = null!;
        if (!_runtimeRegistry.TryGetRuntime(context.ThreadId, out runtime!))
            return false;

        var turnId = context.TurnId;
        if (string.IsNullOrWhiteSpace(turnId))
            return false;
        turn = runtime.Thread.Turns.LastOrDefault(candidate => string.Equals(candidate.Id, turnId, StringComparison.Ordinal))!;
        return turn != null && runtime.TryGetTurn(turnId, out turnRuntime!);
    }

    private static bool HasCallId(SessionItem item, string callId) => item.Payload switch
    {
        ToolCallPayload payload => string.Equals(payload.CallId, callId, StringComparison.Ordinal),
        McpToolCallPayload payload => string.Equals(payload.CallId, callId, StringComparison.Ordinal),
        DynamicToolCallPayload payload => string.Equals(payload.CallId, callId, StringComparison.Ordinal),
        ImageGenerationPayload payload => string.Equals(payload.CallId, callId, StringComparison.Ordinal),
        WebSearchPayload payload => string.Equals(payload.CallId, callId, StringComparison.Ordinal),
        _ => false
    };

    private static ToolSourceProvenancePayload ToSessionProvenance(ToolDefinition definition) => new()
    {
        Kind = definition.Provenance.Kind.ToString(),
        SourceId = definition.Provenance.SourceId,
        Origin = definition.Provenance.Origin,
        SourceToolId = definition.Id.SourceToolId.Value,
        PluginId = definition.Provenance.Kind == ToolSourceKind.PluginNative
            ? definition.Provenance.SourceId
            : definition.Provenance.PluginId,
        FunctionId = definition.Provenance.Kind == ToolSourceKind.PluginNative
            ? definition.Id.SourceToolId.Value
            : null
    };

    private ToolPresentationPayload? ToSessionPresentation(
        ToolPresentationDescriptor? presentation,
        MemoryPresentationMark? memory = null,
        SkillPresentationMark? skill = null,
        JsonObject? arguments = null)
    {
        if (presentation is null)
            return null;
        var options = new JsonObject();
        foreach (var (name, value) in presentation.Options)
            options[name] = JsonNode.Parse(value.GetRawText());
        if (memory is { } mark)
        {
            options[MemoryPresentationOption] = mark.Kind;
            if (mark.Store is { } store)
                options[MemoryStorePresentationOption] = new JsonObject { ["id"] = store.Id, ["name"] = store.Name };
        }
        if (skill is { } skillMark)
        {
            options[SkillPresentationOption] = skillMark.Kind;
            options[SkillNamePresentationOption] = skillMark.SkillName;
            options[SkillFilePresentationOption] = skillMark.SkillFile;
        }
        if (ResolveTaskPresentationKind(presentation, arguments) is { } taskKind)
            options[TaskKindPresentationOption] = taskKind;
        return new ToolPresentationPayload
        {
            PresentationId = presentation.Id.Value,
            Options = options
        };
    }

    private static string? GetMcpAppResourceUri(ToolDefinition definition) =>
        McpAppMetadataParser.TryGetToolMetadata(definition, out var metadata)
            ? metadata.ResourceUri?.AbsoluteUri
            : null;

    private static McpToolCallPayload CompleteMcpPayload(
        McpToolCallPayload started,
        ToolExecutionResult result,
        long durationMs)
    {
        var raw = result.RawSourceResult;
        var content = raw is { ValueKind: JsonValueKind.Object }
                      && raw.Value.TryGetProperty("content", out var rawContent)
                      && rawContent.ValueKind == JsonValueKind.Array
            ? JsonNode.Parse(rawContent.GetRawText()) as JsonArray
            : null;
        var isError = raw is { ValueKind: JsonValueKind.Object }
                      && raw.Value.TryGetProperty("isError", out var rawIsError)
                      && rawIsError.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? rawIsError.GetBoolean()
            : !result.Success;
        return started with
        {
            Status = result.Success ? "completed" : "failed",
            DurationMs = durationMs,
            Content = content,
            ModelContentItems = ToModelContentItems(result.ContentItems, result.Content),
            StructuredContent = ToJsonNode(result.StructuredContent),
            Meta = ToJsonNode(result.Meta),
            IsError = isError,
            Success = result.Success,
            ErrorCode = result.Error?.Code,
            ErrorMessage = result.Error?.Message
        };
    }

    private static DynamicToolCallPayload CompleteDynamicPayload(
        DynamicToolCallPayload started,
        ToolExecutionResult result,
        long durationMs)
    {
        var sourceErrorCode = result.Success
            ? null
            : ExtractDynamicResultString(result.RawSourceResult, "errorCode");
        var sourceErrorMessage = result.Success
            ? null
            : ExtractDynamicResultString(result.RawSourceResult, "errorMessage");
        return started with
        {
            Status = result.Success ? "completed" : "failed",
            DurationMs = durationMs,
            ContentItems = ExtractDynamicContentItems(result.RawSourceResult) ?? ToModelContentItems(result.Content),
            StructuredContent = ToJsonNode(result.StructuredContent),
            Success = result.Success,
            ErrorCode = result.Success ? null : sourceErrorCode ?? result.Error?.Code,
            ErrorMessage = result.Success ? null : sourceErrorMessage ?? result.Error?.Message
        };
    }

    private static IReadOnlyList<PluginFunctionContentItem>? ToModelContentItems(string? content) =>
        string.IsNullOrEmpty(content)
            ? null
            : [new PluginFunctionContentItem { Type = "text", Text = content }];

    private static IReadOnlyList<PluginFunctionContentItem>? ToModelContentItems(
        IReadOnlyList<AIContent>? contentItems,
        string? fallbackContent)
    {
        if (contentItems is not { Count: > 0 })
            return ToModelContentItems(fallbackContent);

        var mapped = new List<PluginFunctionContentItem>(contentItems.Count);
        foreach (var item in contentItems)
        {
            switch (item)
            {
                case TextContent text when !string.IsNullOrEmpty(text.Text):
                    mapped.Add(new PluginFunctionContentItem
                    {
                        Type = "text",
                        Text = text.Text
                    });
                    break;
                case DataContent data when data.MediaType?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true
                    || data.MediaType?.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) == true:
                    mapped.Add(new PluginFunctionContentItem
                    {
                        Type = data.MediaType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) ? "audio" : "image",
                        MediaType = data.MediaType,
                        DataBase64 = Convert.ToBase64String(data.Data.ToArray())
                    });
                    break;
                case UriContent uri when uri.MediaType?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true
                    || uri.MediaType?.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) == true:
                    mapped.Add(new PluginFunctionContentItem
                    {
                        Type = uri.MediaType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) ? "audio" : "image",
                        MediaType = uri.MediaType,
                        Url = uri.Uri.ToString()
                    });
                    break;
            }
        }

        return mapped.Count == 0 ? ToModelContentItems(fallbackContent) : mapped;
    }

    private static JsonNode? ToJsonNode(JsonElement? element) =>
        element is null ? null : JsonNode.Parse(element.Value.GetRawText());

    private static IReadOnlyList<PluginFunctionContentItem>? ExtractDynamicContentItems(JsonElement? raw)
    {
        if (raw is not { ValueKind: JsonValueKind.Object }
            || !raw.Value.TryGetProperty("contentItems", out var items)
            || items.ValueKind != JsonValueKind.Array)
            return null;

        var mapped = new List<PluginFunctionContentItem>();
        foreach (var item in items.EnumerateArray())
        {
            mapped.Add(new PluginFunctionContentItem
            {
                Type = item.TryGetProperty("type", out var type) ? type.GetString() ?? "text" : "text",
                Text = item.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String
                    ? text.GetString()
                    : null,
                DataBase64 = item.TryGetProperty("dataBase64", out var data) && data.ValueKind == JsonValueKind.String
                    ? data.GetString()
                    : null,
                Url = item.TryGetProperty("url", out var url) && url.ValueKind == JsonValueKind.String
                    ? url.GetString()
                    : null,
                MediaType = item.TryGetProperty("mediaType", out var mediaType) && mediaType.ValueKind == JsonValueKind.String
                    ? mediaType.GetString()
                    : null
            });
        }

        return mapped.Count == 0 ? null : mapped;
    }

    private static string? ExtractDynamicResultString(JsonElement? raw, string propertyName)
    {
        if (raw is not { ValueKind: JsonValueKind.Object }
            || !raw.Value.TryGetProperty(propertyName, out var value)
            || value.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        var text = value.GetString();
        return string.IsNullOrWhiteSpace(text) ? null : text;
    }
}
