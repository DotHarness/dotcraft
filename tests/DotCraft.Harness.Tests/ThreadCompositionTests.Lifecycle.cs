using DotCraft.Sessions;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.Tests.Harness;

public sealed partial class ThreadCompositionTests
{
    [Fact]
    public async Task SettingAnActiveGoalDoesNotContinueAThreadWithAReplacementPrompt()
    {
        using var model = new RecordingClient();
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        try
        {
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), composition: new() { SystemPrompt = "Narrate the game." },
                ct: deadline.Token);
            await CompleteAsync(sessions, thread.Id, "Look around.", deadline.Token);

            var goal = await sessions.SetThreadGoalAsync(thread.Id, new ThreadGoalUpdate { Objective = "Find the key." },
                ct: deadline.Token);

            Assert.Equal(ThreadGoalStatus.Active, goal.Status);
            Assert.Single((await sessions.GetThreadAsync(thread.Id, deadline.Token)).Turns);
        }
        finally
        {
            await host.StopAsync(deadline.Token);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ArchivingOrDeletingReleasesSelectedToolSourceResources(bool delete)
    {
        using var model = new RecordingClient(requestTools: true);
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        try
        {
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), composition: new() { ToolSources = ["game"] }, ct: deadline.Token);
            await CompleteAsync(sessions, thread.Id, "Where am I?", deadline.Token);
            var openThreads = host.Services.GetRequiredService<ToolCalls>().OpenGameThreads;
            Assert.True(openThreads.ContainsKey(thread.Id));

            if (delete)
                await sessions.DeleteThreadPermanentlyAsync(thread.Id, deadline.Token);
            else
                Assert.True(await sessions.ArchiveThreadAsync(thread.Id, deadline.Token));

            Assert.False(openThreads.ContainsKey(thread.Id));
        }
        finally
        {
            await host.StopAsync(deadline.Token);
        }
    }
}
