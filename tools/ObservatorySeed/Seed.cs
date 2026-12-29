#:package OpenTelemetry@1.21.0
#:package OpenTelemetry.Exporter.OpenTelemetryProtocol@1.21.0

// Usage: dotnet run tools/ObservatorySeed/Seed.cs -- [endpoint] [days] [turnsPerUserPerDay]
//   endpoint defaults to http://localhost:4318

using System.Diagnostics;
using Microsoft.Extensions.Logging;
using OpenTelemetry;
using OpenTelemetry.Exporter;
using OpenTelemetry.Logs;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

var endpoint = args.Length > 0 ? args[0].TrimEnd('/') : "http://localhost:4318";
var days = args.Length > 1 ? int.Parse(args[1]) : 14;
var turnsPerDay = args.Length > 2 ? int.Parse(args[2]) : 12;
var random = new Random(20261208);

string[] users = ["aki", "lin", "chen", "wei"];
(string Provider, string Model, double InPerM, double OutPerM)[] models =
[
    ("anthropic", "claude-sonnet-5-5", 3, 15),
    ("anthropic", "claude-opus-5-5", 15, 75),
    ("openai", "gpt-5.2", 2, 10),
];
(string Name, string Source, double FailRate, int MedianMs)[] tools =
[
    ("ReadFile", "builtin", 0.01, 40),
    ("EditFile", "builtin", 0.06, 120),
    ("Exec", "builtin", 0.12, 2400),
    ("GrepFiles", "builtin", 0.02, 300),
    ("WebFetch", "builtin", 0.09, 1800),
    ("create_issue", "mcp:github", 0.15, 900),
    ("search_docs", "plugin:docs-search", 0.04, 650),
];
(string Name, string Source, string? PluginId)[] skills =
    [("dotcraft-guide", "builtin", null), ("code-review", "workspace", null), ("release-notes", "plugin", "docs-search")];
(string Event, string Source, string? PluginId)[] hooks = [("PreToolUse", "plugin", "secret-guard"), ("Stop", "workspace", null)];
(string Error, int? StatusCode)[] callErrors =
[
    ("System.ClientModel.ClientResultException", 429),
    ("System.ClientModel.ClientResultException", 503),
    ("System.Net.Http.HttpRequestException", null),
    ("content_filter", null),
    ("System.Threading.Tasks.TaskCanceledException", null),
];
string[] channels = ["dotcraft-desktop", "dotcraft-desktop", "cli", "vscode"];
string[] prompts =
[
    "把 telemetry 规范里的事件目录整理成表格",
    "修复 AppServer 重连时丢失审批状态的问题",
    "Review the diff in src/DotCraft.Core/Tools and list risky changes",
    "给 Dashboard 的 trace 视图加上按工具筛选",
    "Why does the compaction call run twice on long threads?",
    "写一个脚本统计上周各模型的 token 用量",
];

var source = new ActivitySource("DotCraft", "0.17.2");
var now = DateTime.UtcNow;
var totalTurns = 0;

foreach (var user in users)
{
    var resource = ResourceBuilder.CreateEmpty().AddAttributes(new Dictionary<string, object>
    {
        ["service.name"] = "dotcraft",
        ["service.version"] = "0.17.2",
        ["deployment.environment.name"] = "team",
        ["user.name"] = user,
        ["host.name"] = $"{user}-workstation",
    });

    using var tracer = Sdk.CreateTracerProviderBuilder()
        .SetResourceBuilder(resource)
        .AddSource("DotCraft")
        .AddOtlpExporter(o => { o.Protocol = OtlpExportProtocol.HttpProtobuf; o.Endpoint = new Uri(endpoint + "/v1/traces"); })
        .Build();
    using var loggerFactory = LoggerFactory.Create(builder => builder.AddOpenTelemetry(o =>
    {
        o.SetResourceBuilder(resource);
        o.AddProcessor(new BackdateProcessor());
        o.AddOtlpExporter(e => { e.Protocol = OtlpExportProtocol.HttpProtobuf; e.Endpoint = new Uri(endpoint + "/v1/logs"); });
    }));
    var events = loggerFactory.CreateLogger("DotCraft");

    for (var day = days - 1; day >= 0; day--)
    {
        var count = Math.Max(1, turnsPerDay + random.Next(-turnsPerDay / 2, turnsPerDay / 2 + 1));
        if (day == 0)
            count = Math.Max(1, count / 2);
        var threadId = NewId("thr");
        for (var i = 0; i < count; i++)
        {
            if (i % 4 == 0)
                threadId = NewId("thr");
            var start = now.Date.AddDays(-day).AddHours(9 + random.NextDouble() * 9);
            if (start > now)
                start = now.AddMinutes(-random.Next(5, 120));
            EmitTurn(events, user, threadId, start, isFirstInThread: i % 4 == 0);
            totalTurns++;
        }
    }

    tracer.ForceFlush();
}

