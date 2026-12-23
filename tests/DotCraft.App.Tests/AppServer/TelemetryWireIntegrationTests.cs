using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DotCraft.Tests.AppServer;

/// <summary>Runs alone, because a batch the in-process collector does not accept within two seconds is dropped.</summary>
[CollectionDefinition(nameof(TelemetryWireIntegrationTests), DisableParallelization = true)]
[Collection(nameof(TelemetryWireIntegrationTests))]
public sealed class TelemetryWireIntegrationTests
{
    [Fact]
    public async Task AppServerExportsWireAndExecTurnsToLoopbackCollector()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = timeout.Token;
        var batches = new ConcurrentDictionary<string, ConcurrentQueue<string>>();
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, 0));
        await using var collector = builder.Build();
        collector.MapPost("/v1/chat/completions", ReplyAsync);
        foreach (var signal in new[] { "logs", "traces", "metrics" })
        {
            collector.MapPost($"/v1/{signal}", async context =>
            {
                using var body = new MemoryStream();
                await context.Request.Body.CopyToAsync(body, context.RequestAborted);
                batches.GetOrAdd(signal, static _ => new()).Enqueue(Encoding.UTF8.GetString(body.ToArray()));
                context.Response.ContentType = "application/x-protobuf";
            });
        }
        await collector.StartAsync(ct);
        var endpoint = Assert.Single(collector.Urls);

        var root = Path.Combine(Path.GetTempPath(), "dotcraft-telemetry-" + Guid.NewGuid().ToString("N"));
        var workspace = Path.Combine(root, "workspace");
        var profile = Path.Combine(root, "profile");
        Directory.CreateDirectory(Path.Combine(workspace, ".craft"));
        Directory.CreateDirectory(Path.Combine(profile, ".craft"));
        try
        {
            await File.WriteAllTextAsync(Path.Combine(profile, ".craft", "config.json"), $$"""
                {
                  "Telemetry": {
                    "Exporter": { "Kind": "otlpHttp", "Endpoint": "{{endpoint}}/v1/logs" },
                    "TraceExporter": { "Kind": "otlpHttp", "Endpoint": "{{endpoint}}/v1/traces" },
                    "MetricsExporter": { "Kind": "otlpHttp", "Endpoint": "{{endpoint}}/v1/metrics" }
                  }
                }
                """, ct);
            await File.WriteAllTextAsync(Path.Combine(workspace, ".craft", "config.json"), $$"""
                {
                  "ProviderId": "test",
                  "ProviderPreferences": { "test": { "Model": "test-model" } },
                  "Providers": {
                    "test": { "Protocol": "openai-chat-completions", "ApiKey": "fake-provider-secret", "EndPoint": "{{endpoint}}/v1" }
                  },
                  "Telemetry": { "LogUserPrompts": true },
                  "DashBoard": { "Enabled": false },
                  "Plugins": { "DisableDefaultPluginRegistry": true },
                  "Tracing": { "Enabled": false },
                  "Automations": { "Enabled": false },
                  "Dreams": { "Enabled": false },
                  "Memory": { "Personal": false }
                }
                """, ct);

            var server = await RunningWebSocketAppServer.StartAsync(workspace, Path.Combine(profile, ".craft"), ct);
            string threadId;
            string execThreadId;
            await using (server)
            {
                using var created = await server.Wire.SendRequestAsync("thread/start", new
                {
                    identity = new { channelName = "telemetry-wire", userId = "test-user", workspacePath = workspace },
                    displayName = "Telemetry wire test"
                }, ct: ct);
                threadId = Result(created).GetProperty("thread").GetProperty("id").GetString()!;
                using var submitted = await server.Wire.SendRequestAsync("turn/start", new
                {
                    threadId,
                    input = new[] { new { type = "text", text = "private wire prompt" } }
                }, ct: ct);
                Result(submitted);
                using var completed = await server.Wire.WaitForNotificationAsync("turn/completed", TimeSpan.FromSeconds(15), ct);
                Assert.NotNull(completed);

                execThreadId = await RunExecAsync(workspace, server.Endpoint, ct);
            }

            string Exported(string signal)
            {
                Assert.True(batches.TryGetValue(signal, out var records), $"No OTLP/{signal} request reached the collector.");
                return string.Join("\n", records);
            }

            var logs = Exported("logs");
            Assert.Contains(threadId, logs);
            Assert.Contains(execThreadId, logs);
            Assert.Contains("dotcraft.user_prompt", logs);
            Assert.Contains("dotcraft.system_prompt", logs);
            Assert.Contains("dotcraft.api_request", logs);
            Assert.Contains("dotcraft.agent_response", logs);
            Assert.Contains("dotcraft.turn_completed", logs);
            Assert.Contains("[REDACTED]", logs);
            var traces = Exported("traces");
            Assert.Contains("invoke_agent", traces);
            Assert.Contains("chat test-model", traces);
            Assert.Contains(threadId, traces);
            Assert.Contains(execThreadId, traces);
            var metrics = Exported("metrics");
            Assert.Contains("dotcraft.turn.count", metrics);
            Assert.Contains("gen_ai.client.inference.duration", metrics);
            Assert.Contains("gen_ai.client.inference.operation.input_tokens", metrics);
            Assert.Contains("gen_ai.invoke_agent.duration", metrics);
            foreach (var exported in new[] { logs, traces, metrics })
            {
                Assert.DoesNotContain("private wire prompt", exported);
                Assert.DoesNotContain("private exec prompt", exported);
                Assert.DoesNotContain("telemetry answer", exported);
                Assert.DoesNotContain("fake-provider-secret", exported);
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static async Task ReplyAsync(HttpContext context)
    {
        using var request = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted);
        if (request.RootElement.TryGetProperty("stream", out var stream) && stream.GetBoolean())
        {
            context.Response.ContentType = "text/event-stream";
            await context.Response.WriteAsync("""
                data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"test-model","choices":[{"index":0,"delta":{"role":"assistant","content":"telemetry answer"},"finish_reason":null}]}

                data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"test-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

                data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"test-model","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2,"total_tokens":14}}

                data: [DONE]


                """, context.RequestAborted);
            return;
        }

        context.Response.ContentType = "application/json";
        await context.Response.WriteAsync("""
            {"id":"chatcmpl-title","object":"chat.completion","created":1,"model":"test-model","choices":[{"index":0,"message":{"role":"assistant","content":"Telemetry title"},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10}}
            """, context.RequestAborted);
    }

    private static async Task<string> RunExecAsync(string workspace, Uri remote, CancellationToken ct)
    {
        var startInfo = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = workspace,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        startInfo.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "dotcraft.dll"));
        startInfo.ArgumentList.Add("exec");
        startInfo.ArgumentList.Add("--json");
        startInfo.ArgumentList.Add("--remote");
        startInfo.ArgumentList.Add(remote.AbsoluteUri);
        startInfo.ArgumentList.Add("private exec prompt");
        using var process = Process.Start(startInfo)!;
        process.StandardInput.Close();
        var stdout = process.StandardOutput.ReadToEndAsync(ct);
        var stderr = process.StandardError.ReadToEndAsync(ct);
        try
        {
            await process.WaitForExitAsync(ct);
            Assert.True(process.ExitCode == 0, await stderr);
            var output = await stdout;
            Assert.Contains("telemetry answer", output);
            using var started = JsonDocument.Parse(output.Split('\n', 2)[0]);
            Assert.Equal("thread.started", started.RootElement.GetProperty("type").GetString());
            return Assert.IsType<string>(started.RootElement.GetProperty("thread_id").GetString());
        }
        finally
        {
            if (!process.HasExited)
                process.Kill(entireProcessTree: true);
        }
    }

    private static JsonElement Result(JsonDocument response)
    {
        Assert.False(response.RootElement.TryGetProperty("error", out var error), error.ToString());
        return response.RootElement.GetProperty("result");
    }
}
