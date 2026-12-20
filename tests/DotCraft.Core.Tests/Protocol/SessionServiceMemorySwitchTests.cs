using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceMemorySwitchTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"dotcraft-memory-switch-{Guid.NewGuid():N}");
    private readonly AppConfig _config = AppConfigTestFactory.CreateOpenAI();
    private readonly RecordingChatClient _recorder = new();
    private readonly MemoryStore _memoryStore;

    public SessionServiceMemorySwitchTests()
    {
        Directory.CreateDirectory(_root);
        _memoryStore = new MemoryStore(_root);
        File.WriteAllText(_memoryStore.IndexFilePath, "remembered-lesson");
    }

    [Fact]
    public async Task NewThreads_CaptureTheSwitch_AndOnlyMemoryThreadsCarryMemory()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);

        var withMemory = await service.CreateThreadAsync(MakeIdentity());
        _config.Memory.Enabled = false;
        var withoutMemory = await service.CreateThreadAsync(MakeIdentity());

        Assert.True(withMemory.Configuration?.MemoryEnabled);
        Assert.False(withoutMemory.Configuration?.MemoryEnabled);

        await DrainAsync(service.SubmitInputAsync(withoutMemory.Id, [new TextContent("hello")]));
        Assert.DoesNotContain("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain(Path.GetFullPath(_memoryStore.MemoryDirectoryPath), _recorder.LastPrompt, StringComparison.Ordinal);

        await DrainAsync(service.SubmitInputAsync(withMemory.Id, [new TextContent("hello")]));
        Assert.Contains("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
    }

    [Fact]
    public async Task PersonalSwitch_IsCapturedAndDecidesWhetherTheThreadUsesThePersonalStore()
    {
        var personal = new MemoryStore(Path.Combine(_root, "home", ".craft"));
        File.WriteAllText(personal.IndexFilePath, "- [Worktrees](worktrees.md) — works in worktrees");
        await using var factory = CreateAgentFactory(Path.Combine(_root, "home", ".craft"));
        var service = CreateService(factory);

        var withPersonal = await service.CreateThreadAsync(MakeIdentity());
        _config.Memory.Personal = false;
        var withoutPersonal = await service.CreateThreadAsync(MakeIdentity());

        Assert.True(withPersonal.Configuration?.MemoryPersonal);
        Assert.False(withoutPersonal.Configuration?.MemoryPersonal);

        await DrainAsync(service.SubmitInputAsync(withPersonal.Id, [new TextContent("hello")]));
        Assert.Contains("works in worktrees", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.Contains(Path.GetFullPath(personal.MemoryDirectoryPath), _recorder.LastInstructions, StringComparison.Ordinal);

        await DrainAsync(service.SubmitInputAsync(withoutPersonal.Id, [new TextContent("hello")]));
        Assert.Contains("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain("works in worktrees", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain(Path.GetFullPath(personal.MemoryDirectoryPath), _recorder.LastPrompt, StringComparison.Ordinal);
    }

    [Fact]
    public async Task RunningThread_SeesIndexChangesAtItsNextTurnWithUnchangedInstructions()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        File.WriteAllText(_memoryStore.IndexFilePath, "- [Tests](focused-tests.md) — run affected tests only");

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("hello")]));
        var firstInstructions = _recorder.LastInstructions;
        Assert.Contains("run affected tests only", _recorder.LastPrompt, StringComparison.Ordinal);

        File.WriteAllText(
            _memoryStore.IndexFilePath,
            "- [Tests](focused-tests.md) — run affected tests only\n- [Branches](no-branches.md) — never branch unasked");
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("again")]));

        Assert.Contains("never branch unasked", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.Equal(firstInstructions, _recorder.LastInstructions);
    }

    [Fact]
    public async Task SharedMemory_ReachesTheThreadThatOwnsItAndTheThreadsBesideIt()
    {
        var userData = Path.Combine(_root, "user");
        await using var factory = CreateAgentFactory(userData);
        var service = CreateService(factory);
        var shared = new SharedMemory("team-a", Own: true);
        var root = Path.Combine(userData, "shared-memory", shared.Id);
        var store = new MemoryStore(root);
        var owner = await service.CreateThreadAsync(MakeIdentity());
        await service.UpdateThreadConfigurationAsync(owner.Id, new ThreadConfiguration { SharedMemory = shared });
        await service.UpdateThreadConfigurationAsync(owner.Id, new ThreadConfiguration());
        var beside = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration { SharedMemory = shared with { Own = false } });
        File.WriteAllText(store.IndexFilePath, "team-lesson");

        await DrainAsync(service.SubmitInputAsync(owner.Id, [new TextContent("hello")]));
        Assert.Contains("team-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.DoesNotContain("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);

        await DrainAsync(service.SubmitInputAsync(beside.Id, [new TextContent("hello")]));
        Assert.Contains("team-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
        Assert.Contains("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);

        Directory.Delete(root, recursive: true);
        await DrainAsync(service.SubmitInputAsync(beside.Id, [new TextContent("continue")]));
        Assert.False(Directory.Exists(store.MemoryDirectoryPath));
    }

    [Fact]
    public async Task UpdateThreadConfiguration_KeepsTheCapturedMemorySettings()
    {
        _config.Memory.Enabled = false;
        _config.Memory.Personal = false;
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration { MemoryScope = "agent-before" });

        await service.UpdateThreadConfigurationAsync(
            thread.Id,
            new ThreadConfiguration { Mode = "agent", MemoryScope = "agent-after", MemoryPersonal = true });

        var reloaded = await service.GetThreadAsync(thread.Id);
        Assert.False(reloaded.Configuration?.MemoryEnabled);
        Assert.False(reloaded.Configuration?.MemoryPersonal);
        Assert.Equal("agent-before", reloaded.Configuration?.MemoryScope);
    }

    [Fact]
    public async Task UpdateThreadConfiguration_WithInvalidAttachments_LeavesTheThreadRunnable()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var attachment = new MemoryStoreAttachment("team", "Team", "What every agent of the team knows.", MemoryStoreAccess.Read);
        var thread = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration { MemoryStores = [attachment] });

        await Assert.ThrowsAsync<ArgumentException>(() => service.UpdateThreadConfigurationAsync(
            thread.Id,
            new ThreadConfiguration { Mode = "agent", MemoryStores = [attachment, attachment] }));

        Assert.Equal([attachment], (await service.GetThreadAsync(thread.Id)).Configuration?.MemoryStores);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("hello")]));
        Assert.Contains("What every agent of the team knows.", _recorder.LastInstructions, StringComparison.Ordinal);
    }

    [Fact]
    public async Task SharedMemory_ValidatesTheCombinedAttachmentsIncludingInheritedStores()
    {
        await using var factory = CreateAgentFactory(Path.Combine(_root, "user"));
        var service = CreateService(factory);
        var stores = Enumerable.Range(1, MemoryScopes.MaxAttachedStores)
            .Select(i => new MemoryStoreAttachment($"team-{i}", "Team", "Team knowledge.", MemoryStoreAccess.Read))
            .ToList();
        var shared = new SharedMemory("space-a");
        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateThreadAsync(MakeIdentity(),
            new ThreadConfiguration { MemoryStores = stores, SharedMemory = shared }));

        var thread = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration { MemoryStores = [stores[0]] });
        await Assert.ThrowsAsync<ArgumentException>(() => service.UpdateThreadConfigurationAsync(thread.Id,
            new ThreadConfiguration { SharedMemory = new SharedMemory("TEAM-1") }));
        Assert.Null((await service.GetThreadAsync(thread.Id)).Configuration?.SharedMemory);

        await service.UpdateThreadConfigurationAsync(thread.Id, new ThreadConfiguration { SharedMemory = shared });
        await Assert.ThrowsAsync<ArgumentException>(() => service.UpdateThreadConfigurationAsync(thread.Id,
            new ThreadConfiguration { MemoryStores = stores }));
        Assert.Equal([stores[0]], (await service.GetThreadAsync(thread.Id)).Configuration?.MemoryStores);
        await service.UpdateThreadConfigurationAsync(thread.Id,
            new ThreadConfiguration { MemoryStores = stores, SharedMemory = shared with { Own = true } });
    }

    [Fact]
    public async Task SharedMemory_UnsupportedHostRejectsBindingWithoutReplacingTheLiveConfiguration()
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var unsupported = new ThreadConfiguration { SharedMemory = new SharedMemory("space-a", Own: true) };

        await Assert.ThrowsAsync<ArgumentException>(() => service.UpdateThreadConfigurationAsync(thread.Id, unsupported));

        Assert.Null((await service.GetThreadAsync(thread.Id)).Configuration?.SharedMemory);
        await service.UpdateThreadConfigurationAsync(thread.Id, new ThreadConfiguration());
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("hello")]));
        Assert.Contains("remembered-lesson", _recorder.LastPrompt, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ForkWithPartialConfig_InheritsTheSourceMemorySettings()
    {
        _config.Memory.Enabled = false;
        _config.Memory.Personal = false;
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var source = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration { MemoryScope = "nightly" });
        await DrainAsync(service.SubmitInputAsync(source.Id, [new TextContent("hello")]));
        _config.Memory.Enabled = true;
        _config.Memory.Personal = true;

        var fork = await service.ForkThreadAsync(
            source.Id,
            new ThreadForkOptions { Config = new ThreadConfiguration { Mode = "agent" } });

        Assert.False(fork.Configuration?.MemoryEnabled);
        Assert.False(fork.Configuration?.MemoryPersonal);
        Assert.Equal("nightly", fork.Configuration?.MemoryScope);
    }

    [Fact]
    public async Task CreateThread_RefreshesRuntimeResourcesBeforeCapturingMemoryPersonal()
    {
        _config.Memory.Personal = true;
        await using var factory = CreateAgentFactory();
        var refresher = new DelegateRuntimeRefresher(() => _config.Memory.Personal = false);
        var service = CreateService(factory, [refresher]);

        var thread = await service.CreateThreadAsync(MakeIdentity(), new ThreadConfiguration());

        Assert.False(thread.Configuration?.MemoryPersonal);
    }

    [Fact]
    public async Task ImportThread_RefreshesRuntimeResourcesBeforeCapturingMemoryPersonal()
    {
        _config.Memory.Personal = true;
        await using var factory = CreateAgentFactory();
        var refresher = new DelegateRuntimeRefresher(() => _config.Memory.Personal = false);
        var service = CreateService(factory, [refresher]);
        var now = DateTimeOffset.UtcNow;

        var result = await service.ImportThreadAsync(new ThreadImportRequest
        {
            Identity = MakeIdentity() with { ChannelName = ThreadImportConstants.ChannelName },
            ThreadId = "imported-thread-1",
            DisplayName = "Imported",
            Turns = [new ImportedTurnInput { UserText = "hi", AgentTexts = ["hello"], StartedAt = now, CompletedAt = now }]
        });

        Assert.False(result.AlreadyExisted);
        Assert.False(result.Thread.Configuration?.MemoryPersonal);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private SessionService CreateService(AgentFactory factory, IEnumerable<ISessionRuntimeRefresher>? refreshers = null) =>
        new(
            factory,
            factory.CreateAgentForMode(AgentMode.Agent),
            new SessionPersistenceService(new ThreadStore(Path.Combine(_root, "data"))),
            new SessionGate(),
            runtimeRefreshers: refreshers);

    private sealed class DelegateRuntimeRefresher(Action onRefresh) : ISessionRuntimeRefresher
    {
        public Task RefreshAsync(CancellationToken cancellationToken)
        {
            onRefresh();
            return Task.CompletedTask;
        }
    }

    private AgentFactory CreateAgentFactory(string? userDataPath = null)
    {
        var registry = TestModelProviderRegistry.Create();
        var skills = new SkillsLoader(_root);
        var approvals = new AutoApproveApprovalService();
        return new(
            dotcraftPath: _root,
            workspacePath: _root,
            config: _config,
            memoryStore: _memoryStore,
            skillsLoader: skills,
            approvalService: approvals,
            blacklist: null,
            runtimeContext: userDataPath is null
                ? null
                : new AgentRuntimeContext
                {
                    Config = _config,
                    ChatClient = _recorder,
                    ChatClientRegistry = registry,
                    WorkspacePath = _root,
                    BotPath = _root,
                    UserDataPath = userDataPath,
                    MemoryStore = _memoryStore,
                    SkillsLoader = skills,
                    ContextPageManager = new ContextPageManager(),
                    ApprovalService = approvals
                },
            chatClientRegistry: registry,
            chatClient: _recorder,
            toolSources: Array.Empty<IToolSource>());
    }

    private SessionIdentity MakeIdentity() => new()
    {
        ChannelName = "test",
        UserId = "user",
        WorkspacePath = _root
    };

    private static async Task DrainAsync(IAsyncEnumerable<SessionEvent> events)
    {
        await foreach (var _ in events)
        {
        }
    }

    private sealed class RecordingChatClient : IChatClient
    {
        public string LastPrompt { get; private set; } = string.Empty;

        public string LastInstructions { get; private set; } = string.Empty;

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Record(chatMessages, options);
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            Record(chatMessages, options);
            yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("ok")]);
            await Task.CompletedTask;
        }

        private void Record(IEnumerable<ChatMessage> chatMessages, ChatOptions? options)
        {
            LastInstructions = options?.Instructions ?? string.Empty;
            LastPrompt = LastInstructions + "\n" + string.Join("\n", chatMessages.Select(message => message.Text));
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
