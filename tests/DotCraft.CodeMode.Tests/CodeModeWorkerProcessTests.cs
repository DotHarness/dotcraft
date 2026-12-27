using System.Diagnostics;
using System.Text.Json.Nodes;
using DotCraft.CLI;
using DotCraft.Processes;

namespace DotCraft.CodeMode.Tests;

public sealed class CodeModeWorkerProcessTests
{
    [Fact]
    public async Task Cell_RunsHostCallsConcurrentlyAndReportsOutputAndStoreWrites()
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("cell_1", "cell.start", StartPayload("""
            const [first, second] = await Promise.all([tools.Alpha({ n: 1 }), tools.mcp__docs__search({ q: 'x' })]);
            text(first.total + ':' + second);
            text({ previous: load('count') ?? 0 });
            store('count', (load('count') ?? 0) + 1);
            store('gone', undefined);
            """, store: new JsonObject { ["count"] = 4, ["gone"] = true }));

        var first = await worker.ReadAsync();
        var second = await worker.ReadAsync();
        Assert.Equal("call.request", first["type"]!.GetValue<string>());
        Assert.Equal("call.request", second["type"]!.GetValue<string>());
        Assert.Equal("Alpha", first["payload"]!["tool"]!.GetValue<string>());
        Assert.Equal(1, first["payload"]!["arguments"]!["n"]!.GetValue<int>());
        Assert.Equal("mcp__docs__search", second["payload"]!["tool"]!.GetValue<string>());

        await worker.WriteAsync("cell_1", "call.result", new JsonObject
        {
            ["requestId"] = second["payload"]!["requestId"]!.GetValue<string>(),
            ["value"] = "found"
        });
        await worker.WriteAsync("cell_1", "call.result", new JsonObject
        {
            ["requestId"] = first["payload"]!["requestId"]!.GetValue<string>(),
            ["value"] = new JsonObject { ["total"] = 3 }
        });

        var output = await worker.ReadAsync();
        Assert.Equal("cell.output", output["type"]!.GetValue<string>());
        Assert.Equal("3:found", output["payload"]!["text"]!.GetValue<string>());
        Assert.Equal("{\"previous\":4}", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        var done = await worker.ReadAsync();
        Assert.Equal("cell.done", done["type"]!.GetValue<string>());
        Assert.Equal("completed", done["payload"]!["outcome"]!.GetValue<string>());
        Assert.Equal(5, done["payload"]!["store"]!["set"]!["count"]!.GetValue<int>());
        Assert.Equal("gone", done["payload"]!["store"]!["deleted"]![0]!.GetValue<string>());
    }

    [Fact]
    public async Task Cell_PreservesOuterBindingsAndGlobalsAfterAwaitInLexicalForLoop()
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("cell_1", "cell.start", StartPayload("""
            const emit = text;
            const totals = [];
            for (let i = 0; i < 2; i++) {
                const result = await tools.Alpha({ n: i });
                totals.push(result.total);
            }
            emit(totals);
            text('done');
            store('totals', totals);
            """));

        for (var i = 0; i < 2; i++)
        {
            var request = await worker.ReadAsync();
            Assert.Equal("call.request", request["type"]!.GetValue<string>());
            Assert.Equal("Alpha", request["payload"]!["tool"]!.GetValue<string>());
            Assert.Equal(i, request["payload"]!["arguments"]!["n"]!.GetValue<int>());
            await worker.WriteAsync("cell_1", "call.result", new JsonObject
            {
                ["requestId"] = request["payload"]!["requestId"]!.GetValue<string>(),
                ["value"] = new JsonObject { ["total"] = i + 1 }
            });
        }

        var output = await worker.ReadAsync();
        Assert.Equal("cell.output", output["type"]!.GetValue<string>());
        Assert.Equal("[1,2]", output["payload"]!["text"]!.GetValue<string>());
        Assert.Equal("done", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        var done = await worker.ReadAsync();
        Assert.Equal("cell.done", done["type"]!.GetValue<string>());
        Assert.Equal("completed", done["payload"]!["outcome"]!.GetValue<string>());
        Assert.Equal("[1,2]", done["payload"]!["store"]!["set"]!["totals"]!.ToJsonString());
    }

    [Fact]
    public async Task Cell_RejectsFailedCallsAndUnknownTools()
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("cell_1", "cell.start", StartPayload("""
            try { await tools.Alpha({}); } catch (e) { text(e.message); }
            try { tools.Alpah({}); } catch (e) { text(e.constructor.name + ' ' + e.message); }
            try { await tools.Alpha({ f: () => 1 }); } catch (e) { text('not json'); }
            """));

