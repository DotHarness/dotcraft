using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Mcp;
using McpServerConfig = DotCraft.Mcp.McpServerConfig;

namespace DotCraft.Plugins;

internal static class PluginMcpDialect
{
    public const string AgentPluginsMcpSchema = PluginManifestLocation.AgentPluginsSchemaPrefix + "1.0.0/mcp.schema.json";

    private static readonly HashSet<string> IgnoredFields = new(StringComparer.Ordinal)
    {
        "omit_tools_from", "required", "startup_readiness", "supports_parallel_tool_calls", "tool_input_schema_max_bytes"
    };

    public static List<McpServerConfig> Read(PluginManifest manifest, List<PluginDiagnostic> diagnostics)
    {
        var path = manifest.InlineMcpServers != null ? manifest.ManifestPath : manifest.McpServersPath;
        if (path == null)
            return [];

        JsonObject root;
        if (manifest.InlineMcpServers != null)
        {
            root = manifest.InlineMcpServers;
        }
        else
        {
            try
            {
                if (JsonNode.Parse(File.ReadAllText(path), documentOptions: PluginManifestParser.DocumentOptions) is not JsonObject parsed)
                    throw new JsonException("The MCP configuration must be a JSON object.");
                root = parsed;
            }
            catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginMcpConfig",
                    $"Failed to read plugin MCP config: {ex.Message}",
                    manifest.Id,
                    path: path));
                return [];
            }
        }

        var agentPlugins = manifest.Format == PluginManifestFormat.AgentPlugins;
        JsonObject? servers;
        if (agentPlugins)
        {
            var schema = root["$schema"] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
            servers = root["mcpServers"] as JsonObject;
            var extra = root.Select(pair => pair.Key).FirstOrDefault(key => key is not ("$schema" or "mcpServers"));
            if (schema != AgentPluginsMcpSchema || servers == null || extra != null)
            {
                diagnostics.Add(PluginDiagnostic.Error(
                    "InvalidPluginMcpConfig",
                    $"Agent Plugins MCP config must declare '$schema' '{AgentPluginsMcpSchema}' and an 'mcpServers' object only.",
                    manifest.Id,
                    path: path));
                return [];
            }
        }
        else
        {
            servers = root["mcpServers"] as JsonObject ?? root;
        }

        var result = new List<McpServerConfig>();
        foreach (var (name, node) in servers)
        {
            try
            {
                if (node is not JsonObject server)
                    throw new InvalidDataException("the declaration must be an object");
                var config = agentPlugins ? MapAgentPlugins(server) : Map(server);
                if (config == null)
                    continue;
                config.Name = name;
                result.Add(config);
            }
            catch (InvalidDataException ex)
            {
                diagnostics.Add(PluginDiagnostic.Warning(
                    "InvalidPluginMcpServer",
                    $"Plugin MCP server '{name}' is not loaded: {ex.Message}.",
                    manifest.Id,
                    path: path,
                    parameters: new Dictionary<string, JsonElement>(StringComparer.Ordinal)
                    {
                        ["server"] = JsonSerializer.SerializeToElement(name)
                    }));
            }
        }

        return result;
    }

    private static McpServerConfig? Map(JsonObject server)
    {
        if (server["enabled"] is { } enabled && !Bool("enabled", enabled))
            return null;

        var config = new McpServerConfig();
        string? type = null;
        double? startupTimeoutMs = null;
        List<string>? scopes = null;
        McpOAuthConfig? oauth = null;
        foreach (var (key, value) in server)
        {
            switch (key)
            {
                case "command": config.Command = Text(key, value); break;
                case "args": config.Arguments = TextList(key, value); break;
                case "env": config.EnvironmentVariables = TextMap(key, value); break;
                case "cwd": config.Cwd = Text(key, value); break;
                case "env_vars": config.EnvVars = EnvVars(value); break;
                case "type": type = Text(key, value); break;
                case "url": config.Url = Text(key, value); break;
                case "http_headers" or "headers":
                    foreach (var (header, headerValue) in TextMap(key, value))
                        config.Headers[header] = headerValue;
                    break;
                case "env_http_headers": config.EnvHttpHeaders = TextMap(key, value); break;
                case "bearer_token_env_var": config.BearerTokenEnvVar = Text(key, value); break;
                case "startup_timeout_sec": config.StartupTimeoutSec = Number(key, value); break;
                case "startup_timeout_ms": startupTimeoutMs = Number(key, value); break;
                case "tool_timeout_sec": config.ToolTimeoutSec = Number(key, value); break;
                case "default_tools_approval_mode": config.ToolApprovalMode = ApprovalMode(key, value); break;
                case "tools": config.Tools = Tools(value); break;
                case "enabled_tools": config.EnabledTools = TextList(key, value); break;
                case "disabled_tools": config.DisabledTools = TextList(key, value); break;
                case "oauth": oauth = OAuth(value); break;
                case "scopes": scopes = TextList(key, value); break;
                case "enabled": break;
                default:
                    if (!IgnoredFields.Contains(key))
                        throw Unsupported(key);
                    break;
            }
        }

        config.StartupTimeoutSec ??= startupTimeoutMs / 1000;
        if (scopes != null)
            (oauth ??= new McpOAuthConfig()).Scopes = scopes;
        config.OAuth = oauth;
        config.Transport = type switch
        {
            null when !string.IsNullOrWhiteSpace(config.Command) => "stdio",
            null when !string.IsNullOrWhiteSpace(config.Url) => "http",
            null => throw new InvalidDataException("it declares neither 'command' nor 'url'"),
            "stdio" => "stdio",
            "http" or "streamable_http" or "streamable-http" => "http",
            _ => throw new InvalidDataException($"transport type '{type}' is not supported")
        };
        RequireEndpoint(config);
        return config;
    }

    private static McpServerConfig MapAgentPlugins(JsonObject server)
    {
        var type = server["type"] is { } typeNode ? Text("type", typeNode) : null;
        string[] allowed = type switch
        {
            "stdio" => ["type", "command", "args", "env", "cwd"],
            "streamable-http" => ["type", "url", "headers"],
            "sse" => throw new InvalidDataException("the 'sse' transport is not supported"),
            _ => throw new InvalidDataException("'type' must be 'stdio' or 'streamable-http'")
        };
        if (server.Select(pair => pair.Key).FirstOrDefault(key => !allowed.Contains(key)) is { } extra)
            throw Unsupported(extra);

        var config = new McpServerConfig { Transport = type == "stdio" ? "stdio" : "http" };
        foreach (var (key, value) in server)
        {
            switch (key)
            {
                case "command": config.Command = Text(key, value); break;
                case "args": config.Arguments = TextList(key, value); break;
                case "env": config.EnvironmentVariables = TextMap(key, value); break;
                case "cwd": config.Cwd = Text(key, value); break;
                case "url": config.Url = Text(key, value); break;
                case "headers": config.Headers = TextMap(key, value); break;
            }
        }

        RequireEndpoint(config);
        if (config.Transport == "stdio")
        {
            if (config.Command.StartsWith("./", StringComparison.Ordinal))
            {
                if (config.Command.Split('/', '\\').Contains(".."))
                    throw new InvalidDataException("'command' must stay inside the plugin");
                config.Command = Path.Combine("${PLUGIN_ROOT}", config.Command[2..]);
            }
            config.Cwd ??= ".";
        }
        return config;
    }

    private static void RequireEndpoint(McpServerConfig config)
    {
        if (config.Transport == "stdio" && string.IsNullOrWhiteSpace(config.Command))
            throw new InvalidDataException("a stdio server requires 'command'");
        if (config.Transport == "http" && string.IsNullOrWhiteSpace(config.Url))
            throw new InvalidDataException("an HTTP server requires 'url'");
    }

    private static List<string> EnvVars(JsonNode? value)
    {
        if (value is not JsonArray array)
            throw Invalid("env_vars", "a list");

        var names = new List<string>();
        foreach (var item in array)
        {
            switch (item)
            {
                case JsonValue entry when entry.TryGetValue<string>(out var name):
                    names.Add(name);
                    break;
                case JsonObject entry when entry.Count(pair => pair.Key is not ("name" or "source")) == 0
                                           && entry["name"] is JsonValue nameNode
                                           && nameNode.TryGetValue<string>(out var name):
                    var source = entry["source"] is { } sourceNode ? Text("env_vars.source", sourceNode) : null;
                    if (source is not (null or "local"))
                        throw new InvalidDataException($"env_vars source '{source}' is not supported");
                    names.Add(name);
                    break;
                default:
                    throw Invalid("env_vars", "a list of names or { name, source } objects");
            }
        }

        return names;
    }

    private static Dictionary<string, McpToolConfig> Tools(JsonNode? value)
    {
        if (value is not JsonObject tools)
            throw Invalid("tools", "an object keyed by tool name");

        var result = new Dictionary<string, McpToolConfig>(StringComparer.Ordinal);
        foreach (var (tool, node) in tools)
        {
            if (node is not JsonObject settings)
                throw Invalid($"tools.{tool}", "an object");

            var config = new McpToolConfig();
            foreach (var (key, setting) in settings)
            {
                if (key == "approval_mode")
                    config.ApprovalMode = ApprovalMode($"tools.{tool}.approval_mode", setting);
                else if (key != "output_token_limit")
                    throw Unsupported($"tools.{tool}.{key}");
            }

            result[tool] = config;
        }

        return result;
    }

    private static McpOAuthConfig OAuth(JsonNode? value)
    {
        if (value is not JsonObject oauth)
            throw Invalid("oauth", "an object");

        var config = new McpOAuthConfig();
        foreach (var (key, setting) in oauth)
        {
            switch (key)
            {
                case "client_id" or "clientId": config.ClientId = Text($"oauth.{key}", setting); break;
                case "client_secret" or "clientSecret": config.ClientSecret = Text($"oauth.{key}", setting); break;
                case "callback_url" or "callbackUrl": config.CallbackUrl = Text($"oauth.{key}", setting); break;
                case "callback_port" or "callbackPort":
                    config.CallbackPort = setting is JsonValue port && port.TryGetValue<int>(out var number)
                        ? number
                        : throw Invalid($"oauth.{key}", "an integer");
                    break;
                default: throw Unsupported($"oauth.{key}");
            }
        }

        return config;
    }

    private static McpToolApprovalMode ApprovalMode(string field, JsonNode? value) =>
        Text(field, value) switch
        {
            "auto" => McpToolApprovalMode.Auto,
            "writes" => McpToolApprovalMode.Writes,
            "approve" => McpToolApprovalMode.Approve,
            "prompt" => McpToolApprovalMode.Prompt,
            var mode => throw new InvalidDataException($"'{field}' value '{mode}' is not an approval mode")
        };

    private static string Text(string field, JsonNode? value) =>
        value is JsonValue node && node.TryGetValue<string>(out var text) ? text : throw Invalid(field, "a string");

    private static bool Bool(string field, JsonNode? value) =>
        value is JsonValue node && node.TryGetValue<bool>(out var flag) ? flag : throw Invalid(field, "a boolean");

    private static double Number(string field, JsonNode? value) =>
        value is JsonValue node && node.TryGetValue<double>(out var number) ? number : throw Invalid(field, "a number");

    private static List<string> TextList(string field, JsonNode? value) =>
        value is JsonArray array
            ? array.Select(item => Text(field, item)).ToList()
            : throw Invalid(field, "a list of strings");

    private static Dictionary<string, string> TextMap(string field, JsonNode? value) =>
        value is JsonObject map
            ? map.ToDictionary(pair => pair.Key, pair => Text($"{field}.{pair.Key}", pair.Value), StringComparer.Ordinal)
            : throw Invalid(field, "an object of strings");

    private static InvalidDataException Invalid(string field, string expected) =>
        new($"'{field}' must be {expected}");

    private static InvalidDataException Unsupported(string field) =>
        new($"field '{field}' is not supported");
}
