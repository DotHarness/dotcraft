using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

/// <summary>One ordered change to the invocation's neutral conversation history.</summary>
public sealed record AgentHistoryUpdate(IReadOnlyList<ChatMessage> Messages, bool IsReplacement = false);

/// <summary>
/// Owns incremental history and completes its persistence barrier before execution continues.
/// </summary>
public interface IAgentHistoryObserver
{
    ValueTask OnHistoryChangedAsync(AgentHistoryUpdate update, CancellationToken cancellationToken);
}

internal sealed class AgentInvocationHistory(
    IList<ChatMessage> target,
    IAgentHistoryObserver? observer,
    ProviderMessageOrigin? origin = null,
    bool trackResponseMessages = false)
{
    private readonly List<ChatMessage>? _history = observer is null ? target.ToList() : null;
    private readonly List<ChatMessage>? _responseMessages = trackResponseMessages ? [] : null;
    public ProviderMessageOrigin? Origin { get; } = origin;
    public bool LoopObserved { get; set; }
    public IReadOnlyList<ChatMessage>? ResponseMessages => _responseMessages;

    public async ValueTask AppendAsync(
        IEnumerable<ChatMessage> messages,
        CancellationToken ct,
        bool stampOrigin = true,
        bool recordAsResponse = true)
    {
        var batch = messages.Select(message =>
        {
            if (stampOrigin && message.Role == ChatRole.Assistant && Origin is { } source)
                ProviderMessageProjection.Stamp(message, source);
            return message.Clone();
        }).ToArray();
        if (batch.Length == 0) return;
        if (recordAsResponse && _responseMessages is not null)
            _responseMessages.AddRange(batch);
        if (observer is not null)
            await observer.OnHistoryChangedAsync(new AgentHistoryUpdate(batch), ct);
        else
            _history!.AddRange(batch);
    }

    public async ValueTask ReplaceAsync(IReadOnlyList<ChatMessage> messages, CancellationToken ct)
    {
        var replacement = messages.Select(message => message.Clone()).ToArray();
        if (observer is not null)
            await observer.OnHistoryChangedAsync(new AgentHistoryUpdate(replacement, IsReplacement: true), ct);
        else
        {
            _history!.Clear();
            _history.AddRange(replacement);
        }
    }

    public void Commit()
    {
        if (_history is null) return;
        target.Clear();
        foreach (var message in _history) target.Add(message);
    }
}

internal static class AgentHistoryRuntimeScope
{
    private static readonly AsyncLocal<AgentInvocationHistory?> Ambient = new();
    public static AgentInvocationHistory? Current => Ambient.Value;
    internal static IDisposable Suppress()
    {
        var previous = Ambient.Value;
        Ambient.Value = null;
        return new RestoreScope(() => Ambient.Value = previous);
    }
    public static IDisposable Set(AgentInvocationHistory history)
    {
        var previous = Ambient.Value;
        Ambient.Value = history;
        return new RestoreScope(() => Ambient.Value = previous);
    }

    public static ValueTask AppendAsync(
        IEnumerable<ChatMessage> messages,
        CancellationToken ct,
        bool recordAsResponse = true) =>
        Current?.AppendAsync(messages, ct, recordAsResponse: recordAsResponse) ?? ValueTask.CompletedTask;
}
