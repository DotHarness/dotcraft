using DotCraft.Configuration;

namespace DotCraft.AppServer;

internal sealed class WorkspaceConfigEditor(IAppConfigMonitor? appConfigMonitor, string? workspaceCraftPath)
{
    public string? EffectiveGlobalConfigPath => appConfigMonitor?.Current.GlobalConfigPath;

    public string? PersonalConfigPath =>
        !string.IsNullOrWhiteSpace(appConfigMonitor?.Current.GlobalConfigPath)
            ? appConfigMonitor.Current.GlobalConfigPath!
            : null;

    public string? UserDataPath =>
        PersonalConfigPath is { } path ? Path.GetDirectoryName(Path.GetFullPath(path)) : null;

    public string RequirePersonalConfigPath(string operation) =>
        PersonalConfigPath ?? throw new InvalidOperationException(
            $"UserDataPath is required for {operation}.");

    public AppConfig LoadCurrentMergedConfig()
    {
        if (!string.IsNullOrWhiteSpace(workspaceCraftPath))
        {
            var loaded = AppConfig.LoadWithGlobalFallback(Path.Combine(workspaceCraftPath, "config.json"), EffectiveGlobalConfigPath);
            if (appConfigMonitor?.Current is { } current)
            {
                loaded.ModelService = current.ModelService;
                loaded.SetRemoteProviders(current.Providers.Where(pair => pair.Value.IsRemote)
                    .ToDictionary(StringComparer.OrdinalIgnoreCase));
            }
            return loaded;
        }

        return appConfigMonitor?.Current ?? new AppConfig();
    }
}
