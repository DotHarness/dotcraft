using System.Text.Json;
using System.Text.Json.Nodes;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Plugins;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;

namespace DotCraft.AppServer;

/// <summary>
/// Broadcasts runtime dynamic tool calls to a thread's connected clients. The first result wins.
/// </summary>
public sealed partial class WireDynamicToolProxy(AppServerThreadSubscribers subscribers)
    : IToolSource, IThreadForkToolBindingSource, IThreadLifecycleObserver
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    /// <inheritdoc />
    public string SourceId => "runtime-dynamic";

    public int Priority => 90;

    /// <summary>Namespaces that the Responses API keeps for its own tools.</summary>
    private static readonly HashSet<string> ReservedNamespaces = new(StringComparer.Ordinal)
    {
        "api_tool", "browser", "computer", "container", "file_search", "functions", "image_gen", "multi_tool_use",
        "python", "python_user_visible", "submodel_delegator", "terminal", "tool_search", "web"
    };

    public static bool TryValidateSpecs(
        IReadOnlyList<RuntimeDynamicToolDeclarationSpec>? tools,
        out string message)
    {
        message = string.Empty;
        if (tools is not { Count: > 0 })
            return true;

        var namespaces = new HashSet<string>(StringComparer.Ordinal);
        var qualifiedNames = new HashSet<string>(StringComparer.Ordinal);
        foreach (var declaration in tools)
        {
            if (!TryValidateName(declaration.Name, out message))
                return false;

            if (string.IsNullOrWhiteSpace(declaration.Description))
            {
                message = $"Dynamic declaration '{declaration.Name}' must declare a description.";
                return false;
            }

            switch (declaration)
            {
                case RuntimeDynamicToolFunctionSpec function:
                    if (function.DeferLoading == true)
                    {
                        message = $"Top-level Dynamic Function '{function.Name}' cannot set deferLoading=true.";
                        return false;
                    }
                    if (!TryValidateFunction(function, null, qualifiedNames, out message))
                        return false;
                    break;
                case RuntimeDynamicToolNamespaceSpec toolNamespace:
                    if (ReservedNamespaces.Contains(toolNamespace.Name))
                    {
                        message = $"Dynamic namespace '{toolNamespace.Name}' is reserved.";
                        return false;
                    }
                    if (!namespaces.Add(toolNamespace.Name))
                    {
                        message = $"Dynamic namespace '{toolNamespace.Name}' is declared more than once.";
                        return false;
                    }
                    if (toolNamespace.Tools.Count == 0)
                    {
                        message = $"Dynamic namespace '{toolNamespace.Name}' must contain at least one Function.";
                        return false;
                    }
                    foreach (var child in toolNamespace.Tools)
                    {
                        if (child is not RuntimeDynamicToolFunctionSpec childFunction)
                        {
                            message = $"Dynamic namespace '{toolNamespace.Name}' may contain Functions only.";
                            return false;
                        }
                        if (!TryValidateFunction(childFunction, toolNamespace.Name, qualifiedNames, out message))
                            return false;
                    }
                    break;
                default:
                    message = $"Dynamic declaration '{declaration.Name}' has an unsupported type.";
                    return false;
            }
        }

        return true;
    }

    private static bool TryValidateName(string name, out string message)
    {
        message = string.Empty;
        if (string.IsNullOrEmpty(name) || !name.All(static value => char.IsAsciiLetterOrDigit(value) || value == '_'))
            message = $"Dynamic tool name '{name}' may contain only ASCII letters, digits, and underscores.";
        else if (name == "mcp" || name.StartsWith("mcp__", StringComparison.Ordinal))
            message = $"Dynamic tool name '{name}' is reserved for MCP tools.";
        return message.Length == 0;
    }

    private static bool TryValidateFunction(
        RuntimeDynamicToolFunctionSpec tool,
        string? toolNamespace,
        HashSet<string> qualifiedNames,
        out string message)
    {
        if (!TryValidateName(tool.Name, out message))
            return false;

        var flatName = toolNamespace is null ? tool.Name : $"{toolNamespace}__{tool.Name}";
        if (flatName.Length > ProviderToolProjector.MaximumNameBytes)
        {
            message = $"Dynamic tool name '{flatName}' is longer than {ProviderToolProjector.MaximumNameBytes} characters.";
            return false;
        }

        if (string.IsNullOrWhiteSpace(tool.Description))
        {
            message = $"Dynamic Function '{tool.Name}' must declare a description.";
            return false;
        }

        if (tool.InputSchema == null)
        {
            message = $"Dynamic Function '{tool.Name}' must declare inputSchema.";
            return false;
        }

        var inputSchema = DynamicToolSchema.Normalize(tool.InputSchema);
        if (inputSchema["type"]?.ToString() != "object")
        {
            message = $"Dynamic Function '{tool.Name}' has an invalid inputSchema: $ must describe an object.";
            return false;
        }

        if (!PluginFunctionSchemaValidator.TryValidateSchema(inputSchema, out var schemaError))
        {
            message = $"Dynamic Function '{tool.Name}' has an invalid inputSchema: {schemaError}";
            return false;
        }

        var qualifiedName = $"{toolNamespace ?? string.Empty}\u001f{tool.Name}";
        if (!qualifiedNames.Add(qualifiedName))
        {
            message = $"Dynamic Function '{tool.Name}' is declared more than once in namespace '{toolNamespace}'.";
            return false;
        }

        if (tool.Approval is { } approval && !PluginFunctionSchemaValidator.TryValidateApprovalDescriptor(inputSchema, approval, out message))
        {
            message = $"Dynamic Function '{tool.Name}' has an invalid approval descriptor: {message}";
            return false;
        }

        message = string.Empty;
        return true;
    }

    /// <inheritdoc />
    public ValueTask<IReadOnlyList<ToolRegistration>> GetRegistrationsAsync(
        ToolPlanningContext context,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(context);
        cancellationToken.ThrowIfCancellationRequested();
        var registrations = context.DynamicToolDeclarations
            .Select(tool => CreateRegistration(context.ThreadId, tool, context.Revision))
            .ToArray();
        return ValueTask.FromResult<IReadOnlyList<ToolRegistration>>(registrations);
    }

    private ToolRegistration CreateRegistration(
        string threadId,
        ThreadDynamicToolDeclaration spec,
        long snapshotRevision)
    {
        var sourceId = $"thread:{threadId}";
        var sourceToolId = new SourceToolId(spec.Namespace is null ? spec.Name : $"{spec.Namespace}/{spec.Name}");
        var definitionId = new ToolDefinitionId(ToolSourceKind.RuntimeDynamic, sourceId, sourceToolId);
        var annotations = spec.Approval is { } approval
            ? new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["dotcraft/dynamicApproval"] = approval }
            : null;
        var definition = new ToolDefinition(
            definitionId,
            new ToolName(spec.Namespace, spec.Name),
            spec.Description,
            spec.InputSchema,
            spec.OutputSchema,
            annotations: annotations,
            policyHints: new ToolPolicyHints(RequiresApproval: spec.Approval is not null),
            provenance: new ToolProvenance(ToolSourceKind.RuntimeDynamic, sourceId, "thread"),
            namespaceDescription: spec.NamespaceDescription,
            policyScope: ToolPolicyScope.RuntimeManaged);
        var bindingScope = $"dynamic:{threadId}";
        var runtimeBinding = new ToolRuntimeBinding(
            new RuntimeBindingId($"{bindingScope}:{sourceToolId.Value}"),
            definitionId,
            new DynamicToolRuntime(this, spec),
            ToolBindingLeases.AlwaysAvailable,
            bindingScope,
            snapshotRevision);
        var deferred = spec.DeferLoading && spec.Namespace is not null;
        return new ToolRegistration(
            definition,
            runtimeBinding,
            ToolProjectionShape.DynamicLifecycle,
            deferred ? ToolExposure.Deferred : ToolExposure.Direct,
            ToolInvocationAudience.Model | ToolInvocationAudience.Host,
            deferred
                ? new DeferredToolDescriptor(spec.Namespace!, spec.Description, spec.NamespaceDescription)
                : null);
    }

    private static RuntimeDynamicToolCallResult ToRuntimeResult(Contract.DynamicToolCallResult result) => new()
    {
        Success = result.Success,
        ContentItems = result.ContentItems is { } items
            ? items.Select(item => new RuntimeDynamicToolContentItem
            {
                Type = item.Type,
                Text = item.Text,
                MediaType = item.MediaType,
                Url = item.Url,
                DataBase64 = item.DataBase64
            }).ToList()
            : null,
        StructuredContent = result.StructuredContent is { } structured
            ? JsonNode.Parse(structured.GetRawText())
            : null,
        ErrorCode = result.ErrorCode,
        ErrorMessage = result.ErrorMessage
    };

    internal static IReadOnlyList<ThreadDynamicToolDeclaration> Describe(
        IReadOnlyList<RuntimeDynamicToolDeclarationSpec> declarations) =>
        declarations.SelectMany(declaration => declaration switch
        {
            RuntimeDynamicToolFunctionSpec function => new[] { DescribeFunction(null, null, function) },
            RuntimeDynamicToolNamespaceSpec group => group.Tools
                .Cast<RuntimeDynamicToolFunctionSpec>()
                .Select(function => DescribeFunction(group.Name, group.Description, function)),
            _ => throw new ArgumentOutOfRangeException(nameof(declarations))
        })
            .OrderBy(tool => tool.Namespace, StringComparer.Ordinal)
            .ThenBy(tool => tool.Name, StringComparer.Ordinal)
            .ToArray();

    private static ThreadDynamicToolDeclaration DescribeFunction(
        string? toolNamespace,
        string? namespaceDescription,
        RuntimeDynamicToolFunctionSpec function) =>
        new(toolNamespace, namespaceDescription, function.Name, function.Description,
            JsonSerializer.SerializeToElement(DynamicToolSchema.Normalize(function.InputSchema!), JsonOptions),
            function.DeferLoading == true,
            function.Approval is { } approval ? JsonSerializer.SerializeToElement(approval, JsonOptions) : null,
            function.OutputSchema is { } output ? JsonSerializer.SerializeToElement(output, JsonOptions) : null);

    private static RuntimeDynamicToolCallResult Failed(string code, string message) =>
        new()
        {
            Success = false,
            ErrorCode = code,
            ErrorMessage = message,
            ContentItems = [new RuntimeDynamicToolContentItem { Type = "text", Text = $"{code}: {message}" }]
        };

    private static void AddStructuredText(RuntimeDynamicToolCallResult result)
    {
        if (result is { Success: true, StructuredContent: { } structured }
            && result.ContentItems?.Any(static item => item.Type == "text") != true)
        {
            (result.ContentItems ??= []).Insert(
                0, new RuntimeDynamicToolContentItem { Type = "text", Text = structured.ToJsonString(JsonOptions) });
        }
    }

    private static bool TryValidateResult(RuntimeDynamicToolCallResult result, out string message)
    {
        foreach (var item in result.ContentItems ?? [])
        {
            if (string.Equals(item.Type, "text", StringComparison.Ordinal))
            {
                if (string.IsNullOrWhiteSpace(item.Text)
                    || item.MediaType != null
                    || item.Url != null
                    || item.DataBase64 != null)
                {
                    message = "Dynamic text content requires non-empty text and no media fields.";
                    return false;
                }

                continue;
            }

            if (item.Type is not ("image" or "audio"))
            {
                message = $"Dynamic content type '{item.Type}' is not supported.";
                return false;
            }

            var expectedMediaPrefix = item.Type + "/";
            if (item.Text != null
                || string.IsNullOrWhiteSpace(item.MediaType)
                || !item.MediaType.StartsWith(expectedMediaPrefix, StringComparison.OrdinalIgnoreCase)
                || (item.Url is null) == (item.DataBase64 is null))
            {
                message = $"Dynamic {item.Type} content requires a matching mediaType and exactly one of url or dataBase64.";
                return false;
            }

            if (item.Url != null
                && (!Uri.TryCreate(item.Url, UriKind.Absolute, out var uri)
                    || uri.Scheme is not ("https" or "http")))
            {
                message = $"Dynamic {item.Type} url must be an absolute HTTP(S) URL; data URLs are not allowed.";
                return false;
            }

            if (item.DataBase64 != null)
            {
                if (item.DataBase64.Length > 20_000_000)
                {
                    message = $"Dynamic {item.Type} dataBase64 exceeds the size limit.";
                    return false;
                }

                try
                {
                    _ = Convert.FromBase64String(item.DataBase64);
                }
                catch (FormatException)
                {
                    message = $"Dynamic {item.Type} dataBase64 is invalid.";
                    return false;
                }
            }
        }

        if (!result.Success
            && (string.IsNullOrWhiteSpace(result.ErrorCode) || string.IsNullOrWhiteSpace(result.ErrorMessage)))
        {
            message = "A failed Runtime Dynamic Tool result requires errorCode and errorMessage.";
            return false;
        }

        message = string.Empty;
        return true;
    }

    private sealed class DynamicToolRuntime(
        WireDynamicToolProxy proxy,
        ThreadDynamicToolDeclaration spec) : IToolRuntime
    {
        public async ValueTask<ToolExecutionResult> InvokeAsync(
            ToolInvocationContext context,
            JsonObject arguments,
            CancellationToken cancellationToken = default)
        {
            var result = await proxy.InvokeAsync(
                spec,
                context,
                arguments,
                cancellationToken).ConfigureAwait(false);
            var content = string.Join(
                Environment.NewLine,
                (result.ContentItems ?? [])
                    .Where(item => string.Equals(item.Type, "text", StringComparison.Ordinal))
                    .Select(item => item.Text)
                    .Where(text => !string.IsNullOrWhiteSpace(text)));
            if (string.IsNullOrWhiteSpace(content) && !result.Success)
                content = result.ErrorMessage ?? "Dynamic tool call failed.";
            var contentItems = ToModelContentItems(result.ContentItems);

            JsonElement? structuredContent = result.StructuredContent is null
                ? null
                : JsonSerializer.Deserialize<JsonElement>(
                    result.StructuredContent.ToJsonString(JsonOptions),
                    JsonOptions);
            var rawResult = JsonSerializer.SerializeToElement(result, JsonOptions);
            if (result.Success)
            {
                return ToolExecutionResult.Succeeded(
                    content,
                    structuredContent,
                    rawSourceResult: rawResult,
                    contentItems: contentItems);
            }

            var stableCode = result.ErrorCode switch
            {
                "DynamicToolUnavailable" => ToolErrorCodes.DynamicDisconnected,
                "DynamicToolCancelled" => ToolErrorCodes.Cancelled,
                "DynamicToolProtocolError" => ToolErrorCodes.DynamicProtocolError,
                "DynamicToolResultInvalid" => ToolErrorCodes.ResultInvalid,
                "InvalidArguments" => ToolErrorCodes.InputInvalid,
                _ => ToolErrorCodes.ExecutionFailed
            };
            return new ToolExecutionResult(
                false,
                content,
                structuredContent,
                rawSourceResult: rawResult,
                error: new ToolError(
                    stableCode,
                    result.ErrorMessage ?? "Dynamic tool call failed.",
                    string.IsNullOrWhiteSpace(result.ErrorCode)
                        ? null
                        : new Dictionary<string, JsonElement>(StringComparer.Ordinal)
                        {
                            ["sourceErrorCode"] = JsonSerializer.SerializeToElement(result.ErrorCode)
                        }),
                contentItems: contentItems);
        }

        private static IReadOnlyList<AIContent>? ToModelContentItems(
            IReadOnlyList<RuntimeDynamicToolContentItem>? items)
        {
            if (items is not { Count: > 0 })
                return null;

            var content = new List<AIContent>(items.Count);
            foreach (var item in items)
            {
                if (string.Equals(item.Type, "text", StringComparison.Ordinal)
                    && !string.IsNullOrWhiteSpace(item.Text))
                {
                    content.Add(new TextContent(item.Text));
                }
                else if (item.Type is "image" or "audio"
                         && !string.IsNullOrWhiteSpace(item.MediaType))
                {
                    if (!string.IsNullOrWhiteSpace(item.Url))
                    {
                        content.Add(new UriContent(item.Url, item.MediaType));
                    }
                    else if (!string.IsNullOrWhiteSpace(item.DataBase64))
                    {
                        content.Add(new DataContent(Convert.FromBase64String(item.DataBase64), item.MediaType));
                    }
                }
            }

            return content.Count == 0 ? null : content;
        }
    }
}