        var request = await worker.ReadAsync();
        await worker.WriteAsync("cell_1", "call.result", new JsonObject
        {
            ["requestId"] = request["payload"]!["requestId"]!.GetValue<string>(),
            ["error"] = "tool_approval_rejected: denied"
        });

        Assert.Equal("tool_approval_rejected: denied", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        var unknown = (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>();
        Assert.StartsWith("TypeError", unknown);
        Assert.Contains("tools.Alpha", unknown);
        Assert.Contains("ALL_TOOLS", unknown);
        Assert.Equal("not json", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        Assert.Equal("completed", (await worker.ReadAsync())["payload"]!["outcome"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("while (true) {}")]
    [InlineData("eval('while (true) {}')")]
    public async Task Cell_RunawayLoopStopsOnCancelWhileOtherCellsKeepRunning(string loop)
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("cell_loop", "cell.start", StartPayload("text('started'); " + loop));
        Assert.Equal("started", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());

        await worker.WriteAsync("cell_loop", "cell.cancel", new JsonObject { ["reason"] = "terminated" });
        var done = await worker.ReadAsync().WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("cell_loop", done["scope"]!.GetValue<string>());
        Assert.Equal("failed", done["payload"]!["outcome"]!.GetValue<string>());

        await worker.WriteAsync("cell_next", "cell.start", StartPayload("text(typeof setTimeout + typeof console + Object.isFrozen(tools));"));
        Assert.Equal("undefinedundefinedtrue", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        Assert.Equal("completed", (await worker.ReadAsync())["payload"]!["outcome"]!.GetValue<string>());
    }

    [Fact]
    public async Task Cell_ReportsUncaughtErrorWithStack()
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("cell_1", "cell.start", StartPayload("\n\nthrow new Error('boom');"));

        var done = await worker.ReadAsync();
        Assert.Equal("failed", done["payload"]!["outcome"]!.GetValue<string>());
        Assert.Contains("boom", done["payload"]!["error"]!.GetValue<string>());
        Assert.Contains(":3", done["payload"]!["stack"]!.GetValue<string>());
    }

    [Fact]
    public async Task Cell_ReusesSyncedCatalogAcrossCells()
    {
        await using var worker = await Worker.StartAsync();
        await worker.WriteAsync("worker", "catalog.sync", new JsonObject
        {
            ["catalogId"] = "cat-1",
            ["toolsJson"] = """[{"name":"Alpha","description":"Alpha tool"}]""",
            ["aliasesJson"] = """{"alpha_alias":"Alpha"}"""
        });

        for (var i = 1; i <= 2; i++)
        {
            var payload = StartPayload("text(ALL_TOOLS.length + ':' + typeof tools.alpha_alias);");
            payload.Remove("tools");
            payload.Remove("aliases");
            payload["catalogId"] = "cat-1";
            await worker.WriteAsync($"cell_{i}", "cell.start", payload);
            Assert.Equal("1:function", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
            Assert.Equal("completed", (await worker.ReadAsync())["payload"]!["outcome"]!.GetValue<string>());
        }

        await worker.WriteAsync("worker", "catalog.sync", new JsonObject
        {
            ["catalogId"] = "cat-2",
            ["toolsJson"] = """[{"name":"Beta","description":"Beta tool"}]""",
            ["aliasesJson"] = """{}"""
        });
        var replaced = StartPayload("text(ALL_TOOLS[0].name);");
        replaced.Remove("tools");
        replaced.Remove("aliases");
        replaced["catalogId"] = "cat-2";
        await worker.WriteAsync("cell_3", "cell.start", replaced);
        Assert.Equal("Beta", (await worker.ReadAsync())["payload"]!["text"]!.GetValue<string>());
        Assert.Equal("completed", (await worker.ReadAsync())["payload"]!["outcome"]!.GetValue<string>());
    }

    [Fact]
    public async Task WorkerHost_ReleasesCallerContextWhileWorkerIsIdle()
    {
        _ = typeof(CommandLineArgs).Assembly;
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), Path.GetTempPath(), new CodeModeLimits());
        var caller = await Task.Run(async () =>
        {
            var context = new AsyncLocal<object?> { Value = new object() };
            var reference = new WeakReference(context.Value);
            Assert.True(await host.TryStartAsync(CancellationToken.None));
            context.Value = null;
            return reference;
        });

        // The test continuation can run inline before the worker startup stack unwinds.
        for (var attempt = 0; attempt < 5 && caller.IsAlive; attempt++)
        {
            await Task.Delay(20);
            GC.Collect();
        }
        Assert.False(caller.IsAlive);
        Assert.True(host.HasRunningWorker);
    }

    [Fact]
    public async Task WorkerHost_KeepsWorkerRunningAfterCellCompletionAndRelease()
    {
        _ = typeof(CommandLineArgs).Assembly;
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), Path.GetTempPath(), new CodeModeLimits());

        var session = await host.StartCellAsync(StartPayload("text('done');"), CancellationToken.None);
        Assert.Equal("done", await ReadTextAndFinishAsync(session));
        Assert.True(host.HasRunningWorker);
    }

