using System.Collections.Concurrent;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Security.ShellCommands;
using DotCraft.Workspaces;
using DotCraft.Tests.Telemetry;
using DotCraft.Utilities;
using Xunit;

namespace DotCraft.Tests.Hooks;

public sealed class HookRunnerCompatibilityTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "HookCompat_" + Guid.NewGuid().ToString("N")[..8]);

    public HookRunnerCompatibilityTests()
    {
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch { }
    }

    [Fact]
    public async Task RunAsync_ExposesDotCraftAndCompatibilityWorkspaceEnvironment()
    {
        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks =
            {
                [nameof(HookEvent.SessionStart)] =
                [
                    new HookMatcherGroup
                    {
                        Hooks =
                        [
                            new HookEntry
                            {
                                Type = "command",
                                Command = WorkspaceEnvironmentCommand()
                            }
                        ]
                    }
                ]
            }
        }, _tempDir);

        var result = await runner.RunAsync(
            HookEvent.SessionStart,
            new HookInput { SessionId = "thread_1" },
            CancellationToken.None);

        Assert.Equal($"{_tempDir}|{_tempDir}", result.Output);
    }

    [Theory]
    [InlineData("powershell")]
    [InlineData("pwsh")]
    public async Task RunAsync_PowerShellPreservesCommandHookBlockingExitCode(string shell)
    {
        if (!OperatingSystem.IsWindows() || !ShellIdentityResolver.Host.TryResolve(shell, out _, out _))
            return;

        foreach (var (command, blocked) in new (string, bool)[]
        {
            ("cmd.exe /d /c 'exit /b 2'", true),
            ("exit 2", true),
            ("Write-Error 'hook error'; cmd.exe /d /c 'exit /b 2'", true),
            ("cmd.exe /d /c 'exit /b 2'; Write-Error 'hook error'", true),
            ("cmd.exe /d /c 'exit /b 2'; Write-Output 'ok'", false),
            ("Write-Error 'hook error'", false)
        })
        {
            var runner = new HookRunner(new HooksFileConfig
            {
                Hooks =
                {
                    [nameof(HookEvent.PreToolUse)] =
                    [
                        new HookMatcherGroup { Hooks = [new HookEntry { Shell = shell, Command = command }] }
                    ]
                }
            }, _tempDir);

            var result = await runner.RunAsync(
                HookEvent.PreToolUse,
                new HookInput { SessionId = "thread_1", ToolName = "Exec" },
                CancellationToken.None);

            Assert.True(result.Blocked == blocked, $"Expected blocked={blocked} for {shell}: {command}");
        }
    }

    [Fact]
    public void Discover_RequiresRetrustWhenOnlyCommandHookEnvironmentChanges()
    {
        var dataPath = Path.Combine(_tempDir, ".craft");
        Directory.CreateDirectory(dataPath);
        var hooksPath = Path.Combine(dataPath, "hooks.json");
        var paths = new DotCraftPaths(_tempDir, dataPath, Path.Combine(_tempDir, "user-data"));
        var loader = new HooksLoader(paths);
        var config = new AppConfig();

        void WriteHook(string environment)
        {
            File.WriteAllText(hooksPath, $$"""
                {
                  "hooks": {
                    "PreToolUse": [{ "hooks": [{
                      "type": "command",
                      "command": "echo check",
                      "environmentVariables": {{environment}}
                    }] }]
                  }
                }
                """);
        }

        WriteHook("""{"REVIEW_MODE":"report","PROJECT":"sample"}""");
        var original = Assert.Single(loader.Discover(config, _tempDir).Hooks);
        config.Hooks.State[original.Key] = new HookStateConfig { TrustedHash = original.CurrentHash };

        WriteHook("""{"PROJECT":"sample","REVIEW_MODE":"report"}""");
        var reordered = loader.Discover(config, _tempDir);
        Assert.Equal(HookTrustStatuses.Trusted, Assert.Single(reordered.Hooks).TrustStatus);
        Assert.Contains(nameof(HookEvent.PreToolUse), reordered.RuntimeConfig.Hooks);

        WriteHook("""{"PROJECT":"sample","REVIEW_MODE":"apply"}""");
        var changed = loader.Discover(config, _tempDir);
        var modified = Assert.Single(changed.Hooks);
        Assert.Equal(HookTrustStatuses.Modified, modified.TrustStatus);
        Assert.DoesNotContain(nameof(HookEvent.PreToolUse), changed.RuntimeConfig.Hooks);

        config.Hooks.State[modified.Key] = new HookStateConfig { TrustedHash = modified.CurrentHash };
        var retrusted = loader.Discover(config, _tempDir);
        var group = Assert.Single(retrusted.RuntimeConfig.Hooks[nameof(HookEvent.PreToolUse)]);
        Assert.Equal("apply", Assert.Single(group.Hooks).EnvironmentVariables["REVIEW_MODE"]);
    }

    [Fact]
    public async Task RunAsync_ReportsMatchedMcpHookOutsideTurnWithoutExposingHookPayload()
    {
        var sink = new RecordingTelemetryEventSink();
        var runner = new HookRunner(new HookDiscoveryResult
        {
            RuntimeConfig = new HooksFileConfig
            {
                Hooks =
                {
                    [nameof(HookEvent.SessionStart)] =
                    [
                        new HookMatcherGroup
                        {
                            Hooks =
                            [
                                new HookEntry { Type = "mcp_tool", Server = "catalog", Tool = "lookup", Source = "workspace" },
                                new HookEntry { Type = "mcp_tool", Server = "catalog", Tool = "lookup", Source = "workspace" }
                            ]
                        }
                    ]
                }
            }
        }, _tempDir, sink)
        {
            McpExecutor = new FailingMcpHook()
        };

        await runner.RunAsync(HookEvent.SessionStart,
            new HookInput { SessionId = "test-thread", Prompt = "private prompt" }, CancellationToken.None);

        var record = Assert.Single(sink.Events);
        Assert.Equal("dotcraft.hook_execution", record.Name);
        Assert.Equal("test-thread", record.Fields["gen_ai.conversation.id"]);
        Assert.Equal("SessionStart", record.Fields["hook_event"]);
        Assert.Equal("workspace", record.Fields["hook_source"]);
        Assert.Equal("failed", record.Fields["status"]);
        Assert.False(record.Fields.ContainsKey("exit_code"));
        Assert.DoesNotContain("private", string.Join(" ", record.Fields.Values));
    }

    private sealed class FailingMcpHook : IHookMcpExecutor
    {
        public Task<HookMcpExecutionResult> ExecuteAsync(HookMcpExecutionRequest request, CancellationToken ct) =>
            Task.FromResult(new HookMcpExecutionResult(Succeeded: false, Error: "private failure details"));
    }

    [Fact]
    public async Task RunAsync_PreservesOutputWhenHookClosesStdin()
    {
        if (OperatingSystem.IsWindows())
            return;

        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks =
            {
                [nameof(HookEvent.SessionStart)] =
                [
                    new HookMatcherGroup
                    {
                        Hooks =
                        [
                            new HookEntry
                            {
                                Type = "command",
                                Command = "exec 0<&-; printf '%s\\n' 'NO_STDIN_OK'"
                            }
                        ]
                    }
                ]
            }
        }, _tempDir);

        var result = await runner.RunAsync(
            HookEvent.SessionStart,
            new HookInput { SessionId = "thread_1" },
            CancellationToken.None);

        Assert.Equal(0, result.ExitCode);
        Assert.Equal("NO_STDIN_OK", result.Output);
    }

    [Theory]
    [InlineData("bash \"./hooks/check.sh\"", true)]
    [InlineData("C:\\Program Files\\Git\\bin\\bash.exe -lc true", false)]
    [InlineData("echo ok; bash -lc true", true)]
    public void CommandReferencesBareBash_OnlyMatchesCommandTokens(string command, bool expected)
    {
        Assert.Equal(expected, HookRunner.CommandReferencesBareBash(command));
    }

    [Fact]
    public void MatchesMatcher_TreatsStarAsMatchAll()
    {
        var tool = HookToolAdapter.Build("WriteFile", new Dictionary<string, object?>());

        Assert.True(HookToolAdapter.MatchesMatcher("*", tool));
        Assert.False(HookToolAdapter.MatchesMatcher("NoSuchTool", tool));
    }

    [Fact]
    public void PowerShellStderrSanitizer_ExtractsReadableCliXmlErrors()
    {
        const string cliXml = "#< CLIXML\r\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\"><S S=\"Error\">bash : The term 'bash' is not recognized_x000D__x000A_At line:1 char:1</S></Objs>";

        var stderr = PowerShellStderrSanitizer.Sanitize(cliXml);

        Assert.Contains("The term 'bash' is not recognized", stderr);
        Assert.Contains("At line:1 char:1", stderr);
        Assert.DoesNotContain("CLIXML", stderr);
        Assert.DoesNotContain("_x000D_", stderr);
    }

    [Fact]
    public async Task RunAsync_MatchesPortableBashConditionAndDispatchesBlockReasonAndAdditionalContextAsContinuations()
    {
        var rewakes = new ConcurrentDictionary<string, HookRewakeRequest>();
        var bothReceived = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks =
            {
                [nameof(HookEvent.PostToolUse)] =
                [
                    new HookMatcherGroup
                    {
                        Matcher = "Bash",
                        Hooks =
                        [
                            new HookEntry
                            {
                                Key = "block-hook",
                                Type = "command",
                                Command = JsonBlockCommand("review finding"),
                                AsyncRewake = true,
                                RewakeMessage = "Review feedback:"
                            },
                            new HookEntry
                            {
                                Key = "push-hook",
                                Type = "command",
                                Command = JsonAdditionalContextCommand("PostToolUse", "push review finding"),
                                If = "Bash(git push:*)",
                                AsyncRewake = true
                            },
                            new HookEntry
                            {
                                Key = "commit-hook",
                                Type = "command",
                                Command = JsonAdditionalContextCommand("PostToolUse", "commit review finding"),
                                If = "Bash(git commit:*)",
                                AsyncRewake = true,
                                RewakeMessage = "Commit review:"
                            }
                        ]
                    }
                ]
            }
        }, _tempDir)
        {
            RewakeHandler = (request, _) =>
            {
                rewakes[request.HookKey] = request;
                if (rewakes.Count == 2)
                    bothReceived.TrySetResult();
                return Task.CompletedTask;
            }
        };

        await runner.RunAsync(
            HookEvent.PostToolUse,
            new HookInput
            {
                SessionId = "thread_1",
                ToolName = "Exec",
                ToolArgs = new Dictionary<string, object?> { ["command"] = "git commit -m test" }
            },
            CancellationToken.None);

        await bothReceived.Task.WaitAsync(TimeSpan.FromSeconds(30));
        var block = rewakes["block-hook"];
        Assert.Equal("thread_1", block.ThreadId);
        Assert.Contains("Review feedback:", block.Prompt);
        Assert.Contains("review finding", block.Prompt);
        var commit = rewakes["commit-hook"];
        Assert.Contains("Commit review:", commit.Prompt);
        Assert.Contains("commit review finding", commit.Prompt);
    }

    private static string WorkspaceEnvironmentCommand() =>
        OperatingSystem.IsWindows()
            ? "Write-Output \"$env:DOTCRAFT_WORKSPACE_ROOT|$env:CLAUDE_PROJECT_DIR\""
            : "printf '%s|%s\\n' \"$DOTCRAFT_WORKSPACE_ROOT\" \"$CLAUDE_PROJECT_DIR\"";

    private static string JsonAdditionalContextCommand(string eventName, string output)
    {
        var json = "{\"hookSpecificOutput\":{\"hookEventName\":\"" + eventName + "\",\"additionalContext\":\"" + output + "\"}}";
        return OperatingSystem.IsWindows()
            ? $"Write-Output '{json}'"
            : $"printf '%s\\n' '{json}'";
    }

    private static string JsonBlockCommand(string reason)
    {
        var json = "{\"decision\":\"block\",\"reason\":\"" + reason + "\"}";
        return OperatingSystem.IsWindows()
            ? $"Write-Output '{json}'"
            : $"printf '%s\\n' '{json}'";
    }
}
