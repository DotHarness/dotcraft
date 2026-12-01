using DotCraft.Contributions;
using DotCraft.Plugins;
using DotCraft.Runtime;
using Xunit;
using static DotCraft.Tests.Runtime.Plugins.DotNetExtensionTestBundle;
using static DotCraft.Tests.Runtime.Plugins.PluginRuntimeHarness;

namespace DotCraft.Tests.Runtime.Plugins;

/// <summary>Covers deadlines whose plugin callback keeps running after the caller stops waiting.</summary>
public sealed class DotNetExtensionPendingTransitionTests : IDisposable
{
    private readonly PluginRuntimeHarness _harness = new();

    public void Dispose() => _harness.Dispose();

    [Fact]
    public async Task ActivationTimeout_DoesNotCommitOrOverlapWhenTheCallbackIgnoresCancellation()
    {
        const string pluginId = "pending-activation";
        WritePlugin(
            _harness.PluginRoot(pluginId),
            pluginId,
            "PendingActivation.Plugin",
            """
            using System;
            using System.IO;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Contributions;
            using DotCraft.Plugins;
            namespace PendingActivation;
            public sealed class Plugin : IDotCraftPlugin, IDisposable
            {
                private string _log = "";
                public async ValueTask ActivateAsync(
                    IPluginActivationContext context,
                    CancellationToken cancellationToken)
                {
                    Directory.CreateDirectory(context.DataRoot);
                    _log = Path.Combine(context.DataRoot, "lifecycle.log");
                    File.AppendAllText(_log, "activation-start\n");
                    context.Contributions.Add<ISystemPromptSection>(new Section());
                    var release = Path.Combine(context.DataRoot, "activation-release");
                    while (!File.Exists(release))
                        await Task.Delay(10);
                    File.AppendAllText(_log, "activation-return\n");
                }
                public void Dispose() => File.AppendAllText(_log, "dispose\n");
                private sealed class Section : ISystemPromptSection
                {
                    public string Name => "pending-activation";
                    public string? GetContent(SystemPromptSectionContext context) => "active";
                }
            }
            """);
        await using var manager = _harness.CreateManager(activationTimeout: TimeSpan.FromMilliseconds(500));

        await manager.StartAsync(CancellationToken.None);

        var timedOut = Plugin(manager, pluginId);
        AssertState(timedOut, DotNetExtensionRuntimeState.Faulted);
        var firstGeneration = Assert.IsType<string>(timedOut.GenerationId);
        Assert.Empty(_harness.Registry.Resolve<ISystemPromptSection>());

        await manager.SetEnabledAsync(pluginId, enabled: true);
        Assert.Equal(firstGeneration, Plugin(manager, pluginId).GenerationId);
        Assert.Equal(
            PluginRuntimeMutationOutcome.NotApplied,
            (await manager.ReconcileAfterMutationAsync(pluginId)).Outcome);
        Assert.Equal(
            ["activation-start"],
            PluginLogFile.ReadLines(_harness.DataPath(pluginId, "lifecycle.log")));

        File.WriteAllText(_harness.DataPath(pluginId, "activation-release"), "release");
        var active = await WaitForDifferentGenerationAsync(manager, pluginId, firstGeneration);

        AssertState(active, DotNetExtensionRuntimeState.Active);
        var section = Assert.Single(_harness.Registry.ResolveEntries<ISystemPromptSection>());
        Assert.Equal(active.GenerationId, section.Origin.Generation);
        Assert.Equal(
            ["activation-start", "activation-return", "dispose", "activation-start", "activation-return"],
            PluginLogFile.ReadLines(_harness.DataPath(pluginId, "lifecycle.log")));
    }