Console.WriteLine($"Sent {totalTurns} turns for {users.Length} users over {days} days to {endpoint}");

void EmitTurn(ILogger events, string user, string threadId, DateTime start, bool isFirstInThread)
{
    var model = models[random.Next(models.Length)];
    var channel = channels[random.Next(channels.Length)];
    var subAgent = random.NextDouble() < 0.12;
    var turnId = NewId("turn");
    var effort = random.NextDouble() < 0.5 ? "medium" : "high";
    var common = new List<KeyValuePair<string, object?>>
    {
        new("gen_ai.conversation.id", threadId),
        new("dotcraft.turn.id", turnId),
        new("dotcraft.agent.type", subAgent ? "subagent" : "main"),
        new("dotcraft.channel", channel),
        new("gen_ai.provider.name", model.Provider),
        new("gen_ai.request.model", model.Model),
        new("dotcraft.reasoning.effort", effort),
    };
    if (subAgent)
        common.Add(new("dotcraft.parent_thread.id", NewId("thr")));

    var turn = source.StartActivity(subAgent ? "invoke_agent explorer" : "invoke_agent", ActivityKind.Internal, default(ActivityContext), startTime: start)!;
    foreach (var (k, v) in common)
        turn.SetTag(k, v);
    turn.SetTag("gen_ai.operation.name", "invoke_agent");
    if (subAgent)
        turn.SetTag("gen_ai.agent.name", "explorer");
    else
        turn.SetTag("gen_ai.agent.invocation.root", true);

    var cursor = start.AddMilliseconds(30);
    var prompt = prompts[random.Next(prompts.Length)];
    Emit(events, cursor, "dotcraft.user_prompt", common, turn,
        ("prompt_length", prompt.Length), ("text_input_count", 1), ("image_input_count", 0), ("prompt", prompt));
    if (isFirstInThread)
        Emit(events, cursor, "dotcraft.system_prompt", common, turn,
            ("system_prompt_hash", "sha256:" + random.Next().ToString("x8")), ("system_prompt_length", 18_400 + random.Next(2000)),
            ("tool_schema_hash", "sha256:" + random.Next().ToString("x8")), ("tool_count", 31));
    if (random.NextDouble() < 0.3)
    {
        var skill = skills[random.Next(skills.Length)];
        Emit(events, cursor, "dotcraft.skill_invocation", common, turn,
            ("skill.name", skill.Name), ("skill.source", skill.Source), ("skill.plugin_id", skill.PluginId),
            ("invocation_type", random.NextDouble() < 0.6 ? "implicit" : "explicit"));
    }

    if (random.NextDouble() < 0.05)
        EmitMaintenanceCall(events, common, turn, cursor, model.Model, "cache_warm");
    if (random.NextDouble() < 0.08)
        EmitMaintenanceCall(events, common, turn, cursor, model.Model, "compaction");

    long totalIn = 0, totalOut = 0, totalCached = 0, totalReasoning = 0, toolCalls = 0;
    double totalCost = 0;
    string? turnError = null;
    var steps = 1 + random.Next(5);
    for (var step = 0; step < steps && turnError is null; step++)
    {
        var callStart = cursor;
        var callMs = 1500 + random.Next(9000);
        var input = 9_000 + random.Next(40_000) + step * 6_000;
        var cached = step == 0 ? random.Next(input / 3) : (int)(input * (0.6 + random.NextDouble() * 0.3));
        var output = 200 + random.Next(2_500);
        var reasoning = effort == "high" ? random.Next(output) : random.Next(output / 3);
        (string Error, int? StatusCode)? callError = random.NextDouble() < 0.03 ? callErrors[random.Next(callErrors.Length)] : null;
        var cost = ((input - cached) * model.InPerM + cached * model.InPerM * 0.1 + output * model.OutPerM) / 1_000_000;

        using (var chat = source.StartActivity($"chat {model.Model}", ActivityKind.Client, turn.Context, startTime: callStart)!)
        {
            foreach (var (k, v) in common)
                chat.SetTag(k, v);
            chat.SetTag("gen_ai.operation.name", "chat");
            chat.SetTag("dotcraft.request_kind", "turn");
            chat.SetTag("gen_ai.response.model", model.Model);
            chat.SetTag("gen_ai.usage.input_tokens", input);
            chat.SetTag("gen_ai.usage.output_tokens", output);
            chat.SetTag("gen_ai.usage.cache_read.input_tokens", cached);
            if (callError is not null)
            {
                chat.SetStatus(ActivityStatusCode.Error);
                chat.SetTag("error.type", callError.Value.Error);
            }
            chat.SetEndTime(callStart.AddMilliseconds(callMs));
            Emit(events, callStart.AddMilliseconds(callMs), "dotcraft.api_request", common, chat,
                ("request_kind", "turn"), ("success", callError is null), ("status_code", callError?.StatusCode), ("duration_ms", (double)callMs),
                ("input_tokens", input), ("output_tokens", output), ("cached_input_tokens", cached), ("cache_write_input_tokens", step == 0 ? input / 4 : 0),
                ("reasoning_output_tokens", reasoning), ("cost_usd", model.Provider == "openai" && random.NextDouble() < 0.1 ? null : cost),
                ("error", callError?.Error));
        }

        cursor = callStart.AddMilliseconds(callMs + 20);
        totalIn += input; totalOut += output; totalCached += cached; totalReasoning += reasoning; totalCost += cost;
        if (callError is not null)
        {
            turnError = callError.Value.Error;
            break;
        }

        var toolCount = step == steps - 1 ? 0 : 1 + random.Next(3);
        for (var t = 0; t < toolCount; t++)
        {
            var tool = tools[random.Next(tools.Length)];
            var toolMs = (int)(tool.MedianMs * Math.Exp(random.NextDouble() * 1.6 - 0.8));
            var asked = tool.Name is "Exec" or "EditFile" && random.NextDouble() < 0.5;
            var denied = asked && random.NextDouble() < 0.1;
            var ok = !denied && random.NextDouble() >= tool.FailRate;
            if (denied)
                toolMs = 0;
            var toolError = denied ? "tool_approval_rejected" : "execution_failed";
            var callId = NewId("call");
            using (var exec = source.StartActivity($"execute_tool {tool.Name}", ActivityKind.Internal, turn.Context, startTime: cursor)!)
            {
                foreach (var (k, v) in common)
                    exec.SetTag(k, v);
                exec.SetTag("gen_ai.operation.name", "execute_tool");
                exec.SetTag("gen_ai.tool.name", tool.Name);
                exec.SetTag("gen_ai.tool.call.id", callId);
                exec.SetTag("gen_ai.tool.type", "function");
                exec.SetTag("dotcraft.tool.source", tool.Source);
                if (!ok)
                {
                    exec.SetStatus(ActivityStatusCode.Error);
                    exec.SetTag("error.type", toolError);
                }
                exec.SetEndTime(cursor.AddMilliseconds(toolMs));
                EmitHook(events, common, exec, cursor, hooks[0]);
                if (asked)
                    Emit(events, cursor, "dotcraft.tool_decision", common, exec,
                        ("tool_name", tool.Name), ("call_id", callId), ("decision", denied ? "denied" : "approved"),
                        ("source", random.NextDouble() < 0.6 ? "config" : "user"));
                Emit(events, cursor.AddMilliseconds(toolMs), "dotcraft.tool_result", common, exec,
                    ("tool_name", tool.Name), ("tool_source", tool.Source), ("call_id", callId), ("success", ok), ("duration_ms", (double)toolMs),
                    ("result_size_bytes", ok ? 200 + random.Next(30_000) : 120), ("error", ok ? null : toolError),
                    ("tool_arguments", ToolArguments(tool.Name)), ("tool_output", ok ? ToolOutput(tool.Name) : "error: exit code 1"));
            }
            cursor = cursor.AddMilliseconds(toolMs + 15);
            toolCalls++;
        }
    }

    var status = turnError == "System.Threading.Tasks.TaskCanceledException" ? "cancelled" : turnError is not null ? "failed" : random.NextDouble() < 0.04 ? "cancelled" : "completed";
    if (status == "completed")
    {
        var response = "已完成。我修改了 3 个文件，并补充了对应的测试；运行 dotnet test 全部通过。";
        Emit(events, cursor, "dotcraft.agent_response", common, turn,
            ("item.id", NewId("item")), ("response_length", response.Length), ("response", response), ("response_truncated", false));
    }

    EmitHook(events, common, turn, cursor, hooks[1]);

    turn.SetTag("dotcraft.turn.status", status);
    turn.SetTag("gen_ai.usage.input_tokens", totalIn);
    turn.SetTag("gen_ai.usage.output_tokens", totalOut);
    turn.SetTag("dotcraft.cost_usd", totalCost);
    if (status == "failed")
    {
        turn.SetStatus(ActivityStatusCode.Error);
        turn.SetTag("error.type", turnError);
    }
    turn.SetEndTime(cursor.AddMilliseconds(40));
    Emit(events, cursor.AddMilliseconds(40), "dotcraft.turn_completed", common, turn,
        ("status", status), ("duration_ms", (long)(cursor.AddMilliseconds(40) - start).TotalMilliseconds),
        ("input_tokens", totalIn), ("output_tokens", totalOut), ("cached_input_tokens", totalCached), ("cache_write_input_tokens", 0L),
        ("reasoning_output_tokens", totalReasoning), ("cost_usd", totalCost), ("tool_call_count", toolCalls));
    turn.Stop();
}

