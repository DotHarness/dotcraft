using System.Text.RegularExpressions;
using DotCraft.Security;
using DotCraft.Security.ShellCommands;
using DotCraft.Tools;
using DotCraft.Tools.BackgroundTerminals;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class ShellToolsStdinTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"shell_tools_stdin_{Guid.NewGuid():N}");

    private readonly string _outside = Path.Combine(Path.GetTempPath(), $"shell_tools_out_{Guid.NewGuid():N}");

    public ShellToolsStdinTests()
    {
        Directory.CreateDirectory(_root);
        Directory.CreateDirectory(_outside);
    }

    [Fact]
    public async Task WriteStdin_RejectedInput_IsNeverWrittenToTheProcess()
    {
        var terminals = new StdinTerminalService(_root);
        var tools = Tools(terminals, approve: false);

        var result = await tools.WriteStdin("term_1", "rm -rf build; Remove-Item build -Force\n");

        Assert.False(result.Success);
        Assert.Contains("rejected", result.Content);
        Assert.Empty(terminals.Writes);
    }

    [Theory]
    [InlineData("cd {0} && bash")]
    [InlineData("cd; bash")]
    public async Task Exec_LaunchCommandThatChangesDirectory_KeepsLaunchDirectoryAsContext(string command)
    {
        var started = await StartAndCaptureAsync(string.Format(command, _outside));

        Assert.Equal(_root, started.StdinSession!.WorkingDirectory);
    }

    [Theory]
    [InlineData("")]
    [InlineData("\u0003")]
    [InlineData("y\n")]
    [InlineData("shutdown /s /t 60\n")]
    [InlineData("cd ..\n")]
    public async Task WriteStdin_InputThatRaisesNothing_ReachesTheProcessWithoutAPrompt(string input)
    {
        var terminals = new StdinTerminalService(_root);
        var tools = Tools(terminals, approve: false);

        await tools.WriteStdin("term_1", input);

        Assert.Equal(input, Assert.Single(terminals.Writes));
    }

    [Theory]
    [InlineData(null, 30_000)]
    [InlineData(100, 5_000)]
    [InlineData(0, 5_000)]
    [InlineData(15_000, 15_000)]
    [InlineData(600_000, 300_000)]
    public async Task WriteStdin_EmptyInputClampsYieldTimeMsToPreventTightPolling(int? requestedYieldMs, int expectedWaitMs)
    {
        var terminals = new StdinTerminalService(_root);
        var tools = Tools(terminals, approve: false);

        await tools.WriteStdin("term_1", string.Empty, yieldTimeMs: requestedYieldMs);

        Assert.Equal(expectedWaitMs, Assert.Single(terminals.WaitMsCalls));
    }

    public void Dispose()
    {
        foreach (var directory in new[] { _root, _outside })
        {
            try
            {
                if (Directory.Exists(directory))
                    Directory.Delete(directory, recursive: true);
            }
            catch
            {
            }
        }
    }

    private async Task<BackgroundTerminalStartRequest> StartAndCaptureAsync(string command)
    {
        BackgroundTerminalStartRequest? started = null;
        var terminals = new StubBackgroundTerminalService
        {
            StartHandler = (request, _) =>
            {
                started = request;
                return Task.FromResult(new BackgroundTerminalSnapshot { SessionId = "term_1" });
            }
        };

        await Tools(terminals, approve: true).Exec(command, runInBackground: true, interactive: true);

        return started ?? throw new InvalidOperationException("The terminal was never started.");
    }

    private ShellTools Tools(IBackgroundTerminalService terminals, bool approve) =>
        new(_root, terminals, approvalService: new FixedApprovalService(approve));

    private sealed class StdinTerminalService(string workingDirectory) : StubBackgroundTerminalService
    {
        private readonly ShellStdinSession _session = new(HostShell(), workingDirectory);

        public List<string> Writes { get; } = [];
        public List<int> WaitMsCalls { get; } = [];

        public override ShellStdinSession? GetStdinSession(string sessionId) => _session;

        public override Task<BackgroundTerminalSnapshot> InteractAsync(
            string sessionId,
            string input,
            int waitMs,
            int? maxOutputChars = null,
            Regex? waitFor = null,
            CancellationToken ct = default)
        {
            Writes.Add(input);
            WaitMsCalls.Add(waitMs);
            return Task.FromResult(new BackgroundTerminalSnapshot { SessionId = sessionId });
        }

        private static ShellIdentity HostShell()
        {
            Assert.True(ShellIdentityResolver.Host.TryResolve(null, out var shell, out var reason), reason);
            return shell!;
        }
    }

    private sealed class FixedApprovalService(bool approve) : IApprovalService
    {
        public Task<bool> RequestShellApprovalAsync(ShellApprovalRequest request, ApprovalContext? context = null) =>
            Task.FromResult(approve);

        public Task<bool> RequestFileApprovalAsync(string operation, string path, ApprovalContext? context = null) =>
            Task.FromResult(approve);

        public Task<bool> RequestResourceApprovalAsync(
            string kind,
            string operation,
            string target,
            ApprovalContext? context = null) => Task.FromResult(approve);
    }
}