    [Fact]
    public async Task CleanupTimeout_BlocksProviderStopAndFreshGenerationsUntilTheConsumerFinishes()
    {
        const string providerId = "pending-provider";
        const string consumerId = "pending-consumer";
        WritePlugin(
            _harness.PluginRoot(providerId),
            providerId,
            "PendingProvider.Plugin",
            """
            using System;
            using System.IO;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Plugins;
            namespace PendingProvider;
            public sealed class Plugin : IDotCraftPlugin, IDisposable
            {
                private string _log = "";
                public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                {
                    _log = Path.Combine(context.WorkspaceRoot, "pending-order.log");
                    File.AppendAllText(_log, "provider-activate\n");
                    return ValueTask.CompletedTask;
                }
                public void Dispose() => File.AppendAllText(_log, "provider-dispose\n");
            }
            """);
        WritePluginBundle(
            _harness.PluginRoot(consumerId),
            consumerId,
            "PendingConsumer.Plugin",
            """
            using System;
            using System.IO;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Plugins;
            namespace PendingConsumer;
            public sealed class Plugin : IDotCraftPlugin
            {
                public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                {
                    var log = Path.Combine(context.WorkspaceRoot, "pending-order.log");
                    var release = Path.Combine(context.DataRoot, "cleanup-release");
                    context.Lifetime.Run(async stopping =>
                    {
                        File.AppendAllText(log, "consumer-work-start\n");
                        try { await Task.Delay(Timeout.InfiniteTimeSpan, stopping); }
                        catch (OperationCanceledException)
                        {
                            File.AppendAllText(log, "consumer-cleanup-start\n");
                            while (!File.Exists(release))
                                await Task.Delay(10);
                            File.AppendAllText(log, "consumer-cleanup-finish\n");
                        }
                    });
                    return ValueTask.CompletedTask;
                }
            }
            """,
            dependencies: new Dictionary<string, string> { [providerId] = "1.0.0" });
        await using var manager = _harness.CreateManager(cleanupTimeout: TimeSpan.FromMilliseconds(100));
        await manager.StartAsync(CancellationToken.None);
        await WaitForLineAsync(Path.Combine(_harness.Workspace, "pending-order.log"), "consumer-work-start");
        var providerGeneration = Plugin(manager, providerId).GenerationId;
        var consumerGeneration = Plugin(manager, consumerId).GenerationId;

        await manager.SetEnabledAsync(providerId, enabled: false);

        var consumer = Plugin(manager, consumerId);
        AssertState(consumer, DotNetExtensionRuntimeState.Deactivating);
        Assert.Equal(consumerGeneration, consumer.GenerationId);
        AssertState(Plugin(manager, providerId), DotNetExtensionRuntimeState.Active);
        Assert.Equal(providerGeneration, Plugin(manager, providerId).GenerationId);
        Assert.DoesNotContain(
            "provider-dispose",
            PluginLogFile.ReadLines(Path.Combine(_harness.Workspace, "pending-order.log")));

        await manager.SetEnabledAsync(providerId, enabled: true);
        Assert.Equal(providerGeneration, Plugin(manager, providerId).GenerationId);
        Assert.Equal(consumerGeneration, Plugin(manager, consumerId).GenerationId);

        File.WriteAllText(_harness.DataPath(consumerId, "cleanup-release"), "release");
        var newProvider = await WaitForDifferentGenerationAsync(manager, providerId, providerGeneration!);
        var newConsumer = await WaitForDifferentGenerationAsync(manager, consumerId, consumerGeneration!);

        AssertState(newProvider, DotNetExtensionRuntimeState.Active);
        AssertState(newConsumer, DotNetExtensionRuntimeState.Active);
        var order = PluginLogFile.ReadLines(Path.Combine(_harness.Workspace, "pending-order.log"));
        Assert.True(order.IndexOf("consumer-cleanup-finish") < order.IndexOf("provider-dispose"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TimedOutQuiesce_IsNotAppliedAndRestoresTheEnabledPluginAfterCleanup(bool useRemovalDeadline)
    {
        const string pluginId = "pending-quiesce";
        var cleanupStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseCleanup = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _harness.Services = CreateServiceProvider(
            (typeof(TaskCompletionSource[]), new[] { cleanupStarted, releaseCleanup }));
        WritePlugin(
            _harness.PluginRoot(pluginId),
            pluginId,
            "PendingQuiesce.Plugin",
            """
            using System;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Plugins;
            namespace PendingQuiesce;
            public sealed class Plugin : IDotCraftPlugin, IDisposable
            {
                private TaskCompletionSource[] _signals;
                public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                {
                    _signals = (TaskCompletionSource[])context.Services.GetService(typeof(TaskCompletionSource[]));
                    return ValueTask.CompletedTask;
                }

                public void Dispose()
                {
                    _signals[0].TrySetResult();
                    _signals[1].Task.GetAwaiter().GetResult();
                }
            }
            """);
        var runtimeTimeout = useRemovalDeadline ? TimeSpan.FromSeconds(30) : TimeSpan.FromMilliseconds(100);
        using var deadline = new CancellationTokenSource();
        using var testTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var deadlineToken = useRemovalDeadline ? deadline.Token : CancellationToken.None;
        var ct = testTimeout.Token;
        await using var manager = _harness.CreateManager(cleanupTimeout: runtimeTimeout);
        var restored = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            await manager.StartAsync(ct);
            var firstGeneration = Assert.IsType<string>(Plugin(manager, pluginId).GenerationId);
            manager.SnapshotChanged += (_, args) =>
            {
                if (args.Snapshot.Plugins.Any(plugin =>
                    plugin.PluginId == pluginId && plugin.State == DotNetExtensionRuntimeState.Active
                    && plugin.GenerationId != firstGeneration))
                {
                    restored.TrySetResult();
                }
            };

            var operation = Task.Run(() => manager.QuiesceForMutationAsync(pluginId, deadlineToken, deadlineToken), ct);
            await cleanupStarted.Task.WaitAsync(ct);
            if (useRemovalDeadline)
                deadline.Cancel();

            var quiesce = await operation.WaitAsync(ct);
            Assert.Equal(PluginRuntimeMutationOutcome.NotApplied, quiesce.Outcome);
            Assert.Contains(quiesce.Diagnostics, diagnostic => diagnostic.Code == "PluginOperationIncomplete");
            var draining = Plugin(manager, pluginId);
            AssertState(draining, DotNetExtensionRuntimeState.Deactivating);
            Assert.Equal(firstGeneration, draining.GenerationId);
        }
        finally
        {
            releaseCleanup.TrySetResult();
        }

        await restored.Task.WaitAsync(ct);
    }

    private static async Task<DotNetExtensionRuntimeInfo> WaitForDifferentGenerationAsync(
        DotNetExtensionRuntimeManager manager,
        string pluginId,
        string previousGeneration)
    {
        for (var attempt = 0; attempt < 1500; attempt++)
        {
            var plugin = Plugin(manager, pluginId);
            if (plugin.State == DotNetExtensionRuntimeState.Active
                && plugin.GenerationId != null
                && !string.Equals(plugin.GenerationId, previousGeneration, StringComparison.Ordinal))
            {
                return plugin;
            }

            await Task.Delay(20);
        }

        var observed = Plugin(manager, pluginId);
        Assert.Fail(
            $"Plugin '{pluginId}' did not advance from generation '{previousGeneration}'; "
            + $"observed {observed.State} '{observed.GenerationId}'.");
        return observed;
    }
}
