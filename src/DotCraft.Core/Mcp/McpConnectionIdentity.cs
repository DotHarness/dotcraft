using System.Security.Cryptography;
using System.Text.Json;

namespace DotCraft.Mcp;

internal readonly record struct McpConnectionIdentity(string Configuration, string? Credentials)
{
    public static async ValueTask<McpConnectionIdentity> CreateAsync(
        McpServerConfig config, string? userDataPath, CancellationToken cancellationToken,
        McpStdioLaunch? stdioLaunch = null)
    {
        if (config.NormalizedTransport == "stdio")
            stdioLaunch ??= McpStdioLaunch.Capture(config);
        var configuration = CreateConfiguration(config, stdioLaunch);
        string? credentials = null;
        if (config.Enabled && userDataPath is not null && McpProtocolClientFactory.IsOAuthCandidate(config))
        {
            try
            {
                credentials = await McpOAuthTokenStore.Create(config, userDataPath)
                    .GetCredentialFingerprintAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Startup reports credential-store failures per server instead of failing the whole catalog.
                credentials = "unavailable";
            }
        }
        return new McpConnectionIdentity(configuration, credentials);
    }

    private static string CreateConfiguration(McpServerConfig config, McpStdioLaunch? stdioLaunch)
    {
        object inputs;
        if (stdioLaunch is null)
        {
            var headers = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
            foreach (var pair in config.Headers)
                headers[pair.Key] = pair.Value;
            if (!string.IsNullOrWhiteSpace(config.BearerTokenEnvVar))
                headers["Authorization"] = $"Bearer {Environment.GetEnvironmentVariable(config.BearerTokenEnvVar)}";
            foreach (var pair in config.EnvHttpHeaders)
                headers[pair.Key] = Environment.GetEnvironmentVariable(pair.Value);
            inputs = new
            {
                config.Url,
                Headers = headers.OrderBy(static pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(static pair => KeyValuePair.Create(pair.Key.ToUpperInvariant(), pair.Value)).ToArray(),
                config.OAuth,
                ClientSecret = string.IsNullOrWhiteSpace(config.OAuth?.ClientSecretEnvVar)
                    ? null : Environment.GetEnvironmentVariable(config.OAuth.ClientSecretEnvVar.Trim())
            };
        }
        else
        {
            inputs = new
            {
                stdioLaunch.Command,
                stdioLaunch.Arguments,
                stdioLaunch.Cwd,
                stdioLaunch.CwdBase,
                Environment = stdioLaunch.EnvironmentVariables.OrderBy(static pair => pair.Key, McpStdioEnvironment.NameComparer)
                    .Select(static pair => KeyValuePair.Create(
                        OperatingSystem.IsWindows() ? pair.Key.ToUpperInvariant() : pair.Key, pair.Value))
                    .ToArray()
            };
        }

        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            config.Name,
            config.Enabled,
            Transport = config.NormalizedTransport,
            Origin = config.Origin.Kind,
            PluginRoot = OperatingSystem.IsWindows() ? config.Origin.PluginRoot?.ToUpperInvariant() : config.Origin.PluginRoot,
            PluginFingerprint = config.NormalizedTransport == "stdio" ? config.Origin.PluginFingerprint : null,
            Inputs = inputs
        });
        return Convert.ToHexStringLower(SHA256.HashData(bytes));
    }
}
