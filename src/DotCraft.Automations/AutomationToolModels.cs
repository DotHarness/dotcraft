using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace DotCraft.Automations;

/// <summary>Operations exposed by the model-visible automation tool.</summary>
public enum AutomationToolAction
{
    List,
    Read,
    Create,
    Update,
    Pause,
    Resume,
    Delete,
    Run,
    Report
}

/// <summary>Editable lifecycle values accepted from the model.</summary>
public enum AutomationToolStatus
{
    Active,
    Paused
}

/// <summary>Conversation strategy for an automation run.</summary>
public enum AutomationToolExecutionMode
{
    Thread,
    Independent
}

/// <summary>Workspace strategy for independent runs.</summary>
public enum AutomationToolWorkspaceMode
{
    Project,
    Worktree
}

/// <summary>Unattended approval policy for independent runs.</summary>
public enum AutomationToolApprovalPolicy
{
    WorkspaceScope,
    FullAuto
}

/// <summary>Delivery policy for run results.</summary>
public enum AutomationToolNotificationPolicy
{
    Important,
    All,
    Failures
}

/// <summary>Supported schedule shapes at the model boundary.</summary>
public enum AutomationToolScheduleKind
{
    At,
    Every,
    Daily,
    Weekdays,
    Weekly
}

/// <summary>Constrained schedule input for the model-visible tool.</summary>
public sealed record AutomationToolSchedule
{
    [Description("Schedule kind.")]
    public AutomationToolScheduleKind Kind { get; init; } = AutomationToolScheduleKind.At;

    [Description("ISO 8601 UTC timestamp for a one-time run.")]
    public DateTimeOffset? At { get; init; }

    [Range(1L, 315576000000L)]
    [Description("Interval in milliseconds for every schedules.")]
    public long? EveryMs { get; init; }

    [Range(0, 23)]
    [Description("Local hour for calendar schedules.")]
    public int? Hour { get; init; }

    [Range(0, 59)]
    [Description("Local minute for calendar schedules.")]
    public int? Minute { get; init; }

    [Description("Required for daily, weekdays and weekly schedules. Use an IANA or Windows time zone.")]
    public string? TimeZone { get; init; }

    [MinLength(1)]
    [MaxLength(7)]
    [Description("ISO weekdays for weekly schedules, Monday=1 through Sunday=7.")]
    public int[]? Days { get; init; }
}

/// <summary>Constrained editable definition accepted by the model-visible tool.</summary>
public sealed record AutomationToolInput
{
    [Required]
    [MinLength(1)]
    [MaxLength(200)]
    [Description("Short display name.")]
    public string Name { get; init; } = "";

    [Required]
    [MinLength(1)]
    [MaxLength(10000)]
    [Description("Task, expected output and any stopping condition. Keep timing in schedule. Independent tasks must be self-contained.")]
    public string Prompt { get; init; } = "";

    public AutomationToolStatus Status { get; init; } = AutomationToolStatus.Active;

    [Description("Defaults to thread. Use independent only for standalone work in a fresh conversation each run. Omit on update to keep the mode.")]
    public AutomationToolExecutionMode? ExecutionMode { get; init; }

    [Description("Thread mode defaults to the current conversation on create and the existing target on update.")]
    public string? TargetThreadId { get; init; }

    [Description("Independent runs only. Git workspaces default to a new worktree per run.")]
    public AutomationToolWorkspaceMode? WorkspaceMode { get; init; }

    [Description("Optional agent profile for independent runs.")]
    public string? AgentProfileId { get; init; }

    [Description("Independent runs only. Defaults to workspaceScope.")]
    public AutomationToolApprovalPolicy ApprovalPolicy { get; init; } = AutomationToolApprovalPolicy.WorkspaceScope;

    [Required]
    public AutomationToolSchedule Schedule { get; init; } = new();

    [Description("Desktop only. Defaults to important for thread and all for independent. Specify channel delivery in the prompt.")]
    public AutomationToolNotificationPolicy? NotificationPolicy { get; init; }
}
