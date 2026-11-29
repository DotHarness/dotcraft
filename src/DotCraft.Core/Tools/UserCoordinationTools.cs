using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using DotCraft.Sessions;

namespace DotCraft.Tools;

/// <summary>Tools for non-blocking user coordination and the current time.</summary>
public sealed class UserCoordinationTools
{
    private static readonly JsonSerializerOptions JsonOptions = JsonSerializerOptions.Web;

    [GeneratedTool]
    [ToolPresentation("core.request-user-input-async")]
    [Description("Ask the user one or more questions during ongoing work. Use only to request missing information, preferences, constraints, clarification, or approval. Returns immediately without ending the turn. Any reply arrives later as a new user message. Keep each question concise and self-contained. The user can always answer in their own words.")]
    public async Task<string> RequestUserInputAsync(
        [Description("One or more self-contained questions to present together, in display order.")]
        [MinLength(1)]
        List<AsyncUserInputQuestion> questions,
        ToolInvocationContext context,
        CancellationToken cancellationToken = default)
    {
        if (Normalize(questions) is not { } normalized)
            return Serialize(new { error = "RequestUserInputAsync needs at least one question, and every title and option must be non-empty." });

        if (context.TurnServices is { IsTopLevelThread: false })
            return Serialize(new { error = "RequestUserInputAsync can only be used by a top-level thread." });
        if (context.TurnServices?.UserCoordination is not { } coordination)
            return Serialize(new { error = "RequestUserInputAsync is only available inside an eligible Session Core turn." });

        await coordination.RequestUserInputAsync(normalized, cancellationToken).ConfigureAwait(false);
        return Serialize(new { accepted = true });
    }

    [GeneratedTool]
    [Description("Return the current UTC time.")]
    public string CurrentTime()
    {
        return Serialize(new { utc = DateTimeOffset.UtcNow.ToString("O") });
    }

    private static List<AsyncUserInputQuestion>? Normalize(IReadOnlyList<AsyncUserInputQuestion>? questions)
    {
        if (questions is not { Count: > 0 })
            return null;

        var normalized = new List<AsyncUserInputQuestion>(questions.Count);
        foreach (var question in questions)
        {
            if (string.IsNullOrWhiteSpace(question.Title))
                return null;
            if (question.Options is { } options && (options.Count == 0 || options.Any(string.IsNullOrWhiteSpace)))
                return null;
            normalized.Add(new AsyncUserInputQuestion
            {
                Title = question.Title.Trim(),
                Options = question.Options?.Select(option => option.Trim()).ToList()
            });
        }
        return normalized;
    }

    private static string Serialize<T>(T value) => JsonSerializer.Serialize(value, JsonOptions);
}

/// <summary>Runtime callbacks used by user-coordination tools.</summary>
public sealed record UserCoordinationRuntimeContext(
    Func<IReadOnlyList<AsyncUserInputQuestion>, CancellationToken, Task> RequestUserInputAsync);
