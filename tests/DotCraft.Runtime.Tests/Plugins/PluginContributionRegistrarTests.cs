using System.Reflection;
using System.Reflection.Emit;
using DotCraft.Contributions;
using DotCraft.Context;
using DotCraft.Runtime;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Runtime.Plugins;

public sealed class PluginContributionRegistrarTests
{
    [Fact]
    public void Commit_PublishesAStagedAdapterAndRevokeRemovesIt()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out _);
        registrar.Add<IChatContextProvider>(new StaticChatContext("plugin"));

        Assert.Empty(registry.Resolve<IChatContextProvider>());

        registrar.Commit();
        Assert.Equal("plugin", Assert.Single(registry.Resolve<IChatContextProvider>()).GetSystemPromptSection());

        registrar.Revoke();
        Assert.Empty(registry.Resolve<IChatContextProvider>());
    }

    [Fact]
    public async Task Commit_RejectsARegistrationThatIsStillBeingPrepared()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out _);
        var section = new BlockingNameSection();
        var add = Task.Run(() => registrar.Add<ISystemPromptSection>(section));
        Assert.True(section.NameEntered.Wait(TimeSpan.FromSeconds(5)));

        var error = Assert.Throws<InvalidOperationException>(registrar.Commit);
        Assert.Contains("finish before activation returns", error.Message, StringComparison.Ordinal);
        Assert.Empty(registry.Resolve<ISystemPromptSection>());

        section.ReleaseName.Set();
        await add;
        registrar.Commit();
        Assert.Equal("blocking", Assert.Single(registry.Resolve<ISystemPromptSection>()).Name);

        registrar.Revoke();
        await registrar.DisposeTargetsAsync();
    }

    [Fact]
    public async Task InvalidBuiltInRegistrationsAndAddsAfterCommit_AreRejected()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out var calls);
        Assert.Throws<InvalidOperationException>(() =>
            registrar.Add<IThreadSystemPromptContextProvider>(new ThreadContextItemProvider()));
        registrar.Commit();

        var error = Assert.Throws<InvalidOperationException>(() =>
            registrar.Add<IChatContextProvider>(new StaticChatContext("late")));

        Assert.Contains("only during activation", error.Message, StringComparison.Ordinal);
        Assert.Empty(registry.Resolve<IChatContextProvider>());
        Assert.Empty(registry.Resolve<IThreadSystemPromptContextProvider>());
        registrar.Revoke();
        await calls.CloseAsync();
        Assert.Empty(await registrar.DisposeTargetsAsync());
    }

    [Fact]
    public async Task CustomContracts_PassThroughCommitRevokeAndDispose()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out var calls);
        var custom = new CustomContribution();
        registrar.Add<ICustomContribution>(custom);

        Assert.Empty(registry.Resolve<ICustomContribution>());

        registrar.Commit();
        Assert.Same(custom, Assert.Single(registry.Resolve<ICustomContribution>()));

        registrar.Revoke();
        Assert.Empty(registry.Resolve<ICustomContribution>());
        await calls.CloseAsync();
        Assert.Empty(await registrar.DisposeTargetsAsync());
        Assert.True(custom.Disposed);
    }

    [Fact]
    public async Task CollectibleRegistrationType_IsRejected()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out var calls);
        var assembly = AssemblyBuilder.DefineDynamicAssembly(
            new AssemblyName("CollectibleContributionTest"),
            AssemblyBuilderAccess.RunAndCollect);
        var module = assembly.DefineDynamicModule("Main");
        var typeBuilder = module.DefineType(
            "CollectiblePluginContribution",
            TypeAttributes.Public | TypeAttributes.Sealed | TypeAttributes.Class,
            typeof(object),
            [typeof(ICustomContribution)]);
        var collectibleType = typeBuilder.CreateType()!;
        var instance = Activator.CreateInstance(collectibleType)!;
        var addMethod = typeof(IContributionRegistrar)
            .GetMethod(nameof(IContributionRegistrar.Add))!
            .MakeGenericMethod(collectibleType);

        var invocationError = Assert.Throws<TargetInvocationException>(() =>
            addMethod.Invoke(registrar, [instance, null]));
        var error = Assert.IsType<InvalidOperationException>(invocationError.InnerException);
        Assert.Contains("must not be collectible", error.Message, StringComparison.Ordinal);

        registrar.Add<ICustomContribution>((ICustomContribution)instance);
        registrar.Commit();
        Assert.Same(instance, Assert.Single(registry.Resolve<ICustomContribution>()));

        registrar.Revoke();
        Assert.Empty(registry.Resolve<ICustomContribution>());
        await calls.CloseAsync();
        Assert.Empty(await registrar.DisposeTargetsAsync());
    }

    [Fact]
    public async Task Close_WaitsForAnAdmittedCallbackBeforeTargetsAreDetached()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out var calls);
        var target = new BlockingChatContext();
        registrar.Add<IChatContextProvider>(target);
        registrar.Commit();
        var adapter = Assert.Single(registry.Resolve<IChatContextProvider>());

        var callback = Task.Run(adapter.GetSystemPromptSection);
        Assert.True(target.Entered.Wait(TimeSpan.FromSeconds(5)));
        registrar.Revoke();
        var drain = calls.CloseAsync();
        Assert.False(drain.IsCompleted);

        target.Release.Set();
        Assert.Equal("done", await callback);
        await drain;
        Assert.False(target.Disposed);

        Assert.Empty(await registrar.DisposeTargetsAsync());
        Assert.True(target.Disposed);
        Assert.Throws<PluginContributionUnavailableException>(adapter.GetSystemPromptSection);
    }

    [Fact]
    public async Task MaterializedChatClient_IsDisposedOnlyOnce()
    {
        var calls = new PluginCallGate();
        var invocation = new PluginInvocation("test.plugin", "generation-1", calls);
        var target = new CountingChatClient();
        var adapter = new PluginChatClient(target, invocation);

        adapter.Dispose();
        Assert.Empty(await invocation.DisposeCapturedTargetsAsync());

        Assert.Equal(1, target.DisposeCount);
    }

    [Fact]
    public async Task BackgroundTaskKind_AdaptsPluginKindAndRejectsReservedOrInvalidKinds()
    {
        var registry = new ContributionRegistry();
        var registrar = Create(registry, out var calls);
        Assert.Throws<InvalidOperationException>(() =>
            registrar.Add<IBackgroundTaskKind>(new StubBackgroundTaskKind("shell")));
        Assert.Throws<InvalidOperationException>(() =>
            registrar.Add<IBackgroundTaskKind>(new StubBackgroundTaskKind("agent")));
        Assert.Throws<InvalidOperationException>(() =>
            registrar.Add<IBackgroundTaskKind>(new StubBackgroundTaskKind("Bad Kind")));

        var pluginKind = new StubBackgroundTaskKind("job", "Job", "job_");
        registrar.Add<IBackgroundTaskKind>(pluginKind);
        registrar.Commit();

        var adapted = Assert.Single(registry.Resolve<IBackgroundTaskKind>());
        Assert.Equal("job", adapted.Kind);
        Assert.Equal("Job", adapted.DisplayName);
        Assert.Equal("job_", adapted.TaskIdPrefix);
        Assert.True(adapted.CanHandleTaskId("job_123"));
        Assert.False(adapted.CanHandleTaskId("term_123"));
        Assert.Equal(["thread-1"], adapted.RunningOwnerThreadIds());

        var caller = new BackgroundTaskCaller(new SessionThread { Id = "thread-1" }, "thread-1");
        var found = await adapted.FindAsync(caller, "job_123", CancellationToken.None);
        Assert.NotNull(found);
        Assert.Equal("job_123", found!.TaskId);
        Assert.Single(await adapted.ListAsync(caller, CancellationToken.None));
        await adapted.StopAsync(found, CancellationToken.None);
        Assert.Equal("job_123", pluginKind.LastStoppedId);

        registrar.Revoke();
        Assert.Empty(registry.Resolve<IBackgroundTaskKind>());
        await calls.CloseAsync();
        Assert.Empty(await registrar.DisposeTargetsAsync());
        Assert.Empty(adapted.RunningOwnerThreadIds());
        Assert.Throws<PluginContributionUnavailableException>(() => adapted.CanHandleTaskId("job_123"));
    }

    private static PluginContributionRegistrar Create(
        ContributionRegistry registry,
        out PluginCallGate calls)
    {
        calls = new PluginCallGate();
        return new PluginContributionRegistrar(
            registry,
            ContributionOrigin.Plugin("test.plugin", "generation-1"),
            calls,
            new object());
    }

    private sealed class StaticChatContext(string content) : IChatContextProvider
    {
        public string? GetSystemPromptSection() => content;

        public IEnumerable<string> GetRuntimeContextLines() => [];
    }

    private sealed class ThreadContextItemProvider : IThreadSystemPromptContextProvider
    {
        public ContextPageKey ContextPageKey { get; } = new("test", "thread-context", "");

        public ThreadPromptPlacement Placement => ThreadPromptPlacement.ThreadContextItem;

        public string? GetSystemPromptSection(ThreadSystemPromptContext context) => "context";
    }

    private sealed class BlockingChatContext : IChatContextProvider, IDisposable
    {
        public ManualResetEventSlim Entered { get; } = new();

        public ManualResetEventSlim Release { get; } = new();

        public bool Disposed { get; private set; }

        public string? GetSystemPromptSection()
        {
            Entered.Set();
            Release.Wait(TimeSpan.FromSeconds(5));
            return "done";
        }

        public IEnumerable<string> GetRuntimeContextLines() => [];

        public void Dispose() => Disposed = true;
    }

    private sealed class BlockingNameSection : ISystemPromptSection
    {
        public ManualResetEventSlim NameEntered { get; } = new();

        public ManualResetEventSlim ReleaseName { get; } = new();

        public string Name
        {
            get
            {
                NameEntered.Set();
                ReleaseName.Wait(TimeSpan.FromSeconds(5));
                return "blocking";
            }
        }

        public string? GetContent(SystemPromptSectionContext context) => null;
    }

    public interface ICustomContribution : IContributionContract
    {
    }

    private sealed class CustomContribution : ICustomContribution, IDisposable
    {
        public bool Disposed { get; private set; }

        public void Dispose() => Disposed = true;
    }

    private sealed class CountingChatClient : IChatClient
    {
        public int DisposeCount { get; private set; }

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation]
            CancellationToken cancellationToken = default)
        {
            await Task.CompletedTask;
            yield break;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() => DisposeCount++;
    }

    private sealed class StubBackgroundTaskKind(
        string kind,
        string? displayName = null,
        string? prefix = null) : IBackgroundTaskKind
    {
        public string? LastStoppedId { get; private set; }

        public string Kind => kind;

        public string DisplayName => displayName ?? kind;

        public string? TaskIdPrefix => prefix;

        public Task<BackgroundTask?> FindAsync(BackgroundTaskCaller caller, string taskId, CancellationToken ct) =>
            Task.FromResult<BackgroundTask?>(new BackgroundTask
            {
                TaskId = taskId,
                Kind = Kind,
                OwnerThreadId = caller.Thread.Id,
                Label = "Execution",
                Status = BackgroundTaskStatus.Running
            });

        public Task<IReadOnlyList<BackgroundTask>> ListAsync(BackgroundTaskCaller caller, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BackgroundTask>>([
                new BackgroundTask
                {
                    TaskId = "job_123",
                    Kind = Kind,
                    OwnerThreadId = caller.Thread.Id,
                    Label = "Execution",
                    Status = BackgroundTaskStatus.Running
                }
            ]);

        public Task StopAsync(BackgroundTask task, CancellationToken ct)
        {
            LastStoppedId = task.TaskId;
            return Task.CompletedTask;
        }

        public IEnumerable<string> RunningOwnerThreadIds() => ["thread-1"];
    }
}
