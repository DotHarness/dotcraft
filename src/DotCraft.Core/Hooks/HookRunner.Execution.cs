using System.Diagnostics;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using DotCraft.Core.Telemetry;
using DotCraft.Security.ShellCommands;
using DotCraft.Utilities;

namespace DotCraft.Hooks;

public sealed partial class HookRunner
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private static readonly Encoding PowerShellScriptEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: true);

    private async Task<HookResult> ExecuteHookCommandAsync(
        HookEvent evt, HookEntry hookEntry, HookInput input, HookToolView tool, CancellationToken ct)
    {
        var result = new HookResult();
        if (!TryBeginHook(hookEntry, out var invocation))
            return result;
        using var running = invocation;
        var telemetry = RuntimeTelemetry.EventSink ?? _telemetrySink;
        var started = telemetry is { IsEnabled: true } ? Stopwatch.GetTimestamp() : 0;
        var status = "failed";
        int? exitCode = null;
        string? tempScript = null;

        try
        {
            var isWindows = OperatingSystem.IsWindows();
            var stdinJson = JsonSerializer.Serialize(BuildPayload(evt, input, hookEntry, tool, _workspacePath), JsonOptions);

            var psi = new ProcessStartInfo
            {
                WorkingDirectory = _workspacePath,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            psi.EnvironmentVariables["DOTCRAFT_WORKSPACE_ROOT"] = _workspacePath;
            psi.EnvironmentVariables["CLAUDE_PROJECT_DIR"] = _workspacePath;
            foreach (var (key, value) in hookEntry.EnvironmentVariables)
                psi.EnvironmentVariables[key] = value;

            if (isWindows && CommandReferencesBareBash(hookEntry.Command) && !TryConfigureWindowsBashPath(psi))
            {
                result.ExitCode = 127;
                result.StdErr = MissingBashMessage;
                result.FailureReason = "Hook requires an available Bash shell.";
                WriteDebug($"[Hooks] Error executing '{hookEntry.Command}': {MissingBashMessage}");
                return result;
            }

            if (!ShellIdentityResolver.Host.TryResolve(hookEntry.Shell, out var shell, out var shellReason))
            {
                result.ExitCode = 127;
                result.StdErr = shellReason;
                result.FailureReason = "Hook shell unavailable.";
                WriteDebug($"[Hooks] Error executing '{hookEntry.Command}': {shellReason}");
                return result;
            }

            psi.FileName = shell.ExecutablePath;
            switch (shell.Family)
            {
                case ShellFamily.PowerShell:
                    // -Command collapses nonzero exit codes to 1.
                    tempScript = Path.Combine(Path.GetTempPath(), $"dotcraft_hook_{Guid.NewGuid():N}.ps1");
                    File.WriteAllText(tempScript, BuildWindowsPowerShellScript(hookEntry.Command), PowerShellScriptEncoding);
                    psi.Arguments = $"-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -OutputFormat Text -File \"{tempScript}\"";
                    break;
                case ShellFamily.Cmd:
                    psi.Arguments = $"/d /s /c \"{hookEntry.Command.Replace("\"", "\\\"", StringComparison.Ordinal)}\"";
                    break;
                default:
                    psi.ArgumentList.Add("-c");
                    psi.ArgumentList.Add(hookEntry.Command);
                    break;
            }

            using var process = Process.Start(psi);
            if (process == null)
            {
                result.StdErr = result.FailureReason = "Failed to start hook process";
                WriteDebug($"[Hooks] Error: failed to start process for '{hookEntry.Command}'");
                return result;
            }

            var stdoutTask = process.StandardOutput.ReadToEndAsync(ct);
            var stderrTask = process.StandardError.ReadToEndAsync(ct);

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(hookEntry.Timeout));

            try
            {
                await WriteHookStdinAsync(process, stdinJson, timeoutCts.Token);
                await process.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException)
            {
                try
                {
                    process.Kill(entireProcessTree: true);
                    if (invocation != null)
                        await process.WaitForExitAsync().ConfigureAwait(false);
                }
                catch { }
                if (ct.IsCancellationRequested)
                    throw;
                status = "timed_out";
                result.StdErr = result.FailureReason = $"Hook timed out after {hookEntry.Timeout} seconds";
                return result;
            }

            var stdout = (await stdoutTask).TrimEnd();
            var stderr = isWindows
                ? PowerShellStderrSanitizer.Sanitize((await stderrTask).TrimEnd())
                : (await stderrTask).TrimEnd();

            result.Output = string.IsNullOrEmpty(stdout) ? null : stdout;
            result.StdErr = string.IsNullOrEmpty(stderr) ? null : stderr;
            exitCode = result.ExitCode = process.ExitCode;

            var parsed = HookOutputParser.Parse(stdout, stderr, evt, hookEntry.AsyncRewake);
            result.AdditionalContext = parsed.AdditionalContext;
            result.SystemMessage = parsed.SystemMessage;
            result.RewakeSummary = parsed.RewakeSummary;

            if (process.ExitCode == 2)
            {
                result.Blocked = true;
                result.BlockReason = parsed.BlockReason
                    ?? (!string.IsNullOrWhiteSpace(stderr) ? stderr : "Blocked by hook");
            }
            else if (!string.IsNullOrWhiteSpace(parsed.BlockReason))
            {
                result.Blocked = true;
                result.BlockReason = parsed.BlockReason;
                result.ExitCode = 2;
            }
            else if (process.ExitCode != 0)
            {
                result.FailureReason = $"Hook exited with code {process.ExitCode}.";
            }

            if (hookEntry.AsyncRewake
                && parsed.Continue
                && (result.Blocked
                    || !string.IsNullOrWhiteSpace(parsed.BlockReason)
                    || !string.IsNullOrWhiteSpace(parsed.AdditionalContext)))
            {
                result.ContinuationPrompt = BuildContinuationPrompt(
                    hookEntry,
                    FirstNonWhiteSpace(parsed.BlockReason, stderr, parsed.AdditionalContext, stdout),
                    parsed.RewakeSummary);
            }

            status = result.Blocked ? "blocked" : exitCode == 0 ? "completed" : "failed";
        }
        catch (OperationCanceledException)
        {
            status = "cancelled";
            throw;
        }
        catch (Exception ex)
        {
            result.StdErr = $"Hook execution error: {ex.Message}";
            result.FailureReason = "Hook execution failed.";
            WriteDebug($"[Hooks] Error executing '{hookEntry.Command}': {ex.Message}");
        }
        finally
        {
            if (tempScript != null)
            {
                try { File.Delete(tempScript); } catch { /* best effort */ }
            }

            if (started != 0)
                WriteHookCompleted(telemetry!, evt, hookEntry, input, status, started, exitCode);
        }

        return result;
    }

    private static async Task WriteHookStdinAsync(Process process, string stdinJson, CancellationToken ct)
    {
        try
        {
            await process.StandardInput.WriteAsync(stdinJson.AsMemory(), ct);
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException)
        {
            return;
        }

        try
        {
            process.StandardInput.Close();
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException)
        {
            // Hooks are not required to consume stdin; fast commands may close it before we do.
        }
    }

    private static string McpTimeoutReason(int seconds) => $"MCP hook timed out after {seconds}s.";

    private async Task<HookResult> ExecuteMcpHookAsync(
        HookEvent evt,
        HookEntry hookEntry,
        HookInput input,
        CancellationToken ct)
    {
        if (!TryBeginHook(hookEntry, out var invocation))
            return new HookResult { Skipped = true };
        using var running = invocation;
        var result = new HookResult();

        if (McpExecutor is null)
        {
            result.FailureReason = "MCP hook executor unavailable.";
            WriteDebug($"[Hooks] Warning: no MCP executor configured for mcp_tool hook '{hookEntry.Server}.{hookEntry.Tool}'");
            return result;
        }

        var server = hookEntry.Server?.Trim();
        var tool = hookEntry.Tool?.Trim();
        if (string.IsNullOrWhiteSpace(server) || string.IsNullOrWhiteSpace(tool))
            return result;

        var timeoutSeconds = Math.Max(1, hookEntry.Timeout);
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        var telemetry = RuntimeTelemetry.EventSink ?? _telemetrySink;
        var started = telemetry is { IsEnabled: true } ? Stopwatch.GetTimestamp() : 0;
        var status = "failed";
        try
        {
            var outcome = await McpExecutor.ExecuteAsync(
                new HookMcpExecutionRequest(
                    evt,
                    server,
                    tool,
                    hookEntry.Input?.DeepClone() as System.Text.Json.Nodes.JsonObject,
                    hookEntry.SkipIfDormant,
                    input),
                timeoutCts.Token).ConfigureAwait(false);
            result.Skipped = outcome.Skipped;
            status = outcome.Skipped ? "skipped" : outcome.Succeeded ? "completed" : "failed";
            if (!outcome.Succeeded && !outcome.Skipped)
            {
                result.ExitCode = 1;
                result.StdErr = outcome.Error;
                result.FailureReason = "MCP hook failed.";
                WriteDebug($"[Hooks] Warning: mcp_tool hook '{server}.{tool}' failed: {outcome.Error}");
            }
            else if (!string.IsNullOrWhiteSpace(outcome.Output))
            {
                result.Output = outcome.Output;
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            status = "timed_out";
            result.ExitCode = 1;
            result.StdErr = $"MCP hook '{server}.{tool}' timed out after {timeoutSeconds} seconds";
            result.FailureReason = McpTimeoutReason(timeoutSeconds);
            WriteDebug($"[Hooks] Warning: {result.StdErr}");
        }
        catch (OperationCanceledException)
        {
            status = "cancelled";
            throw;
        }
        catch (Exception ex)
        {
            result.ExitCode = 1;
            result.StdErr = $"MCP hook execution error: {ex.Message}";
            result.FailureReason = "MCP hook execution failed.";
            WriteDebug($"[Hooks] Warning: mcp_tool hook '{server}.{tool}' threw: {ex.Message}");
        }
        finally
        {
            if (started != 0)
                WriteHookCompleted(telemetry!, evt, hookEntry, input, status, started, exitCode: null);
        }

        return result;
    }

    private static void WriteHookCompleted(
        ITelemetryEventSink sink, HookEvent evt, HookEntry hook, HookInput input,
        string status, long started, int? exitCode)
    {
        var context = RuntimeTelemetry.EventContext is { } current
                      && current.ThreadId == input.SessionId && current.TurnId == input.TurnId
            ? current
            : new TelemetryEventContext(input.SessionId, input.TurnId,
                input.SessionId is not null ? input.IsSubagent ? "subagent" : "main" : null,
                input.ParentThreadId, null, null, input.Model, null);
        RuntimeTelemetry.WriteEvent(sink, context, "dotcraft.hook_execution",
            new("hook_event", evt.ToString()),
            new("hook_source", hook.Source),
            new("hook.plugin_id", hook.PluginId),
            new("status", status),
            new("duration_ms", Stopwatch.GetElapsedTime(started).TotalMilliseconds),
            new("exit_code", exitCode));
    }
}
