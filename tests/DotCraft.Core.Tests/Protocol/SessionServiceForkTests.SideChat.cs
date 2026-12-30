using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Microsoft.Extensions.AI;
using SessionItem = DotCraft.Sessions.SessionItem;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using UserMessagePayload = DotCraft.Sessions.UserMessagePayload;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceForkTests
{
    private static readonly ThreadForkOptions SideChatOptions = new() { Purpose = ThreadForkPurpose.SideChat };

    [Fact]
    public async Task ForkThreadAsync_SideChatReusesSourcePrefixWhileSourceTurnRuns()
    {
        var chatClient = new RecordingChatClient("Fixed the timeout");
        await using var agentFactory = CreateAgentFactory(chatClient, [new EchoToolSource()]);
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        await DrainAsync(service.SubmitInputAsync(source.Id, [new TextContent("Fix the timeout")]));
        var parentMessages = chatClient.LastMessages.Select(MessageText).ToArray();
        var parentTools = chatClient.LastOptions?.Tools?.Select(tool => tool.Name).ToArray();
        var parentCacheKey = chatClient.LastPromptCacheKey;
        AddRunningTurn(await service.GetThreadAsync(source.Id), "turn_002", "Now add a regression test");

        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        chatClient.ResponseText = "Retry is called from Send.";
        await DrainAsync(service.SubmitInputAsync(sideChat.Id, [new TextContent("Where is Retry called?")]));
        var firstRequest = chatClient.LastMessages.ToArray();
        chatClient.ResponseText = "Twice.";
        await DrainAsync(service.SubmitInputAsync(sideChat.Id, [new TextContent("How often?")]));

        Assert.True(ThreadVisibility.IsHidden(sideChat));
        Assert.Equal(TurnStatus.Running, (await service.GetThreadAsync(source.Id)).Turns[^1].Status);
        Assert.Equal(parentMessages, firstRequest.Take(parentMessages.Length).Select(MessageText));
        Assert.Equal(parentTools, chatClient.LastOptions?.Tools?.Select(tool => tool.Name));
        Assert.Equal(parentCacheKey, chatClient.LastPromptCacheKey);
        var runningInput = Array.FindIndex(firstRequest, message => MessageText(message).Contains("Now add a regression test"));
        var boundary = Array.FindIndex(firstRequest, message => ThreadContextItems.IsKind(message, SideChatBoundary.Kind));
        var question = Array.FindIndex(firstRequest, message => MessageText(message).Contains("Where is Retry called?"));
        Assert.InRange(runningInput, parentMessages.Length, boundary - 1);
        Assert.InRange(boundary, runningInput + 1, question - 1);
        Assert.Equal(firstRequest.Select(MessageText), chatClient.LastMessages.Take(firstRequest.Length).Select(MessageText));
        Assert.Single(chatClient.LastMessages, message => ThreadContextItems.IsKind(message, SideChatBoundary.Kind));
    }

    [Fact]
    public async Task ForkThreadAsync_SideChatOfAPersistentThreadStartsAtTheDefaultEffort()
    {
        var config = AppConfigTestFactory.CreateOpenAI("gpt-6.3-astra");
        config.Providers["openai"].Protocol = ModelProviderProtocols.OpenAIResponses;
        await using var agentFactory = CreateAgentFactory(config: config);
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration
        {
            Model = "gpt-6.3-astra",
            Reasoning = new() { Enabled = true, Effort = ModelReasoningEffort.Persistent }
        });
        AddCompletedTurn(source, "turn_001", "first", "answer one");

        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        var branch = await service.ForkThreadAsync(source.Id, new ThreadForkOptions());

        Assert.Equal(ModelReasoningEffort.Medium, sideChat.Configuration?.Reasoning?.Effort);
        Assert.Equal(ModelReasoningEffort.Persistent, branch.Configuration?.Reasoning?.Effort);
        Assert.Equal(ModelReasoningEffort.Persistent, source.Configuration?.Reasoning?.Effort);
    }

    [Fact]
    public async Task ForkThreadAsync_SideChatRejectsPartialCopiesAndNesting()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);

        var ephemeralSource = await service.ForkThreadAsync(source.Id, new ThreadForkOptions { Ephemeral = true });
        var child = await service.CreateThreadAsync(MakeIdentity(), source: ThreadSource.ForSubAgent(new SubAgentThreadSource
        {
            ParentThreadId = source.Id,
            RootThreadId = source.Id,
            Depth = 1,
            AgentPath = "/root/worker"
        }));

        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(source.Id, SideChatOptions with { Ephemeral = true }));
        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(source.Id, SideChatOptions with
        {
            ForkPoint = new ThreadForkPoint { TurnId = "turn_001" }
        }));
        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(sideChat.Id, SideChatOptions));
        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(ephemeralSource.Id, SideChatOptions));
        await Assert.ThrowsAsync<ArgumentException>(() => service.ForkThreadAsync(child.Id, SideChatOptions));
    }

    [Fact]
    public async Task SideChat_IsPersistedUnnamedAndListedOnlyThroughItsSource()
    {
        var chatClient = new RecordingChatClient("answer");
        await using var agentFactory = CreateAgentFactory(chatClient);
        var service = CreateService(agentFactory, chatClient);
        var source = await service.CreateThreadAsync(MakeIdentity(), displayName: "Source");
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        await _store.SaveThreadAsync(source);
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        var archivedSideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        await service.ArchiveThreadAsync(archivedSideChat.Id);
        var branch = await service.ForkThreadAsync(source.Id, new ThreadForkOptions());
        await DrainAsync(service.SubmitInputAsync(sideChat.Id, [new TextContent("Where is Retry called?")]));

        var stored = await _store.LoadThreadAsync(sideChat.Id);
        Assert.NotNull(stored);
        Assert.False(stored.Ephemeral);
        Assert.Null(stored.DisplayName);
        Assert.Equal("turn_001", stored.Turns[0].Id);
        var boundary = stored.Turns[0].Items[^1].AsSystemNotice;
        Assert.Equal("forked", boundary?.Kind);
        Assert.Equal(source.Id, boundary?.SourceThreadId);
        Assert.Equal(source.Id, sideChat.ToWire().AttachedToThreadId);
        Assert.Null(branch.ToWire().AttachedToThreadId);

        var ordinary = await service.ListThreadsAsync(new ThreadListQuery { Identity = MakeIdentity() });
        Assert.DoesNotContain(ordinary.Items, summary => summary.Id == sideChat.Id);
        Assert.Contains(ordinary.Items, summary => summary.Id == branch.Id);
        var attached = await service.ListThreadsAsync(new ThreadListQuery
        {
            Identity = new SessionIdentity { UserId = "someone-else" },
            AttachedToThreadId = source.Id
        });
        Assert.Equal([sideChat.Id], attached.Items.Select(summary => summary.Id));
        Assert.Equal(source.Id, Assert.Single(attached.Items).AttachedToThreadId);
        var withArchived = await service.ListThreadsAsync(new ThreadListQuery
        {
            Identity = MakeIdentity(),
            AttachedToThreadId = source.Id,
            IncludeArchived = true
        });
        Assert.Equal(
            new[] { sideChat.Id, archivedSideChat.Id }.Order(),
            withArchived.Items.Select(summary => summary.Id).Order());
    }

    [Fact]
    public async Task SideChat_KeepsItsBoundaryAfterRestart()
    {
        var chatClient = new RecordingChatClient("answer");
        await using var agentFactory = CreateAgentFactory(chatClient);
        var service = CreateService(agentFactory, chatClient);
        var source = await service.CreateThreadAsync(MakeIdentity());
        await DrainAsync(service.SubmitInputAsync(source.Id, [new TextContent("Fix the timeout")]));
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        await DrainAsync(service.SubmitInputAsync(sideChat.Id, [new TextContent("Where is Retry called?")]));

        var restarted = CreateService(agentFactory, chatClient);
        await restarted.ResumeThreadAsync(sideChat.Id);
        await DrainAsync(restarted.SubmitInputAsync(sideChat.Id, [new TextContent("How often?")]));

        var messages = chatClient.LastMessages.ToArray();
        var boundary = Assert.Single(
            messages.Select((message, index) => (message, index)),
            entry => ThreadContextItems.IsKind(entry.message, SideChatBoundary.Kind)).index;
        Assert.True(boundary < Array.FindIndex(messages, message => MessageText(message).Contains("Where is Retry called?")));
        Assert.Null((await restarted.GetThreadAsync(sideChat.Id)).DisplayName);
    }

    [Fact]
    public async Task SourceArchive_KeepsItsSideChats()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        await _store.SaveThreadAsync(source);
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);

        await service.ArchiveThreadAsync(source.Id);

        Assert.Equal(ThreadStatus.Active, (await service.GetThreadAsync(sideChat.Id)).Status);
    }

    [Fact]
    public async Task SourceDeletion_DeletesItsSideChatsIncludingUnloadedOnes()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        await _store.SaveThreadAsync(source);
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        var archivedSideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        await service.ArchiveThreadAsync(archivedSideChat.Id);
        var branch = await service.ForkThreadAsync(source.Id, new ThreadForkOptions());

        var restarted = CreateService(agentFactory);
        await restarted.DeleteThreadPermanentlyAsync(source.Id);

        Assert.Null(await _store.LoadThreadAsync(sideChat.Id));
        Assert.Null(await _store.LoadThreadAsync(archivedSideChat.Id));
        Assert.NotNull(await _store.LoadThreadAsync(branch.Id));
    }

    [Fact]
    public async Task SpawnAgent_FailsInSideChat()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "first", "answer one");
        var sideChat = await service.ForkThreadAsync(source.Id, SideChatOptions);
        var created = 0;
        service.ThreadCreatedForBroadcast += _ => created++;

        await Assert.ThrowsAsync<InvalidOperationException>(() => SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = sideChat,
                ParentTurnId = "turn_001",
                RootThreadId = sideChat.Id
            },
            new SubAgentSpawnOptions { AgentPrompt = "inspect the code", TaskName = "inspect" },
            waitForCompletion: false,
            CancellationToken.None));
        Assert.Equal(0, created);
    }

    private static void AddRunningTurn(SessionThread thread, string turnId, string userText)
    {
        var now = DateTimeOffset.UtcNow;
        var user = new SessionItem
        {
            Id = $"{turnId}_user",
            TurnId = turnId,
            Type = ItemType.UserMessage,
            Status = ItemStatus.Completed,
            CreatedAt = now,
            CompletedAt = now,
            Payload = new UserMessagePayload { Text = userText }
        };
        thread.Turns.Add(new SessionTurn
        {
            Id = turnId,
            ThreadId = thread.Id,
            Status = TurnStatus.Running,
            Input = user,
            Items = [user],
            StartedAt = now
        });
    }
}
