using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Context.Compaction;
using DotCraft.Configuration;
using DotCraft.Plugins;
using Microsoft.Extensions.AI;
using DotCraft.Sessions;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ThreadStoreSerializationTests
{
    [Fact]
    public void ModelHistory_RoundTrip_RestoresFunctionResultAsOwnedContentsWithoutFlatteningImage()
    {
        var message = new ChatMessage(ChatRole.Tool, (IList<AIContent>)
            [
                new FunctionResultContent("call-1", new List<AIContent>
                {
                    new TextContent("screenshot"),
                    new DataContent(new byte[250_000], "image/png")
                })
            ]);
        var codec = new ModelHistoryCodec();
        var serialized = JsonSerializer.Serialize(codec.Encode(message), SessionJsonOptions.Default);
        var restored = codec.Decode(JsonSerializer.Deserialize<ModelHistoryMessage>(serialized, SessionJsonOptions.Default)!);

        var toolResult = Assert.Single(restored.Contents.OfType<FunctionResultContent>());
        var restoredContents = Assert.IsAssignableFrom<IList<AIContent>>(toolResult.Result);
        Assert.IsType<DataContent>(restoredContents[1]);
        var restoredEstimate = MessageTokenEstimator.Estimate([restored]);
        Assert.InRange(restoredEstimate, 2_000, 20_000);
    }

    [Fact]
    public void SessionPersistenceJsonOptions_SerializesToolCallDeltaContent()
    {
        List<AIContent> contents =
        [
            new ToolCallArgumentsDeltaContent
            {
                ToolCallIndex = 0,
                ToolName = "WriteFile",
                CallId = "call-1",
                ArgumentsDelta = "{\"path\":\"a.txt\"}"
            }
        ];

        var json = JsonSerializer.Serialize(contents, SessionPersistenceJsonOptions.Default);
        var roundTrip = JsonSerializer.Deserialize<List<AIContent>>(json, SessionPersistenceJsonOptions.Default);
        Assert.NotNull(roundTrip);

        var content = Assert.Single(roundTrip);
        var delta = Assert.IsType<ToolCallArgumentsDeltaContent>(content);
        Assert.Equal("WriteFile", delta.ToolName);
        Assert.Equal("call-1", delta.CallId);
        Assert.Equal("{\"path\":\"a.txt\"}", delta.ArgumentsDelta);
    }

    [Fact]
    public void SessionPersistenceJsonOptions_UnknownAiContent_FallsBackWithoutThrowing()
    {
        AIContent content = new UnknownTestAiContent
        {
            Name = "custom"
        };

        var exception = Record.Exception(() =>
            JsonSerializer.Serialize(content, SessionPersistenceJsonOptions.Default));

        Assert.Null(exception);
    }

    [Theory]
    [InlineData("extraHigh", ModelReasoningEffort.ExtraHigh)]
    [InlineData("extra_high", ModelReasoningEffort.ExtraHigh)]
    [InlineData("xhigh", ModelReasoningEffort.ExtraHigh)]
    [InlineData("max", ModelReasoningEffort.Max)]
    public void SessionPersistenceJsonOptions_ReadsReasoningEffortStringsAndAliases(
        string rawEffort,
        ModelReasoningEffort expected)
    {
        var json = $$"""
            {
              "reasoning": {
                "enabled": true,
                "effort": "{{rawEffort}}",
                "output": "full"
              }
            }
            """;

        var config = JsonSerializer.Deserialize<ThreadConfiguration>(json, SessionPersistenceJsonOptions.Default);

        Assert.NotNull(config?.Reasoning);
        Assert.Equal(expected, config!.Reasoning!.Effort);
        Assert.Equal(ReasoningOutput.Full, config.Reasoning.Output);
    }

    [Theory]
    [InlineData(ModelReasoningEffort.ExtraHigh, "extraHigh")]
    [InlineData(ModelReasoningEffort.Ultra, "ultra")]
    public void SessionJsonOptions_WritesCanonicalReasoningStrings(ModelReasoningEffort effort, string expected)
    {
        var config = new ThreadConfiguration
        {
            Reasoning = new()
            {
                Enabled = true,
                Effort = effort,
                Output = ReasoningOutput.Summary
            }
        };

        var json = JsonSerializer.Serialize(config, SessionJsonOptions.Default);

        using var document = JsonDocument.Parse(json);
        Assert.Equal(expected, document.RootElement.GetProperty("reasoning").GetProperty("effort").GetString());
        Assert.Equal("summary", document.RootElement.GetProperty("reasoning").GetProperty("output").GetString());
    }

    [Fact]
    public void LongToolText_PreservesJsonBytesAndUnicodeAcrossSegments()
    {
        var text = new string('x', 2047) + "\U0001F680\r\n\"\\\t<>&" + new string('文', 32_768);
        var payload = new ToolResultPayload
        {
            Result = text,
            ContentItems = [new PluginFunctionContentItem { Text = text }, new() { Type = "image", DataBase64 = new string('+', 8192) }]
        };

        var bytes = JsonSerializer.SerializeToUtf8Bytes(payload, SessionJsonOptions.Default);
        Assert.Equal(JsonSerializer.SerializeToUtf8Bytes(payload, JsonSerializerOptions.Web), bytes);
        var restored = JsonSerializer.Deserialize<ToolResultPayload>(bytes, SessionJsonOptions.Default)!;
        Assert.Equal(text, restored.Result);
        Assert.Equal(payload.ContentItems, restored.ContentItems);
    }

    [Fact]
    public void CappedToolOutput_PreservesBothFieldsAndUnicodeBoundaries()
    {
        var text = string.Concat(Enumerable.Repeat("文\U0001F680", 20_000));
        var item = new SessionItem
        {
            Type = ItemType.ToolResult,
            Payload = new ToolResultPayload
            {
                Result = text, ContentItems = [new PluginFunctionContentItem { Text = text }]
            }
        };

        var capped = RolloutPersistencePolicy.CapItemPayloadForPersistence(item).AsToolResult!;
        Assert.Equal(text, item.AsToolResult!.Result);
        Assert.Same(capped.Result, Assert.Single(capped.ContentItems!).Text);
        Assert.Contains("[truncated from 60000 chars]", capped.Result);
        Assert.True(new System.Text.UTF8Encoding(false, true).GetByteCount(capped.Result) <= RolloutPersistencePolicy.ToolResultMaxBytes);
    }

    private sealed class UnknownTestAiContent : AIContent
    {
        public string Name { get; init; } = string.Empty;
    }
}
