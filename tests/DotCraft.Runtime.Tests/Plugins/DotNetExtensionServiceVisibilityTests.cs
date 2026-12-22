using DotCraft.Configuration;
using DotCraft.Contributions;
using DotCraft.Plugins;
using DotCraft.Runtime;
using DotCraft.Sessions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Xunit;
using static DotCraft.Tests.Runtime.Plugins.DotNetExtensionTestBundle;
using static DotCraft.Tests.Runtime.Plugins.PluginRuntimeHarness;

namespace DotCraft.Tests.Runtime.Plugins;

/// <summary>Covers the service boundary projected into plugin activation contexts.</summary>
public sealed class DotNetExtensionServiceVisibilityTests : IDisposable
{
    private readonly PluginRuntimeHarness _harness = new();

    public void Dispose() => _harness.Dispose();

    [Fact]
    public async Task Runtime_HidesHostControlsAndPreservesApplicationServices()
    {
        WritePluginBundle(
            _harness.PluginRoot("service-visibility"),
            "service-visibility",
            "ServiceVisibility.Plugin",
            """
            using System;
            using System.Collections.Generic;
            using System.IO;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Contributions;
            using DotCraft.Plugins;
            using Microsoft.Extensions.DependencyInjection;
            using Microsoft.Extensions.Hosting;
            namespace ServiceVisibility;
            public sealed class Plugin : IDotCraftPlugin
            {
                public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                {
                    Type[] hiddenTypes =
                    [
                        typeof(IServiceProvider),
                        typeof(IServiceScopeFactory),
                        typeof(IHost),
                        typeof(IHostedService),
                        typeof(IEnumerable<IHostedService>),
                        typeof(IHostApplicationLifetime),
                        typeof(IHostLifetime),
                        typeof(IDotNetExtensionRuntimeCoordinator),
                        typeof(IDotNetExtensionBuildPublisher),
                        typeof(IContributionView),
                        typeof(IEnumerable<IContributionView>)
                    ];
                    foreach (var hiddenType in hiddenTypes)
                    {
                        if (context.Services.GetService(hiddenType) is not null)
                            throw new InvalidOperationException($"Host control service '{hiddenType.Name}' escaped.");
                    }

                    var value = (string?)context.Services.GetService(typeof(string))
                        ?? throw new InvalidOperationException("Approved application service is missing.");
                    Directory.CreateDirectory(context.DataRoot);
                    File.WriteAllText(Path.Combine(context.DataRoot, "service.txt"), value);
                    return ValueTask.CompletedTask;
                }
            }
            """,
            runtimeReferences:
            [
                typeof(IContributionView).Assembly.Location,
                typeof(IServiceScopeFactory).Assembly.Location,
                typeof(IHostedService).Assembly.Location
            ]);
        var hidden = new object();
        _harness.Services = CreateServiceProvider(
            (typeof(string), "approved"),
            (typeof(IServiceProvider), EmptyServices),
            (typeof(IServiceScopeFactory), hidden),
            (typeof(IHost), hidden),
            (typeof(IHostedService), hidden),
            (typeof(IEnumerable<IHostedService>), hidden),
            (typeof(IHostApplicationLifetime), hidden),
            (typeof(IHostLifetime), hidden),
            (typeof(IDotNetExtensionRuntimeCoordinator), hidden),
            (typeof(IDotNetExtensionBuildPublisher), hidden),
            (typeof(IContributionView), _harness.Registry),
            (typeof(IEnumerable<IContributionView>), new IContributionView[] { _harness.Registry }));
        await using var manager = _harness.CreateManager();

        await manager.StartAsync(CancellationToken.None);

        AssertState(Plugin(manager, "service-visibility"), DotNetExtensionRuntimeState.Active);
        Assert.Equal(
            "approved",
            PluginLogFile.ReadText(_harness.DataPath("service-visibility", "service.txt")));
    }

    [Fact]
    public async Task ColdStartActivation_ResolvesAndInvokesBackgroundTaskNotifications()
    {
        var pluginRoot = _harness.PluginRoot("notifier-cold-start");
        WritePluginBundle(
            pluginRoot,
            "notifier-cold-start",
            "NotifierColdStart.Plugin",
            """
            using System;
            using System.IO;
            using System.Threading;
            using System.Threading.Tasks;
            using DotCraft.Plugins;
            using DotCraft.Sessions;
            namespace NotifierColdStart;
            public sealed class Plugin : IDotCraftPlugin
            {
                public async ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                {
                    var notifications = (IBackgroundTaskNotifications?)context.Services.GetService(typeof(IBackgroundTaskNotifications))
                        ?? throw new InvalidOperationException("IBackgroundTaskNotifications is missing.");
                    var queued = await notifications.NotifyBackgroundTaskEndedAsync(new BackgroundTaskEnding
                    {
                        TaskId = "job_1",
                        Kind = "job",
                        OwnerThreadId = "missing-thread",
                        Label = "Cold start",
                        Status = BackgroundTaskStatus.Completed,
                        KindStatus = "completed",
                        Summary = "Done"
                    }, cancellationToken);
                    Directory.CreateDirectory(context.DataRoot);
                    File.WriteAllText(Path.Combine(context.DataRoot, "result.txt"), queued ?? "null");
                }
            }
            """,
            runtimeReferences: [typeof(IBackgroundTaskNotifications).Assembly.Location]);

        var userDataPath = Path.Combine(_harness.Root, "user-data");
        Directory.CreateDirectory(userDataPath);
        var config = new AppConfig { GlobalConfigPath = Path.Combine(userDataPath, "config.json") };
        DotNetExtensionTrustConfigStore.ForConfig(config)!
            .SetTrusted("notifier-cold-start", DotNetExtensionFingerprint.Compute(pluginRoot), isTrusted: true);

        var builder = Host.CreateApplicationBuilder();
        builder.Services.AddDotCraftRuntime(new DotCraftRuntimeOptions
        {
            Config = config,
            WorkspacePath = _harness.Workspace,
            DataPath = Path.Combine(_harness.Workspace, ".craft"),
            UserDataPath = userDataPath
        });
        builder.Services.AddSingleton<IConfigSchemaProvider>(new EmptyConfigSchemaProvider())
            .AddSingleton<IConfigDescriptorRegistry>(new EmptyConfigSchemaProvider());

        using var host = builder.Build();
        await host.StartAsync();
        try
        {
            var manager = host.Services.GetRequiredService<DotNetExtensionRuntimeManager>();
            AssertState(Plugin(manager, "notifier-cold-start"), DotNetExtensionRuntimeState.Active);
            Assert.Equal("null", PluginLogFile.ReadText(_harness.DataPath("notifier-cold-start", "result.txt")));
        }
        finally
        {
            await host.StopAsync();
        }
    }

    internal sealed class EmptyConfigSchemaProvider : IConfigSchemaProvider, IConfigDescriptorRegistry
    {
        public IReadOnlyList<ConfigSchemaSection> GetConfigSchema() => [];

        public IReadOnlyList<ConfigFieldDescriptor> Fields => [];
    }
}
