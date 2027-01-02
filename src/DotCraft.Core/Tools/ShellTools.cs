using System.ComponentModel;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using DotCraft.Security;
using DotCraft.Security.ShellCommands;
using DotCraft.Tools.BackgroundTerminals;
using DotCraft.Sessions;

namespace DotCraft.Tools;

public sealed class ShellTools
{
    private readonly string _admittedDirectory;

    private readonly ToolLocation? _location;

    private string WorkingDirectory => _location?.Directory ?? _admittedDirectory;

    private readonly int _timeoutSeconds;

    private readonly int _maxOutputLength;

    private readonly IBackgroundTerminalService _backgroundTerminals;

    private readonly ShellExecutionGate _gate;

    public ShellTools(
        string workingDirectory,
        IBackgroundTerminalService backgroundTerminals,
        int timeoutSeconds = 60,
        bool requireApprovalOutsideWorkspace = true,
        int maxOutputLength = 10000,
        IApprovalService? approvalService = null,
        IReadOnlyList<string>? workspaceRoots = null,
        ShellPolicySource? policy = null,
        ToolLocation? location = null)
    {
        _admittedDirectory = Path.GetFullPath(workingDirectory);
        _location = location;
        _timeoutSeconds = timeoutSeconds;
        _maxOutputLength = maxOutputLength;
        _backgroundTerminals = backgroundTerminals;
        var roots = (workspaceRoots ?? [_admittedDirectory])
            .Select(Path.GetFullPath)
            .ToArray();
        _gate = new ShellExecutionGate(
            new ShellCommandSafetyKernel(),
            new WorkspaceBoundary(roots, location),
            policy ?? ShellPolicySource.Empty,
            requireApprovalOutsideWorkspace,
            approvalService);
    }

