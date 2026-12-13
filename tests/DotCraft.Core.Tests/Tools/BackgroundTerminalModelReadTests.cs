using System.Collections.Concurrent;
using DotCraft.Configuration;
using DotCraft.Tools.BackgroundTerminals;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class BackgroundTerminalModelReadTests : IAsyncLifetime
{
    private readonly string _tempDir = Path.Combine(
        Directory.GetCurrentDirectory(),
        "TestArtifacts",
        "DotCraftTerminalModelReads_" + Guid.NewGuid().ToString("N"));

    private readonly ConcurrentQueue<BackgroundTerminalEvent> _events = new();
    private BackgroundTerminalService? _service;

    public Task InitializeAsync()
    {
        Directory.CreateDirectory(_tempDir);
        _service = new BackgroundTerminalService(_tempDir, new AppConfig.ShellBackgroundConfig { MaxYieldTimeMs = 10000 });
        _service.TerminalEvent += _events.Enqueue;
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        if (_service != null)
            await _service.DisposeAsync();
        try { Directory.Delete(_tempDir, recursive: true); } catch { }
    }

    [Fact]
    public async Task CompletionNotice_IsRaisedOnceAndLeavesItsOutputUnread()
    {
        var started = await StartTwoPartCommandAsync("early", "late-tail");
        Assert.Equal(BackgroundTerminalStatus.Running, started.Status);
        Assert.True(started.CompletionNoticeArmed);

        var completed = WaitForCompletionAsync(started.SessionId);
        File.WriteAllText(Path.Combine(_tempDir, "release"), "");
        await completed;

        var notice = Assert.Single(Notices());
        Assert.Equal(started.SessionId, notice.Terminal.SessionId);
        Assert.Equal(0, notice.Terminal.ExitCode);
        Assert.Contains("late-tail", notice.Terminal.Output);
        var read = await Service.InteractAsync(started.SessionId, string.Empty, 1000);
        Assert.Contains("late-tail", read.Output);
    }

    [Fact]
    public async Task InteractAsync_ReturnsOnlyUnreadOutput_AndNoCompletionNoticeOnceTheModelSawTheFinalStatus()
    {
        var foreground = await Service.StartAsync(Request(EchoCommand("quick")) with { NotifyOnCompletion = true });
        var started = await StartTwoPartCommandAsync("first-part", "second-part");
        var completed = WaitForCompletionAsync(started.SessionId);
        var reading = Service.InteractAsync(started.SessionId, string.Empty, 10000);
        File.WriteAllText(Path.Combine(_tempDir, "release"), "");
        var finished = await reading;
        await completed;
        var again = await Service.InteractAsync(started.SessionId, string.Empty, 1000);

        Assert.Equal(BackgroundTerminalStatus.Completed, foreground.Status);
        Assert.Equal(BackgroundTerminalStatus.Completed, finished.Status);
        var combined = started.Output + "\n" + finished.Output;
        Assert.Equal(1, Occurrences(combined, "first-part"));
        Assert.Equal(1, Occurrences(combined, "second-part"));
        Assert.Equal(string.Empty, again.Output);
        Assert.Empty(Notices());
    }

    [Fact]
    public async Task EndOfTextInput_IsOrdinaryInputThatLeavesTheTerminalRunning()
    {
        var started = await Service.StartAsync(Request(LongCommand()) with
        {
            RunInBackground = true,
            YieldTimeMs = 100,
            Interactive = true,
            NotifyOnCompletion = true
        });

        var written = await Service.InteractAsync(started.SessionId, ((char)3).ToString(), 300);
        var completed = WaitForCompletionAsync(started.SessionId);
        await Service.StopAsync(started.SessionId);
        await completed;

        Assert.Equal(BackgroundTerminalStatus.Running, written.Status);
        var notice = Assert.Single(Notices());
        Assert.Equal(started.SessionId, notice.Terminal.SessionId);
        Assert.Equal(BackgroundTerminalStatus.Killed, notice.Terminal.Status);
    }

    [Fact]
    public async Task StartAsync_HandsOverAWaitingForegroundCommandWhenSignalled()
    {
        using var handOver = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
        var started = DateTimeOffset.UtcNow;

        var snapshot = await Service.StartAsync(Request(LongCommand()) with
        {
            TimeoutSeconds = 60,
            HandOverToken = handOver.Token
        });

        Assert.Equal(BackgroundTerminalStatus.Running, snapshot.Status);
        Assert.True(snapshot.IsBackground);
        Assert.True(DateTimeOffset.UtcNow - started < TimeSpan.FromSeconds(20));
        await Service.StopAsync(snapshot.SessionId);
    }

    private BackgroundTerminalService Service => _service ?? throw new InvalidOperationException("Not initialized.");

    private IEnumerable<BackgroundTerminalEvent> Notices() =>
        _events.Where(evt => evt.EventType == BackgroundTerminalEventTypes.CompletionNotice);

    private Task WaitForCompletionAsync(string sessionId)
    {
        var source = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Service.TerminalEvent += evt =>
        {
            if (evt.EventType == BackgroundTerminalEventTypes.Completed && evt.Terminal.SessionId == sessionId)
                source.TrySetResult();
        };
        return source.Task.WaitAsync(TimeSpan.FromSeconds(15));
    }

    private BackgroundTerminalStartRequest Request(string command) => new()
    {
        ThreadId = "thread_model_reads",
        TurnId = "turn_model_reads",
        Command = command,
        WorkingDirectory = _tempDir,
        TimeoutSeconds = 30,
        MaxOutputChars = 4000
    };

    private static int Occurrences(string text, string value) =>
        (text.Length - text.Replace(value, string.Empty, StringComparison.Ordinal).Length) / value.Length;

    private static string EchoCommand(string text) =>
        OperatingSystem.IsWindows() ? $"Write-Output '{text}'" : $"echo '{text}'";

    private Task<BackgroundTerminalSnapshot> StartTwoPartCommandAsync(string first, string second)
    {
        var command = OperatingSystem.IsWindows()
            ? $"Write-Output '{first}'; while (-not (Test-Path -LiteralPath release)) {{ Start-Sleep -Milliseconds 20 }}; Write-Output '{second}'"
            : $"echo '{first}'; until [ -f release ]; do sleep 0.02; done; echo '{second}'";
        return Service.StartAsync(Request(command) with
        {
            RunInBackground = true,
            WaitFor = new(first),
            YieldTimeMs = 10000,
            NotifyOnCompletion = true
        });
    }

    private static string LongCommand() =>
        OperatingSystem.IsWindows() ? "Write-Output waiting; Start-Sleep -Seconds 30" : "echo waiting; sleep 30";
}
