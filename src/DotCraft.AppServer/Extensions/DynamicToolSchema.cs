using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.AppServer;

internal static class DynamicToolSchema
{
    private static readonly string[] CompositionKeywords = ["$ref", "anyOf", "oneOf", "allOf"];
    private static readonly string[] SchemaMapKeywords = ["properties", "$defs", "definitions"];
    private static readonly string[] SchemaListKeywords = ["anyOf", "oneOf", "allOf", "prefixItems"];

    public static JsonObject Normalize(JsonObject schema)
    {
        var normalized = schema.DeepClone().AsObject();
        normalized["type"] ??= "object";
        NormalizeNode(normalized);
        return normalized;
    }

    private static JsonNode? NormalizeChild(JsonNode? child)
    {
        if (child?.GetValueKind() is JsonValueKind.True or JsonValueKind.False)
            return new JsonObject();
        if (child is JsonObject schema)
            NormalizeNode(schema);
        return child;
    }

    private static void NormalizeNode(JsonObject schema)
    {
        if (schema["const"] is { } constant)
        {
            schema.Remove("const");
            schema["enum"] = new JsonArray(constant.DeepClone());
        }

        foreach (var keyword in SchemaMapKeywords)
        {
            if (schema[keyword] is not JsonObject children)
                continue;
            foreach (var name in children.Select(static child => child.Key).ToArray())
                Replace(children[name], child => children[name] = child);
        }

        foreach (var keyword in SchemaListKeywords)
        {
            if (schema[keyword] is not JsonArray children)
                continue;
            for (var index = 0; index < children.Count; index++)
                Replace(children[index], child => children[index] = child);
        }

        Replace(schema["items"], child => schema["items"] = child);
        if (schema["additionalProperties"] is JsonObject additionalProperties)
            NormalizeNode(additionalProperties);

        if (schema["type"] is null
            && !CompositionKeywords.Any(schema.ContainsKey)
            && InferType(schema) is { } type)
            schema["type"] = type;

        if (HasType(schema, "object") && schema["properties"] is null)
        {
            schema["properties"] = new JsonObject();
            schema["additionalProperties"] ??= true;
        }

        if (HasType(schema, "array") && schema["items"] is null)
            schema["items"] = new JsonObject();
    }

    private static void Replace(JsonNode? child, Action<JsonNode?> assign)
    {
        var normalized = NormalizeChild(child);
        if (!ReferenceEquals(normalized, child))
            assign(normalized);
    }

    private static string? InferType(JsonObject schema)
    {
        if (HasAny(schema, "properties", "required", "additionalProperties"))
            return "object";
        if (HasAny(schema, "items", "prefixItems"))
            return "array";
        if (schema.ContainsKey("format")
            || schema["enum"] is JsonArray values && values.All(static value => value?.GetValueKind() == JsonValueKind.String))
            return "string";
        return HasAny(schema, "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf")
            ? "number"
            : null;
    }

    private static bool HasAny(JsonObject schema, params string[] keywords) => keywords.Any(schema.ContainsKey);

    private static bool HasType(JsonObject schema, string type) => schema["type"] switch
    {
        JsonArray types => types.Any(value => value?.ToString() == type),
        { } single => single.ToString() == type,
        null => false
    };
}
