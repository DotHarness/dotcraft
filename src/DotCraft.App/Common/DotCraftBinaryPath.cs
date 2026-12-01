using System.Diagnostics.CodeAnalysis;

namespace DotCraft;

internal static class DotCraftBinaryPath
{
    public static string? TryResolveCurrent()
    {
        var processPath = Environment.ProcessPath;
        if (!string.IsNullOrWhiteSpace(processPath)
            && Path.GetFileNameWithoutExtension(processPath).Equals("dotcraft", StringComparison.OrdinalIgnoreCase))
        {
            return processPath;
        }

        var assemblyPath = GetAssemblyLocation();
        if (!string.IsNullOrWhiteSpace(assemblyPath) && File.Exists(assemblyPath))
            return assemblyPath;

        return !string.IsNullOrWhiteSpace(processPath) ? processPath : null;
    }

    [UnconditionalSuppressMessage(
        "SingleFile",
        "IL3000",
        Justification = "Fallback path used only when hosted via dotnet <assembly>.dll outside single-file deployments.")]
    public static string GetAssemblyLocation() => typeof(DotCraftBinaryPath).Assembly.Location;
}
