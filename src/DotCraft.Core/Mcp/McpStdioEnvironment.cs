using System.Collections;

namespace DotCraft.Mcp;

internal static class McpStdioEnvironment
{
    internal static StringComparer NameComparer { get; } =
        OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;

    public static Dictionary<string, string?> Capture(McpServerConfig config)
    {
        var environment = new Dictionary<string, string?>(NameComparer);
        foreach (DictionaryEntry pair in Environment.GetEnvironmentVariables())
            environment[(string)pair.Key] = (string?)pair.Value;
        foreach (var (name, value) in config.EnvironmentVariables)
        {
            if (value is null)
                environment.Remove(name);
            else
                environment[name] = value;
        }
        return environment;
    }
}
