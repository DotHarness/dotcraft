using System.Collections.Frozen;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using DotCraft.Plugins;
using Microsoft.Extensions.AI;

namespace DotCraft.Tools;

/// <summary>Host-private control flow requested by a successful tool invocation.</summary>
public enum ToolExecutionDirective
{
    Continue,
    /// <summary>Complete the current Turn after recording this tool result.</summary>
    TerminateTurn
}

/// <summary>Identifies the trusted host surface that initiated a direct tool invocation.</summary>
public sealed record ToolInvocationOrigin
{
    public const string CodeModeKind = "codeMode";

    /// <param name="kind">A stable origin kind such as <c>mcpApp</c>.</param>
    /// <param name="sourceItemId">An optional safe Session item correlation identifier.</param>
    public ToolInvocationOrigin(string kind, string? sourceItemId = null)
    {
        if (string.IsNullOrWhiteSpace(kind))
            throw new ArgumentException("An invocation origin kind is required.", nameof(kind));
        Kind = kind;
        SourceItemId = sourceItemId;
    }

    public string Kind { get; }

    /// <summary>Gets the optional safe Session item correlation identifier.</summary>
    public string? SourceItemId { get; }
}

/// <summary>Caller metadata supplied before the dispatcher resolves a tool.</summary>
public sealed record ToolInvocationRequest(
    string ThreadId,
    string? TurnId,
    string CallId,
    ToolInvocationAudience Audience,
    ToolInvocationOrigin? Origin = null,
    string? WorkspacePath = null,
    TurnToolServices? TurnServices = null,
    bool IsSubagent = false,
    string? ParentThreadId = null);

/// <summary>Resolved immutable invocation metadata supplied to a tool runtime.</summary>
public sealed record ToolInvocationContext(
    string ThreadId,
    string? TurnId,
    string CallId,
    ToolInvocationAudience Audience,
    ToolName ToolName,
    ToolDefinitionId DefinitionId,
    RuntimeBindingId RuntimeBindingId,
    long SnapshotRevision,
    DateTimeOffset StartedAt,
    ToolInvocationOrigin? Origin = null,
    string? WorkspacePath = null,
    ToolExecutionLocation? ExecutionLocation = null,
    TurnToolServices? TurnServices = null,
    bool IsSubagent = false,
    string? ParentThreadId = null);

/// <summary>A captured execution destination, shared by approval and runtime execution.</summary>
public sealed record ToolExecutionLocation(string Target, string? WorkspacePath, RemoteToolRoute? Route = null);

/// <summary>A stable source-neutral tool execution error.</summary>
public sealed class ToolError
{
    public ToolError(
        string code,
        string message,
        IReadOnlyDictionary<string, JsonElement>? parameters = null)
    {
        if (string.IsNullOrWhiteSpace(code))
            throw new ArgumentException("A stable error code is required.", nameof(code));
        if (string.IsNullOrWhiteSpace(message))
            throw new ArgumentException("An English fallback error message is required.", nameof(message));
        Code = code;
        Message = message;
        Parameters = JsonCollections.Clone(parameters);
    }

    public string Code { get; }
    public string Message { get; }
    public IReadOnlyDictionary<string, JsonElement> Parameters { get; }
}

/// <summary>Stable error codes produced by the common dispatcher.</summary>
public static class ToolErrorCodes
{
    /// <summary>No matching registration exists in the snapshot.</summary>
    public const string NotFound = "tool_not_found";
    /// <summary>The runtime is absent, disconnected, revoked, or otherwise unavailable.</summary>
    public const string Unavailable = "tool_unavailable";
    /// <summary>The requested invocation audience is not authorized.</summary>
    public const string Unauthorized = "tool_unauthorized";
    /// <summary>The invocation arguments do not satisfy the definition schema.</summary>
    public const string InputInvalid = "tool_input_invalid";
    /// <summary>The required approval was declined or cancelled.</summary>
    public const string ApprovalRejected = "tool_approval_rejected";
    /// <summary>A server-authoritative workspace or blacklist guard denied the operation.</summary>
    public const string AccessDenied = "tool_access_denied";
    /// <summary>The invocation exceeded its configured deadline.</summary>
    public const string Timeout = "tool_timeout";
    /// <summary>The runtime failed while executing the tool.</summary>
    public const string ExecutionFailed = "tool_execution_failed";
    /// <summary>The caller cancelled the invocation.</summary>
    public const string Cancelled = "tool_cancelled";
    /// <summary>The runtime returned a result that violates the common contract.</summary>
    public const string ResultInvalid = "tool_result_invalid";
    /// <summary>A Runtime Dynamic client disconnected before completing the call.</summary>
    public const string DynamicDisconnected = "dynamic_tool_disconnected";
    /// <summary>A Runtime Dynamic client returned an invalid protocol response.</summary>
    public const string DynamicProtocolError = "dynamic_tool_protocol_error";
    /// <summary>An MCP server requires authentication or reauthentication.</summary>
    public const string McpReauthenticationRequired = "mcp_reauthentication_required";
    /// <summary>An MCP server returned an invalid protocol response.</summary>
    public const string McpProtocolError = "mcp_protocol_error";
    public const string McpElicitationUnavailable = "mcp_elicitation_unavailable";
}