void EmitMaintenanceCall(ILogger events, List<KeyValuePair<string, object?>> common, Activity turn, DateTime at, string model, string kind)
{
    var durationMs = 1200 + random.Next(6000);
    using var chat = source.StartActivity($"chat {model}", ActivityKind.Client, turn.Context, startTime: at)!;
    foreach (var (k, v) in common)
        chat.SetTag(k, v);
    chat.SetTag("gen_ai.operation.name", "chat");
    chat.SetTag("dotcraft.request_kind", kind);
    chat.SetEndTime(at.AddMilliseconds(durationMs));
    Emit(events, at.AddMilliseconds(durationMs), "dotcraft.api_request", common, chat,
        ("request_kind", kind), ("success", true), ("duration_ms", (double)durationMs),
        ("input_tokens", 60_000), ("output_tokens", kind == "compaction" ? 1_800 : 1), ("cached_input_tokens", 54_000),
        ("cache_write_input_tokens", 0), ("reasoning_output_tokens", 0), ("cost_usd", 0.05));
}

void EmitHook(ILogger events, List<KeyValuePair<string, object?>> common, Activity span, DateTime at, (string Event, string Source, string? PluginId) hook)
{
    var roll = random.NextDouble();
    var status = roll < 0.01 ? "failed" : roll < 0.03 ? "blocked" : "completed";
    Emit(events, at, "dotcraft.hook_execution", common, span,
        ("hook_event", hook.Event), ("hook_source", hook.Source), ("hook.plugin_id", hook.PluginId), ("status", status),
        ("duration_ms", (double)(20 + random.Next(200))), ("exit_code", status switch { "completed" => 0, "blocked" => 2, _ => 1 }));
}

