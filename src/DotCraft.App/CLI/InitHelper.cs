using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using DotCraft.Configuration;
using DotCraft.Text;
using Spectre.Console;

namespace DotCraft.CLI;

/// <summary>
/// 初始化辅助工具类
/// </summary>
public static class InitHelper
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter() }
    };

    /// <summary>
    /// Reads a workspace bootstrap template from embedded resources.
    /// </summary>
    private static string GetTemplateContent(string templateName)
    {
        const string langSuffix = "en";
        var resourceName = $"DotCraft.Resources.Templates.{templateName}_{langSuffix}";

        var assembly = Assembly.GetExecutingAssembly();
        using var stream = assembly.GetManifestResourceStream(resourceName);

        if (stream == null)
        {
            throw new InvalidOperationException($"Template resource not found: {resourceName}");
        }

        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private static JsonObject LoadJsonObject(string path)
    {
        if (!File.Exists(path))
        {
            return [];
        }

        return JsonNode.Parse(File.ReadAllText(path, Encoding.UTF8)) as JsonObject ?? [];
    }

    private static void SaveJsonObject(string path, JsonObject node) =>
        AtomicConfigDocument.WithLock(path, () => AtomicConfigDocument.Write(path, node.ToJsonString(JsonOptions)));

    private static void EnsureDistinctFromUserHome(string craftPath, string globalConfigPath)
    {
        var userCraftPath = Path.GetDirectoryName(Path.GetFullPath(globalConfigPath));
        if (string.IsNullOrEmpty(userCraftPath))
            return;
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        var normalizedCraft = Path.TrimEndingDirectorySeparator(Path.GetFullPath(craftPath));
        var normalizedUserCraft = Path.TrimEndingDirectorySeparator(userCraftPath);
        if (string.Equals(normalizedCraft, normalizedUserCraft, comparison))
            throw new InvalidOperationException("The user home directory cannot be initialized as a workspace.");
    }

    private static void EnsureWorkspaceStructure(string craftPath, List<(string Status, string Path)>? createdItems = null)
    {
        var directories = new[]
        {
            craftPath,
            Path.Combine(craftPath, "memory"),
            Path.Combine(craftPath, "skills"),
            Path.Combine(craftPath, "security")
        };

        foreach (var dir in directories)
        {
            Directory.CreateDirectory(dir);
            createdItems?.Add(("[green]✓[/]", dir.EscapeMarkup()));
        }
    }

    internal static void EnsureGitignore(string craftPath)
    {
        if (!File.Exists(Path.Combine(craftPath, ".gitignore")))
            WriteWorkspaceTemplates(craftPath);
    }

    private static void WriteWorkspaceTemplates(
        string craftPath,
        List<(string Status, string Path)>? createdItems = null)
    {
        var gitignorePath = Path.Combine(craftPath, ".gitignore");
        File.WriteAllText(gitignorePath, GetTemplateContent("gitignore"), Encoding.UTF8);
        createdItems?.Add(("[green]✓[/]", ".gitignore"));
    }

    private static void RemoveCaseInsensitive(JsonObject node, string key)
    {
        var matches = node
            .Select(pair => pair.Key)
            .Where(candidate => string.Equals(candidate, key, StringComparison.OrdinalIgnoreCase))
            .ToArray();
        foreach (var match in matches)
            node.Remove(match);
    }

    private static void RemoveProviderAwareWorkspaceFields(JsonObject node)
    {
        RemoveCaseInsensitive(node, "ProviderId");
        RemoveCaseInsensitive(node, "ProviderPreferences");
    }

    private static JsonObject GetOrCreateObject(JsonObject node, string key)
    {
        if (node[key] is JsonObject existing)
            return existing;

        var created = new JsonObject();
        node[key] = created;
        return created;
    }

    private static JsonObject? GetProviderRegistry(JsonObject globalNode)
    {
        var matched = globalNode.FirstOrDefault(p => string.Equals(p.Key, "Providers", StringComparison.OrdinalIgnoreCase));
        return matched.Value as JsonObject;
    }

    private static bool ProviderExists(JsonObject globalNode, string providerId)
    {
        var providers = GetProviderRegistry(globalNode);
        return providers?.Any(p => string.Equals(p.Key, providerId, StringComparison.OrdinalIgnoreCase)) == true;
    }

    private static string NormalizeProviderId(string providerId)
    {
        var trimmed = providerId.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
            throw new ArgumentException("Provider id is required.");
        return trimmed;
    }

    private static string NormalizeProviderProtocol(string protocol)
    {
        try
        {
            return ModelProviderProtocols.Normalize(protocol);
        }
        catch (ArgumentException)
        {
            throw new ArgumentException(
                $"Unsupported provider protocol '{protocol}'. Expected openai-chat-completions, openai-responses, anthropic-messages, or google-interactions.");
        }
    }

    private static void ValidateProviderEndpoint(string protocol, string? endPoint)
    {
        if (string.IsNullOrWhiteSpace(endPoint))
        {
            return;
        }

        if (!Uri.TryCreate(endPoint.Trim(), UriKind.Absolute, out _))
            throw new ArgumentException("Provider endpoint must be an absolute URI.");
    }

    private static WorkspaceSetupProviderDraft NormalizeProviderDraft(WorkspaceSetupProviderDraft draft)
    {
        var id = NormalizeProviderId(draft.Id);
        var backendId = string.IsNullOrWhiteSpace(draft.BackendId) ? null : draft.BackendId.Trim();
        var protocol = backendId != null ? draft.Protocol.Trim() : NormalizeProviderProtocol(draft.Protocol);
        ValidateProviderEndpoint(protocol, draft.EndPoint);
        if (draft.NetworkTimeoutSeconds is <= 0)
            throw new ArgumentException("Provider network timeout must be greater than zero.");

        return draft with
        {
            Id = id,
            BackendId = backendId,
            Protocol = protocol,
            DisplayName = string.IsNullOrWhiteSpace(draft.DisplayName) ? id : draft.DisplayName.Trim(),
            ApiKey = draft.ApiKey.Trim(),
            EndPoint = draft.EndPoint.Trim()
        };
    }

    private static void SaveProviderDraft(JsonObject globalNode, WorkspaceSetupProviderDraft draft)
    {
        var providers = GetOrCreateObject(globalNode, "Providers");
        if (draft.BackendId != null)
        {
            providers[draft.Id] = BackendProviderNode(draft);
            return;
        }

        var providerNode = new JsonObject
        {
            ["DisplayName"] = draft.DisplayName,
            ["Protocol"] = draft.Protocol,
            ["ApiKey"] = draft.ApiKey
        };
        if (!string.IsNullOrWhiteSpace(draft.EndPoint))
            providerNode["EndPoint"] = draft.EndPoint;
        if (draft.NetworkTimeoutSeconds is int timeout)
            providerNode["NetworkTimeoutSeconds"] = timeout;
        if (!string.IsNullOrWhiteSpace(draft.AuthMethod) &&
            !string.Equals(draft.AuthMethod, "apiKey", StringComparison.OrdinalIgnoreCase))
        {
            providerNode["AuthMethod"] = draft.AuthMethod;
            // ChatGPT OAuth uses Responses API on the chatgpt.com backend.
            providerNode["Protocol"] = "openai-responses";
        }

        providers[draft.Id] = providerNode;
    }

    private static JsonObject BackendProviderNode(WorkspaceSetupProviderDraft draft)
    {
        var node = new JsonObject
        {
            ["DisplayName"] = draft.DisplayName,
            ["BackendId"] = draft.BackendId
        };
        if (!string.IsNullOrWhiteSpace(draft.Protocol))
            node["Protocol"] = draft.Protocol;
        if (!string.IsNullOrWhiteSpace(draft.AuthMethod))
            node["AuthMethod"] = draft.AuthMethod;
        if (!string.IsNullOrWhiteSpace(draft.ApiKey))
            node["ApiKey"] = draft.ApiKey;
        if (!string.IsNullOrWhiteSpace(draft.EndPoint))
            node["EndPoint"] = draft.EndPoint;
        if (draft.NetworkTimeoutSeconds is int timeout)
            node["NetworkTimeoutSeconds"] = timeout;
        return node;
    }

    private static void ApplyProviderAwareWorkspaceSelection(
        JsonObject workspaceNode,
        string providerId,
        ModelPreference preference,
        bool inheritPersonalDefault)
    {
        RemoveProviderAwareWorkspaceFields(workspaceNode);

        if (inheritPersonalDefault)
            return;

        var trimmedProviderId = providerId.Trim();
        workspaceNode["ProviderId"] = trimmedProviderId;
        GetOrCreateObject(workspaceNode, "ProviderPreferences")[trimmedProviderId] =
            JsonSerializer.SerializeToNode(preference, JsonOptions);
    }

    private static int RunProviderAwareSetup(
        string craftPath,
        WorkspaceSetupRequest request,
        string globalConfigPath)
    {
        var globalNode = LoadJsonObject(globalConfigPath);
        var workspaceConfigPath = Path.Combine(craftPath, "config.json");
        var workspaceNode = LoadJsonObject(workspaceConfigPath);

        if (request.ProviderMode == WorkspaceSetupProviderMode.Skip)
        {
            RemoveProviderAwareWorkspaceFields(workspaceNode);
            SaveJsonObject(workspaceConfigPath, workspaceNode);
            WriteWorkspaceTemplates(craftPath);
            return 0;
        }

        string providerId;
        var setAsUserDefault = request.SetAsUserDefault;
        if (request.ProviderMode == WorkspaceSetupProviderMode.Create)
        {
            var provider = request.Provider ?? throw new ArgumentException("Provider draft is required.");
            var normalizedProvider = NormalizeProviderDraft(provider);
            SaveProviderDraft(globalNode, normalizedProvider);
            providerId = normalizedProvider.Id;
        }
        else if (request.ProviderMode == WorkspaceSetupProviderMode.Existing)
        {
            providerId = NormalizeProviderId(request.ProviderId);
            if (!ProviderExists(globalNode, providerId))
                throw new ArgumentException($"Provider '{providerId}' is not configured.");
        }
        else
        {
            throw new ArgumentException($"Unsupported provider setup mode '{request.ProviderMode}'.");
        }

        var preference = request.Preference == null
            ? ModelPreferenceRules.CreateManual(request.Model)
            : ModelPreferenceRules.Clone(request.Preference);
        if (string.IsNullOrWhiteSpace(preference.Model))
            throw new ArgumentException("Missing model preference.");
        preference.Model = preference.Model.Trim();

        if (setAsUserDefault)
        {
            globalNode["ProviderId"] = providerId;
            GetOrCreateObject(globalNode, "ProviderPreferences")[providerId] =
                JsonSerializer.SerializeToNode(preference, JsonOptions);
        }

        SaveJsonObject(globalConfigPath, globalNode);
        ApplyProviderAwareWorkspaceSelection(
            workspaceNode,
            providerId,
            preference,
            inheritPersonalDefault: setAsUserDefault);
        SaveJsonObject(workspaceConfigPath, workspaceNode);
        WriteWorkspaceTemplates(craftPath);
        return 0;
    }

    /// <summary>
    /// 询问用户是否确认，使用 Spectre.Console 选项。
    /// </summary>
    public static bool AskYesNo(string title)
    {
        var yesOption = FallbackText.InitAskYes;
        var noOption = FallbackText.InitAskNo;

        var choice = AnsiConsole.Prompt(
            new SelectionPrompt<string>()
                .Title(title)
                .AddChoices(yesOption, noOption));

        return choice == yesOption;
    }

    /// <summary>
    /// 初始化工作区
    /// </summary>
    public static int InitializeWorkspace(string craftPath)
    {
        AnsiConsole.MarkupLine($"[blue]🚀 {FallbackText.InitInitializing}[/]");

        var createdItems = new List<(string Status, string Path)>();

        try
        {
            var globalConfigPath = GetGlobalConfigPath();
            EnsureDistinctFromUserHome(craftPath, globalConfigPath);
            EnsureWorkspaceStructure(craftPath, createdItems);

            var workspaceNode = new JsonObject();

            if (File.Exists(globalConfigPath))
            {
                var globalNode = LoadJsonObject(globalConfigPath);
                foreach (var prop in globalNode.ToList())
                {
                    workspaceNode.Remove(prop.Key);
                }
            }

            var configPath = Path.Combine(craftPath, "config.json");
            SaveJsonObject(configPath, workspaceNode);
            createdItems.Add(("[green]✓[/]", configPath.EscapeMarkup()));

            WriteWorkspaceTemplates(craftPath, createdItems);

            var table = new Table()
                .Border(TableBorder.Rounded)
                .BorderColor(Color.Grey)
                .AddColumn(new TableColumn(FallbackText.InitStatus).Centered())
                .AddColumn(new TableColumn(FallbackText.InitPath).LeftAligned());

            foreach (var item in createdItems)
            {
                table.AddRow(item.Status, item.Path);
            }

            AnsiConsole.Write(table);
            return 0;
        }
        catch (Exception ex)
        {
            AnsiConsole.WriteLine();
            AnsiConsole.MarkupLine($"[red]✗ {FallbackText.InitFailedShort}: {ex.Message.EscapeMarkup()}[/]");
            return 1;
        }
    }

    public static int RunSetup(string craftPath, WorkspaceSetupRequest request)
    {
        return RunSetup(craftPath, request, GetGlobalConfigPath());
    }

    internal static int RunSetup(string craftPath, WorkspaceSetupRequest request, string globalConfigPath)
    {
        EnsureDistinctFromUserHome(craftPath, globalConfigPath);
        EnsureWorkspaceStructure(craftPath);

        if (request.SaveToUserConfig && request.PreferExistingUserConfig)
            throw new InvalidOperationException("SaveToUserConfig and PreferExistingUserConfig cannot both be enabled.");

        return RunProviderAwareSetup(craftPath, request, globalConfigPath);
    }

    /// <summary>
    /// 获取全局配置文件路径
    /// </summary>
    public static string GetGlobalConfigPath()
    {
        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".craft", "config.json");
    }

    /// <summary>
    /// 创建全局配置文件
    /// </summary>
    public static void CreateGlobalConfig(string configPath, string apiKey)
    {
        var configNode = new JsonObject();
        var providers = GetOrCreateObject(configNode, "Providers");
        providers["openai"] = new JsonObject
        {
            ["DisplayName"] = "OpenAI",
            ["Protocol"] = ModelProviderProtocols.OpenAI,
            ["ApiKey"] = apiKey
        };
        configNode["ProviderId"] = "openai";
        configNode["ProviderPreferences"] = new JsonObject
        {
            ["openai"] = JsonSerializer.SerializeToNode(
                ModelPreferenceRules.CreateManual("gpt-4o-mini"),
                JsonOptions)
        };
        SaveJsonObject(configPath, configNode);
    }
}
