using System.Text.Json;
using DotCraft.AppServer;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class ThreadLifecycleBroadcastIntegrationTests
{
    [Fact]
    public async Task ImmediateRestore_FollowsArchiveOnceOnSubscribedAndUnsubscribedConnections()
    {
        var root = Path.Combine(Path.GetTempPath(), "dotcraft-lifecycle-" + Guid.NewGuid().ToString("N"));
        var workspace = Path.Combine(root, "workspace");
        var profile = Path.Combine(root, "profile");
        Directory.CreateDirectory(Path.Combine(workspace, ".craft"));
        Directory.CreateDirectory(Path.Combine(profile, ".craft"));
        await File.WriteAllTextAsync(Path.Combine(profile, ".craft", "config.json"), "{}");
        await File.WriteAllTextAsync(Path.Combine(workspace, ".craft", "config.json"), """
            {
              "ProviderId": "test",
              "ProviderPreferences": { "test": { "Model": "test-model" } },
              "Providers": {
                "test": { "Protocol": "openai-chat-completions", "ApiKey": "test-key", "EndPoint": "http://127.0.0.1:9/v1" }
              },
              "DashBoard": { "Enabled": false },
              "Automations": { "Enabled": false },
              "Dreams": { "Enabled": false },
              "Memory": { "Personal": false }
            }
            """);

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        try
        {
            await using var server = await WebSocketAppServerTestHost.StartAsync(workspace, profile, deadline.Token);
            var endpoint = WebSocketAppServerTestHost.ReadEndpoint(workspace, server);
            await using var cold = await WebSocketClientConnection.ConnectAsync(endpoint, ct: deadline.Token);
            await using var subscribed = await WebSocketClientConnection.ConnectAsync(endpoint, ct: deadline.Token);
            using var coldInit = await cold.Wire.InitializeAsync(ct: deadline.Token);
            using var subscribedInit = await subscribed.Wire.InitializeAsync(ct: deadline.Token);

            using var created = await server.Wire.SendRequestAsync("thread/start", new
            {
                identity = new { channelName = "dotcraft-desktop", userId = "local", workspacePath = workspace }
            }, ct: deadline.Token);
            var threadId = Result(created).GetProperty("thread").GetProperty("id").GetString()!;
            using var resumed = await subscribed.Wire.SendRequestAsync("thread/resume", new { threadId }, ct: deadline.Token);
            Result(resumed);
            using var archived = await server.Wire.SendRequestAsync("thread/archive", new { threadId }, ct: deadline.Token);
            Result(archived);
            using var restored = await cold.Wire.SendRequestAsync("thread/unarchive", new { threadId }, ct: deadline.Token);
            Result(restored);
            using var unchanged = await cold.Wire.SendRequestAsync("thread/unarchive", new { threadId }, ct: deadline.Token);
            Result(unchanged);
            using var renamed = await server.Wire.SendRequestAsync("thread/rename",
                new { threadId, displayName = "Restored thread" }, ct: deadline.Token);
            Result(renamed);

            await Task.WhenAll(
                VerifyLifecycleBeforeRenameAsync(server.Wire, threadId, deadline.Token),
                VerifyLifecycleBeforeRenameAsync(cold.Wire, threadId, deadline.Token),
                VerifyLifecycleBeforeRenameAsync(subscribed.Wire, threadId, deadline.Token));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static async Task VerifyLifecycleBeforeRenameAsync(AppServerWireClient wire, string threadId, CancellationToken ct)
    {
        var lifecycle = new List<string>();
        while (await wire.WaitForNotificationAsync(timeout: TimeSpan.FromSeconds(5), ct: ct) is { } notification)
        {
            using (notification)
            {
                var message = notification.RootElement;
                var method = message.GetProperty("method").GetString();
                if (method is not ("thread/archived" or "thread/unarchived" or "thread/renamed")
                    || message.GetProperty("params").GetProperty("threadId").GetString() != threadId)
                    continue;
                if (method == "thread/renamed")
                {
                    Assert.Equal(["thread/archived", "thread/unarchived"], lifecycle);
                    return;
                }
                lifecycle.Add(method);
            }
        }

        throw new TimeoutException("The thread rename notification did not arrive.");
    }

    private static JsonElement Result(JsonDocument response)
    {
        Assert.False(response.RootElement.TryGetProperty("error", out var error), error.ToString());
        return response.RootElement.GetProperty("result");
    }
}
