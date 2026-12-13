using System.Reflection;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Channels;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Modules;
using DotCraft.Security;
using DotCraft.Security.ShellCommands;
using DotCraft.Sessions;
using DotCraft.Tools;
using DotCraft.Workspaces;
using Contract = DotCraft.Protocol.AppServer;
using Microsoft.Extensions.AI;
using DotCraft.Sessions.Wire;
using ContextUsageSnapshot = DotCraft.Sessions.Wire.ContextUsageSnapshot;
using QueuedTurnInput = DotCraft.Sessions.QueuedTurnInput;
using SenderContext = DotCraft.Sessions.SenderContext;
using SessionIdentity = DotCraft.Sessions.SessionIdentity;
using SessionThread = DotCraft.Sessions.SessionThread;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using ThreadSource = DotCraft.Sessions.ThreadSource;
using ThreadSpawnEdge = DotCraft.Sessions.ThreadSpawnEdge;
using ThreadSummary = DotCraft.Sessions.ThreadSummary;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed partial class ChannelDeliveryTests : IDisposable
{
    private static readonly ModelProviderRegistry EmptyModelProviders = new([]);
    private static readonly ChatClientRegistry EmptyChatClients = new(EmptyModelProviders);
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "ChannelDeliveryTests_" + Guid.NewGuid().ToString("N")[..8]);
    private DotCraftPaths WorkspacePaths =>
        DotCraftPaths.Create(_tempDir, Path.Combine(_tempDir, ".craft"));

    public ChannelDeliveryTests()
    {
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch
        {
        }
    }

    [Fact]
    public async Task ChannelHost_UsesResolvedWorkspaceTempPathForMedia()
    {
        var paths = DotCraftPaths.Create(_tempDir, Path.Combine(_tempDir, ".agents"));
        var host = new ChannelHost(
            new ChannelEntry
            {
                Name = "telegram",
                Enabled = true
            },
            new FakeSessionService(),
            "0.0.1-test",
            new ModuleRegistry(),
            paths,
            EmptyChatClients,
            EmptyModelProviders);
        var transport = new StubTransport(new ChannelDeliveryResult { Delivered = true });
        AttachFakeAdapter(host, transport, CreateAdapterConnection(
            fileConstraints: new ChannelMediaConstraintSnapshot { SupportsHostPath = true }));

        var result = await host.DeliverAsync("group:1", new ChannelDeliveryMessage
        {
            Kind = "file",
            FileName = "report.txt",
            Source = new ChannelDeliveryMediaSource
            {
                Kind = "dataBase64",
                DataBase64 = Convert.ToBase64String("hello"u8.ToArray())
            }
        });

        Assert.True(result.Delivered);
        var sent = JsonSerializer.SerializeToElement(transport.LastParams, SessionWireJsonOptions.Default);
        var temporaryFile = sent.GetProperty("message").GetProperty("source").GetProperty("hostPath").GetString();
        Assert.NotNull(temporaryFile);
        Assert.Equal(paths.WorkspaceTempPath, Path.GetDirectoryName(temporaryFile));
        Assert.False(File.Exists(temporaryFile));
    }

    [Fact]
    public async Task ChannelMediaResolver_RejectsMalformedSources()
    {
        var resolver = CreateResolver(new InMemoryChannelMediaArtifactStore(), _tempDir);

        var text = await Assert.ThrowsAsync<InvalidOperationException>(() => resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "text",
            Text = "hello",
            Source = new ChannelDeliveryMediaSource { Kind = "hostPath", HostPath = "x.txt" }
        }));
        var ambiguous = await Assert.ThrowsAsync<InvalidOperationException>(() => resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "file",
            Source = new ChannelDeliveryMediaSource { Kind = "hostPath", HostPath = "a.txt", Url = "https://example.com/a.txt" }
        }));

        Assert.Contains("Text delivery", text.Message);
        Assert.Contains("exactly one", ambiguous.Message);
    }

    [Fact]
    public async Task ChannelMediaResolver_RegistersHostPathArtifact_AndArtifactIdCanResolve()
    {
        var path = Path.Combine(_tempDir, "report.txt");
        await File.WriteAllTextAsync(path, "report");

        var store = new InMemoryChannelMediaArtifactStore();
        var resolver = CreateResolver(store, _tempDir);

        var first = await resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "file",
            Source = new ChannelDeliveryMediaSource
            {
                Kind = "hostPath",
                HostPath = path
            }
        });

        var second = await resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "file",
            Source = new ChannelDeliveryMediaSource
            {
                Kind = "artifactId",
                ArtifactId = first.Artifact.Id
            }
        });

        Assert.Equal(first.Artifact.Id, second.Artifact.Id);
        Assert.Equal(path, second.Artifact.ResolvedPath);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ChannelMediaResolver_HostPathOutsideWorkspace_RequiresApproval(bool approve)
    {
        var outsideDir = Path.Combine(Path.GetTempPath(), "ChannelOutside_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(outsideDir);
        try
        {
            var outsidePath = Path.Combine(outsideDir, "secret.txt");
            await File.WriteAllTextAsync(outsidePath, "secret");
            var approvalService = new RecordingApprovalService(approve);
            var resolver = CreateResolver(new InMemoryChannelMediaArtifactStore(), _tempDir, approvalService: approvalService);
            var message = new ChannelDeliveryMessage
            {
                Kind = "file",
                Source = new ChannelDeliveryMediaSource { Kind = "hostPath", HostPath = outsidePath }
            };

            if (approve)
            {
                Assert.Equal(Path.GetFullPath(outsidePath), (await resolver.ResolveAsync(message)).Artifact.ResolvedPath);
            }
            else
            {
                var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => resolver.ResolveAsync(message));
                Assert.Contains("rejected by user", ex.Message);
            }
            Assert.Equal("read-for-delivery", approvalService.LastOperation);
            Assert.Equal(Path.GetFullPath(outsidePath), approvalService.LastPath);
        }
        finally
        {
            try { Directory.Delete(outsideDir, recursive: true); }
            catch { }
        }
    }

    [Fact]
    public async Task ChannelMediaResolver_RejectsBlacklistedHostPath()
    {
        var blockedPath = Path.Combine(_tempDir, "blocked.txt");
        await File.WriteAllTextAsync(blockedPath, "blocked");

        var store = new InMemoryChannelMediaArtifactStore();
        var resolver = CreateResolver(store, _tempDir, blacklist: new PathBlacklist([blockedPath]));

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "file",
            Source = new ChannelDeliveryMediaSource
            {
                Kind = "hostPath",
                HostPath = blockedPath
            }
        }));

        Assert.Contains("blacklist", ex.Message);
    }

    [Fact]
    public async Task ChannelMediaResolver_CleansUpTemporaryBase64Artifact_WhenRegisterFails()
    {
        var mediaRoot = Path.Combine(_tempDir, "register-failure-media");
        var store = new ThrowingRegisterArtifactStore();
        var resolver = CreateResolver(store, mediaRoot);

        await Assert.ThrowsAsync<IOException>(() => resolver.ResolveAsync(new ChannelDeliveryMessage
        {
            Kind = "file",
            FileName = "report.txt",
            Source = new ChannelDeliveryMediaSource
            {
                Kind = "dataBase64",
                DataBase64 = Convert.ToBase64String("hello"u8.ToArray())
            }
        }));

        var tmpDir = Path.Combine(mediaRoot, "tmp");
        Assert.False(Directory.Exists(tmpDir) && Directory.EnumerateFiles(tmpDir).Any());
    }

    [Theory]
    [InlineData("file", false, null, "UnsupportedMediaSource")]
    [InlineData("file", true, 1024L, "MediaResolutionFailed")]
    [InlineData("audio", true, null, "UnsupportedDeliveryKind")]
    public async Task ChannelMessageDispatcher_RejectsUndeliverableUrlMedia_BeforeDispatch(
        string kind,
        bool supportsUrl,
        long? maxBytes,
        string errorCode)
    {
        var store = new InMemoryChannelMediaArtifactStore();
        var dispatcher = new ChannelMessageDispatcher(CreateResolver(store, _tempDir), store);
        var transport = new StubTransport();
        var connection = CreateAdapterConnection(fileConstraints: kind == "file"
            ? new ChannelMediaConstraintSnapshot { SupportsUrl = supportsUrl, SupportsBase64 = true, MaxBytes = maxBytes }
            : null);

        var result = await dispatcher.DeliverAsync(
            transport,
            connection,
            "telegram",
            "group:1",
            new ChannelDeliveryMessage
            {
                Kind = kind,
                Source = new ChannelDeliveryMediaSource { Kind = "url", Url = "https://example.com/media.bin" }
            },
            metadata: null,
            deliveryId: "d1");

        Assert.False(result.Delivered);
        Assert.Equal(errorCode, result.ErrorCode);
        Assert.Null(transport.LastMethod);
    }

    [Fact]
    public async Task ChannelMessageDispatcher_TextDelivery_SendsWithDeliveryId()
    {
        var transport = new StubTransport(new ChannelDeliveryResult { Delivered = true });
        var store = new InMemoryChannelMediaArtifactStore();
        var resolver = CreateResolver(store, _tempDir);
        var dispatcher = new ChannelMessageDispatcher(resolver, store);
        var connection = CreateAdapterConnection(fileConstraints: new ChannelMediaConstraintSnapshot
        {
            SupportsBase64 = true
        });

        var result = await dispatcher.DeliverAsync(
            transport,
            connection,
            "telegram",
            "group:1",
            new ChannelDeliveryMessage
            {
                Kind = "text",
                Text = "hello"
            },
            metadata: null,
            deliveryId: "d1");

        Assert.True(result.Delivered);
        Assert.Equal(DotCraft.Protocol.AppServer.AppServerMethodNames.ChannelSend, transport.LastMethod);
        var sent = JsonSerializer.SerializeToElement(transport.LastParams, SessionWireJsonOptions.Default);
        Assert.Equal("d1", sent.GetProperty("deliveryId").GetString());
    }

    [Fact]
    public async Task ChannelHost_Disconnect_UnbindsRuntimeAdditionalContext()
    {
        var runtimeContextProvider = new WireRuntimeAdditionalContextProvider();
        var service = new FakeSessionService();
        var host = new ChannelHost(
            new ChannelEntry
            {
                Name = "test-channel",
                Enabled = true,
            },
            service,
            "0.0.1-test",
            new ModuleRegistry(),
            WorkspacePaths,
            EmptyChatClients,
            EmptyModelProviders,
            wireRuntimeAdditionalContextProvider: runtimeContextProvider);
        var transport = new StubTransport();
        var connection = new AppServerConnection();
        const string threadId = "thread_context_cleanup";
        runtimeContextProvider.BindThread(
            threadId,
            transport,
            connection,
            new Dictionary<string, RuntimeAdditionalContextValue>
            {
                ["test.runtime"] = new()
                {
                    Kind = RuntimeAdditionalContextKinds.Application,
                    Value = "connection-owned runtime context"
                }
            });

        var factory = Assert.IsType<ChannelAdapterRequestHandlerFactory>(typeof(ChannelHost)
            .GetField("_requestHandlerFactory", BindingFlags.Instance | BindingFlags.NonPublic)!
            .GetValue(host));
        var handler = factory.Create(connection, transport);
        var runLoop = typeof(ChannelHost)
            .GetMethod("RunMessageLoopAsync", BindingFlags.Instance | BindingFlags.NonPublic)!;
        await Assert.IsAssignableFrom<Task>(
            runLoop.Invoke(host, [transport, connection, handler, CancellationToken.None]));

        Assert.True(connection.IsClosed);
        Assert.Null(runtimeContextProvider.GetSystemPromptSection(
            new ThreadSystemPromptContext(threadId, _tempDir, "test-channel")));
    }

    [Fact]
    public async Task ChannelHost_WhenDisconnected_FailsDeliveryAndReportsUnknownConfigAvailability()
    {
        var host = CreateHost("telegram");

        Assert.Null(await host.GetConfigOptionAvailabilityAsync("feishu.cli.userScopes", CancellationToken.None));
        var result = await host.DeliverAsync(
            "group:1",
            new ChannelDeliveryMessage
            {
                Kind = "text",
                Text = "hello"
            });

        Assert.False(result.Delivered);
        Assert.Equal("AdapterDeliveryFailed", result.ErrorCode);
    }

    [Fact]
    public async Task ChannelHost_RuntimeState_TransitionsFromStartingToRunningToStopped()
    {
        var host = CreateHost("telegram");
        Assert.Equal(ChannelRuntimeStates.Starting, host.RuntimeState);
        Assert.Null(host.FailureCode);

        AttachFakeAdapter(host, new StubTransport(), CreateToolAdapterConnection("telegram", []));
        Assert.Equal(ChannelRuntimeStates.Running, host.RuntimeState);
        Assert.True(host.IsAdapterConnected);

        await host.StopAsync();
        Assert.Equal(ChannelRuntimeStates.Stopped, host.RuntimeState);
        Assert.Null(host.FailureCode);
    }

    private static AppServerConnection CreateAdapterConnection(
        ChannelMediaConstraintSnapshot? fileConstraints)
    {
        var connection = new AppServerConnection();
        connection.TryMarkInitialized(
            new ClientConnectionInfo { Name = "adapter", Version = "1.0.0" },
            new ClientConnectionCapabilities
            {
                ChannelAdapter = new ChannelAdapterRuntimeCapability
                {
                    ChannelName = "telegram",
                    DisplayName = "Telegram",
                    DeliveryCapabilities = new ChannelDeliveryCapabilitySnapshot
                    {
                        Media = new ChannelMediaCapabilitySnapshot
                        {
                            File = fileConstraints
                        }
                    }
                }
            });
        connection.MarkClientReady();
        return connection;
    }

    private static ChannelMediaResolver CreateResolver(
        IChannelMediaArtifactStore store,
        string workspaceRoot,
        IApprovalService? approvalService = null,
        PathBlacklist? blacklist = null)
        => new(
            store,
            Path.Combine(workspaceRoot, "tmp"),
            new FileAccessGuard(
                workspaceRoot,
                requireApprovalOutsideWorkspace: true,
                approvalService,
                blacklist));

    private ChannelHost CreateHost(
        string channelName,
        FakeSessionService? sessionService = null)
        => new(
            new ChannelEntry
            {
                Name = channelName,
                Enabled = true
            },
            sessionService ?? new FakeSessionService(),
            "0.0.1-test",
            new ModuleRegistry(),
            WorkspacePaths,
            EmptyChatClients,
            EmptyModelProviders);

    private static void AttachFakeAdapter(
        ChannelHost host,
        StubTransport transport,
        AppServerConnection connection)
    {
        typeof(ChannelHost)
            .GetField("_transport", BindingFlags.Instance | BindingFlags.NonPublic)!
            .SetValue(host, transport);
        typeof(ChannelHost)
            .GetField("_connection", BindingFlags.Instance | BindingFlags.NonPublic)!
            .SetValue(host, connection);
        typeof(ChannelHost)
            .GetMethod("PublishToolBinding", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(host, [transport, connection]);
    }

    private sealed class StubTransport(object? result = null, Exception? exception = null) : IAppServerTransport
    {
        public string? LastMethod { get; private set; }

        public object? LastParams { get; private set; }

        public Task<AppServerIncomingMessage?> ReadMessageAsync(CancellationToken ct = default) =>
            Task.FromResult<AppServerIncomingMessage?>(null);

        public Task WriteMessageAsync(object message, CancellationToken ct = default) => Task.CompletedTask;

        public Task<AppServerPendingClientRequest> StartClientRequestAsync(string method, object? @params, CancellationToken ct = default, TimeSpan? timeout = null)
        {
            LastMethod = method;
            LastParams = @params;
            if (exception != null)
                return Task.FromException<AppServerPendingClientRequest>(exception);
            var payload = result ?? new ChannelDeliveryResult { Delivered = true };
            var json = JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, result = payload }, SessionWireJsonOptions.Default);
            var msg = JsonSerializer.Deserialize<AppServerIncomingMessage>(json, new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
                PropertyNameCaseInsensitive = true
            })!;
            return Task.FromResult(new AppServerPendingClientRequest(1, Task.FromResult(msg)));
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class RecordingApprovalService(bool approve) : IApprovalService
    {
        public string? LastOperation { get; private set; }

        public string? LastPath { get; private set; }

        public Task<bool> RequestFileApprovalAsync(string operation, string path, ApprovalContext? context = null)
        {
            LastOperation = operation;
            LastPath = path;
            return Task.FromResult(approve);
        }

        public Task<bool> RequestShellApprovalAsync(ShellApprovalRequest request, ApprovalContext? context = null)
            => throw new NotSupportedException();

        public Task<bool> RequestResourceApprovalAsync(string kind, string operation, string target, ApprovalContext? context = null)
        {
            LastOperation = operation;
            LastPath = target;
            return Task.FromResult(approve);
        }
    }

    private sealed class ThrowingRegisterArtifactStore : IChannelMediaArtifactStore
    {
        public Task<ChannelMediaArtifact?> GetAsync(string artifactId, CancellationToken cancellationToken = default)
            => Task.FromResult<ChannelMediaArtifact?>(null);

        public Task RegisterAsync(ChannelMediaArtifact artifact, CancellationToken cancellationToken = default)
            => Task.FromException(new IOException("register failed"));

        public Task DeleteAsync(string artifactId, CancellationToken cancellationToken = default)
            => Task.CompletedTask;
    }

    private sealed class FakeSessionService : ISessionService, IThreadAgentRefreshService
    {
        public int AgentInvalidationCount { get; private set; }
        public Action<SessionThread>? ThreadCreatedForBroadcast { get; set; }
        public Action<string>? ThreadDeletedForBroadcast { get; set; }
        public Action<SessionThread>? ThreadRenamedForBroadcast { get; set; }
        public Action<string, ThreadStatus, ThreadStatus>? ThreadStatusChangedForBroadcast { get; set; }
        public Action<string, SessionThreadRuntimeSignal, SessionTurn?>? ThreadRuntimeSignalForBroadcast { get; set; }

        public Task<SessionThread> CreateThreadAsync(SessionIdentity identity, ThreadConfiguration? config = null, HistoryMode historyMode = HistoryMode.Server, string? threadId = null, string? displayName = null, CancellationToken ct = default, ThreadSource? source = null, bool ephemeral = false,
            IReadOnlyList<ThreadDynamicToolDeclaration>? dynamicToolDeclarations = null,
            IReadOnlyList<DotCraft.Mcp.McpServerConfig>? additionalMcpServers = null,
            ThreadComposition? composition = null) => throw new NotImplementedException();
        public Task<SessionThread> ResumeThreadAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> ArchiveThreadAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> UnarchiveThreadAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<ThreadSummary>> FindThreadsAsync(SessionIdentity identity, bool includeArchived = false, IReadOnlyList<string>? crossChannelOrigins = null, CancellationToken ct = default, bool includeSubAgents = false, ThreadDiscoveryScope scope = ThreadDiscoveryScope.Identity) => throw new NotImplementedException();

        public Task UpsertThreadSpawnEdgeAsync(ThreadSpawnEdge edge, CancellationToken ct = default) => throw new NotImplementedException();
        public Task SetThreadSpawnEdgeStatusAsync(string parentThreadId, string childThreadId, string status, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<ThreadSpawnEdge>> ListSubAgentChildrenAsync(string parentThreadId, bool includeClosed = false, CancellationToken ct = default) => throw new NotImplementedException();
        public IAsyncEnumerable<SessionEvent> SubscribeThreadAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<TurnInputAdmission> StartOrSteerTurnAsync(string threadId, IList<AIContent> content, SenderContext? sender = null, ChatMessage[]? messages = null, CancellationToken ct = default, SessionInputSnapshot? inputSnapshot = null, TurnSettingsOverrides? settings = null) => throw new NotSupportedException();
        public IAsyncEnumerable<SessionEvent> SubmitInputAsync(string threadId, IList<AIContent> content, SenderContext? sender = null, ChatMessage[]? messages = null, CancellationToken ct = default, SessionInputSnapshot? inputSnapshot = null) => throw new NotImplementedException();
        public Task ResolveApprovalAsync(string threadId, string turnId, string requestId, SessionApprovalDecision decision,
            CancellationToken ct = default, SessionApprovalDecisionSource source = SessionApprovalDecisionSource.User) => throw new NotImplementedException();
        public Task ResolveUserInputRequestAsync(string threadId, string turnId, string requestId, RequestUserInputResponse response, CancellationToken ct = default) => throw new NotImplementedException();
        public Task CancelTurnAsync(string threadId, string turnId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task CleanBackgroundTerminalsAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<SessionThread> RollbackThreadAsync(string threadId, int numTurns, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<QueuedTurnInput> EnqueueTurnInputAsync(string threadId, IList<AIContent> content, SenderContext? sender = null, CancellationToken ct = default, SessionInputSnapshot? inputSnapshot = null) => throw new NotImplementedException();
        public Task<string> SteerTurnAsync(string threadId, string expectedTurnId, IList<AIContent> content, SenderContext? sender = null, CancellationToken ct = default, SessionInputSnapshot? inputSnapshot = null) => throw new NotImplementedException();
        public Task<IReadOnlyList<QueuedTurnInput>> RemoveQueuedTurnInputAsync(string threadId, string queuedInputId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<QueuedTurnInput>> ReorderQueuedTurnInputsAsync(string threadId, IReadOnlyList<string> orderedQueuedInputIds, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<QueuedTurnInput>> UpdateQueuedTurnInputAsync(string threadId, string queuedInputId, string expectedTurnId, string status, CancellationToken ct = default) => throw new NotImplementedException();
        public Task SetThreadModeAsync(string threadId, string mode, CancellationToken ct = default) => throw new NotImplementedException();
        public Task UpdateThreadConfigurationAsync(string threadId, ThreadConfiguration config, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<SessionThread> GetThreadAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<string>> GetInstructionSourcesAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<SessionThread> EnsureThreadLoadedAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task DeleteThreadPermanentlyAsync(string threadId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task RenameThreadAsync(string threadId, string displayName, CancellationToken ct = default) => throw new NotImplementedException();
        public ContextUsageSnapshot? TryGetContextUsageSnapshot(string threadId) => null;
        public Task RefreshThreadAgentAsync(string threadId, CancellationToken ct = default) =>
            Task.CompletedTask;
        public void InvalidateThreadAgents() => AgentInvalidationCount++;
    }
}
