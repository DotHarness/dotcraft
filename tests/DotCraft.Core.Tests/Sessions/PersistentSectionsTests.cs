using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Context.WorldState;
using DotCraft.Sessions;
using Xunit;

namespace DotCraft.Core.Tests.Sessions;

public sealed class PersistentSectionsTests
{
    private static readonly DateTimeOffset Start = new(2026, 12, 12, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void PersistentMode_StatesUnifiedInstructions_ReplacesAndRetiresInsideTag()
    {
        var section = new PersistentModeSection();
        var withApproval = Context() with { PersistentModeInstructions = PersistentModeSection.Render("RequestUserInputAsync") };
        var withoutApproval = Context() with { PersistentModeInstructions = PersistentModeSection.Render(null) };

        var first = section.RenderDiff(withApproval, PreviousSectionState.Absent)!;
        Assert.StartsWith("<persistent_mode>\n", first);
        Assert.EndsWith("\n</persistent_mode>", first);
        Assert.Contains("## Persistence", first);
        Assert.Contains("via RequestUserInputAsync", first);
        Assert.Contains("TodoWrite", first);
        Assert.DoesNotContain("sleep", first, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("update_up_next", first, StringComparison.OrdinalIgnoreCase);

        Assert.Null(section.RenderDiff(Context(), PreviousSectionState.Absent));

        var replaced = section.RenderDiff(withoutApproval, PreviousSectionState.Known(section.Snapshot(withApproval)))!;
        Assert.StartsWith("<persistent_mode>\nThese persistent-mode instructions replace", replaced);
        Assert.EndsWith("\n</persistent_mode>", replaced);
        Assert.DoesNotContain("via RequestUserInputAsync", replaced);

        var retired = section.RenderDiff(Context(), PreviousSectionState.Known(section.Snapshot(withoutApproval)))!;
        Assert.StartsWith("<persistent_mode>\n", retired);
        Assert.Contains("no longer apply", retired);
        Assert.EndsWith("\n</persistent_mode>", retired);
    }

    [Fact]
    public void TurnBudget_RestatesOnlyTheDeadline_WhenTheSameTurnRenews()
    {
        var section = new PersistentTurnBudgetSection();
        var clock = new PersistentTurnClock(clientDeadline: true, Start);

        var first = Budget("turn-1", clock.DeadlineAt(Start.AddHours(1)));
        var full = section.RenderDiff(first, PreviousSectionState.Absent)!;
        Assert.Contains("The task deadline is 2026-12-13 08:00:00 UTC.", full);
        Assert.Contains("Be extremely persistent", full);
        Assert.Contains("clock__CurrentTime", full);

        var customTool = Context() with
        {
            PersistentTurnBudget = new PersistentTurnBudget("turn-1", clock.DeadlineAt(Start.AddHours(1)), "CurrentTime")
        };
        Assert.Contains("You can use CurrentTime to check current time", section.RenderDiff(customTool, PreviousSectionState.Absent)!);

        var renewed = Budget("turn-1", clock.DeadlineAt(Start.AddHours(13)));
        Assert.False(JsonNode.DeepEquals(section.Snapshot(first), section.Snapshot(renewed)));
        var update = section.RenderDiff(renewed, PreviousSectionState.Known(section.Snapshot(first)))!;
        Assert.Contains("2026-12-13 21:00:00 UTC. This replaces the previous task deadline.", update);
        Assert.DoesNotContain("Be extremely persistent", update);

        var nextTurn = Budget("turn-2", new PersistentTurnClock(true, Start.AddHours(14)).DeadlineAt(Start.AddHours(14)));
        Assert.Contains("Be extremely persistent", section.RenderDiff(nextTurn, PreviousSectionState.Known(section.Snapshot(renewed))));
        Assert.Contains("no longer apply", section.RenderDiff(Context(), PreviousSectionState.Known(section.Snapshot(nextTurn))));
    }

    [Fact]
    public void TurnClock_KeepsItsAnchor_UntilTwelveHoursPass()
    {
        var clock = new PersistentTurnClock(clientDeadline: true, Start);
        Assert.Equal(Start.AddHours(24), clock.DeadlineAt(Start.AddHours(11)));
        Assert.Equal(Start.AddHours(36), clock.DeadlineAt(Start.AddHours(12)));
    }

    [Fact]
    public void TurnClock_EmitsTimeReminders_OnlyOnSubscriptionIntervalOrForce()
    {
        var subscriptionClock = new PersistentTurnClock(clientDeadline: true, Start);
        Assert.True(subscriptionClock.TryConsumeTimeReminder(Start, force: false));
        Assert.False(subscriptionClock.TryConsumeTimeReminder(Start.AddMinutes(2).AddSeconds(59), force: false));
        Assert.True(subscriptionClock.TryConsumeTimeReminder(Start.AddMinutes(3), force: false));
        Assert.False(subscriptionClock.TryConsumeTimeReminder(Start.AddMinutes(4), force: false));
        Assert.True(subscriptionClock.TryConsumeTimeReminder(Start.AddMinutes(4), force: true));

        var apiKeyClock = new PersistentTurnClock(clientDeadline: false, Start);
        Assert.False(apiKeyClock.TryConsumeTimeReminder(Start, force: false));
        Assert.False(apiKeyClock.TryConsumeTimeReminder(Start.AddHours(1), force: true));

        Assert.Equal(
            "<current_time_reminder>It is 2026-12-12 08:03:00 UTC.</current_time_reminder>",
            PersistentTurnClock.FormatCurrentTimeReminder(Start.AddMinutes(3)));
    }

    [Fact]
    public void ApiKeyPersistentConstraints_RejectClientHistoryAndExactTools_AllowSupportedShapes()
    {
        var serverThread = new SessionThread
        {
            Id = "thread-server",
            WorkspacePath = "/workspace",
            HistoryMode = HistoryMode.Server,
            ProviderHistorySchemaVersion = ProviderHistorySchema.CurrentSchemaVersion
        };
        Assert.Null(SessionService.ValidatePersistentExecutionConstraints(
            serverThread, isChatGptOAuth: false, ProviderReasoningEffort.Persistent));

        var clientHistoryThread = new SessionThread
        {
            Id = "thread-client",
            WorkspacePath = "/workspace",
            HistoryMode = HistoryMode.Client
        };
        var clientRejection = SessionService.ValidatePersistentExecutionConstraints(
            clientHistoryThread, isChatGptOAuth: false, ProviderReasoningEffort.Persistent);
        Assert.NotNull(clientRejection);
        Assert.Equal("persistent_requires_server_history", clientRejection.Value.ErrorCode);
        Assert.Null(SessionService.ValidatePersistentExecutionConstraints(
            clientHistoryThread, isChatGptOAuth: true, ProviderReasoningEffort.Persistent));

        var exactToolsThread = new SessionThread
        {
            Id = "thread-exact-tools",
            WorkspacePath = "/workspace",
            HistoryMode = HistoryMode.Server,
            ProviderHistorySchemaVersion = ProviderHistorySchema.CurrentSchemaVersion,
            Composition = ThreadComposition.ForClientOverrides(systemPrompt: null, appendSystemPrompt: null, tools: [])
        };
        var toolsRejection = SessionService.ValidatePersistentExecutionConstraints(
            exactToolsThread, isChatGptOAuth: false, ProviderReasoningEffort.Persistent);
        Assert.NotNull(toolsRejection);
        Assert.Equal("persistent_requires_hosted_clock", toolsRejection.Value.ErrorCode);
        Assert.Null(SessionService.ValidatePersistentExecutionConstraints(
            exactToolsThread, isChatGptOAuth: true, ProviderReasoningEffort.Persistent));

        var promptOnlyCompositionThread = new SessionThread
        {
            Id = "thread-prompt-only",
            WorkspacePath = "/workspace",
            HistoryMode = HistoryMode.Server,
            ProviderHistorySchemaVersion = ProviderHistorySchema.CurrentSchemaVersion,
            Composition = ThreadComposition.ForClientOverrides(systemPrompt: "Custom prompt", appendSystemPrompt: null, tools: null)
        };
        Assert.Null(SessionService.ValidatePersistentExecutionConstraints(
            promptOnlyCompositionThread, isChatGptOAuth: false, ProviderReasoningEffort.Persistent));
        var oauthPromptRejection = SessionService.ValidatePersistentExecutionConstraints(
            promptOnlyCompositionThread, isChatGptOAuth: true, ProviderReasoningEffort.Persistent);
        Assert.NotNull(oauthPromptRejection);
        Assert.Equal("persistent_requires_inherited_prompt", oauthPromptRejection.Value.ErrorCode);
    }

    private static WorldStateContext Budget(string turnId, DateTimeOffset deadline) =>
        Context() with { PersistentTurnBudget = new PersistentTurnBudget(turnId, deadline) };

    private static WorldStateContext Context() => new()
    {
        Thread = new SessionThread { Id = "thread", WorkspacePath = "/workspace" }
    };
}