void Emit(ILogger events, DateTime at, string name, List<KeyValuePair<string, object?>> common, Activity span, params (string Key, object? Value)[] fields)
{
    var attributes = new List<KeyValuePair<string, object?>> { new("event.name", name) };
    attributes.AddRange(common);
    foreach (var (key, value) in fields)
        if (value is not null)
            attributes.Add(new(key, value));

    var previous = Activity.Current;
    Activity.Current = span;
    BackdateProcessor.Timestamp.Value = at;
    events.Log(LogLevel.Information, new EventId(0, name), attributes, null, (_, _) => name);
    BackdateProcessor.Timestamp.Value = null;
    Activity.Current = previous;
}

string ToolArguments(string tool) => tool switch
{
    "ReadFile" => """{"path":"src/DotCraft.Core/Telemetry/RuntimeTelemetry.cs"}""",
    "EditFile" => """{"path":"src/DotCraft.Dashboard/DashBoard/DashBoardAuth.cs","old":"…","new":"…"}""",
    "Exec" => """{"command":"dotnet test tests/DotCraft.Core.Tests"}""",
    "GrepFiles" => """{"pattern":"event.name","path":"src"}""",
    "WebFetch" => """{"url":"https://opentelemetry.io/docs/specs/semconv/gen-ai/"}""",
    _ => """{"query":"telemetry retention"}""",
};

string ToolOutput(string tool) => tool switch
{
    "Exec" => "Passed!  - Failed: 0, Passed: 412, Skipped: 3, Total: 415",
    "GrepFiles" => "src/DotCraft.Telemetry/OpenTelemetryEventSink.cs:23: new(\"event.name\", name)",
    _ => "ok",
};

string NewId(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..(prefix.Length + 13)];

sealed class BackdateProcessor : BaseProcessor<LogRecord>
{
    public static readonly AsyncLocal<DateTime?> Timestamp = new();

    public override void OnEnd(LogRecord data)
    {
        if (Timestamp.Value is { } at)
            data.Timestamp = at;
    }
}
