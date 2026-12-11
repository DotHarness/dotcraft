using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Configuration;
using DotCraft.Runtime;
using DotCraft.Tools;
using DotCraft.Workspaces;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace DotCraft.Harness;

public static class DotCraftHarnessServiceCollectionExtensions
{
    /// <summary>Adds the DotCraft Runtime, built-in model providers, and built-in configuration schema.</summary>
    public static IServiceCollection AddDotCraftHarness(
        this IServiceCollection services,
        AppConfig appConfig,
        Action<DotCraftHarnessOptions> configure)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(appConfig);
        ArgumentNullException.ThrowIfNull(configure);

        var harnessOptions = new DotCraftHarnessOptions();
        configure(harnessOptions);
        if (harnessOptions.ModelService is { } connection)
            appConfig.ModelService = new AppConfig.ModelServiceConfig { Endpoint = connection.Endpoint.ToString(), Token = connection.Token };
        if (harnessOptions.InitialModelServiceCatalog is { } catalog)
            RemoteModelConfiguration.Apply(appConfig, catalog);
        else if (appConfig.ModelService is not null)
            appConfig.Providers.Clear();
        var runtimeOptions = CreateRuntimeOptions(appConfig, harnessOptions);
        var paths = DotCraftPathResolver.Resolve(runtimeOptions);
        if (harnessOptions.ThreadToolSourceTypes.Count > 0)
        {
            var sourceTypes = harnessOptions.ThreadToolSourceTypes.ToArray();
            foreach (var sourceType in sourceTypes)
                services.TryAddSingleton(sourceType);

            services.AddSingleton(sp => new ThreadToolSourceCatalog(
                sourceTypes.Select(sourceType => (IToolSource)sp.GetRequiredService(sourceType))));
        }

        return AddDotCraftHarness(services, runtimeOptions, paths, harnessOptions.RefreshModelServiceCatalog);
    }

    internal static IServiceCollection AddDotCraftHarness(
        this IServiceCollection services,
        DotCraftRuntimeOptions runtimeOptions,
        DotCraftPaths paths,
        bool refreshModelServiceCatalog = true)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(runtimeOptions);
        ArgumentNullException.ThrowIfNull(paths);

        services.TryAddSingleton<IConfigSchemaProvider>(ConfigSchemaRegistrations.CreateSchemaProvider());
        services.TryAddSingleton<IConfigDescriptorRegistry>(ConfigSchemaRegistrations.CreateDescriptorRegistry());
        if (runtimeOptions.Config.ModelService is { } connection)
        {
            if (connection.CallerId is null)
                runtimeOptions.Config.Providers.Clear();
            services.AddSingleton(new ModelServiceConnection(new Uri(connection.Endpoint), connection.Token));
            services.AddSingleton<RemoteProviderTransport>();
            services.AddSingleton<IProviderHttpTransport>(sp => sp.GetRequiredService<RemoteProviderTransport>());
            if (refreshModelServiceCatalog)
            {
                services.AddSingleton<RemoteModelRuntimeConnection>();
                services.AddSingleton<IProviderConnectionLifecycle>(sp => sp.GetRequiredService<RemoteModelRuntimeConnection>());
            }
        }
        services.AddOpenAIModelProvider(paths.UserData.RootPath, localAuthentication: runtimeOptions.Config.ModelService is null);
        services.AddAnthropicModelProvider();
        services.AddGoogleModelProvider();
        services.AddOpenRouterModelProvider();
        services.AddDotCraftRuntime(runtimeOptions);
        return services;
    }

    private static DotCraftRuntimeOptions CreateRuntimeOptions(
        AppConfig appConfig,
        DotCraftHarnessOptions options) =>
        new()
        {
            Config = appConfig,
            WorkspacePath = options.WorkspacePath,
            DataPath = options.DataPath,
            UserDataPath = options.UserDataPath,
            DisablePersonalMemory = options.DisablePersonalMemory,
            IdentifyAsEmbedded = options.IdentifyAsEmbedded,
            PluginSharedAssemblies = options.PluginSharedAssemblies
        };
}
