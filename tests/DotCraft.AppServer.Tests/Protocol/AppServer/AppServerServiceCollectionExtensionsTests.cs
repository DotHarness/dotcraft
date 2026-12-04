using DotCraft.AppServer;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class AppServerServiceCollectionExtensionsTests
{
    [Fact]
    public void AddDotCraftAppServer_RegistersOneSharedClientCapabilityGraph()
    {
        var services = new ServiceCollection();
        services.AddDotCraftAppServer();
        services.AddDotCraftAppServer();

        using var provider = services.BuildServiceProvider();

        Assert.Same(
            provider.GetRequiredService<WireAcpExtensionProxy>(),
            provider.GetRequiredService<IAcpExtensionProxy>());
        var dynamicTools = Assert.Single(provider.GetServices<WireDynamicToolProxy>());
        Assert.Same(dynamicTools, Assert.Single(provider.GetServices<IToolSource>()));
        Assert.Same(dynamicTools, Assert.Single(provider.GetServices<IThreadLifecycleObserver>()));
        Assert.Same(
            provider.GetRequiredService<AppServerPluginManagementState>(),
            provider.GetRequiredService<AppServerPluginManagementState>());
    }
}
