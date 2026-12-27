using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

public sealed record ProviderMessageOrigin(string ProviderId, string Protocol, string Model);

public static class ProviderMessageProjection
{
    private const string OriginKey = "dotcraft.message.origin";

    public static void Stamp(ChatMessage message, ProviderMessageOrigin origin)
    {
        message.AdditionalProperties ??= new();
        message.AdditionalProperties[OriginKey] = JsonSerializer.SerializeToElement(origin);
    }

    public static ProviderMessageOrigin? ReadOrigin(ChatMessage message) =>
        GetOriginElement(message)?.Deserialize<ProviderMessageOrigin>();

    private static JsonElement? GetOriginElement(ChatMessage message) =>
        message.AdditionalProperties?.TryGetValue(OriginKey, out var value) == true
            && value is JsonElement { ValueKind: JsonValueKind.Object } element ? element : null;

    private static bool MatchesOrigin(ChatMessage message, ProviderMessageOrigin target) =>
        GetOriginElement(message) is { } origin
        && origin.TryGetProperty(nameof(target.ProviderId), out var provider) && provider.ValueEquals(target.ProviderId)
        && origin.TryGetProperty(nameof(target.Protocol), out var protocol) && protocol.ValueEquals(target.Protocol)
        && origin.TryGetProperty(nameof(target.Model), out var model) && model.ValueEquals(target.Model);

    public static IReadOnlyList<ChatMessage> Project(
        IReadOnlyList<ChatMessage> messages,
        ProviderMessageOrigin target)
    {
        List<ChatMessage>? projected = null;
        var callIds = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var i = 0; i < messages.Count; i++)
        {
            var original = messages[i];
            ChatMessage? message = original;
            if (original.Role == ChatRole.Assistant)
            {
                if (!MatchesOrigin(original, target))
                    message = ProjectAssistant(original, callIds);
                else if (callIds.Count > 0)
                {
                    foreach (var content in original.Contents)
                    {
                        if (content is FunctionCallContent call)
                            callIds.Remove(call.CallId);
                    }
                }
            }
            else if (callIds.Count > 0)
            {
                message = ProjectResults(original, callIds);
            }

            if (!ReferenceEquals(message, original))
                projected ??= messages.Take(i).ToList();
            if (message is not null)
                projected?.Add(message);
        }
        return projected ?? messages;
    }

    private static ChatMessage? ProjectAssistant(ChatMessage original, Dictionary<string, string> callIds)
    {
        var contents = new List<AIContent>(original.Contents.Count);
        foreach (var content in original.Contents)
        {
            if (content is FunctionCallContent call)
            {
                var callId = NormalizeCallId(call.CallId);
                callIds[call.CallId] = callId;
                var mappedCall = new FunctionCallContent(callId, call.Name, call.Arguments)
                {
                    InformationalOnly = call.InformationalOnly
                };
                if (ProviderFunctionCallMetadata.TryGetNamespace(call, out var toolNamespace))
                    mappedCall.AdditionalProperties = new() { [ProviderFunctionCallMetadata.NamespaceKey] = toolNamespace };
                if (call.AdditionalProperties?.TryGetValue("dotcraft.tool.provider_flat_name", out var flatName) == true)
                {
                    mappedCall.AdditionalProperties ??= new();
                    mappedCall.AdditionalProperties["dotcraft.tool.provider_flat_name"] = flatName;
                }
                if (ProviderFunctionCallMetadata.IsCustomToolCall(call))
                    ProviderFunctionCallMetadata.MarkCustomToolCall(mappedCall);
                contents.Add(mappedCall);
            }
            else if (content is TextContent text)
                contents.Add(new TextContent(text.Text));
            else if (content is FunctionResultContent result)
                contents.Add(ProjectResult(result, callIds));
            else if (content is DataContent or UriContent)
                contents.Add(content);
        }
        return contents.Count == 0 ? null : CopyMessage(original, contents);
    }

    private static ChatMessage ProjectResults(ChatMessage original, Dictionary<string, string> callIds)
    {
        var contents = original.Contents;
        for (var i = 0; i < contents.Count; i++)
        {
            if (contents[i] is not FunctionResultContent result || !callIds.ContainsKey(result.CallId))
                continue;

            var mapped = new List<AIContent>(contents.Count);
            foreach (var content in contents)
                mapped.Add(content is FunctionResultContent item ? ProjectResult(item, callIds) : content);
            return CopyMessage(original, mapped);
        }
        return original;
    }

    private static FunctionResultContent ProjectResult(
        FunctionResultContent result, IReadOnlyDictionary<string, string> callIds) =>
        new(callIds.TryGetValue(result.CallId, out var id) ? id : result.CallId, result.Result)
        {
            Exception = result.Exception
        };

    private static ChatMessage CopyMessage(ChatMessage original, IList<AIContent> contents) =>
        new(original.Role, contents)
        {
            AuthorName = original.AuthorName,
            CreatedAt = original.CreatedAt
        };

    private static string NormalizeCallId(string id) =>
        id.Length is > 0 and <= 64 && id.All(character => char.IsAsciiLetterOrDigit(character) || character is '_' or '-')
            ? id
            : $"call_{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(id)))[..48]}";
}
