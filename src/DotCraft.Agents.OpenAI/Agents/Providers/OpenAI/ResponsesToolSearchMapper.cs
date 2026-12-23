using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Encodings.Web;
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
    internal const string FunctionCallNamespaceMetadataKey = "openai.responses.function_call.namespace";
    private const string FunctionCallNameMetadataKey = "openai.responses.function_call.name";
    internal const string PromptCacheKeyAdditionalProperty = "prompt_cache_key";

    private const int PromptCacheRequestShapeSchemaVersion = 1;
    private const string OpenAIResponsesProtocolName = "openai-responses";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    /// <summary>Leaves base64 unescaped, because escaping one inline image rents a buffer six times its size.</summary>
    internal static readonly JsonSerializerOptions WireJsonOptions = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly AIJsonSchemaTransformOptions OpenAIStrictSchemaTransformOptions = new()
    {
        DisallowAdditionalProperties = true,
        ConvertBooleanSchemas = true,
        MoveDefaultKeywordToDescription = true,
        RequireAllProperties = true,
        TransformSchemaNode = static (_, node) =>
        {
            if (node is not JsonObject schema)
                return node;

            StringBuilder? additionalDescription = null;
            ReadOnlySpan<string> unsupportedProperties =
            [
                "contentEncoding", "contentMediaType", "not",
                "minLength", "maxLength", "pattern", "format",
                "minimum", "maximum", "multipleOf",
                "patternProperties",
                "minItems", "maxItems",
                "unevaluatedProperties", "propertyNames", "minProperties", "maxProperties",
                "unevaluatedItems", "contains", "minContains", "maxContains", "uniqueItems"
            ];
            foreach (var propertyName in unsupportedProperties)
            {
                if (schema[propertyName] is not { } propertyValue)
                    continue;

                schema.Remove(propertyName);
                if (additionalDescription is { Length: > 0 })
                    additionalDescription.AppendLine();
                (additionalDescription ??= new StringBuilder())
                    .Append(propertyName)
                    .Append(": ")
                    .Append(propertyValue);
            }

            if (additionalDescription is not null)
            {
                schema["description"] =
                    schema["description"] is { } description
                    && description.GetValueKind() == JsonValueKind.String
                        ? description.GetValue<string>() + Environment.NewLine + additionalDescription
                        : additionalDescription.ToString();
            }
            return node;
        }
    };

    internal sealed record OpenAIResponsesRequest(
        CreateResponseOptions Options,
        PromptCacheRequestShapeSnapshot Shape);

    internal sealed record MappedResponseRequest(
        CreateResponseOptions Options,
        BinaryData SdkBody,
        JsonArray Input,
        JsonArray Tools,
        OpenAIResponsesItemIdentityDiagnostics ItemIdentity,
        PromptCacheKeyResolution PromptCacheKey,
        string? Instructions,
        bool IncludeReasoning);

    internal sealed record PromptCacheKeyResolution(string? Value, string? Source);

    internal sealed record BuildInputResult(
        JsonArray Input,
        OpenAIResponsesItemIdentityDiagnostics ItemIdentity);

    public static bool HasNativeToolSearch(ChatOptions? options) =>
        options?.Tools?.Any(static tool =>
            string.Equals(tool.Name, IDeferredToolSearchMarker.CanonicalName, StringComparison.Ordinal)) == true;

    internal static ChatOptions? PreparePromptCacheOptions(
        ChatOptions? options,
        string? preferredPromptCacheKey = null)
    {
        var promptCacheKey = ResolvePromptCacheKey(options, preferredPromptCacheKey);
        var hasProviderContinuation =
            options?.ConversationId is not null ||
            options?.ContinuationToken is not null;
        if (string.IsNullOrWhiteSpace(promptCacheKey) && !hasProviderContinuation)
            return options;

        var prepared = options?.Clone() ?? new ChatOptions();
        prepared.ConversationId = null;
        prepared.ContinuationToken = null;
        if (!string.IsNullOrWhiteSpace(promptCacheKey))
            ApplyPromptCacheKey(prepared, promptCacheKey);
        return prepared;
    }

    internal static void ApplyPromptCacheKey(ChatOptions options, string promptCacheKey)
    {
        if (string.IsNullOrWhiteSpace(promptCacheKey))
            return;

        options.AdditionalProperties ??= new AdditionalPropertiesDictionary();
        options.AdditionalProperties[PromptCacheKeyAdditionalProperty] = promptCacheKey.Trim();
        PatchOpenAIResponsesRawRepresentationFactory(options, promptCacheKey.Trim());
    }

    public static CreateResponseOptions CreateResponseOptions(
        string model,
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options,
        bool includeReasoning = true) =>
        MapResponseRequest(model, chatMessages, options, includeReasoning).Options;

    internal static OpenAIResponsesRequest CreateResponseRequest(
        string model,
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options,
        bool includeReasoning = true,
        bool removesUnsupportedOAuthResponsesFields = false,
        JsonArray? canonicalInput = null,
        OpenAIResponsesItemIdentityDiagnostics? canonicalItemIdentity = null,
        IChatClient? rawRepresentationClient = null,
        bool supportsFreeformTools = true)
    {
        var mapped = MapResponseRequest(model, chatMessages, options, includeReasoning,
            canonicalInput, canonicalItemIdentity, rawRepresentationClient, supportsFreeformTools);
        return new OpenAIResponsesRequest(mapped.Options,
            CreatePromptCacheRequestShapeSnapshot(
                mapped, options, removesUnsupportedOAuthResponsesFields, mapped.SdkBody, mapped.Tools, mapped.ItemIdentity));
    }

    internal static MappedResponseRequest MapResponseRequest(
        string model,
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options,
        bool includeReasoning = true,
        JsonArray? canonicalInput = null,
        OpenAIResponsesItemIdentityDiagnostics? canonicalItemIdentity = null,
        IChatClient? rawRepresentationClient = null,
        bool supportsFreeformTools = true,
        DateTimeOffset? utcNow = null,
        bool embedInput = true)
    {
        var messages = chatMessages as IReadOnlyList<ChatMessage> ?? chatMessages.ToList();
        var callNames = new Dictionary<string, ResponsesCallReference>(StringComparer.Ordinal);
        var rawOptions = rawRepresentationClient is not null
            ? options?.RawRepresentationFactory?.Invoke(rawRepresentationClient) as CreateResponseOptions
            : null;
        var responseOptions = rawOptions is not null
            ? OpenAIResponsesRequestOptions.Copy(rawOptions)
            : new CreateResponseOptions();
        responseOptions.Model ??= options?.ModelId ?? model;
        responseOptions.StreamingEnabled = true;
        responseOptions.StoredOutputEnabled = false;

        var instructions = OpenAIResponsesInstructionPrefix.ResolveInstructions(
            responseOptions, BuildInstructions(messages, options), rawOptions);

        canonicalInput = canonicalInput?.DeepClone().AsArray();

        if (canonicalInput != null && !supportsFreeformTools
            && ProjectCustomCallsAsFunctionCalls(canonicalInput, CollectFreeformParameters(options)))
        {
            canonicalItemIdentity = null;
        }

        var inputResult = canonicalInput == null
            ? BuildInput(messages, callNames, options, addContinuationWhenEmpty: true,
                supportsFreeformTools: supportsFreeformTools)
            : new BuildInputResult(
                canonicalInput,
                canonicalItemIdentity ?? OpenAIResponsesItemIdentityDiagnostics.FromInput(canonicalInput));
        var input = inputResult.Input;
        var itemIdentity = inputResult.ItemIdentity.Copy();
        if (instructions is not null)
        {
            input.Insert(0, OpenAIResponsesInstructionPrefix.Create(instructions));
            itemIdentity.Record(generated: true, invalidSource: false);
        }
        var tools = BuildTools(options, supportsFreeformTools);
        var apiKeyPersistent = IsApiKeyPersistent(options);
        if (apiKeyPersistent)
        {
            EnsureHostedClockTool(tools);
            AppendPersistentDeadlineRenewalIfNeeded(input, utcNow ?? DateTimeOffset.UtcNow);
            responseOptions.TruncationMode = null;
#pragma warning disable SCME0001
            responseOptions.Patch.Remove("$.truncation"u8);
#pragma warning restore SCME0001
        }

        if (tools.Count > 0 && options?.AllowMultipleToolCalls is { } allowMultiple)
            responseOptions.ParallelToolCallsEnabled ??= allowMultiple;
        ApplyToolChoice(responseOptions, options, tools.Count);
        if (options?.MaxOutputTokens is { } maxOutputTokens)
            responseOptions.MaxOutputTokenCount ??= maxOutputTokens;
        if (options?.Temperature is { } temperature)
            responseOptions.Temperature ??= temperature;
        if (options?.TopP is { } topP)
            responseOptions.TopP ??= topP;
        ApplyResponseFormat(responseOptions, options);
        if (includeReasoning)
        {
            // Stateless requests need encrypted reasoning for replay. Patching include as well would emit duplicate keys.
            if (!responseOptions.IncludedProperties.Contains(IncludedResponseProperty.ReasoningEncryptedContent))
                responseOptions.IncludedProperties.Add(IncludedResponseProperty.ReasoningEncryptedContent);
            responseOptions.ReasoningOptions ??= CreateReasoningOptions(options);
        }

#pragma warning disable SCME0001
        responseOptions.Patch.Set(
            "$.input"u8,
            embedInput
                ? BinaryData.FromBytes(JsonSerializer.SerializeToUtf8Bytes(input, WireJsonOptions))
                : BinaryData.FromString("[]"));
        responseOptions.Patch.Set(
            "$.tools"u8,
            BinaryData.FromBytes(JsonSerializer.SerializeToUtf8Bytes(tools, WireJsonOptions)));
#pragma warning restore SCME0001

        var promptCacheKey = ResolvePromptCacheKeyWithSource(options);
        if (!string.IsNullOrWhiteSpace(promptCacheKey.Value))
            PatchResponsePromptCacheKey(responseOptions, promptCacheKey.Value!);

        var sdkBody = OpenAIResponsesRequestOptions.Freeze(responseOptions);
        return new MappedResponseRequest(
            responseOptions, sdkBody, input, tools, itemIdentity, promptCacheKey, instructions, includeReasoning);
    }

    private static void ApplyToolChoice(
        CreateResponseOptions responseOptions,
        ChatOptions? options,
        int toolCount)
    {
        if (toolCount == 0 || responseOptions.ToolChoice is not null)
            return;

        responseOptions.ToolChoice = options?.ToolMode switch
        {
            NoneChatToolMode => ResponseToolChoice.CreateNoneChoice(),
            AutoChatToolMode => ResponseToolChoice.CreateAutoChoice(),
            RequiredChatToolMode { RequiredFunctionName: { } functionName } =>
                ResponseToolChoice.CreateFunctionChoice(functionName),
            RequiredChatToolMode => ResponseToolChoice.CreateRequiredChoice(),
            _ => null
        };
    }

    private static void ApplyResponseFormat(
        CreateResponseOptions responseOptions,
        ChatOptions? options)
    {
        if (responseOptions.TextOptions?.TextFormat is not null)
            return;

        ResponseTextFormat? format = options?.ResponseFormat switch
        {
            ChatResponseFormatText => ResponseTextFormat.CreateTextFormat(),
            ChatResponseFormatJson { Schema: { } schema } json =>
                ResponseTextFormat.CreateJsonSchemaFormat(
                    json.SchemaName ?? "json_schema",
                    BinaryData.FromBytes(JsonSerializer.SerializeToUtf8Bytes(
                        AIJsonUtilities.TransformSchema(schema, OpenAIStrictSchemaTransformOptions),
                        JsonOptions)),
                    json.SchemaDescription,
                    IsStrict(options)),
            ChatResponseFormatJson => ResponseTextFormat.CreateJsonObjectFormat(),
            _ => null
        };
        if (format is not null)
            (responseOptions.TextOptions ??= new ResponseTextOptions()).TextFormat = format;
    }

    private static bool? IsStrict(ChatOptions? options) =>
        options?.AdditionalProperties?.TryGetValue("strict", out var value) == true
        && value is bool strict
            ? strict
            : null;

    internal static string? ResolvePromptCacheKey(
        ChatOptions? options,
        string? preferredPromptCacheKey = null) =>
        ResolvePromptCacheKeyWithSource(options, preferredPromptCacheKey).Value;

    private static PromptCacheKeyResolution ResolvePromptCacheKeyWithSource(
        ChatOptions? options,
        string? preferredPromptCacheKey = null)
    {
        if (TryReadString(options?.AdditionalProperties, ProviderPromptCacheMetadata.PromptCacheKey, out var neutralConfigured))
            return new PromptCacheKeyResolution(neutralConfigured?.Trim(), "additionalProperties");

        if (TryReadString(options?.AdditionalProperties, PromptCacheKeyAdditionalProperty, out var configured))
            return new PromptCacheKeyResolution(configured?.Trim(), "additionalProperties");

        if (!string.IsNullOrWhiteSpace(preferredPromptCacheKey))
            return new PromptCacheKeyResolution(preferredPromptCacheKey.Trim(), "preferred");

        var active = OpenAIResponsesCodexMetadata.ResolveRoutingIdentity().DefaultPromptCacheKey;
        return string.IsNullOrWhiteSpace(active)
            ? new PromptCacheKeyResolution(null, null)
            : new PromptCacheKeyResolution(active!.Trim(), "activeSession");
    }

    internal static void PatchOpenAIResponsesRawRepresentationFactory(ChatOptions options, string promptCacheKey)
    {
        var existingFactory = options.RawRepresentationFactory;
        options.RawRepresentationFactory = client =>
        {
            var raw = existingFactory?.Invoke(client) ?? new CreateResponseOptions();
            if (raw is CreateResponseOptions responseOptions)
            {
                responseOptions.StoredOutputEnabled = false;
                if (!responseOptions.IncludedProperties.Contains(IncludedResponseProperty.ReasoningEncryptedContent))
                    responseOptions.IncludedProperties.Add(IncludedResponseProperty.ReasoningEncryptedContent);
                PatchResponsePromptCacheKey(responseOptions, promptCacheKey);
            }

            return raw;
        };
    }

    internal static void PatchResponsePromptCacheKey(CreateResponseOptions options, string promptCacheKey)
    {
        options.PromptCacheKey = ProviderPipelineOptionsScope.Current?.Runtime.CallerNamespace is { Length: > 0 } caller
            && promptCacheKey != OpenAIResponsesCodexMetadata.ResolveRoutingIdentity().DefaultPromptCacheKey
                ? OpenAIResponsesCodexMetadata.NamespacedIdentity(caller, promptCacheKey)
                : promptCacheKey;
    }

    internal static void PatchResponseServiceTier(CreateResponseOptions options, string serviceTier) =>
        PatchValue(options, "$.service_tier", serviceTier);

    public static async IAsyncEnumerable<StreamingResponseUpdate> NormalizeToolSearchCalls(
        IAsyncEnumerable<StreamingResponseUpdate> updates,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await foreach (var update in NormalizeToolSearchCalls(
                           updates,
                           callState: null,
                           cancellationToken)
                           .ConfigureAwait(false))
        {
            yield return update;
        }
    }

    internal static async IAsyncEnumerable<StreamingResponseUpdate> NormalizeToolSearchCalls(
        IAsyncEnumerable<StreamingResponseUpdate> updates,
        ResponsesOutputCallState? callState,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await foreach (var update in updates.WithCancellation(cancellationToken).ConfigureAwait(false))
        {
            var namespaceItem = update switch
            {
                StreamingResponseOutputItemDoneUpdate doneWithNamespace => doneWithNamespace.Item,
                StreamingResponseOutputItemAddedUpdate added when callState?.LiteToolCalls is not null => added.Item,
                _ => null
            };
            if (callState is not null && namespaceItem is not null
                && TryReadFunctionCallNamespace(namespaceItem, out var functionCallId, out var functionNamespace))
            {
                callState.Namespaces[functionCallId] = functionNamespace;
            }

            if (update is StreamingResponseOutputItemDoneUpdate done
                && (TryCreateSyntheticToolSearchCall(done.Item, out var functionCall)
                    || TryCreateSyntheticCustomToolCall(done.Item, callState, out functionCall)))
            {
                yield return new StreamingResponseOutputItemDoneUpdate
                {
                    SequenceNumber = done.SequenceNumber,
                    OutputIndex = done.OutputIndex,
                    Item = functionCall
                };
                continue;
            }

            yield return update;
        }
    }

    internal static void ApplyRecordedFunctionCallState(
        ChatResponseUpdate update,
        ResponsesOutputCallState callState)
    {
        if (callState.LiteToolCalls is not null
            && update.RawRepresentation is StreamingResponseOutputItemAddedUpdate
                { Item: FunctionCallResponseItem addedCall } added)
        {
            var wireNamespace = callState.Namespaces.GetValueOrDefault(addedCall.CallId);
            update.RawRepresentation = new ProviderToolCallArgumentsDelta(
                added.OutputIndex, callState.ResolveRoute(wireNamespace, addedCall.FunctionName)?.ProviderFlatName,
                addedCall.CallId, string.Empty);
        }

        if (callState.LiteToolCalls is null && callState.Namespaces.Count == 0 && callState.CustomCalls.Count == 0)
            return;

        for (var index = 0; index < update.Contents.Count; index++)
        {
            if (update.Contents[index] is not FunctionCallContent call)
                continue;

            if (callState.CustomCalls.Contains(call.CallId))
                ProviderFunctionCallMetadata.MarkCustomToolCall(call);
            var wireNamespace = callState.Namespaces.GetValueOrDefault(call.CallId);
            var route = callState.ResolveRoute(wireNamespace, call.Name);
            var localNamespace = route is { } tool ? tool.LocalNamespace : callState.ResolveNamespace(wireNamespace);
            if (wireNamespace is not null || route is not null)
            {
                call.AdditionalProperties ??= new AdditionalPropertiesDictionary();
                if (wireNamespace is not null)
                {
                    call.AdditionalProperties[FunctionCallNamespaceMetadataKey] = wireNamespace;
                    call.AdditionalProperties["namespace"] = wireNamespace;
                }
                call.AdditionalProperties[ProviderFunctionCallMetadata.NamespaceKey] = localNamespace ?? string.Empty;
            }
            var localName = route is { } local
                ? (localNamespace is null ? local.ProviderFlatName : local.LocalName)
                : call.Name;
            if (localName != call.Name)
            {
                call.AdditionalProperties![FunctionCallNameMetadataKey] = call.Name;
                update.Contents[index] = new FunctionCallContent(call.CallId, localName, call.Arguments)
                {
                    AdditionalProperties = call.AdditionalProperties,
                    RawRepresentation = call.RawRepresentation,
                    Exception = call.Exception,
                    InformationalOnly = call.InformationalOnly
                };
            }
        }
    }

    internal static BuildInputResult BuildInputItems(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options,
        IReadOnlyDictionary<string, ResponsesCallReference>? callNames = null,
        int itemOrdinalOffset = 0,
        bool useUniqueUserItemIds = false,
        bool persistItemIds = true)
    {
        var mutableCallNames = callNames == null
            ? new Dictionary<string, ResponsesCallReference>(StringComparer.Ordinal)
            : new Dictionary<string, ResponsesCallReference>(callNames, StringComparer.Ordinal);
        return BuildInput(
            messages,
            mutableCallNames,
            options,
            addContinuationWhenEmpty: false,
            itemOrdinalOffset,
            useUniqueUserItemIds: useUniqueUserItemIds,
            persistItemIds: persistItemIds);
    }

    private static BuildInputResult BuildInput(
        IEnumerable<ChatMessage> messages,
        Dictionary<string, ResponsesCallReference> callNames,
        ChatOptions? options,
        bool addContinuationWhenEmpty,
        int itemOrdinalOffset = 0,
        bool supportsFreeformTools = true,
        bool useUniqueUserItemIds = false,
        bool persistItemIds = true)
    {
        var input = new JsonArray();
        var identity = new OpenAIResponsesItemIdentityDiagnostics();
        foreach (var message in messages)
        {
            if (message.Role == ChatRole.System)
                continue;

            var textBuffer = new StringBuilder();
            var contentParts = new JsonArray();
            var messageItemOrdinal = 0;
            void FlushTextPart()
            {
                if (textBuffer.Length == 0)
                    return;

                contentParts.Add(CreateTextContentPart(message.Role, textBuffer.ToString()));
                textBuffer.Clear();
            }

            void FlushMessage()
            {
                FlushTextPart();
                if (contentParts.Count == 0)
                    return;

                var item = CreateMessageItem(message.Role, contentParts);
                OpenAIResponsesItemIdentity.Assign(
                    message,
                    item,
                    "msg",
                    itemOrdinalOffset + input.Count,
                    messageItemOrdinal++,
                    identity,
                    useUuidV7: useUniqueUserItemIds && message.Role == ChatRole.User,
                    persist: persistItemIds);
                input.Add(item);
                contentParts = [];
            }

            foreach (var content in message.Contents)
            {
                switch (content)
                {
                    case TextContent text:
                        textBuffer.Append(text.Text);
                        break;

                    case TextReasoningContent reasoning when message.Role == ChatRole.Assistant:
                        FlushMessage();
                        if (TryCreateReasoningItem(reasoning, out var reasoningItem))
                        {
                            OpenAIResponsesItemIdentity.Assign(
                                reasoning,
                                reasoningItem,
                                "rs",
                                itemOrdinalOffset + input.Count,
                                identity,
                                ReadJsonString(reasoningItem, "id"),
                                persist: persistItemIds);
                            input.Add(reasoningItem);
                        }
                        break;

                    case WebSearchToolCallContent:
                        break;

                    case WebSearchToolResultContent searchResult:
                        FlushMessage();
                        input.Add(ResponsesWebSearchMetadata.Read(searchResult));
                        break;

                    case FunctionCallContent call:
                        FlushMessage();
                        var customCall = TryCreateCustomToolCallItem(call, supportsFreeformTools, out var customItem);
                        if (!string.IsNullOrWhiteSpace(call.CallId))
                            callNames[call.CallId] = new ResponsesCallReference(call.Name, customCall);

                        var callItem = customCall ? customItem : CreateFunctionCallItem(call);
                        OpenAIResponsesItemIdentity.Assign(
                            call,
                            callItem,
                            customCall
                                ? "ctc"
                                : string.Equals(call.Name, IDeferredToolSearchMarker.CanonicalName, StringComparison.Ordinal)
                                    ? "tsc"
                                    : "fc",
                            itemOrdinalOffset + input.Count,
                            identity,
                            ReadJsonString(callItem, "id"),
                            persist: persistItemIds);
                        input.Add(callItem);
                        break;

                    case FunctionResultContent result:
                        FlushMessage();
                        callNames.TryGetValue(result.CallId, out var callReference);
                        if (callReference.Custom)
                        {
                            input.Add(CreateCustomToolCallOutputItem(result));
                            break;
                        }

                        var isToolSearchOutput =
                            string.Equals(callReference.Name, IDeferredToolSearchMarker.CanonicalName, StringComparison.Ordinal)
                            || IsToolSearchOutput(result.Result);
                        var resultItem = isToolSearchOutput
                            ? CreateToolSearchOutputItem(result)
                            : CreateFunctionCallOutputItem(result);
                        OpenAIResponsesItemIdentity.Assign(
                            result,
                            resultItem,
                            isToolSearchOutput ? "tso" : "fco",
                            itemOrdinalOffset + input.Count,
                            identity,
                            ReadJsonString(resultItem, "id"),
                            persist: persistItemIds);
                        input.Add(resultItem);
                        break;

                    default:
                        FlushTextPart();
                        contentParts.Add(CreateContentPartOrPlaceholder(message.Role, content));
                        break;
                }
            }

            FlushMessage();
        }

        if (addContinuationWhenEmpty
            && input.Count == 0
            && !string.IsNullOrWhiteSpace(options?.Instructions))
        {
            var continuation = new ChatMessage(ChatRole.User, "Continue.");
            var item = CreateMessageItem(ChatRole.User, "Continue.");
            OpenAIResponsesItemIdentity.Assign(
                continuation,
                item,
                "msg",
                itemOrdinalOffset + input.Count,
                messageItemOrdinal: 0,
                identity);
            input.Add(item);
        }

        SanitizeResponseItemIds(input);
        return new BuildInputResult(input, identity);
    }

    private static void SanitizeResponseItemIds(JsonArray input)
    {
        foreach (var item in input.OfType<JsonObject>())
        {
            if (ReadJsonString(item, "type") == "web_search_call")
                continue;
            if (!item.TryGetPropertyValue("id", out var idNode))
                continue;

            var id = idNode is JsonValue value && value.TryGetValue<string>(out var text)
                ? text
                : null;
            if (id is null || !IsPrefixedResponseItemId(id))
                item.Remove("id");
        }
    }

    private static bool IsPrefixedResponseItemId(string id)
    {
        var separator = id.IndexOf('_');
        return separator > 0 && separator < id.Length - 1;
    }

    private static JsonObject CreateMessageItem(ChatRole role, string text)
    {
        var contentParts = new JsonArray
        {
            CreateTextContentPart(role, text)
        };
        return CreateMessageItem(role, contentParts);
    }

    private static JsonObject CreateMessageItem(ChatRole role, JsonArray contentParts)
    {
        var itemRole = role == ChatRole.Assistant
            ? "assistant"
            : IsDeveloperRole(role)
                ? "developer"
                : "user";
        return new JsonObject
        {
            ["type"] = "message",
            ["role"] = itemRole,
            ["content"] = contentParts
        };
    }

    private static JsonObject CreateTextContentPart(ChatRole role, string text)
    {
        var textType = role == ChatRole.Assistant ? "output_text" : "input_text";
        return new JsonObject
        {
            ["type"] = textType,
            ["text"] = text
        };
    }

    private static bool IsDeveloperRole(ChatRole role) =>
        string.Equals(role.Value, "developer", StringComparison.OrdinalIgnoreCase);

    private static JsonObject CreateContentPartOrPlaceholder(ChatRole role, AIContent content)
    {
        if (role == ChatRole.User)
        {
            if (TryCreateUserImagePart(content, out var imagePart, out var placeholderText))
                return imagePart;
            if (!string.IsNullOrWhiteSpace(placeholderText))
                return CreateTextContentPart(role, placeholderText);
        }

        return CreateTextContentPart(role, DescribeUnsupportedContent(content));
    }

    private static bool TryCreateUserImagePart(
        AIContent content,
        out JsonObject part,
        out string? placeholderText)
    {
        part = null!;
        placeholderText = null;
        string? imageUri = null;

        switch (content)
        {
            case DataContent data when ModelImageInputPreparer.IsImageMediaType(data.MediaType):
                var prepared = ModelImageInputPreparer.Prepare(data);
                if (prepared.Content == null)
                {
                    placeholderText = prepared.PlaceholderText;
                    return false;
                }

                imageUri = CreateDataUri(prepared.Content);
                break;

            case UriContent uri when ModelImageInputPreparer.IsSupportedRemoteImageMediaType(uri.MediaType):
                imageUri = uri.Uri?.ToString();
                break;
        }

        if (string.IsNullOrWhiteSpace(imageUri))
            return false;

        part = new JsonObject
        {
            ["type"] = "input_image",
            ["image_url"] = imageUri
        };
        return true;
    }

    private static string CreateDataUri(DataContent content) =>
        $"data:{NormalizeMediaType(content.MediaType)};base64,{Convert.ToBase64String(content.Data.Span)}";

    private static JsonObject CreateFunctionCallItem(FunctionCallContent call)
    {
        if (string.Equals(call.Name, IDeferredToolSearchMarker.CanonicalName, StringComparison.Ordinal))
        {
            return new JsonObject
            {
                ["type"] = "tool_search_call",
                ["execution"] = "client",
                ["call_id"] = call.CallId,
                ["status"] = "completed",
                ["arguments"] = CreateToolSearchArgumentsObject(call.Arguments)
            };
        }

        var item = new JsonObject
        {
            ["type"] = "function_call",
            ["call_id"] = call.CallId,
            ["name"] = ResolveWireCallName(call),
            ["arguments"] = SerializeArguments(call.Arguments)
        };

        if (TryGetFunctionCallNamespace(call, out var functionNamespace))
            item["namespace"] = functionNamespace;

        return item;
    }

}
