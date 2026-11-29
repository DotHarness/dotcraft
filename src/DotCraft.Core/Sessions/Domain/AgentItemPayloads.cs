using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace DotCraft.Sessions;

/// <summary>
/// Payload for AgentMessage items (final, after streaming).
/// </summary>
public sealed record AgentMessagePayload
{
    public string Text { get; init; } = string.Empty;

    public string? DeliveryMode { get; init; }

    public string? Phase { get; init; }

    public IReadOnlyList<AsyncUserInputQuestion>? Questions { get; init; }
}

/// <summary>
/// A question asked through <c>RequestUserInputAsync</c>.
/// </summary>
public sealed record AsyncUserInputQuestion
{
    [Description("The complete question shown to the user, including any context needed to answer it.")]
    public required string Title { get; init; }

    [Description("Suggested answers in display order, recommended first. Do not include an Other option, because the user can always write their own answer. Omit for a free-text question.")]
    [MinLength(1)]
    public IReadOnlyList<string>? Options { get; init; }
}

/// <summary>
/// Delta payload emitted during AgentMessage streaming (item/delta events).
/// </summary>
public sealed record AgentMessageDelta
{
    public string DeltaKind { get; init; } = "agentMessage";

    public string TextDelta { get; init; } = string.Empty;
}

/// <summary>
/// Payload for ReasoningContent items.
/// </summary>
public sealed record ReasoningContentPayload
{
    public string Text { get; init; } = string.Empty;
}

/// <summary>
/// Delta payload emitted during ReasoningContent streaming.
/// </summary>
public sealed record ReasoningContentDelta
{
    public string DeltaKind { get; init; } = "reasoningContent";

    public string TextDelta { get; init; } = string.Empty;
}
