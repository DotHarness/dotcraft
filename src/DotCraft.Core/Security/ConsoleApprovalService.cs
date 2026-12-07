using DotCraft.Security.ShellCommands;
using DotCraft.Tools;

namespace DotCraft.Security;

/// <summary>
/// Console-based implementation of approval service.
/// Prompts user interactively for approval with session-based storage.
/// </summary>
public sealed class ConsoleApprovalService : IApprovalService
{
    private readonly IInteractiveApprovalPrompt _prompt;
    private readonly ApprovalStore? _store;

    public ConsoleApprovalService(ApprovalStore? store = null)
        : this(RejectingInteractiveApprovalPrompt.Instance, store)
    {
    }

    public ConsoleApprovalService(IInteractiveApprovalPrompt prompt, ApprovalStore? store = null)
    {
        _prompt = prompt ?? throw new ArgumentNullException(nameof(prompt));
        _store = store;
    }

    // Session-based operation approvals (cleared when process exits)
    private readonly HashSet<string> _sessionFileOperations = [];

    private readonly HashSet<string> _sessionShellCommands = [];

    private readonly HashSet<string> _sessionResourceScopes = [];

    private readonly Lock _sessionLock = new();

    public async Task<bool> RequestFileApprovalAsync(string operation, string path, ApprovalContext? context = null)
    {
        bool remembered;
        lock (_sessionLock)
            remembered = _sessionFileOperations.Contains(operation.ToLowerInvariant());

        if (remembered || _store?.IsFileOperationApproved(operation, path) == true)
            return ApproveRemembered();

        var choice = _prompt.RequestFileApproval(operation, path);
        ReportInteractiveDecision(choice);

        switch (choice)
        {
            case InteractiveApprovalDecision.Always:
                _store?.RecordFileOperation(operation, path);
                return true;

            case InteractiveApprovalDecision.Session:
                lock (_sessionLock)
                {
                    _sessionFileOperations.Add(operation.ToLowerInvariant());
                }
                return true;

            case InteractiveApprovalDecision.Once:
                return true;

            case InteractiveApprovalDecision.Reject:
            default:
                return false;
        }
    }

    public async Task<bool> RequestShellApprovalAsync(ShellApprovalRequest request, ApprovalContext? context = null)
    {
        var key = request.ApprovalKey.Hash;
        bool remembered;
        lock (_sessionLock)
            remembered = _sessionShellCommands.Contains(key);

        if (remembered || _store?.IsShellApproved(key) == true)
            return ApproveRemembered();

        var choice = _prompt.RequestShellApproval(request);
        ReportInteractiveDecision(choice);

        switch (choice)
        {
            case InteractiveApprovalDecision.Always:
                _store?.RecordShellApproval(request);
                lock (_sessionLock)
                {
                    _sessionShellCommands.Add(key);
                }
                return true;

            case InteractiveApprovalDecision.Session:
                lock (_sessionLock)
                {
                    _sessionShellCommands.Add(key);
                }
                return true;

            case InteractiveApprovalDecision.Once:
                return true;

            case InteractiveApprovalDecision.Reject:
            default:
                return false;
        }
    }

    public async Task<bool> RequestResourceApprovalAsync(string kind, string operation, string target, ApprovalContext? context = null)
    {
        var scopeKey = $"{kind}:{operation}".ToLowerInvariant();
        bool remembered;
        lock (_sessionLock)
            remembered = _sessionResourceScopes.Contains(scopeKey);
        if (remembered)
            return ApproveRemembered();

        // Reuse the file approval prompt to avoid adding new localization keys; the
        // operation / target columns still convey the resource identity clearly.
        var displayOperation = $"{kind}:{operation}";
        var choice = _prompt.RequestFileApproval(displayOperation, target);
        ReportInteractiveDecision(choice);

        switch (choice)
        {
            case InteractiveApprovalDecision.Always:
            case InteractiveApprovalDecision.Session:
                lock (_sessionLock)
                {
                    _sessionResourceScopes.Add(scopeKey);
                }
                return true;

            case InteractiveApprovalDecision.Once:
                return true;

            case InteractiveApprovalDecision.Reject:
            default:
                return false;
        }
    }

    private static bool ApproveRemembered()
    {
        ToolInvocationScope.ReportApproval(approved: true, "config");
        return true;
    }

    private void ReportInteractiveDecision(InteractiveApprovalDecision choice)
    {
        if (_prompt is not RejectingInteractiveApprovalPrompt)
        {
            ToolInvocationScope.ReportApproval(choice is InteractiveApprovalDecision.Once
                or InteractiveApprovalDecision.Session or InteractiveApprovalDecision.Always, "user");
        }
    }

    private sealed class RejectingInteractiveApprovalPrompt : IInteractiveApprovalPrompt
    {
        internal static readonly RejectingInteractiveApprovalPrompt Instance = new();

        public InteractiveApprovalDecision RequestFileApproval(string operation, string path) =>
            InteractiveApprovalDecision.Reject;

        public InteractiveApprovalDecision RequestShellApproval(ShellApprovalRequest request) =>
            InteractiveApprovalDecision.Reject;
    }
}
