using DotCraft.Security;

namespace DotCraft.Plugins;

public static class PluginInstallationPath
{
    public static StringComparer Comparer { get; } =
        OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;

    public static string Normalize(string root) =>
        Path.TrimEndingDirectorySeparator(WorkspaceBoundary.ResolveSymbolicLink(root));
}