/// <summary>A source-neutral result with explicit model, client, and host audiences.</summary>
public sealed class ToolExecutionResult
{
    private readonly JsonElement? _rawSourceResult;
    private readonly JsonElement? _structuredContent;
    private JsonObject? CommandResult { get; init; }
    private Lazy<JsonElement>? DeferredRawSourceResult { get; init; }
    internal IReadOnlyList<PluginFunctionContentItem>? DynamicContentItems { get; private init; }

    public ToolExecutionResult(
        bool success,
        string? content,
        JsonElement? structuredContent = null,
        JsonElement? meta = null,
        JsonElement? rawSourceResult = null,
        ToolError? error = null,
        object? providerResult = null,
        IReadOnlyList<AIContent>? contentItems = null,
        ToolExecutionDirective directive = ToolExecutionDirective.Continue)
    {
        Success = success;
        Content = content;
        _structuredContent = structuredContent?.Clone();
        Meta = meta?.Clone();
        _rawSourceResult = rawSourceResult?.Clone();
        Error = error;
        ProviderResult = providerResult;
        ContentItems = contentItems is { Count: > 0 } ? contentItems.ToArray() : null;
        SourceContent = content;
        SourceContentItems = ContentItems;
        Directive = directive;
    }

    public bool Success { get; }
    /// <summary>Gets model-visible text content.</summary>
    public string? Content { get; }
    /// <summary>Gets client-only structured content.</summary>
    public JsonElement? StructuredContent => CommandResult is null
        ? _structuredContent : JsonSerializer.SerializeToElement(CommandResult);
    /// <summary>Gets host-private metadata.</summary>
    public JsonElement? Meta { get; }
    /// <summary>Gets an optional raw source result retained for specialized projection.</summary>
    public JsonElement? RawSourceResult => _rawSourceResult ?? DeferredRawSourceResult?.Value;
    public ToolError? Error { get; }
    /// <summary>Gets an optional transient provider-native result. It is never persisted or exposed to clients.</summary>
    public object? ProviderResult { get; }
    /// <summary>Gets optional model-safe rich content preserved for model history and client projection.</summary>
    public IReadOnlyList<AIContent>? ContentItems { get; }
    [JsonIgnore]
    public string? SourceContent { get; private init; }
    [JsonIgnore]
    public IReadOnlyList<AIContent>? SourceContentItems { get; private init; }
    /// <summary>Gets host-private control flow for the current model Turn.</summary>
    public ToolExecutionDirective Directive { get; }

    internal static ToolExecutionResult FromCommand(string content, JsonObject command) =>
        new(true, content) { CommandResult = command };

    public bool TryGetStructuredContent(out JsonNode? content)
    {
        content = CommandResult?.DeepClone() ?? JsonCollections.ToNode(_structuredContent);
        return CommandResult is not null || _structuredContent.HasValue;
    }

    public ToolExecutionResult WithModelContent(string content, IReadOnlyList<AIContent>? contentItems) =>
        new(Success, content, _structuredContent, Meta, _rawSourceResult, Error, ProviderResult, contentItems, Directive)
        {
            CommandResult = CommandResult,
            SourceContent = SourceContent,
            SourceContentItems = SourceContentItems,
            DynamicContentItems = DynamicContentItems,
            DeferredRawSourceResult = DeferredRawSourceResult
        };

    /// <summary>Only consumers of RawSourceResult need the complete dynamic response encoded as JSON.</summary>
    public static ToolExecutionResult FromDynamic(
        string content,
        JsonElement? structuredContent,
        ToolError? error,
        IReadOnlyList<AIContent>? contentItems,
        IReadOnlyList<PluginFunctionContentItem> dynamicContentItems,
        Func<JsonElement> serializeRawResult) =>
        new(error is null, content, structuredContent, error: error, contentItems: contentItems)
        {
            DynamicContentItems = dynamicContentItems,
            DeferredRawSourceResult = new(serializeRawResult)
        };

    public static ToolExecutionResult Succeeded(
        string? content,
        JsonElement? structuredContent = null,
        JsonElement? meta = null,
        JsonElement? rawSourceResult = null,
        object? providerResult = null,
        IReadOnlyList<AIContent>? contentItems = null,
        ToolExecutionDirective directive = ToolExecutionDirective.Continue) =>
        new(true, content, structuredContent, meta, rawSourceResult, providerResult: providerResult, contentItems: contentItems, directive: directive);

    public static ToolExecutionResult Failed(
        ToolError error,
        string? content = null,
        IReadOnlyList<AIContent>? contentItems = null) =>
        new(
            false,
            content,
            error: error ?? throw new ArgumentNullException(nameof(error)),
            contentItems: contentItems);
}

internal static class JsonCollections
{
    public static JsonNode? ToNode(JsonElement? element) => element switch
    {
        { ValueKind: JsonValueKind.Object } obj => JsonObject.Create(obj),
        { ValueKind: JsonValueKind.Array } array => JsonArray.Create(array),
        _ => JsonValue.Create(element)
    };

    public static IReadOnlyDictionary<string, JsonElement> Clone(
        IReadOnlyDictionary<string, JsonElement>? source) =>
        source is null || source.Count == 0
            ? FrozenDictionary<string, JsonElement>.Empty
            : source.ToFrozenDictionary(pair => pair.Key, pair => pair.Value.Clone(), StringComparer.Ordinal);
}
