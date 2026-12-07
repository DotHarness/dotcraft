using System.Collections.Concurrent;
using System.Collections.Immutable;
using DotCraft.Agents;
using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed class ToolExecutionRuntimeContext
{
    public required string ThreadId { get; init; }

    public required string TurnId { get; init; }

    public required SessionTurn Turn { get; init; }

    public required Func<int> NextItemSequence { get; init; }

    public required Action<SessionItem> EmitItemStarted { get; init; }

    public Action<SessionItem, object> EmitItemDelta { get; init; } = static (_, _) => { };

    public required Action<SessionItem> EmitItemCompleted { get; init; }

    public required bool SupportsToolExecutionLifecycle { get; init; }

    public TurnToolServices? TurnServices { get; init; }

    public bool IsSubagent { get; init; }

    public string? ParentThreadId { get; init; }

    private readonly ConcurrentDictionary<string, PendingToolExecutionRegistration> _pending =
        new(StringComparer.Ordinal);

    private ImmutableHashSet<string> _guidanceSkillReferences =
        ImmutableHashSet.Create<string>(StringComparer.OrdinalIgnoreCase);

    internal bool WasSkillExplicitlyReferenced(string name) =>
        Volatile.Read(ref _guidanceSkillReferences).Contains(name)
        || (Turn.Input?.Payload is UserMessagePayload initial && initial.NativeInputParts?.Any(part =>
            string.Equals(GetSkillReferenceName(part), name, StringComparison.OrdinalIgnoreCase)) == true);

    internal void NoteGuidanceSkillReferences(UserMessagePayload guidance)
    {
        if (guidance.NativeInputParts is not { } parts)
            return;

        foreach (var part in parts)
        {
            if (GetSkillReferenceName(part) is { Length: > 0 } name)
                ImmutableInterlocked.Update(ref _guidanceSkillReferences, static (names, value) => names.Add(value), name);
        }
    }

    private static string? GetSkillReferenceName(SessionInputPart part) =>
        part.Type == "skillRef" ? part.Name?.Trim().TrimStart('/', '$').Trim() : null;

    public void RegisterPending(PendingToolExecutionRegistration registration)
    {
        if (string.IsNullOrWhiteSpace(registration.CallId))
            return;

        _pending[registration.CallId] = registration;
    }

    public PendingToolExecutionRegistration? TryClaimPending(string callId)
    {
        if (string.IsNullOrWhiteSpace(callId))
            return null;

        return _pending.TryRemove(callId, out var registration)
            ? registration
            : null;
    }
}

public sealed class PendingToolExecutionRegistration
{
    public required string CallId { get; init; }

    public required string ToolName { get; init; }

    public required SessionItem Item { get; init; }
}

public static class ToolExecutionRuntimeScope
{
    private static readonly AsyncLocal<ToolExecutionRuntimeContext?> CurrentContext = new();

    public static ToolExecutionRuntimeContext? Current => CurrentContext.Value;

    public static IDisposable Set(ToolExecutionRuntimeContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var previous = CurrentContext.Value;
        CurrentContext.Value = context;
        var foundationScope = StreamingToolInvocationRuntimeScope.Set(
            new SessionStreamingToolInvocationObserver());
        return new ScopeHandle(previous, foundationScope);
    }

    private sealed class ScopeHandle(
        ToolExecutionRuntimeContext? previous,
        IDisposable foundationScope) : IDisposable
    {
        private bool _disposed;

        public void Dispose()
        {
            if (_disposed)
                return;
            _disposed = true;
            foundationScope.Dispose();
            CurrentContext.Value = previous;
        }
    }
}