    [Fact]
    public async Task WorkerHost_ReclaimsIdleWorkerAndRestartsOnNextCell()
    {
        _ = typeof(CommandLineArgs).Assembly;
        var tempDir = Directory.CreateTempSubdirectory("codemode-idle-").FullName;
        try
        {
            var limits = new CodeModeLimits { WorkerIdleTimeout = TimeSpan.FromMilliseconds(200) };
            await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), tempDir, limits);

            var first = await host.StartCellAsync(StartPayload("text('one');"), CancellationToken.None);
            Assert.Equal("one", await ReadTextAndFinishAsync(first));

            var deadline = DateTime.UtcNow.AddSeconds(5);
            while (host.HasRunningWorker && DateTime.UtcNow < deadline)
                await Task.Delay(50);
            Assert.False(host.HasRunningWorker);

            var second = await host.StartCellAsync(StartPayload("text('two');"), CancellationToken.None);
            Assert.Equal("two", await ReadTextAndFinishAsync(second));
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }

    private static async Task<string> ReadTextAndFinishAsync(CodeModeCellSession session)
    {
        string? text = null;
        await foreach (var evt in session.Events.ReadAllAsync())
        {
            var frame = Assert.IsType<CodeModeCellEvent.Frame>(evt).Value;
            if (frame.Type == "cell.output")
                text = frame.Payload?["text"]?.GetValue<string>();
            if (frame.Type == "cell.done")
                break;
        }
        session.Release();
        return text ?? string.Empty;
    }

    private static JsonObject StartPayload(string source, JsonObject? store = null) => new()
    {
        ["source"] = source,
        ["tools"] = new JsonArray(
            new JsonObject { ["name"] = "Alpha", ["description"] = "Alpha tool" },
            new JsonObject { ["name"] = "mcp__docs__search", ["description"] = "Search docs" }),
        ["aliases"] = new JsonObject(),
        ["store"] = store ?? new JsonObject(),
        ["limits"] = new JsonObject
        {
            ["maxMemoryBytes"] = 64L * 1024 * 1024,
            ["maxStatements"] = int.MaxValue,
            ["maxRecursionDepth"] = 128,
            ["engineTimeoutMs"] = 60_000,
            ["regexTimeoutMs"] = 10_000,
            ["maxOutputBytes"] = 1024 * 1024
        }
    };

    private sealed class Worker : IAsyncDisposable
    {
        private readonly Process _process;
        private long _sequence;

        private Worker(Process process) => _process = process;

        public static async Task<Worker> StartAsync()
        {
            var startInfo = new ProcessStartInfo("dotnet")
            {
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            startInfo.ArgumentList.Add(typeof(CommandLineArgs).Assembly.Location);
            startInfo.ArgumentList.Add("script-worker");
            startInfo.ArgumentList.Add("code-mode");
            var worker = new Worker(Process.Start(startInfo) ?? throw new InvalidOperationException("Worker did not start."));
            Assert.Equal("ready", (await worker.ReadAsync())["type"]!.GetValue<string>());
            return worker;
        }

        public async Task WriteAsync(string scope, string type, JsonNode? payload)
        {
            var frame = new JsonObject
            {
                ["version"] = 1,
                ["sequence"] = ++_sequence,
                ["scope"] = scope,
                ["type"] = type,
                ["payload"] = payload
            };
            await _process.StandardInput.WriteLineAsync(frame.ToJsonString());
            await _process.StandardInput.FlushAsync();
        }

        public async Task<JsonObject> ReadAsync() =>
            JsonNode.Parse(await _process.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(30))
                           ?? throw new EndOfStreamException(await _process.StandardError.ReadToEndAsync()))!.AsObject();

        public async ValueTask DisposeAsync()
        {
            _process.StandardInput.Close();
            try
            {
                await _process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(10));
            }
            finally
            {
                if (!_process.HasExited) _process.Kill(entireProcessTree: true);
                _process.Dispose();
            }
        }
    }
}
