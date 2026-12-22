using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Logging;
using DotCraft.Modules;
using DotCraft.Plugins;
using DotCraft.Sessions;
using Microsoft.Extensions.Logging;

namespace DotCraft.Channels;

internal sealed class ChannelAdapterRequestHandlerFactory(
    ISessionService sessionService,
    string serverVersion,
    ModuleRegistry moduleRegistry,
    string hostWorkspacePath,
    ChatClientRegistry chatClientRegistry,
    ModelProviderRegistry modelProviderRegistry,
    SessionStreamDebugLogger? streamDebugLogger,
    IAppConfigMonitor? appConfigMonitor,
    IReadOnlyList<IAppServerProtocolExtension> protocolExtensions,
    IReadOnlyList<IThreadOriginPresentationProvider> originPresentationProviders,
    ILoggerFactory? loggerFactory,
    WireRuntimeAdditionalContextProvider? wireRuntimeAdditionalContextProvider = null,
    DotCraft.Contributions.IContributionView? contributions = null,
    DotCraft.Commands.Core.CommandRegistry? commandRegistry = null,
    PluginInstallationManager? pluginInstallations = null)
{
    private readonly string _workspaceCraftPath = Path.Combine(hostWorkspacePath, ".craft");

    public AppServerRequestHandler Create(
        AppServerConnection connection,
        IAppServerTransport transport)
    {
        return new AppServerRequestHandler(
            sessionService,
            connection,
            transport,
            new ModuleRegistryChannelListContributor(moduleRegistry, appConfigMonitor?.Current),
            new AppServerConnectionServices
            {
                ServerVersion = serverVersion,
                CommandRegistry = commandRegistry,
                WorkspaceCraftPath = _workspaceCraftPath,
                HostWorkspacePath = hostWorkspacePath,
                StreamDebugLogger = streamDebugLogger,
                ConfigSchema = ConfigSchemaRegistrations.GetConfigSchema(),
                AppConfigMonitor = appConfigMonitor,
                ChatClientRegistry = chatClientRegistry,
                ModelProviderRegistry = modelProviderRegistry,
                ProtocolExtensions = protocolExtensions,
                ThreadOriginPresentationProviders = originPresentationProviders,
                LoggerFactory = loggerFactory,
                WireRuntimeAdditionalContextProvider = wireRuntimeAdditionalContextProvider,
                Contributions = contributions,
                PluginInstallations = pluginInstallations,
            });
    }
}
