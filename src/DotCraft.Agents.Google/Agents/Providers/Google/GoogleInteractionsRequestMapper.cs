using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal static class GoogleInteractionsRequestMapper
{
    internal const string SkipThoughtSignatureSentinel = "skip_thought_signature_validator";

    public static JsonObject BuildRequest(
        string modelId,
        IEnumerable<ChatMessage> messages,
        ChatOptions? options,
        EffectiveModelRuntime runtime,
        IGoogleInteractionsAuthStrategy authStrategy,
        bool stream)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(modelId);
        ArgumentNullException.ThrowIfNull(messages);

        var normalizedModel = GoogleInteractionsEndpoint.NormalizeModelId(modelId);
        var messageList = messages as IReadOnlyList<ChatMessage> ?? messages.ToArray();

        var request = new JsonObject
        {
            ["model"] = normalizedModel,
            ["store"] = false,
            ["stream"] = stream
        };

        var systemInstruction = BuildSystemInstruction(options?.Instructions, messageList);
        if (!string.IsNullOrWhiteSpace(systemInstruction))
            request["system_instruction"] = systemInstruction;

        var tools = BuildTools(options?.Tools);
        if (tools is { Count: > 0 })
            request["tools"] = tools;

        var generationConfig = BuildGenerationConfig(normalizedModel, options, runtime, tools is { Count: > 0 }, authStrategy);
        if (generationConfig.Count > 0)
            request["generation_config"] = generationConfig;

        var responseFormat = BuildResponseFormat(options?.ResponseFormat);
        if (responseFormat is not null)
            request["response_format"] = responseFormat;

        request["input"] = BuildInputSteps(messageList);
        return request;
    }

    private static string? BuildSystemInstruction(string? optionInstructions, IReadOnlyList<ChatMessage> messages)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(optionInstructions))
            parts.Add(optionInstructions.Trim());

        foreach (var message in messages)
        {
            if (message.Role != ChatRole.System)
                continue;
            var text = ExtractText(message.Contents);
            if (!string.IsNullOrWhiteSpace(text))
                parts.Add(text);
        }

        return parts.Count > 0 ? string.Join("\n\n", parts) : null;
    }

    private static JsonArray BuildInputSteps(IReadOnlyList<ChatMessage> messages)
    {
        var steps = new JsonArray();
        var callNamesById = new Dictionary<string, string>(StringComparer.Ordinal);
        var syntheticCallCounter = 0;

        foreach (var message in messages)
        {
            if (message.Role == ChatRole.System)
                continue;

            if (message.Role == ChatRole.User)
            {
                var content = BuildUserContentArray(message.Contents);
                if (content.Count > 0)
                {
                    steps.Add(new JsonObject
                    {
                        ["type"] = "user_input",
                        ["content"] = content
                    });
                }
                continue;
            }

            if (message.Role == ChatRole.Assistant)
            {
                var hasSignedThought = false;
                foreach (var item in message.Contents)
                {
                    switch (item)
                    {
                        case TextReasoningContent reasoning:
                        {
                            var hasSignature = !string.IsNullOrWhiteSpace(reasoning.ProtectedData);
                            var hasSummary = !string.IsNullOrWhiteSpace(reasoning.Text);
                            if (!hasSignature && !hasSummary)
                                break;

                            var thought = new JsonObject { ["type"] = "thought" };
                            if (hasSignature)
                            {
                                thought["signature"] = reasoning.ProtectedData;
                                hasSignedThought = true;
                            }
                            if (hasSummary)
                            {
                                thought["summary"] = new JsonArray
                                {
                                    new JsonObject { ["type"] = "text", ["text"] = reasoning.Text }
                                };
                            }
                            steps.Add(thought);
                            break;
                        }
                        case TextContent text when !string.IsNullOrEmpty(text.Text):
                        {
                            var textNode = new JsonObject { ["type"] = "text", ["text"] = text.Text };
                            if (steps.Count > 0
                                && steps[^1] is JsonObject prev
                                && string.Equals(prev["type"]?.GetValue<string>(), "model_output", StringComparison.Ordinal)
                                && prev["content"] is JsonArray prevContent)
                            {
                                prevContent.Add(textNode);
                            }
                            else
                            {
                                steps.Add(new JsonObject
                                {
                                    ["type"] = "model_output",
                                    ["content"] = new JsonArray { textNode }
                                });
                            }
                            break;
                        }
                        case FunctionCallContent call:
                        {
                            if (!hasSignedThought)
                            {
                                steps.Add(new JsonObject
                                {
                                    ["type"] = "thought",
                                    ["signature"] = SkipThoughtSignatureSentinel
                                });
                                hasSignedThought = true;
                            }

                            var callId = string.IsNullOrWhiteSpace(call.CallId)
                                ? $"call_{++syntheticCallCounter}"
                                : call.CallId;
                            callNamesById[callId] = call.Name;

                            steps.Add(new JsonObject
                            {
                                ["type"] = "function_call",
                                ["id"] = callId,
                                ["name"] = call.Name,
                                ["arguments"] = SerializeArgumentsObject(call.Arguments)
                            });
                            break;
                        }
                    }
                }
                continue;
            }

            foreach (var result in message.Contents.OfType<FunctionResultContent>())
            {
                var callId = result.CallId ?? string.Empty;
                callNamesById.TryGetValue(callId, out var toolName);
                if (string.IsNullOrWhiteSpace(toolName)
                    && result.AdditionalProperties?.TryGetValue("name", out var propName) == true)
                {
                    toolName = propName?.ToString();
                }

                var step = new JsonObject
                {
                    ["type"] = "function_result",
                    ["call_id"] = callId,
                    ["name"] = string.IsNullOrWhiteSpace(toolName) ? "tool" : toolName,
                    ["result"] = BuildFunctionResultValue(result)
                };
                if (result.Exception is not null)
                    step["is_error"] = true;
                steps.Add(step);
            }
        }

        return steps;
    }

    private static JsonArray BuildUserContentArray(IList<AIContent> contents)
    {
        var array = new JsonArray();
        foreach (var item in contents)
        {
            var node = ConvertMediaOrTextContent(item);
            if (node is not null)
                array.Add(node);
        }
        return array;
    }

    private static JsonNode BuildFunctionResultValue(FunctionResultContent result)
    {
        if (result.Result is IEnumerable<AIContent> contentItems)
        {
            var items = contentItems as IReadOnlyList<AIContent> ?? contentItems.ToArray();
            var hasBinary = items.Any(static c => c is DataContent);
            if (hasBinary)
            {
                var array = new JsonArray();
                foreach (var item in items)
                {
                    var converted = ConvertMediaOrTextContent(item);
                    if (converted is not null)
                        array.Add(converted);
                }
                if (array.Count > 0)
                    return array;
            }

            var joined = ExtractText(items);
            return JsonValue.Create(joined);
        }

        if (result.Result is string text)
            return JsonValue.Create(text);

        if (result.Result is JsonElement element)
        {
            return element.ValueKind == JsonValueKind.String
                ? JsonValue.Create(element.GetString() ?? string.Empty)
                : JsonValue.Create(element.GetRawText());
        }

        if (result.Result is null)
            return JsonValue.Create(result.Exception?.Message ?? string.Empty);

        return JsonValue.Create(JsonSerializer.Serialize(result.Result));
    }

    private static JsonObject? ConvertMediaOrTextContent(AIContent content)
    {
        switch (content)
        {
            case TextContent text when !string.IsNullOrEmpty(text.Text):
                return new JsonObject { ["type"] = "text", ["text"] = text.Text };

            case DataContent data when data.Data.Length > 0:
            {
                var mediaType = data.MediaType ?? "application/octet-stream";
                var kind = mediaType switch
                {
                    var m when m.StartsWith("image/", StringComparison.OrdinalIgnoreCase) => "image",
                    var m when m.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) => "audio",
                    var m when m.StartsWith("video/", StringComparison.OrdinalIgnoreCase) => "video",
                    _ => "document"
                };
                return new JsonObject
                {
                    ["type"] = kind,
                    ["mime_type"] = mediaType,
                    ["data"] = Convert.ToBase64String(data.Data.Span)
                };
            }

            default:
                return null;
        }
    }

    private static JsonArray? BuildTools(IList<AITool>? tools)
    {
        if (tools is null || tools.Count == 0)
            return null;

        var result = new JsonArray();
        foreach (var tool in tools)
        {
            if (tool is not AIFunctionDeclaration function)
                continue;

            var declaration = new JsonObject
            {
                ["type"] = "function",
                ["name"] = function.Name
            };
            if (!string.IsNullOrWhiteSpace(function.Description))
                declaration["description"] = function.Description;

            declaration["parameters"] = SanitizeToolSchema(function.JsonSchema);
            result.Add(declaration);
        }
        return result.Count > 0 ? result : null;
    }

    private static JsonObject SanitizeToolSchema(JsonElement schema)
    {
        if (schema.ValueKind != JsonValueKind.Object)
        {
            return new JsonObject
            {
                ["type"] = "object",
                ["properties"] = new JsonObject()
            };
        }

        var node = JsonNode.Parse(schema.GetRawText()) as JsonObject ?? new JsonObject();
        node.Remove("$schema");
        if (!node.ContainsKey("type"))
            node["type"] = "object";
        return node;
    }

    private static JsonObject BuildGenerationConfig(
        string modelId,
        ChatOptions? options,
        EffectiveModelRuntime runtime,
        bool hasTools,
        IGoogleInteractionsAuthStrategy authStrategy)
    {
        var config = new JsonObject();

        var maxOutputTokens = options?.MaxOutputTokens
            ?? runtime.MaxOutputTokens
            ?? ModelProviderDefaults.DefaultGoogleMaxOutputTokens;
        if (maxOutputTokens > 0)
            config["max_output_tokens"] = maxOutputTokens;

        if (options?.StopSequences is { Count: > 0 } stops)
        {
            var stopArray = new JsonArray();
            foreach (var stop in stops)
            {
                if (!string.IsNullOrEmpty(stop))
                    stopArray.Add(stop);
            }
            if (stopArray.Count > 0)
                config["stop_sequences"] = stopArray;
        }

        if (!authStrategy.StripSamplingParameters && options?.Seed is long seed and >= int.MinValue and <= int.MaxValue)
            config["seed"] = (int)seed;

        if (hasTools && options?.ToolMode is { } toolMode)
        {
            var mappedChoice = toolMode switch
            {
                NoneChatToolMode => "none",
                RequiredChatToolMode => "any",
                AutoChatToolMode => "auto",
                _ => null
            };
            if (mappedChoice is not null)
                config["tool_choice"] = mappedChoice;
        }

        var thinking = ResolveThinkingConfig(modelId, options);
        if (thinking.Level is not null)
            config["thinking_level"] = thinking.Level;
        if (thinking.Summaries is not null)
            config["thinking_summaries"] = thinking.Summaries;

        return config;
    }

    internal static (string? Level, string? Summaries) ResolveThinkingConfig(string modelId, ChatOptions? options)
    {
        var resolvedEffort = ProviderReasoningOptions.Resolve(options);
        var reasoningConfigured = options?.Reasoning is not null || resolvedEffort is not null;
        var outputMode = options?.Reasoning?.Output;
        var alwaysThinks = IsAlwaysThinkingGeminiModel(modelId);

        if (!reasoningConfigured)
        {
            return alwaysThinks
                ? (DefaultThinkingLevel(modelId), "auto")
                : (null, null);
        }

        if (resolvedEffort == ProviderReasoningEffort.None)
        {
            return alwaysThinks
                ? (ClampThinkingLevel(modelId, ProviderReasoningEffort.Low), "none")
                : (SupportsMinimalThinking(modelId) ? "minimal" : null, "none");
        }

        var effectiveEffort = resolvedEffort ?? ProviderReasoningEffort.Medium;
        var level = ClampThinkingLevel(modelId, effectiveEffort);
        var summaries = outputMode == ReasoningOutput.None ? "none" : "auto";
        return (level, summaries);
    }

    internal static string ClampThinkingLevel(string modelId, ProviderReasoningEffort effort)
    {
        if (SupportsXHighThinking(modelId))
        {
            return effort switch
            {
                ProviderReasoningEffort.Low => "low",
                ProviderReasoningEffort.Medium => "medium",
                ProviderReasoningEffort.High => "high",
                ProviderReasoningEffort.ExtraHigh or ProviderReasoningEffort.Max => "xhigh",
                _ => "low"
            };
        }

        if (SupportsMinimalThinking(modelId))
        {
            return effort switch
            {
                ProviderReasoningEffort.None => "minimal",
                ProviderReasoningEffort.Low => "low",
                ProviderReasoningEffort.Medium => "medium",
                _ => "high"
            };
        }

        return effort switch
        {
            ProviderReasoningEffort.Low => "low",
            ProviderReasoningEffort.Medium => "medium",
            _ => "high"
        };
    }

    private static bool IsAlwaysThinkingGeminiModel(string modelId) =>
        modelId.StartsWith("gemini-4-", StringComparison.OrdinalIgnoreCase);

    private static bool SupportsXHighThinking(string modelId) =>
        modelId.StartsWith("gemini-4-neon", StringComparison.OrdinalIgnoreCase)
        || modelId.StartsWith("gemini-4-hydrogen", StringComparison.OrdinalIgnoreCase)
        || modelId.StartsWith("gemini-helium", StringComparison.OrdinalIgnoreCase);

    private static bool SupportsMinimalThinking(string modelId) =>
        modelId.Contains("flash-lite", StringComparison.OrdinalIgnoreCase)
        || modelId.StartsWith("gemini-helium", StringComparison.OrdinalIgnoreCase);

    private static string DefaultThinkingLevel(string modelId) =>
        modelId.StartsWith("gemini-4-", StringComparison.OrdinalIgnoreCase) ? "high" : "medium";

    private static JsonObject? BuildResponseFormat(ChatResponseFormat? format)
    {
        if (format is not ChatResponseFormatJson jsonFormat)
            return null;

        var node = new JsonObject
        {
            ["type"] = "text",
            ["mime_type"] = "application/json"
        };
        if (jsonFormat.Schema is { ValueKind: JsonValueKind.Object } schema)
            node["schema"] = JsonNode.Parse(schema.GetRawText());
        return node;
    }

    private static JsonObject SerializeArgumentsObject(IDictionary<string, object?>? arguments)
    {
        if (arguments is null || arguments.Count == 0)
            return new JsonObject();

        var node = JsonSerializer.SerializeToNode(arguments) as JsonObject;
        return node ?? new JsonObject();
    }

    private static string ExtractText(IEnumerable<AIContent> contents)
    {
        var sb = new StringBuilder();
        foreach (var text in contents.OfType<TextContent>())
        {
            if (string.IsNullOrEmpty(text.Text))
                continue;
            if (sb.Length > 0)
                sb.Append('\n');
            sb.Append(text.Text);
        }
        return sb.ToString();
    }
}
