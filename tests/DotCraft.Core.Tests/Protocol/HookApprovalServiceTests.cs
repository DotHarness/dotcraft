using DotCraft.Core.Telemetry;
using DotCraft.Hooks;
using DotCraft.Security;
using DotCraft.Security.ShellCommands;
using DotCraft.Tests.Security.ShellCommands;
using DotCraft.Sessions;
using DotCraft.Tests.Telemetry;
using DotCraft.Tools;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class HookApprovalServiceTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "HookApproval_" + Guid.NewGuid().ToString("N")[..8]);

    public HookApprovalServiceTests()
    {
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch { }
    }

    [Fact]
    public async Task PermissionRequestHookBlocksBeforeInnerApproval()
    {
        var inner = new RecordingApprovalService();
        var sink = new RecordingTelemetryEventSink();
        using var telemetry = RuntimeTelemetry.BeginTurn(new SessionThread { Id = "thread_1", OriginChannel = "cli" },
            new SessionTurn { Id = "turn_1", ThreadId = "thread_1", StartedAt = DateTimeOffset.UtcNow }, sink);
        using var tool = ToolInvocationScope.Enter(new ToolInvocationContext(
            "thread_1", "turn_1", "shell-call", ToolInvocationAudience.Model, new ToolName(null, "Exec"),
            new ToolDefinitionId(ToolSourceKind.CoreNative, "test", new SourceToolId("Exec")),
            new RuntimeBindingId("test"), 1, DateTimeOffset.UtcNow));
        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks =
            {
                [nameof(HookEvent.PermissionRequest)] =
                [
                    new HookMatcherGroup
                    {
                        Hooks =
                        [
                            new HookEntry
                            {
                                Type = "command",
                                Command = TestHookCommands.StderrAndExit("permission denied", 2),
                                 Shell = TestHookCommands.Shell,
                                 Source = "plugin",
                                 PluginId = "test-hooks"
                            }
                        ]
                    }
                ]
            }
        }, _tempDir);
        var service = new HookApprovalService(
            inner,
            runner,
            "thread_1",
            "turn_1",
            _tempDir,
            stopHookActive: false);

        var approved = await service.RequestShellApprovalAsync(ShellApprovalRequests.For("dotnet test", _tempDir));

        Assert.False(approved);
        Assert.Empty(inner.Requests);

        Assert.Equal(2, sink.Events.Count);
        var hook = Assert.Single(sink.Events, record => record.Name == "dotcraft.hook_execution");
        Assert.Equal("PermissionRequest", hook.Fields["hook_event"]);
        Assert.Equal("blocked", hook.Fields["status"]);
        Assert.Equal("plugin", hook.Fields["hook_source"]);
        Assert.Equal("test-hooks", hook.Fields["hook.plugin_id"]);
        Assert.Equal(2, Assert.IsType<int>(hook.Fields["exit_code"]));
        Assert.True(Assert.IsType<double>(hook.Fields["duration_ms"]) >= 0);
        Assert.Equal("cli", hook.Fields["dotcraft.channel"]);
        Assert.DoesNotContain("permission denied", string.Join(" ", hook.Fields.Values));

        var decision = Assert.Single(sink.Events, record => record.Name == "dotcraft.tool_decision");
        Assert.Equal("Exec", decision.Fields["tool_name"]);
        Assert.Equal("shell-call", decision.Fields["call_id"]);
        Assert.Equal("denied", decision.Fields["decision"]);
        Assert.Equal("hook", decision.Fields["source"]);
        Assert.DoesNotContain("dotnet test", string.Join(" ", decision.Fields.Values));
    }

    private sealed class RecordingApprovalService : IApprovalService
    {
        public List<(string Kind, string Operation, string Target)> Requests { get; } = [];

        public Task<bool> RequestFileApprovalAsync(string operation, string path, ApprovalContext? context = null)
        {
            Requests.Add(("file", operation, path));
            return Task.FromResult(true);
        }

        public Task<bool> RequestShellApprovalAsync(ShellApprovalRequest request, ApprovalContext? context = null)
        {
            Requests.Add(("shell", request.Command, request.WorkingDirectory));
            return Task.FromResult(true);
        }

        public Task<bool> RequestResourceApprovalAsync(
            string kind,
            string operation,
            string target,
            ApprovalContext? context = null)
        {
            Requests.Add((kind, operation, target));
            return Task.FromResult(true);
        }
    }
}
