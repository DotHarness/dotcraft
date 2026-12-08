using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceGoalTests
{
    [Fact]
    public async Task SubmitInputAsync_CreateGoalToolAccountsOnlyUsageAfterActivation()
    {
        var chatClient = new ScriptedStreamingChatClient(
            [
                UsageUpdate(input: 3, output: 2),
                new ChatResponseUpdate(ChatRole.Assistant, [
                    new FunctionCallContent(
                        "create-goal",
                        GoalToolNames.CreateGoal,
                        new Dictionary<string, object?> { ["objective"] = "Track the remaining work" })
                ])
            ],
            [
                UsageUpdate(input: 6, output: 4),
                new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("done")])
            ]);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var goalTools = agentFactory.CreateToolsForMode(AgentMode.Agent)
            .Where(tool => tool.Name == GoalToolNames.CreateGoal)
            .ToList();
        var service = CreateStreamingService(agentFactory, chatClient, goalTools, useFactoryAgent: true);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("Create a goal for the remaining work.")]));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal("Track the remaining work", goal.Objective);
        Assert.Equal(10, goal.TokensUsed.TotalTokens);
    }

    [Fact]
    public async Task SetThreadGoalAsync_ResumeDuringTurnAccountsOnlyUsageAfterResume()
    {
        var firstUsageAccounted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var continueStreaming = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var chatClient = new BlockingUsageChatClient(firstUsageAccounted, continueStreaming);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id, new ThreadGoalUpdate { Objective = "Resume attribution", Status = ThreadGoalStatus.Paused });

        var drainTask = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")]));
        try
        {
            await firstUsageAccounted.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await service.SetThreadGoalAsync(
                thread.Id, new ThreadGoalUpdate { Status = ThreadGoalStatus.Active }, GoalSetMode.UpdateOnly);
        }
        finally
        {
            continueStreaming.TrySetResult();
        }
        await drainTask.WaitAsync(TimeSpan.FromSeconds(5));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(ThreadGoalStatus.Active, goal.Status);
        Assert.Equal(5, goal.TokensUsed.TotalTokens);
    }

    [Fact]
    public async Task SetThreadGoalAsync_ExternalCompleteStopsInFlightAccounting()
    {
        var firstUsageAccounted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var continueStreaming = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var chatClient = new BlockingUsageChatClient(firstUsageAccounted, continueStreaming);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Stop attribution on completion" });

        var drainTask = Task.Run(async () =>
            await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")])));
        await firstUsageAccounted.Task.WaitAsync(TimeSpan.FromSeconds(5));

        var completed = await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Status = ThreadGoalStatus.Complete },
            GoalSetMode.UpdateOnly);
        Assert.Equal(5, completed.TokensUsed.TotalTokens);

        continueStreaming.SetResult();
        await drainTask.WaitAsync(TimeSpan.FromSeconds(5));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(ThreadGoalStatus.Complete, goal.Status);
        Assert.Equal(5, goal.TokensUsed.TotalTokens);
    }

    [Fact]
    public async Task SetThreadGoalAsync_ExternalMutationDoesNotAccountStoppedGoal()
    {
        var firstUsageAccounted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var continueStreaming = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var chatClient = new BlockingUsageChatClient(firstUsageAccounted, continueStreaming);
        await using var agentFactory = CreateAgentFactory(chatClient, config =>
            config.Goals = new AppConfig.GoalsConfig { AutoContinueEnabled = false });
        var service = CreateService(agentFactory, chatClient);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user1",
            WorkspacePath = _tempDir
        });
        await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Do not account stopped progress" });

        var drainTask = Task.Run(async () =>
            await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("work")])));
        await firstUsageAccounted.Task.WaitAsync(TimeSpan.FromSeconds(5));

        var paused = await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Status = ThreadGoalStatus.Paused },
            GoalSetMode.UpdateOnly);
        Assert.Equal(5, paused.TokensUsed.TotalTokens);

        var updated = await service.SetThreadGoalAsync(
            thread.Id,
            new ThreadGoalUpdate { Objective = "Still paused" },
            GoalSetMode.UpdateOnly);
        Assert.Equal(ThreadGoalStatus.Paused, updated.Status);
        Assert.Equal(5, updated.TokensUsed.TotalTokens);

        continueStreaming.SetResult();
        await drainTask.WaitAsync(TimeSpan.FromSeconds(5));

        var goal = await service.GetThreadGoalAsync(thread.Id);
        Assert.NotNull(goal);
        Assert.Equal(ThreadGoalStatus.Paused, goal.Status);
        Assert.Equal(5, goal.TokensUsed.TotalTokens);
    }
}
