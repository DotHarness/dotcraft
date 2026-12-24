using DotCraft.Configuration;
using System.ClientModel.Primitives;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Tools;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;
using OpenAI.Responses;

#pragma warning disable OPENAI001, MEAI001

namespace DotCraft.Agents;

internal static partial class ResponsesToolSearchMapper
{
    private static string? BuildInstructions(IEnumerable<ChatMessage> messages, ChatOptions? options)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(options?.Instructions))
            parts.Add(options!.Instructions!.Trim());
        foreach (var message in messages)
        {
            if (message.Role == ChatRole.System)
            {
                var text = ConcatenateInstructionContent(message.Contents);
                if (!string.IsNullOrWhiteSpace(text))
                    parts.Add(text.Trim());
            }
        }

        return parts.Count == 0 ? null : string.Join("\n\n", parts);
    }

    private static JsonArray BuildTools(ChatOptions? options, bool supportsFreeformTools)
    {
        var tools = new JsonArray();
        var namespaceToolArrays = new Dictionary<string, JsonArray>(StringComparer.Ordinal);
        var namespaceToolObjects = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        var namespaceDescriptions = new Dictionary<string, List<string?>>(StringComparer.Ordinal);
        foreach (var tool in options?.Tools ?? [])
        {
            if (string.Equals(tool.Name, IDeferredToolSearchMarker.CanonicalName, StringComparison.Ordinal))
            {
                tools.Add(new JsonObject
                {
                    ["type"] = OpenAIHostedToolNames.ToolSearchType,
                    ["execution"] = "client",
                    ["description"] = tool.Description,
                    ["parameters"] = CloneJsonElement(GetJsonSchema(tool))
                });
                continue;
            }

            var functionTool = CreateFunctionTool(tool, options, supportsFreeformTools);
            if (ToolNamespaceMetadataResolver.TryGet(tool, out var toolNamespace))
            {
                ValidateProviderToolIdentity(toolNamespace, ReadJsonString(functionTool, "name")!);
                if (!namespaceToolArrays.TryGetValue(toolNamespace, out var namespaceTools))
                {
                    namespaceTools = [];
                    namespaceToolArrays[toolNamespace] = namespaceTools;
                    namespaceDescriptions[toolNamespace] = [];
                    var namespaceTool = CreateNamespaceTool(toolNamespace, namespaceTools);
                    namespaceToolObjects[toolNamespace] = namespaceTool;
                    tools.Add(namespaceTool);
                }

                namespaceTools.Add(functionTool);
                namespaceDescriptions[toolNamespace].Add(ToolNamespaceMetadataResolver.GetDescription(tool));
                continue;
            }

            ValidateProviderToolIdentity(null, ReadJsonString(functionTool, "name")!);
            tools.Add(functionTool);
        }

        foreach (var (namespaceName, descriptions) in namespaceDescriptions)
        {
            namespaceToolObjects[namespaceName]["description"] = ToolNamespaceDescriptionResolver.Resolve(
                namespaceName,
                descriptions,
                out _);
        }

        return tools;
    }

    private static JsonObject CreateFunctionTool(AITool tool, ChatOptions? options, bool supportsFreeformTools)
    {
        var functionName = LocalToolName(tool);
        if (supportsFreeformTools && tool is IOpenAIResponsesFunctionToolMetadata { FreeformInput: { } freeform })
            return CreateCustomTool(functionName, tool.Description, freeform);

        var strict = tool is IOpenAIResponsesFunctionToolMetadata metadata
            ? metadata.Strict ?? IsStrict(options)
            : IsStrict(options);
        var schema = GetJsonSchema(tool);
        var functionTool = new JsonObject
        {
            ["type"] = "function",
            ["name"] = functionName,
            ["description"] = tool.Description,
            ["parameters"] = CloneJsonElement(
                strict is true
                    ? AIJsonUtilities.TransformSchema(schema, OpenAIStrictSchemaTransformOptions)
                    : schema)
        };

        if (strict is not null)
            functionTool["strict"] = strict;

        return functionTool;
    }

    private static void ValidateProviderToolIdentity(string? toolNamespace, string localName)
    {
        static bool IsSafe(string value) => value.Length > 0 && value.All(static character =>
            character is >= 'a' and <= 'z'
                or >= 'A' and <= 'Z'
                or >= '0' and <= '9'
                or '_');

        var flatLength = localName.Length + (toolNamespace is null ? 0 : toolNamespace.Length + 2);
        if (!IsSafe(localName)
            || toolNamespace is not null && !IsSafe(toolNamespace)
            || flatLength > ProviderToolProjector.MaximumNameBytes)
        {
            throw new InvalidOperationException(
                $"invalid_provider_tool_identity: '{(toolNamespace is null ? localName : $"{toolNamespace}/{localName}")}' is not provider-safe.");
        }
    }

    private static JsonObject CreateNamespaceTool(string namespaceName, JsonArray tools) =>
        new()
        {
            ["type"] = "namespace",
            ["name"] = namespaceName,
            ["description"] = $"Tools in the {namespaceName} namespace.",
            ["tools"] = tools
        };

    private static ResponseReasoningEffortLevel ToResponseReasoningEffort(ReasoningEffort effort) => effort switch
    {
        ReasoningEffort.None => ResponseReasoningEffortLevel.None,
        ReasoningEffort.Low => ResponseReasoningEffortLevel.Low,
        ReasoningEffort.Medium => ResponseReasoningEffortLevel.Medium,
        ReasoningEffort.High => ResponseReasoningEffortLevel.High,
        ReasoningEffort.ExtraHigh => ResponseReasoningEffortLevel.ExtraHigh,
        _ => throw new ArgumentOutOfRangeException(nameof(effort), effort, null)
    };

    internal const string PersistentDeadlineDuration = "24h";
    internal const string PersistentDeadlineExceededReason = "reasoning_deadline_exceeded";
    private static readonly TimeSpan PersistentRenewalLeadTime = TimeSpan.FromHours(12);

    internal static bool IsApiKeyPersistent(ChatOptions? chatOptions) =>
        ProviderReasoningOptions.Resolve(chatOptions) == ProviderReasoningEffort.Persistent
        && ProviderPipelineOptionsScope.Current?.Runtime.IsChatGptOAuth != true;

    internal static void EnsureHostedClockTool(JsonArray tools)
    {
        foreach (var node in tools)
        {
            if (node is JsonObject obj
                && string.Equals(obj["type"]?.GetValue<string>(), OpenAIHostedToolNames.ClockType, StringComparison.Ordinal))
            {
                return;
            }
        }
        tools.Add(new JsonObject { ["type"] = OpenAIHostedToolNames.ClockType });
    }

    internal static void AppendPersistentDeadlineRenewalIfNeeded(JsonArray input, DateTimeOffset utcNow)
    {
        for (var i = input.Count - 1; i >= 0; i--)
        {
            if (input[i] is not JsonObject item)
                continue;
            var type = item["type"]?.GetValue<string>();
            if (string.Equals(type, "configuration_update", StringComparison.Ordinal))
                return;
            if (!string.Equals(type, "reasoning_deadline", StringComparison.Ordinal))
                continue;
            var rawDeadline = item["deadline"]?.GetValue<string>();
            if (DateTimeOffset.TryParse(
                    rawDeadline,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind,
                    out var deadline)
                && deadline - utcNow < PersistentRenewalLeadTime)
            {
                input.Add(new JsonObject
                {
                    ["type"] = "configuration_update",
                    ["reasoning"] = new JsonObject
                    {
                        ["experimental"] = new JsonObject
                        {
                            ["persistent"] = new JsonObject
                            {
                                ["deadline"] = PersistentDeadlineDuration
                            }
                        }
                    }
                });
            }
            return;
        }
    }

    internal static string? TryReadLatestReasoningDeadline(JsonArray? input)
    {
        if (input is null)
            return null;
        for (var i = input.Count - 1; i >= 0; i--)
        {
            if (input[i] is JsonObject item
                && string.Equals(item["type"]?.GetValue<string>(), "reasoning_deadline", StringComparison.Ordinal)
                && item["deadline"]?.GetValue<string>() is { Length: > 0 } deadline)
            {
                return deadline;
            }
        }
        return null;
    }

    private static ResponseReasoningOptions CreateReasoningOptions(ChatOptions? chatOptions)
    {
        var reasoning = chatOptions?.Reasoning;
        var options = new ResponseReasoningOptions();
        var apiKeyPersistent = false;
        switch (ProviderReasoningOptions.Resolve(chatOptions))
        {
            case ProviderReasoningEffort.Max:
                options.ReasoningEffortLevel = ResponseReasoningEffortLevel.Max;
                break;
            case ProviderReasoningEffort.Persistent when ProviderPipelineOptionsScope.Current?.Runtime.IsChatGptOAuth == true:
                options.ReasoningEffortLevel = new ResponseReasoningEffortLevel("disabled");
                break;
            case ProviderReasoningEffort.Persistent:
                apiKeyPersistent = true;
#pragma warning disable SCME0001
                options.Patch.Set(
                    "$.experimental"u8,
                    BinaryData.FromString("""{"persistent":{"deadline":"24h"}}"""));
#pragma warning restore SCME0001
                break;
        }
        if (!apiKeyPersistent && reasoning?.Effort is { } effort)
        {
            options.ReasoningEffortLevel = ToResponseReasoningEffort(effort);
        }

        if (reasoning?.Output is { } output && output != ReasoningOutput.None)
        {
            options.ReasoningSummaryVerbosity = output == ReasoningOutput.Full
                ? ResponseReasoningSummaryVerbosity.Detailed
                : ResponseReasoningSummaryVerbosity.Auto;
        }

        return options;
    }

    internal static PromptCacheRequestShapeSnapshot CreatePromptCacheRequestShapeSnapshot(
        MappedResponseRequest request,
        ChatOptions? options,
        bool removesUnsupportedOAuthResponsesFields,
        BinaryData wireBody,
        JsonArray tools,
        OpenAIResponsesItemIdentityDiagnostics itemIdentity,
        int addedInputItems = 0)
    {
        var body = ResponsesRequestBody.Parse(wireBody.ToMemory());
        var promptCacheKey = request.PromptCacheKey;
        var reasoningOptions = request.Options.ReasoningOptions;
        var maxOutputTokensRequested = options?.MaxOutputTokens;
        var maxOutputTokensRemovedByOAuthRewrite = maxOutputTokensRequested.HasValue && removesUnsupportedOAuthResponsesFields;

        return new PromptCacheRequestShapeSnapshot(
            PromptCacheRequestShapeSchemaVersion,
            OpenAIResponsesProtocolName,
            request.Options.Model!,
            string.IsNullOrWhiteSpace(promptCacheKey.Value) ? null : HashUtf8String(promptCacheKey.Value!),
            promptCacheKey.Source,
            HashJsonStringValue(request.Instructions),
            HashJsonNode(tools),
            HashReasoningShape(request.IncludeReasoning, reasoningOptions),
            HashUtf8Bytes(body.InputJson.Span),
            body.Input.Count,
            body.Input.Select(HashInputItem).ToArray(),
            body.InputJson.Length,
            itemIdentity.EligibleCount,
            itemIdentity.PresentCount,
            request.ItemIdentity.GeneratedCount + addedInputItems,
            itemIdentity.MissingCount,
            request.ItemIdentity.InvalidSourceCount,
            maxOutputTokensRequested,
            maxOutputTokensRequested.HasValue && !maxOutputTokensRemovedByOAuthRewrite,
            maxOutputTokensRemovedByOAuthRewrite,
            reasoningOptions?.ReasoningEffortLevel?.ToString(),
            DescribeToolChoiceKind(options?.ToolMode),
            tools.Count,
            request.Options.StreamingEnabled == true);
    }

    private static string DescribeToolChoiceKind(ChatToolMode? toolMode)
    {
        if (toolMode == null || ReferenceEquals(toolMode, ChatToolMode.Auto))
            return "Auto";
        if (ReferenceEquals(toolMode, ChatToolMode.None))
            return "None";
        if (ReferenceEquals(toolMode, ChatToolMode.RequireAny)
            || toolMode.GetType().Name.Contains("Required", StringComparison.Ordinal))
            return "Required";
        return toolMode.GetType().Name;
    }

    private static string? HashReasoningShape(
        bool includeReasoning,
        ResponseReasoningOptions? reasoningOptions)
    {
        if (!includeReasoning && reasoningOptions == null)
            return null;

        var shape = new JsonObject
        {
            ["includeReasoningEncryptedContent"] = includeReasoning
        };
        if (reasoningOptions != null && SerializeSdkModelToJsonNode(reasoningOptions) is { } reasoning)
            shape["reasoning"] = reasoning;

        return HashJsonNode(shape);
    }

    private static JsonNode? SerializeSdkModelToJsonNode(object value)
    {
        try
        {
            return JsonNode.Parse(ModelReaderWriter.Write(value).ToString());
        }
        catch (Exception ex) when (ex is InvalidOperationException or NotSupportedException or JsonException or ArgumentException)
        {
            return JsonSerializer.SerializeToNode(value, JsonOptions);
        }
    }

    private static string HashJsonNode(JsonNode node)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var stream = new IncrementalHashStream(hash);
        using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Encoder = WireJsonOptions.Encoder }))
        {
            node.WriteTo(writer, WireJsonOptions);
        }
        return FormatHash(hash.GetHashAndReset());
    }

    /// <summary>Item ids are thread-scoped, so they are left out to keep equal content comparable across threads.</summary>
    private static string HashInputItem(ReadOnlyMemory<byte> item)
    {
        var json = item.Span;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var reader = new Utf8JsonReader(json);
        reader.Read();
        if (reader.TokenType != JsonTokenType.StartObject)
            return HashUtf8Bytes(json);

        hash.AppendData("{"u8);
        var separate = false;
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            var start = (int)reader.TokenStartIndex;
            var isId = reader.ValueTextEquals("id"u8);
            reader.Read();
            reader.Skip();
            if (isId)
                continue;
            if (separate)
                hash.AppendData(","u8);
            hash.AppendData(json[start..(int)reader.BytesConsumed]);
            separate = true;
        }
        hash.AppendData("}"u8);
        return FormatHash(hash.GetHashAndReset());
    }

    private static string? HashJsonStringValue(string? value)
    {
        if (value == null)
            return null;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var stream = new IncrementalHashStream(hash);
        using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Encoder = JsonOptions.Encoder }))
        {
            writer.WriteStringValue(value);
        }
        return FormatHash(hash.GetHashAndReset());
    }

    private sealed class IncrementalHashStream(IncrementalHash hash) : Stream
    {
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => hash.AppendData(buffer, offset, count);
        public override void Write(ReadOnlySpan<byte> buffer) => hash.AppendData(buffer);
    }

    private static string HashUtf8String(string value) =>
        HashUtf8Bytes(Encoding.UTF8.GetBytes(value));

    private static string HashUtf8Bytes(ReadOnlySpan<byte> bytes) => FormatHash(SHA256.HashData(bytes));

    private static string FormatHash(byte[] hash) => "sha256:" + Convert.ToHexString(hash).ToLowerInvariant();
}
