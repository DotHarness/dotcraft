using System.Diagnostics.Metrics;
using DotCraft.Core.Telemetry;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tests.Telemetry;
using DotCraft.Tracing;
using Xunit;

namespace DotCraft.Tests.Skills;

public sealed class SkillViewToolTests : IDisposable
{
    private readonly string _tempRoot = Path.Combine(
        Path.GetTempPath(), "dotcraft-skillview-tool-tests", Guid.NewGuid().ToString("N"));
    private readonly SkillsLoader _skillsLoader;

    public SkillViewToolTests()
    {
        Directory.CreateDirectory(_tempRoot);
        _skillsLoader = new SkillsLoader(_tempRoot);
    }

    [Fact]
    public void SkillView_RecordsSkillReferencedOnlyOnSuccessfulLoad()
    {
        WriteSourceSkill("demo-skill", "Body.");
        var store = new TraceStore();
        var tool = new SkillViewTool(_skillsLoader, new TraceCollector(store));

        var previous = TracingChatClient.CurrentSessionKey;
        TracingChatClient.CurrentSessionKey = "thread-x";
        try
        {
            Assert.Contains("not found", tool.SkillView("missing-skill"));
            Assert.DoesNotContain(store.GetEvents("thread-x"), e => e.Type == TraceEventType.SkillReferenced);

            var result = tool.SkillView("demo-skill");
            Assert.Contains("Body.", result);

            var evt = Assert.Single(
                store.GetEvents("thread-x"), e => e.Type == TraceEventType.SkillReferenced);
            Assert.Equal("demo-skill", evt.ToolName);

        }
        finally
        {
            TracingChatClient.CurrentSessionKey = previous;
            TracingChatClient.ClearActiveSession("thread-x");
        }
    }

    [Theory]
    [InlineData("initial", "explicit")]
    [InlineData("guidance", "explicit")]
    [InlineData("none", "implicit")]
    public void SkillView_RecordsSuccessfulTurnLoadsWithBoundedMetadata(string refOrigin, string expectedType)
    {
        var skillName = $"telemetry-skill-{refOrigin}";
        WriteSourceSkill(skillName, "private skill instructions");
        var measurements = new List<(Instrument Instrument, long Value, Dictionary<string, object?> Tags)>();
        using var metrics = new MeterListener
        {
            InstrumentPublished = (instrument, listener) =>
            {
                if (instrument.Meter.Name == "DotCraft" && instrument.Name == "dotcraft.skill.invocation.count")
                    listener.EnableMeasurementEvents(instrument);
            }
        };
        metrics.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            var attributes = tags.ToArray().ToDictionary(pair => pair.Key, pair => pair.Value);
            if (Equals(attributes.GetValueOrDefault("dotcraft.skill.name"), skillName))
                measurements.Add((instrument, value, attributes));
        });
        metrics.Start();

        var tool = new SkillViewTool(_skillsLoader);
        Assert.Contains("private skill instructions", tool.SkillView(skillName));
        Assert.Empty(measurements);

        var input = new UserMessagePayload
        {
            NativeInputParts = [new() { Type = "skillRef", Name = $"${skillName.ToUpperInvariant()}" }]
        };
        var turn = new SessionTurn
        {
            Id = "test-turn",
            ThreadId = "test-thread",
            Input = refOrigin == "initial" ? new SessionItem { Type = ItemType.UserMessage, Payload = input } : null
        };
        var context = new ToolExecutionRuntimeContext
        {
            ThreadId = turn.ThreadId,
            TurnId = turn.Id,
            Turn = turn,
            NextItemSequence = () => 1,
            EmitItemStarted = _ => { },
            EmitItemCompleted = _ => { },
            SupportsToolExecutionLifecycle = true
        };
        var sink = new RecordingTelemetryEventSink();
        using var telemetry = RuntimeTelemetry.BeginTurn(new SessionThread { Id = turn.ThreadId }, turn, sink);
        using var scope = ToolExecutionRuntimeScope.Set(context);
        if (refOrigin == "guidance")
            context.NoteGuidanceSkillReferences(input);

        Assert.NotNull(_skillsLoader.LoadSkillBody(skillName));
        Assert.Contains("not found", tool.SkillView("missing-skill"));
        Assert.Empty(measurements);
        Assert.Contains("private skill instructions", tool.SkillView(skillName));

        var measurement = Assert.Single(measurements);
        Assert.IsType<Counter<long>>(measurement.Instrument);
        Assert.Equal("{invocation}", measurement.Instrument.Unit);
        Assert.Equal(1L, measurement.Value);
        Assert.Equal(3, measurement.Tags.Count);
        Assert.Equal(skillName, measurement.Tags["dotcraft.skill.name"]);
        Assert.Equal("workspace", measurement.Tags["dotcraft.skill.source"]);
        Assert.Equal(expectedType, measurement.Tags["dotcraft.invocation_type"]);

        var record = Assert.Single(sink.Events);
        Assert.Equal("dotcraft.skill_invocation", record.Name);
        Assert.Equal(turn.Id, record.Fields["dotcraft.turn.id"]);
        Assert.Equal(skillName, record.Fields["skill.name"]);
        Assert.Equal("workspace", record.Fields["skill.source"]);
        Assert.Equal(expectedType, record.Fields["invocation_type"]);
        Assert.False(record.Fields.ContainsKey("skill.plugin_id"));
        Assert.DoesNotContain("private skill instructions", string.Join(" ", record.Fields.Values));
    }

    private void WriteSourceSkill(string name, string body)
    {
        var skillDir = Path.Combine(_skillsLoader.WorkspaceSkillsPath, name);
        Directory.CreateDirectory(skillDir);
        File.WriteAllText(Path.Combine(skillDir, "SKILL.md"), ValidSkill(name, body));
    }

    private static string ValidSkill(string name, string body) =>
        $"""
        ---
        name: {name}
        description: Test skill for {name}
        version: 0.1.0
        ---

        # {name}

        {body}
        """;

    public void Dispose()
    {
        try { Directory.Delete(_tempRoot, recursive: true); }
        catch { }
    }
}
