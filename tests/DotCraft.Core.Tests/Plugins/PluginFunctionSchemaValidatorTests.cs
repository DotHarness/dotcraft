using System.Text.Json.Nodes;
using DotCraft.Plugins;
using Xunit;

namespace DotCraft.Tests.Plugins;

public sealed class PluginFunctionSchemaValidatorTests
{
    [Fact]
    public void NullableGeneratedToolProperties_AcceptConcreteAndNullValuesButNotOtherTypes()
    {
        var schema = JsonNode.Parse(
            """
            {
              "type": "object",
              "properties": {
                "kind": { "type": ["string", "null"] },
                "enabled": { "type": ["boolean", "null"] },
                "dependencies": {
                  "type": ["array", "null"],
                  "items": { "type": "string" }
                }
              }
            }
            """)!.AsObject();

        Assert.True(PluginFunctionSchemaValidator.TryValidateSchema(schema, out var schemaMessage), schemaMessage);
        Assert.True(
            PluginFunctionSchemaValidator.TryValidateArguments(
                schema,
                new JsonObject
                {
                    ["kind"] = "review",
                    ["enabled"] = true,
                    ["dependencies"] = new JsonArray("task_1")
                },
                out var concreteMessage),
            concreteMessage);
        Assert.True(
            PluginFunctionSchemaValidator.TryValidateArguments(
                schema,
                new JsonObject
                {
                    ["kind"] = null,
                    ["enabled"] = null,
                    ["dependencies"] = null
                },
                out var nullMessage),
            nullMessage);
        Assert.False(
            PluginFunctionSchemaValidator.TryValidateArguments(
                schema,
                new JsonObject { ["kind"] = 42 },
                out var message));
        Assert.Contains("string, null", message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("""{"properties":{"a":{"type":"string"}}}""", false)]
    [InlineData("""{"properties":{"a":{"type":"string"}},"additionalProperties":true}""", true)]
    [InlineData("""{"properties":{"a":{"type":"string"}},"additionalProperties":{"type":"integer"}}""", true)]
    [InlineData("""{"properties":{"a":{"type":"string"}},"additionalProperties":{"type":"string"}}""", false)]
    [InlineData("""{"properties":{"extra":{}}}""", true)]
    [InlineData("""{"properties":{"extra":{"anyOf":[{"type":"integer"},{"type":"string"}]}}}""", true)]
    public void PropertiesWithoutADeclaredType_FollowTheSchema(string schema, bool accepted)
    {
        Assert.Equal(accepted, PluginFunctionSchemaValidator.TryValidateArguments(
            JsonNode.Parse(schema)!.AsObject(), new JsonObject { ["extra"] = 1 }, out _));
    }

    [Fact]
    public void RequiredKeysWithoutDeclaredProperties_ValidateWhenAdditionalPropertiesAreAllowed()
    {
        var schema = JsonNode.Parse("""{"type":"object","properties":{},"required":["id"],"additionalProperties":true}""")!.AsObject();

        Assert.True(PluginFunctionSchemaValidator.TryValidateSchema(schema, out var schemaMessage), schemaMessage);
        Assert.False(PluginFunctionSchemaValidator.TryValidateArguments(schema, new JsonObject(), out _));
        Assert.True(PluginFunctionSchemaValidator.TryValidateArguments(schema, new JsonObject { ["id"] = 42 }, out var argMessage), argMessage);
    }
}
