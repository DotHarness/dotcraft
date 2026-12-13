using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using DotCraft.Channels;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
namespace DotCraft.Automations;

/// <summary>Trusted module-owned automation source.</summary>
public sealed class AutomationToolSource(AutomationService service) : AIFunctionToolSource
{
    public override string SourceId => "automations";
    protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context) =>
        [DotCraft.GeneratedTools.Automations.GeneratedToolFunctions.AutomationTools_Automation(new AutomationTools(service, context.ThreadId))];
}
/// <summary>Conversation-driven automation lifecycle.</summary>
public sealed class AutomationTools(AutomationService service, string? planningThreadId = null)
{
    [GeneratedTool]
    [Tool]
    [ToolPresentation("core.automation")]
    [Description("Schedule reminders, recurring checks and follow-ups. Clarify only missing or ambiguous task details or timing. " +
        "Run queues work. Report records the current run's outcome.")]
    public async Task<string> Automation(
        [Description("Operation to perform.")] AutomationToolAction action,
        [Description("Existing automation identifier.")] string? automationId = null,
        [Description("Complete definition for create or update. Read before editing to preserve unrelated settings.")] AutomationToolInput? automation = null,
        [Description("Required for update. Use the current definition's version.")] int? expectedVersion = null,
        [MaxLength(AutomationService.MaxOutcomeSummaryChars)]
        [Description("Optional report summary.")] string? summary = null,
        [Description("Notify on completion, failure, significant change or required action. Use false for unchanged or pending checks.")] bool? important = null,
        CancellationToken cancellationToken = default)
    {
        var context = ToolHostExecutionScope.Current;
        if (action == AutomationToolAction.Report)
        {
            if (context == null) throw new InvalidOperationException("automation.noActiveRun");
            service.ReportOutcome(context.ThreadId, context.TurnId, summary, important);
            return JsonSerializer.Serialize(new { operation = ActionName(action), recorded = true }, AutomationStore.Json);
        }
        if (action == AutomationToolAction.List) return JsonSerializer.Serialize(new { operation = ActionName(action), automations = await service.ListAsync(cancellationToken) }, AutomationStore.Json);
        if (action == AutomationToolAction.Create)
        {
            if (automation == null) throw new ArgumentException("automation.definitionRequired");
            var input = Normalize(automation, context?.ThreadId ?? planningThreadId);
            return Result(action, await service.CreateAsync(input, AutomationOrigin.Capture(ChannelSessionScope.Current), cancellationToken));
        }
        if (string.IsNullOrWhiteSpace(automationId)) throw new ArgumentException("automation.idRequired");
        var current = await service.ReadAsync(automationId, cancellationToken);
        if (action == AutomationToolAction.Delete) { await service.DeleteAsync(automationId, cancellationToken); return Result(action, current); }
        if (action == AutomationToolAction.Run) return JsonSerializer.Serialize(new { operation = ActionName(action), automation = current,
            run = await service.RunAsync(automationId, cancellationToken) }, AutomationStore.Json);
        if (action == AutomationToolAction.Read) return Result(action, current);
        var next = action switch {
            AutomationToolAction.Update => Normalize(automation ?? throw new ArgumentException("automation.definitionRequired"),
                current.TargetThreadId, current.ExecutionMode),
            AutomationToolAction.Pause => current with { Status = "paused" }, AutomationToolAction.Resume => current with { Status = "active" },
            _ => throw new ArgumentException("automation.invalidAction") };
        var version = action switch
        {
            AutomationToolAction.Update => expectedVersion ?? throw new ArgumentException("automation.expectedVersionRequired"),
            AutomationToolAction.Pause when context != null => service.PauseVersion(current, context.ThreadId, context.TurnId),
            _ => current.Version
        };
        return Result(action, await service.UpdateAsync(automationId, version, next, cancellationToken));
    }
    private static AutomationInput Normalize(AutomationToolInput input, string? defaultTarget, string defaultMode = "thread")
    {
        var mode = input.ExecutionMode switch
        {
            AutomationToolExecutionMode.Thread => "thread",
            AutomationToolExecutionMode.Independent => "independent",
            _ => defaultMode
        };
        return new AutomationInput
        {
            Name = input.Name,
            Prompt = input.Prompt,
            Status = input.Status == AutomationToolStatus.Active ? "active" : "paused",
            ExecutionMode = mode,
            TargetThreadId = mode == "thread" ? EmptyToNull(input.TargetThreadId) ?? defaultTarget : null,
            WorkspaceMode = input.WorkspaceMode switch { AutomationToolWorkspaceMode.Project => "project", AutomationToolWorkspaceMode.Worktree => "worktree", _ => null },
            AgentProfileId = EmptyToNull(input.AgentProfileId),
            ApprovalPolicy = input.ApprovalPolicy == AutomationToolApprovalPolicy.FullAuto ? "fullAuto" : "workspaceScope",
            Schedule = Normalize(input.Schedule),
            NotificationPolicy = input.NotificationPolicy switch { AutomationToolNotificationPolicy.Important => "important", AutomationToolNotificationPolicy.All => "all", AutomationToolNotificationPolicy.Failures => "failures", _ => null }
        };
    }
    private static AutomationSchedule Normalize(AutomationToolSchedule schedule)
    {
        var kind = schedule.Kind switch
        {
            AutomationToolScheduleKind.At => "at",
            AutomationToolScheduleKind.Every => "every",
            AutomationToolScheduleKind.Daily => "daily",
            AutomationToolScheduleKind.Weekdays => "weekdays",
            AutomationToolScheduleKind.Weekly => "weekly",
            _ => throw new ArgumentException("automation.schedule.invalidKind")
        };
        return schedule.Kind switch
        {
            AutomationToolScheduleKind.At => new() { Kind = kind, At = schedule.At },
            AutomationToolScheduleKind.Every => new() { Kind = kind, EveryMs = schedule.EveryMs },
            AutomationToolScheduleKind.Daily or AutomationToolScheduleKind.Weekdays => new()
            {
                Kind = kind,
                Hour = schedule.Hour,
                Minute = schedule.Minute,
                TimeZone = EmptyToNull(schedule.TimeZone)
            },
            AutomationToolScheduleKind.Weekly => new()
            {
                Kind = kind,
                Hour = schedule.Hour,
                Minute = schedule.Minute,
                TimeZone = EmptyToNull(schedule.TimeZone),
                Days = schedule.Days
            },
            _ => throw new ArgumentException("automation.schedule.invalidKind")
        };
    }
    private static string? EmptyToNull(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private static string Result(AutomationToolAction action, AutomationDefinition? automation) => JsonSerializer.Serialize(new { operation = ActionName(action), automation }, AutomationStore.Json);
    private static string ActionName(AutomationToolAction action) => action switch
    {
        AutomationToolAction.List => "list", AutomationToolAction.Read => "read", AutomationToolAction.Create => "create",
        AutomationToolAction.Update => "update", AutomationToolAction.Pause => "pause", AutomationToolAction.Resume => "resume",
        AutomationToolAction.Delete => "delete", AutomationToolAction.Run => "run", AutomationToolAction.Report => "report",
        _ => throw new ArgumentException("automation.invalidAction")
    };
}
