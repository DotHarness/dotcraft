using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Plugins;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class ThreadObservationCopyTests
{
    [Fact]
    public void Upsert_DynamicToolCallKeepsTextButIsolatesPublishedData()
    {
        var text = new string('文', 4096);
        var content = new List<PluginFunctionContentItem> { new() { Text = text } };
        var arguments = new JsonObject { ["lines"] = new JsonArray(text) };
        var options = new JsonObject { ["view"] = "preview" };
        var data = new JsonArray(1, 2);
        var source = new SessionItem
        {
            Id = "call", TurnId = "turn", Type = ItemType.DynamicToolCall, Status = ItemStatus.Completed,
            InvocationOrigin = "code_mode", InvocationSourceId = "cell_1",
            Payload = new DynamicToolCallPayload
            {
                Status = "completed", Arguments = arguments, ContentItems = content, StructuredContent = data,
                Presentation = new ToolPresentationPayload { Options = options }
            }
        };
        var expected = JsonSerializer.Serialize(source, SessionJsonOptions.Default);
        var items = new ThreadObservationItems();
        items.Upsert(source);

        source.Status = ItemStatus.Started;
        arguments["lines"]![0] = "changed";
        options.Clear();
        content.Clear();
        data.Clear();

        var snapshot = Assert.Single(items.Capture(ThreadObservationView.Full, [], out _));
        Assert.Equal(expected, JsonSerializer.Serialize(snapshot, SessionJsonOptions.Default));
        Assert.Same(text, Assert.Single(snapshot.AsDynamicToolCall!.ContentItems!).Text);
    }

    [Fact]
    public void Capture_ToolResultSharesTextButIsolatesEachSnapshot()
    {
        var text = new string('x', 4096);
        var items = new ThreadObservationItems();
        items.Upsert(new SessionItem
        {
            Id = "result", TurnId = "turn", Type = ItemType.ToolResult, Status = ItemStatus.Completed,
            Payload = new ToolResultPayload
            {
                Result = text, ContentItems = [new PluginFunctionContentItem { Text = text }],
                Presentation = new ToolPresentationPayload { Options = new JsonObject { ["mode"] = "diff" } },
                StructuredContent = new JsonObject { ["changes"] = new JsonArray(text) },
                Meta = new JsonObject { ["host"] = "local" }
            }
        });

        ToolResultPayload Capture() => Assert.Single(items.Capture(ThreadObservationView.Full, [], out _)).AsToolResult!;
        var first = Capture();
        first.Presentation!.Options!.Clear();
        first.StructuredContent!["changes"]![0] = "changed";
        first.Meta!["host"] = "changed";

        var next = Capture();
        Assert.Same(text, next.Result);
        Assert.Same(text, Assert.Single(next.ContentItems!).Text);
        Assert.NotSame(first.ContentItems, next.ContentItems);
        Assert.Equal("diff", next.Presentation!.Options!["mode"]!.GetValue<string>());
        Assert.Equal(text, next.StructuredContent!["changes"]![0]!.GetValue<string>());
        Assert.Equal("local", next.Meta!["host"]!.GetValue<string>());
    }
}
