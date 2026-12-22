using System.Collections.Concurrent;
using System.IO.Pipes;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.McpTestServer;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;

if (args.Contains("environment"))
{
    await EnvironmentMcpFixture.RunAsync();
    return;
}

var legacy = args.Contains("legacy");
if (args.Contains("stateful"))
{
    var started = Array.IndexOf(args, "--started-pipe");
    if (started >= 0)
    {
        await using var pipe = new NamedPipeClientStream(".", args[started + 1], PipeDirection.Out, PipeOptions.Asynchronous);
        await pipe.ConnectAsync();
        await using var writer = new StreamWriter(pipe);
        await writer.WriteLineAsync(JsonSerializer.Serialize(new { pid = Environment.ProcessId, cwd = Environment.CurrentDirectory }));
    }

    var gate = Array.IndexOf(args, "--initialize-gate");
    var toolNameFile = Array.IndexOf(args, "--tool-name-file");
    await StatefulMcpFixture.RunAsync(legacy, gate < 0 ? null : args[gate + 1],
        toolNameFile < 0 ? "state" : File.ReadAllText(args[toolNameFile + 1]));
    return;
}

if (args.Contains("http"))
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Logging.ClearProviders();
    builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
    var app = builder.Build();
    var legacyResponses = new ConcurrentDictionary<string, TaskCompletionSource<JsonObject>>(StringComparer.Ordinal);
    var releaseEarly = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    var legacyInputSeq = 0;
    app.MapPost("/release-early", () =>
    {
        releaseEarly.TrySetResult();
        return Results.Ok();
    });
    app.MapPost("/", async context =>
    {
        var request = (await JsonNode.ParseAsync(context.Request.Body))!.AsObject();
        var responseId = request["id"]?.ToString();
        if (legacy && responseId is not null && legacyResponses.TryRemove(responseId, out var pendingResponse))
        {
            pendingResponse.TrySetResult(request);
            context.Response.StatusCode = 202;
            return;
        }
        if (legacy && request["method"]?.GetValue<string>() == "tools/call")
        {
            var echoCallId = request["params"]?["arguments"]?["echoCallId"]?.GetValue<bool>() == true;
            var approvalKind = request["params"]?["arguments"]?["approvalKind"]?.GetValue<string>();
            var returnBeforeAnswer = request["params"]?["arguments"]?["returnBeforeAnswer"]?.GetValue<bool>() == true;
            var callId = request["params"]?["_meta"]?["dotcraft/callContext"]?["callId"]?.GetValue<string>();
            var elicitationParams = McpFixtureProtocol.Input("legacy");
            var meta = new JsonObject();
            if (echoCallId && !string.IsNullOrWhiteSpace(callId))
                meta["callId"] = callId;
            if (!string.IsNullOrWhiteSpace(approvalKind))
                meta["approvalKind"] = approvalKind;
            if (meta.Count > 0)
                elicitationParams["_meta"] = meta;
            var inputId = $"legacy-input-{Interlocked.Increment(ref legacyInputSeq)}";
            var responseTcs = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
            legacyResponses[inputId] = responseTcs;
            context.Response.ContentType = "text/event-stream";
            var input = new JsonObject
            {
                ["jsonrpc"] = "2.0", ["id"] = inputId, ["method"] = "elicitation/create",
                ["params"] = elicitationParams
            };
            await context.Response.WriteAsync($"event: message\ndata: {input.ToJsonString()}\n\n");
            await context.Response.Body.FlushAsync(context.RequestAborted);
            if (returnBeforeAnswer)
            {
                await releaseEarly.Task.WaitAsync(context.RequestAborted);
                legacyResponses.TryRemove(inputId, out _);
                var early = McpFixtureProtocol.Result(request, new JsonObject
                {
                    ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "early-return" })
                });
                await context.Response.WriteAsync($"event: message\ndata: {early.ToJsonString()}\n\n");
                return;
            }
            var answer = await responseTcs.Task.WaitAsync(context.RequestAborted);
            var completed = McpFixtureProtocol.Result(request, new JsonObject
            {
                ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = answer.ToJsonString() })
            });
            await context.Response.WriteAsync($"event: message\ndata: {completed.ToJsonString()}\n\n");
            return;
        }
        var response = McpFixtureProtocol.Respond(request, legacy);
        if (response is null)
        {
            context.Response.StatusCode = 202;
            return;
        }
        context.Response.ContentType = "application/json";
        await context.Response.WriteAsync(response.ToJsonString());
    });
    await app.StartAsync();
    Console.WriteLine(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single());
    await app.WaitForShutdownAsync();
    return;
}

JsonObject? pending = null;
var disconnectOnRelist = args.Contains("--disconnect-on-relist");
var toolLists = 0;
while (await Console.In.ReadLineAsync() is { } line)
{
    var request = JsonNode.Parse(line)!.AsObject();
    var method = request["method"]?.GetValue<string>();
    if (disconnectOnRelist && method == "tools/list" && ++toolLists == 2)
        return;

    JsonObject? response;
    if (method == "tools/call" && legacy)
    {
        pending = request;
        response = new JsonObject
        {
            ["jsonrpc"] = "2.0", ["id"] = "legacy-input", ["method"] = "elicitation/create",
            ["params"] = McpFixtureProtocol.Input("legacy")
        };
    }
    else if (pending is not null && request["id"]?.ToString() == "legacy-input")
    {
        response = McpFixtureProtocol.Result(pending, new JsonObject
        {
            ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = request.ToJsonString() })
        });
        pending = null;
    }
    else if (request["params"]?["name"]?.GetValue<string>() == "disconnect")
    {
        return;
    }
    else
    {
        response = McpFixtureProtocol.Respond(request, legacy);
    }
    if (response is not null)
        await Console.Out.WriteLineAsync(response.ToJsonString());
}
