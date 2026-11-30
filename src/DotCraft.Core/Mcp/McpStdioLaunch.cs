namespace DotCraft.Mcp;

internal sealed record McpStdioLaunch(
    string? Command,
    string[] Arguments,
    string? Cwd,
    string? CwdBase,
    Dictionary<string, string?> EnvironmentVariables)
{
    public static McpStdioLaunch Capture(McpServerConfig server)
    {
        var isDotNetAssembly = server.Command?.EndsWith(".dll", StringComparison.OrdinalIgnoreCase) == true;
        var cwd = string.IsNullOrWhiteSpace(server.Cwd) ? null : server.Cwd;
        return new McpStdioLaunch(
            isDotNetAssembly ? McpProtocolClientFactory.ResolveDotNetHost() : server.Command,
            isDotNetAssembly ? [server.Command!, .. server.Arguments] : [.. server.Arguments],
            cwd,
            cwd is null || !Path.IsPathFullyQualified(cwd) ? Environment.CurrentDirectory : null,
            McpStdioEnvironment.Capture(server));
    }

    public string? WorkingDirectory => Cwd is null ? CwdBase
        : CwdBase is null ? Cwd
        : OperatingSystem.IsWindows() ? Path.GetFullPath(Cwd, CwdBase) : Path.Combine(CwdBase, Cwd);
}