    [Description("Execute a shell command and return its output. A command still running after the wait keeps running in the background and returns a session ID. You will be notified when it finishes, so do not poll or sleep.")]
    [Tool(MaxResultChars = 30_000)]
    [ToolPresentation("core.shell", Operation = "exec")]
    [ToolRpc]
    public async Task<ToolExecutionResult> Exec(
        [Description("The shell command to execute.")] string command,
        [Description("Optional working directory for the command.")] string? workingDir = null,
        [Description("Run the command in the background when you do not need its result right away. You will be notified when it finishes. Do not append '&'.")] bool runInBackground = false,
        [Description("Maximum milliseconds to wait before returning a session ID for a still-running command. With runInBackground: true and no waitFor, omitting it returns immediately.")] int? yieldTimeMs = null,
        [Description("Maximum output characters to return in this tool result.")] int? maxOutputChars = null,
        [Description("Keep stdin open so WriteStdin can send input to the running process. This is pipe-based, not a full PTY.")] bool interactive = false,
        [Description("Optional shell override. Defaults to the shell reported in the environment context.")] string? shell = null,
        [Description("Regular expression that ends the wait when matching output appears, such as a server's ready line.")] string? waitFor = null,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var cwd = ToolLocation.ResolveWorkingDirectory(workingDir, WorkingDirectory);

        if (!TryCompileWaitFor(waitFor, out var waitPattern, out var patternError))
            return patternError!;

        if (!runInBackground && ShellDelayGuard.TryDetect(command, out var delay))
        {
            var message = $"Blocked: {delay}. Run long-running commands with runInBackground: true. You will be notified when they finish.";
            return ToolExecutionResult.Failed(new ToolError(ToolErrorCodes.InputInvalid, message), message);
        }

        var commandExecution = CommandExecutionTracker.Begin(command, cwd, source: "host");
        ShellGateResult gate;
        try
        {
            gate = await _gate.AuthorizeAsync(command, shell, cwd, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            commandExecution?.Complete(string.Empty, status: "cancelled", exitCode: null);
            throw;
        }
        catch (Exception ex)
        {
            var error = ToolFailure.FromException(ex, "Command authorization");
            commandExecution?.Complete(error.Message, status: "failed", exitCode: null);
            return ToolExecutionResult.Failed(error, error.Message);
        }

        if (!gate.IsAllowed)
        {
            commandExecution?.Complete(gate.Error!, status: "failed", exitCode: null);
            return ToolExecutionResult.Failed(new ToolError(ToolErrorCodes.AccessDenied, gate.Error!), gate.Error);
        }

        var stdinSession = new ShellStdinSession(gate.Shell!, cwd);
        return await ExecWithBackgroundTerminalServiceAsync(
            command,
            cwd,
            runInBackground,
            yieldTimeMs,
            maxOutputChars,
            interactive,
            stdinSession,
            commandExecution,
            waitPattern,
            cancellationToken);
    }

    [Description("Write input to an interactive background command and return recent output.")]
    [Tool(MaxResultChars = 30_000)]
    [ToolPresentation("core.shell", Operation = "writeStdin")]
    [ToolRpc]
    public async Task<ToolExecutionResult> WriteStdin(
        [Description("Background terminal session ID returned by Exec.")] string sessionId,
        [Description("Characters to write to stdin. Include newlines when the process expects Enter. Defaults to empty to read without writing.")] string input = "",
        [Description("Milliseconds to wait before returning output. Defaults to 1000 after input, or 5000-300000 ms (default 30000) when input is empty.")] int? yieldTimeMs = null,
        [Description("Maximum output characters to return.")] int? maxOutputChars = null,
        [Description("Regular expression that ends the wait when matching new output appears.")] string? waitFor = null,
        CancellationToken cancellationToken = default)
    {
        if (!TryCompileWaitFor(waitFor, out var waitPattern, out var patternError))
            return patternError!;
        try
        {
            var session = _backgroundTerminals.GetStdinSession(sessionId);
            using var interaction = session is null ? null : await session.EnterAsync(cancellationToken);
            if (session is not null && RequiresStdinAuthorization(input))
            {
                var stdinGate = await _gate.AuthorizeStdinAsync(session, input, cancellationToken);
                if (!stdinGate.IsAllowed)
                    return ToolExecutionResult.Failed(new ToolError(ToolErrorCodes.AccessDenied, stdinGate.Error!), stdinGate.Error);
            }

            var effectiveInput = input ?? string.Empty;
            var effectiveWaitMs = effectiveInput.Length == 0
                ? Math.Clamp(yieldTimeMs ?? 30_000, 5_000, 300_000)
                : Math.Max(0, yieldTimeMs ?? 1000);
            var snapshot = await _backgroundTerminals.InteractAsync(
                sessionId,
                effectiveInput,
                effectiveWaitMs,
                maxOutputChars ?? _maxOutputLength,
                waitPattern,
                cancellationToken);
            await EmitTerminalInteractionAsync(snapshot, effectiveInput);
            return SnapshotResult(snapshot, FormatInteraction(snapshot, waitPattern != null));
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            var error = ToolFailure.FromException(ex, "Terminal input");
            return ToolExecutionResult.Failed(error, error.Message);
        }
    }

    private static bool TryCompileWaitFor(string? pattern, out Regex? regex, out ToolExecutionResult? error)
    {
        regex = null;
        error = null;
        if (string.IsNullOrEmpty(pattern))
            return true;
        try
        {
            regex = new Regex(pattern, RegexOptions.Multiline | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
            return true;
        }
        catch (ArgumentException ex)
        {
            var message = $"Invalid waitFor pattern: {ex.Message}";
            error = ToolExecutionResult.Failed(new ToolError(ToolErrorCodes.InputInvalid, message), message);
            return false;
        }
    }

    private static void AppendWaitResult(StringBuilder sb, BackgroundTerminalSnapshot snapshot, bool waitedForPattern)
    {
        if (snapshot.MatchedLine != null)
            sb.AppendLine($"Matched: {snapshot.MatchedLine}");
        else if (waitedForPattern && snapshot.Status == BackgroundTerminalStatus.Running)
            sb.AppendLine("No output matched waitFor.");
        if (snapshot.WaitingForInput)
            sb.AppendLine("The process appears to be waiting for input.");
    }

    private static bool RequiresStdinAuthorization(string input) =>
        input.Trim('\r', '\n').Length > 0;

    private async Task<ToolExecutionResult> ExecWithBackgroundTerminalServiceAsync(
        string command,
        string cwd,
        bool runInBackground,
        int? yieldTimeMs,
        int? maxOutputChars,
        bool interactive,
        ShellStdinSession stdinSession,
        CommandExecutionTracker? commandExecution,
        Regex? waitFor,
        CancellationToken cancellationToken)
    {
        try
        {
            var terminals = _backgroundTerminals;
            commandExecution ??= CommandExecutionTracker.Begin(command, cwd, source: "host");
            var runtime = CommandExecutionRuntimeScope.Current;
            var shellExecution = runtime?.TryClaimPendingShellExecution(command, cwd);
            var callId = shellExecution?.CallId ?? commandExecution?.CallId;
            void ForwardForegroundTerminalDelta(BackgroundTerminalEvent evt)
            {
                if (!string.Equals(evt.EventType, "outputDelta", StringComparison.Ordinal))
                    return;
                if (string.IsNullOrEmpty(evt.Delta))
                    return;
                if (!string.Equals(evt.Terminal.CallId, callId, StringComparison.Ordinal))
                    return;

                commandExecution?.Append(evt.Delta, mirrorsTerminalOutput: true);
            }

            var shouldForwardTerminalDelta =
                commandExecution != null
                && !string.IsNullOrWhiteSpace(callId);
            if (shouldForwardTerminalDelta)
                terminals.TerminalEvent += ForwardForegroundTerminalDelta;

            BackgroundTerminalSnapshot snapshot;
            try
            {
                snapshot = await terminals.StartAsync(new BackgroundTerminalStartRequest
                {
                    ThreadId = runtime?.ThreadId ?? "workspace",
                    TurnId = runtime?.TurnId,
                    CallId = callId,
                    Command = command,
                    WorkingDirectory = cwd,
                    Source = shellExecution?.Source ?? "host",
                    RunInBackground = runInBackground,
                    Interactive = interactive,
                    Shell = stdinSession.Shell,
                    StdinSession = stdinSession,
                    TimeoutSeconds = _timeoutSeconds,
                    YieldTimeMs = yieldTimeMs,
                    MaxOutputChars = maxOutputChars ?? _maxOutputLength,
                    HandOverToken = runtime?.ForegroundHandOverToken?.Invoke() ?? CancellationToken.None,
                    NotifyOnCompletion = runtime != null,
                    WaitFor = waitFor
                }, cancellationToken);
            }
            finally
            {
                if (shouldForwardTerminalDelta)
                    terminals.TerminalEvent -= ForwardForegroundTerminalDelta;
            }

            var toolResult = runInBackground || snapshot.Status == BackgroundTerminalStatus.Running
                ? FormatSnapshot(snapshot, waitFor != null)
                : FormatForegroundSnapshot(snapshot);
            if (snapshot.Status == BackgroundTerminalStatus.Running)
            {
                if (commandExecution != null)
                {
                    commandExecution.RecordTerminal(snapshot);
                    _ = CompleteWhenTerminalEndsAsync(snapshot.SessionId, commandExecution, maxOutputChars ?? _maxOutputLength);
                }
                return SnapshotResult(snapshot, toolResult);
            }

            commandExecution?.Complete(
                toolResult,
                CommandExecutionTracker.StatusOf(snapshot),
                snapshot.ExitCode,
                snapshot.SessionId,
                snapshot.OutputPath,
                snapshot.OriginalOutputChars,
                snapshot.Truncated,
                snapshot.BackgroundReason);
            return SnapshotResult(snapshot, toolResult, recordExitCode: commandExecution is null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            commandExecution?.Complete(string.Empty, status: "cancelled", exitCode: null);
            throw;
        }
        catch (Exception ex)
        {
            var error = ToolFailure.FromException(ex, "Command execution");
            commandExecution?.Complete(error.Message, status: "failed", exitCode: null);
            return ToolExecutionResult.Failed(error, error.Message);
        }
    }

    private static async Task EmitTerminalInteractionAsync(BackgroundTerminalSnapshot snapshot, string input)
    {
        var runtime = CommandExecutionRuntimeScope.Current;
        if ((input.Length == 0 && snapshot.Status != BackgroundTerminalStatus.Running)
            || runtime?.EmitTerminalInteractionAsync is not { } emit
            || !string.Equals(snapshot.ThreadId, runtime.ThreadId, StringComparison.Ordinal)
            || snapshot.TurnId is not { } turnId
            || snapshot.CallId is not { } callId)
            return;

        await emit(turnId, callId, new CommandExecutionTerminalInteraction { SessionId = snapshot.SessionId, Stdin = input });
    }

    private async Task CompleteWhenTerminalEndsAsync(
        string sessionId,
        CommandExecutionTracker commandExecution,
        int maxOutputChars)
    {
        var completed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void OnTerminalEvent(BackgroundTerminalEvent evt)
        {
            if (evt.EventType == "completed" && string.Equals(evt.Terminal.SessionId, sessionId, StringComparison.Ordinal))
                completed.TrySetResult();
        }

        _backgroundTerminals.TerminalEvent += OnTerminalEvent;
        try
        {
            var snapshot = await _backgroundTerminals.ReadAsync(sessionId, 0, maxOutputChars);
            if (snapshot.Status == BackgroundTerminalStatus.Running)
            {
                await completed.Task;
                snapshot = await _backgroundTerminals.ReadAsync(sessionId, 0, maxOutputChars);
            }

            await commandExecution.CompleteFromTerminalAsync(snapshot, FormatForegroundSnapshot(snapshot), CommandExecutionTracker.StatusOf(snapshot));
        }
        catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or IOException)
        {
        }
        finally
        {
            _backgroundTerminals.TerminalEvent -= OnTerminalEvent;
        }
    }

    private static ToolExecutionResult SnapshotResult(BackgroundTerminalSnapshot snapshot, string content, bool recordExitCode = false)
    {
        if (snapshot.Status is BackgroundTerminalStatus.Running or BackgroundTerminalStatus.Completed
            || snapshot.Status == BackgroundTerminalStatus.Failed && snapshot.ExitCode.HasValue)
        {
            if (ToolInvocationScope.Current?.Origin?.Kind == ToolInvocationOrigin.CodeModeKind)
                return ToolExecutionResult.FromCommand(content, CommandResult(snapshot));
            return ToolExecutionResult.Succeeded(content, meta: recordExitCode && snapshot.ExitCode.HasValue
                ? JsonSerializer.SerializeToElement(new { exitCode = snapshot.ExitCode.Value })
                : null);
        }
        var code = snapshot.Status switch
        {
            BackgroundTerminalStatus.TimedOut => ToolErrorCodes.Timeout,
            BackgroundTerminalStatus.Killed => ToolErrorCodes.Cancelled,
            _ => ToolErrorCodes.ExecutionFailed
        };
        return ToolExecutionResult.Failed(new ToolError(code,
            $"Terminal '{snapshot.SessionId}' finished with status '{snapshot.Status}'" +
            (snapshot.ExitCode is { } exitCode ? $" and exit code {exitCode}." : ".")), content);
    }

    private static JsonObject CommandResult(BackgroundTerminalSnapshot snapshot)
    {
        var result = new JsonObject
        {
            ["sessionId"] = snapshot.SessionId,
            ["status"] = snapshot.Status,
            ["output"] = snapshot.Output,
            ["exitCode"] = snapshot.ExitCode,
            ["truncated"] = snapshot.Truncated
        };
        if (snapshot.Truncated)
            result["outputPath"] = snapshot.OutputPath;
        return result;
    }

    private static string FormatSnapshot(BackgroundTerminalSnapshot snapshot, bool waitedForPattern)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Session ID: {snapshot.SessionId}");
        sb.AppendLine($"Status: {snapshot.Status}");
        sb.AppendLine($"Command: {snapshot.Command}");
        sb.AppendLine($"Working directory: {snapshot.WorkingDirectory}");
        sb.AppendLine($"Output path: {snapshot.OutputPath}");
        if (snapshot.ExitCode != null)
            sb.AppendLine($"Exit code: {snapshot.ExitCode}");
        if (snapshot.Status == BackgroundTerminalStatus.Running)
            sb.AppendLine(snapshot.CompletionNoticeArmed
                ? "The command is still running in the background. You will be notified when it finishes, so do not poll it."
                : "The command is still running in the background.");
        AppendWaitResult(sb, snapshot, waitedForPattern);
        if (snapshot.Truncated)
            sb.AppendLine($"Output truncated from {snapshot.OriginalOutputChars} chars.");
        sb.AppendLine();
        sb.Append(snapshot.Output);
        return sb.ToString().TrimEnd();
    }

    private static string FormatInteraction(BackgroundTerminalSnapshot snapshot, bool waitedForPattern)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Session ID: {snapshot.SessionId}");
        sb.AppendLine($"Status: {snapshot.Status}");
        if (snapshot.ExitCode != null)
            sb.AppendLine($"Exit code: {snapshot.ExitCode}");
        AppendWaitResult(sb, snapshot, waitedForPattern);
        if (snapshot.Lossy)
            sb.AppendLine($"Earlier unread output is only in the log: {snapshot.OutputPath}");
        else if (snapshot.Truncated)
            sb.AppendLine($"New output truncated from {snapshot.OriginalOutputChars} chars. Full log: {snapshot.OutputPath}");
        sb.AppendLine();
        sb.Append(string.IsNullOrEmpty(snapshot.Output) ? "(no new output)" : snapshot.Output);
        return sb.ToString().TrimEnd();
    }

    internal static string FormatForegroundSnapshot(BackgroundTerminalSnapshot snapshot)
    {
        var output = string.IsNullOrWhiteSpace(snapshot.Output) ? "(no output)" : snapshot.Output;
        if (snapshot.Truncated)
            output += Environment.NewLine + $"Full output: {snapshot.OutputPath}";
        if (snapshot.Status == BackgroundTerminalStatus.TimedOut)
            return output + Environment.NewLine + "Error: Command timed out.";
        if (snapshot.ExitCode is { } exitCode and not 0)
            return output + Environment.NewLine + $"Exit code: {exitCode}";
        return output;
    }
}
