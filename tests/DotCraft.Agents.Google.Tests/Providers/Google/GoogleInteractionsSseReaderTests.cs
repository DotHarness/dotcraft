using System.Text;
using System.Text.Json;
using DotCraft.Agents;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Providers.Google;

public sealed class GoogleInteractionsSseReaderTests
{
    [Fact]
    public async Task ReadStreamingAsync_ReconstructsThoughtsSignaturesToolCallsAndUsage()
    {
        var sse = string.Join("\n\n",
            ": keep-alive",
            """data: {"event_type":"interaction.created","interaction":{"id":"v1_int_42","status":"in_progress"}}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"thought"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_summary","content":{"type":"text","text":"Plan step 1. "}}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_summary","content":{"type":"text","text":"Call tool."}}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_signature","signature":"sig_part_1"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_signature","signature":"_part_2"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"step.start","index":1,"step":{"type":"function_call","id":"fc_1","name":"read_file"}}""",
            """data: {"event_type":"step.delta","index":1,"delta":{"type":"arguments_delta","arguments":"{\"path\":"}}""",
            """data: {"event_type":"step.delta","index":1,"delta":{"type":"arguments_delta","arguments":"\"README.md\"}"}}""",
            """data: {"event_type":"step.stop","index":1}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"v1_int_42","status":"requires_action","usage":{"total_input_tokens":120,"total_cached_tokens":40,"total_output_tokens":30,"total_thought_tokens":50,"total_tokens":200}}}""",
            "data: [DONE]",
            "");

        await using var stream = new MemoryStream(Encoding.UTF8.GetBytes(sse));
        var updates = new List<ChatResponseUpdate>();
        await foreach (var update in GoogleInteractionsSseReader.ReadStreamingAsync(stream, "gemini-4-hydrogen", CancellationToken.None))
            updates.Add(update);

        var argDeltas = updates.SelectMany(u => u.Contents).OfType<ToolCallArgumentsDeltaContent>().ToList();
        Assert.Equal(3, argDeltas.Count);
        Assert.Equal("read_file", argDeltas[0].ToolName);
        Assert.Equal("fc_1", argDeltas[0].CallId);
        Assert.Equal("{\"path\":\"README.md\"}", string.Concat(argDeltas.Select(d => d.ArgumentsDelta)));

        var aggregated = updates.ToAgentResponse();
        Assert.Equal("v1_int_42", aggregated.ResponseId);
        Assert.Equal(ChatFinishReason.ToolCalls, aggregated.FinishReason);

        var message = Assert.Single(aggregated.Messages);
        var reasoning = Assert.Single(message.Contents.OfType<TextReasoningContent>());
        Assert.Equal("Plan step 1. Call tool.", reasoning.Text);
        Assert.Equal("sig_part_1_part_2", reasoning.ProtectedData);

        var call = Assert.Single(message.Contents.OfType<FunctionCallContent>());
        Assert.Equal("fc_1", call.CallId);
        Assert.Equal("read_file", call.Name);
        Assert.Equal("README.md", ((JsonElement)call.Arguments!["path"]!).GetString());

        Assert.NotNull(aggregated.Usage);
        Assert.Equal(120, aggregated.Usage!.InputTokenCount);
        Assert.Equal(40, aggregated.Usage.CachedInputTokenCount);
        Assert.Equal(80, aggregated.Usage.OutputTokenCount);
        Assert.Equal(50, aggregated.Usage.ReasoningTokenCount);
        Assert.Equal(200, aggregated.Usage.TotalTokenCount);
    }

    [Fact]
    public async Task ReadStreamingAsync_ThrowsWhenStreamClosesBeforeCompletion()
    {
        var sse = """
            data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}

            data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Partial"}}

            """;

        await using var stream = new MemoryStream(Encoding.UTF8.GetBytes(sse));
        await Assert.ThrowsAsync<IOException>(async () =>
        {
            await foreach (var _ in GoogleInteractionsSseReader.ReadStreamingAsync(stream, "gemini-4-hydrogen", CancellationToken.None))
            {
            }
        });
    }

    [Fact]
    public async Task ReadStreamingAsync_ThrowsApiExceptionOnSseErrorEvent()
    {
        var sse = """
            data: {"event_type":"error","error":{"code":"RESOURCE_EXHAUSTED","message":"You have reached today's Gemini limit."}}

            """;

        await using var stream = new MemoryStream(Encoding.UTF8.GetBytes(sse));
        var ex = await Assert.ThrowsAsync<GoogleInteractionsApiException>(async () =>
        {
            await foreach (var _ in GoogleInteractionsSseReader.ReadStreamingAsync(stream, "gemini-4-hydrogen", CancellationToken.None))
            {
            }
        });

        Assert.Contains("today's Gemini limit", ex.Message, StringComparison.Ordinal);
        var classified = GoogleInteractionsFailureClassifier.Instance.Classify(ex);
        Assert.Equal(ProviderFailureKind.UsageLimitExceeded, classified.Kind);
        Assert.True(classified.IsTerminal);
    }

    [Fact]
    public async Task ReadStreamingAsync_NormalizesBlankResponseIdAndAdoptsStatusUpdateFields()
    {
        var sse = string.Join("\n\n",
            """data: {"event_type":"interaction.created","interaction":{"id":"","status":"in_progress"}}""",
            """data: {"event_type":"interaction.status_update","interaction_id":"v1_from_status","status":"in_progress","usage":{"total_input_tokens":50,"total_cached_tokens":20,"total_output_tokens":10,"total_thought_tokens":5}}""",
            """data: {"event_type":"step.start","index":0,"step":{"type":"model_output"}}""",
            """data: {"event_type":"step.delta","index":0,"delta":{"type":"text","text":"Done"}}""",
            """data: {"event_type":"step.stop","index":0}""",
            """data: {"event_type":"interaction.completed","interaction":{"id":"","status":"completed"}}""",
            "");

        await using var stream = new MemoryStream(Encoding.UTF8.GetBytes(sse));
        var updates = new List<ChatResponseUpdate>();
        await foreach (var update in GoogleInteractionsSseReader.ReadStreamingAsync(stream, "gemini-4-hydrogen", CancellationToken.None))
            updates.Add(update);

        var aggregated = updates.ToAgentResponse();
        Assert.Equal("v1_from_status", aggregated.ResponseId);
        Assert.NotNull(aggregated.Usage);
        Assert.Equal(50, aggregated.Usage!.InputTokenCount);
        Assert.Equal(20, aggregated.Usage.CachedInputTokenCount);
        Assert.Equal(15, aggregated.Usage.OutputTokenCount);
        Assert.Equal(5, aggregated.Usage.ReasoningTokenCount);
    }
}
