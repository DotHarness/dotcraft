using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.Tests.Harness;

public sealed partial class ThreadCompositionTests
{
    [Fact]
    public async Task ClientPromptReplacementAndAppendKeepOrdinaryTools()
    {
        File.WriteAllText(Path.Combine(_workspace, "AGENTS.md"), ProjectInstructions);
        using var model = new RecordingClient();
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        await host.StartAsync(ct);
        try
        {
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), ct: ct,
                composition: ThreadComposition.ForClientOverrides("Replacement.", "Addendum.", null));

            Assert.Empty(await sessions.GetInstructionSourcesAsync(thread.Id, ct));
            await CompleteAsync(sessions, thread.Id, "Continue.", ct);

            var request = Assert.Single(model.Requests);
            Assert.Contains("ordinary_probe", request.Tools);
            Assert.Equal("Replacement.\n\nAddendum.", request.Instructions);
            Assert.Equal("Continue.", Assert.Single(request.Messages).Text);
        }
        finally
        {
            await host.StopAsync();
        }
    }

    [Fact]
    public async Task ClientToolReplacementIsExactAndKeepsOrdinaryPrompt()
    {
        File.WriteAllText(Path.Combine(_workspace, "AGENTS.md"), ProjectInstructions);
        const string inventory = "three oranges";
        File.WriteAllText(Path.Combine(_workspace, "inventory.txt"), inventory);
        using var model = new RecordingClient(requestReadFile: true);
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        await host.StartAsync(ct);
        try
        {
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), ct: ct,
                composition: ThreadComposition.ForClientOverrides(null, "Addendum.", ["ReadFile"]));

            Assert.Contains(Path.Combine(_workspace, "AGENTS.md"), await sessions.GetInstructionSourcesAsync(thread.Id, ct));
            await CompleteAsync(sessions, thread.Id, "Check the inventory.", ct);

            var requests = model.Requests.Where(request =>
                request.Instructions?.EndsWith("Addendum.", StringComparison.Ordinal) == true).ToArray();
            Assert.Equal(2, requests.Length);
            Assert.All(requests, request => Assert.Equal(["ReadFile"], request.Tools));
            Assert.Contains(ProjectInstructions, string.Join("\n", requests[0].Messages.Select(message => message.Text)));
            var results = requests[1].Messages.SelectMany(message => message.Contents).OfType<FunctionResultContent>().ToArray();
            var read = Assert.Single(results, result => result.CallId == "read");
            var content = Assert.IsAssignableFrom<IEnumerable<AIContent>>(read.Result);
            Assert.Contains(content.OfType<TextContent>(), text => text.Text.Contains(inventory, StringComparison.Ordinal));
            Assert.Contains(results, result => result.CallId == "not-allowed");
            Assert.Equal(0, host.Services.GetRequiredService<ToolCalls>().Ordinary);
        }
        finally
        {
            await host.StopAsync();
        }
    }

    [Fact]
    public async Task SelectedBuiltInToolMustStillBeActiveAfterRestart()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        string threadId;
        using (var model = new RecordingClient())
        using (var host = CreateHost(model))
        {
            await host.StartAsync(ct);
            try
            {
                var sessions = host.Services.GetRequiredService<ISessionService>();
                var thread = await sessions.CreateThreadAsync(Identity(), ct: ct,
                    composition: ThreadComposition.ForClientOverrides("", null, ["ReadFile"]));
                threadId = thread.Id;
                await CompleteAsync(sessions, threadId, "Save this turn.", ct);
                var request = Assert.Single(model.Requests);
                Assert.True(string.IsNullOrEmpty(request.Instructions));
                Assert.Equal(["ReadFile"], request.Tools);
            }
            finally
            {
                await host.StopAsync();
            }
        }

        using var restartedModel = new RecordingClient();
        using var restartedHost = CreateHost(restartedModel, enabledTools: ["ordinary_probe"]);
        await restartedHost.StartAsync(ct);
        try
        {
            var sessions = restartedHost.Services.GetRequiredService<ISessionService>();
            Assert.Equal(threadId, (await sessions.ReadThreadSnapshotAsync(threadId, ct)).Thread.Id);
            await Assert.ThrowsAsync<InvalidOperationException>(() => sessions.ResumeThreadAsync(threadId, ct));
            await Assert.ThrowsAsync<ArgumentException>(() => sessions.CreateThreadAsync(Identity(), ct: ct,
                composition: ThreadComposition.ForClientOverrides(null, null, ["ReadFile"])));
            Assert.Single(await sessions.FindThreadsAsync(Identity(), includeArchived: true, ct: ct));
            Assert.Empty(restartedModel.Requests);
        }
        finally
        {
            await restartedHost.StopAsync();
        }
    }
}
