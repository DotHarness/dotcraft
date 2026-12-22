using System.Text;
using System.Text.RegularExpressions;
using DotCraft.Plugins;
using DotCraft.Workspaces;

namespace DotCraft.Skills;

/// <summary>
/// Loader for agent skills from Skills/ directory.
/// Skills are markdown files (SKILL.md) that teach the agent specific capabilities.
/// </summary>
public sealed partial class SkillsLoader
{
    private const int MaxIconBytes = 512 * 1024;

    private static readonly SettledFileCache<Dictionary<string, string>?> MetadataCache = new(ReadSkillMetadata);
    private static readonly SettledFileCache<Dictionary<string, string>> InterfaceManifestCache =
        new(path => ParseOpenAiInterfaceManifest(File.ReadAllText(path, Encoding.UTF8)));
    private static readonly SettledFileCache<string?> IconDataUrlCache = new(ReadIconDataUrl);

    private HashSet<string> _disabledSkills = new(StringComparer.OrdinalIgnoreCase);

    private IReadOnlyList<PluginSkillSource> _pluginSkillSources = [];

    private HashSet<string> _disabledPluginSkillNames = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Creates a loader from the runtime path context.</summary>
    public SkillsLoader(DotCraftPaths paths, bool includeSharedSkills = false)
        : this(
            paths.Data.RootPath,
            paths.UserData.ResolveOrNull("skills"),
            includeSharedSkills ? FindWorkspaceSharedSkillsPaths(paths.WorkspacePath) : null,
            includeSharedSkills ? DefaultSharedSkillsPath : null)
    {
    }

    /// <summary>Creates a loader from already resolved skill roots.</summary>
    public SkillsLoader(
        string workspaceRoot,
        string? userSkillsPath = null,
        IReadOnlyList<string>? workspaceSharedSkillsPaths = null,
        string? sharedSkillsPath = null)
    {
        WorkspaceSkillsPath = Path.Combine(workspaceRoot, "skills");
        UserSkillsPath = userSkillsPath;
        WorkspaceSharedSkillsPaths = workspaceSharedSkillsPaths ?? [];
        SharedSkillsPath = sharedSkillsPath;
    }

    /// <summary>
    /// Gets the workspace skills path.
    /// </summary>
    public string WorkspaceSkillsPath { get; }

    /// <summary>
    /// Gets the user skills path.
    /// </summary>
    public string? UserSkillsPath { get; }

    public IReadOnlyList<string> WorkspaceSharedSkillsPaths { get; }

    public string? SharedSkillsPath { get; }

    public IEnumerable<string> SharedSkillRoots =>
        SharedSkillsPath is null ? WorkspaceSharedSkillsPaths : [.. WorkspaceSharedSkillsPaths, SharedSkillsPath];

    public static string DefaultSharedSkillsPath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".agents",
        "skills");

    public static IReadOnlyList<string> FindWorkspaceSharedSkillsPaths(string workspacePath)
    {
        var directories = new List<string>();
        var foundRepositoryRoot = false;
        for (var directory = new DirectoryInfo(Path.GetFullPath(workspacePath)); directory != null; directory = directory.Parent)
        {
            directories.Add(directory.FullName);
            if (Path.Exists(Path.Combine(directory.FullName, ".git")))
            {
                foundRepositoryRoot = true;
                break;
            }
        }

        if (!foundRepositoryRoot)
            directories.RemoveRange(1, directories.Count - 1);

        var pathComparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        return directories
            .Select(directory => Path.Combine(directory, ".agents", "skills"))
            .Where(root => !string.Equals(root, DefaultSharedSkillsPath, pathComparison))
            .ToArray();
    }

    /// <summary>
    /// Replaces the set of disabled skill names (workspace UI / config). Disabled skills stay on disk but are omitted from agent context.
    /// </summary>
    public void SetDisabledSkills(IEnumerable<string>? names)
    {
        _disabledSkills = new HashSet<string>(names ?? [], StringComparer.OrdinalIgnoreCase);
        MarkChanged();
    }

    public void SetPluginSkillSources(
        IEnumerable<PluginSkillSource>? sources,
        IEnumerable<string>? disabledPluginSkillNames = null)
    {
        _pluginSkillSources = (sources ?? [])
            .Where(source => !string.IsNullOrWhiteSpace(source.PluginId)
                             && !string.IsNullOrWhiteSpace(source.SkillsPath)
                             && !string.IsNullOrWhiteSpace(source.PluginRoot))
            .ToArray();
        _disabledPluginSkillNames = new HashSet<string>(
            disabledPluginSkillNames ?? [],
            StringComparer.OrdinalIgnoreCase);
        MarkChanged();
    }

    /// <summary>
    /// Returns whether a skill is enabled (not listed in disabled set).
    /// </summary>
    public bool IsSkillEnabled(string name) => !_disabledSkills.Contains(name);

    /// <summary>
    /// Returns the directory where a workspace-owned skill with the given name should live.
    /// </summary>
    public string ResolveWorkspaceSkillDir(string name) => Path.Combine(WorkspaceSkillsPath, name);

    /// <summary>
    /// Returns whether the given skill currently resolves to the workspace skill directory.
    /// </summary>
    public bool IsWorkspaceSkill(string name)
    {
        var skillFile = Path.Combine(ResolveWorkspaceSkillDir(name), "SKILL.md");
        return File.Exists(skillFile);
    }

    /// <summary>Reports that skills changed on disk, so catalogs read before this call are stale.</summary>
    public void RefreshDescriptors()
    {
        MetadataCache.Clear();
        InterfaceManifestCache.Clear();
        IconDataUrlCache.Clear();
        MarkChanged();
    }

    /// <summary>
    /// List all discovered skills.
    /// </summary>
    public List<SkillInfo> ListSkills()
    {
        var skills = new List<SkillInfo>();

        // User-owned workspace skills have the highest priority.
        if (Directory.Exists(WorkspaceSkillsPath))
        {
            foreach (var dir in EnumerateSkillDirectories(WorkspaceSkillsPath))
            {
                var skillFile = Path.Combine(dir, "SKILL.md");
                if (!File.Exists(skillFile) || File.Exists(Path.Combine(dir, ".builtin")))
                    continue;

                AddSkillInfo(skills, Path.GetFileName(dir), skillFile, "workspace");
            }
        }

        foreach (var root in WorkspaceSharedSkillsPaths)
            AddSkillsFromRoot(skills, root, "workspace");

        foreach (var source in _pluginSkillSources.OrderBy(s => s.PluginId, StringComparer.OrdinalIgnoreCase))
        {
            if (!Directory.Exists(source.SkillsPath))
                continue;

            foreach (var dir in EnumerateSkillDirectories(source.SkillsPath))
            {
                var skillFile = Path.Combine(dir, "SKILL.md");
                if (!File.Exists(skillFile))
                    continue;

                AddSkillInfo(
                    skills,
                    Path.GetFileName(dir),
                    skillFile,
                    "plugin",
                    source.PluginId,
                    source.PluginKey,
                    source.PluginDisplayName);
            }
        }

        // Deployed built-ins remain lower priority than plugin-contained skills.
        if (Directory.Exists(WorkspaceSkillsPath))
        {
            foreach (var dir in EnumerateSkillDirectories(WorkspaceSkillsPath))
            {
                var skillFile = Path.Combine(dir, "SKILL.md");
                if (!File.Exists(skillFile) || !File.Exists(Path.Combine(dir, ".builtin")))
                    continue;

                var name = Path.GetFileName(dir);
                if (!_availableBuiltInSkills.Contains(name) || _disabledPluginSkillNames.Contains(name))
                    continue;

                AddSkillInfo(skills, name, skillFile, "builtin");
            }
        }

        AddSkillsFromRoot(skills, UserSkillsPath, "user");
        AddSkillsFromRoot(skills, SharedSkillsPath, "user");

        return SortSkills(skills).ToList();
    }

    private void AddSkillsFromRoot(List<SkillInfo> skills, string? root, string source)
    {
        if (root is null || !Directory.Exists(root))
            return;

        foreach (var dir in EnumerateSkillDirectories(root))
        {
            var skillFile = Path.Combine(dir, "SKILL.md");
            if (File.Exists(skillFile))
                AddSkillInfo(skills, Path.GetFileName(dir), skillFile, source);
        }
    }

    private static IEnumerable<string> EnumerateSkillDirectories(string path) =>
        Directory.GetDirectories(path)
            .OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase);

    private static IOrderedEnumerable<SkillInfo> SortSkills(IEnumerable<SkillInfo> skills) =>
        skills.OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase);

    private void AddSkillInfo(
        List<SkillInfo> skills,
        string name,
        string skillFile,
        string source,
        string? pluginId = null,
        string? pluginKey = null,
        string? pluginDisplayName = null)
    {
        if (skills.Any(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase)))
            return;

        var skillInfo = new SkillInfo
        {
            Name = name,
            Path = skillFile,
            Source = source,
            PluginId = pluginId,
            PluginKey = pluginKey,
            PluginDisplayName = pluginDisplayName
        };

        skillInfo.Enabled = !_disabledSkills.Contains(name);

        skills.Add(skillInfo);
    }

    /// <summary>
    /// Load a skill by name.
    /// </summary>
    public string? LoadSkill(string name)
    {
        var skillFile = ResolveSkillFileDirect(name, out _);
        return skillFile == null ? null : File.ReadAllText(skillFile, Encoding.UTF8);
    }

    public LoadedSkill? LoadSkillBody(string name)
    {
        var source = ResolveSkillInfo(name);
        if (source == null)
            return null;

        var content = StripFrontmatter(File.ReadAllText(source.Path, Encoding.UTF8));
        return new LoadedSkill(source.Name, content, source.Path, source.Source, source.PluginId);
    }

    /// <summary>
    /// Reads optional display metadata from <c>agents/openai.yaml</c>.
    /// Missing or invalid interface metadata is treated as absent.
    /// </summary>
    public SkillInterfaceInfo? GetSkillInterface(string name)
    {
        var skillFile = ResolveSkillFileDirect(name, out var pluginRoot);
        if (skillFile == null)
            return null;

        return pluginRoot == null
            ? GetSkillInterfaceFromFile(skillFile)
            : GetPluginSkillInterfaceFromFile(skillFile, pluginRoot);
    }

    /// <summary>
    /// Reads optional display metadata from <c>agents/openai.yaml</c> beside a specific skill file.
    /// Missing or invalid interface metadata is treated as absent.
    /// </summary>
    public static SkillInterfaceInfo? GetSkillInterfaceFromFile(string skillFile) =>
        ReadSkillInterfaceFromFile(skillFile, pluginRoot: null);

    /// <summary>
    /// Reads optional display metadata beside a plugin-contained skill file and permits icons from
    /// the owning plugin's shared <c>assets/</c> directory.
    /// </summary>
    public static SkillInterfaceInfo? GetPluginSkillInterfaceFromFile(string skillFile, string pluginRoot) =>
        ReadSkillInterfaceFromFile(skillFile, pluginRoot);

    internal static string? ReadSkillShortDescriptionFromFile(string skillFile) =>
        TryReadInterfaceManifest(skillFile, out _) is { } values
        && values.TryGetValue("short_description", out var shortDescription)
        && !string.IsNullOrWhiteSpace(shortDescription)
            ? shortDescription
            : null;

    private static Dictionary<string, string>? TryReadInterfaceManifest(string skillFile, out string skillDir)
    {
        skillDir = Path.GetDirectoryName(skillFile) ?? string.Empty;
        if (string.IsNullOrEmpty(skillDir))
            return null;

        var manifestPath = Path.Combine(skillDir, "agents", "openai.yaml");
        if (!File.Exists(manifestPath))
            return null;

        try
        {
            return InterfaceManifestCache.Get(manifestPath);
        }
        catch
        {
            return null;
        }
    }

    private static SkillInterfaceInfo? ReadSkillInterfaceFromFile(string skillFile, string? pluginRoot)
    {
        if (TryReadInterfaceManifest(skillFile, out var skillDir) is not { } values)
            return null;

        if (values.Count == 0)
            return null;

        values.TryGetValue("display_name", out var displayName);
        values.TryGetValue("short_description", out var shortDescription);
        values.TryGetValue("default_prompt", out var defaultPrompt);
        values.TryGetValue("icon_small", out var iconSmall);
        values.TryGetValue("icon_large", out var iconLarge);

        return new SkillInterfaceInfo
        {
            DisplayName = string.IsNullOrWhiteSpace(displayName) ? null : displayName,
            ShortDescription = string.IsNullOrWhiteSpace(shortDescription) ? null : shortDescription,
            DefaultPrompt = string.IsNullOrWhiteSpace(defaultPrompt) ? null : defaultPrompt,
            IconSmallDataUrl = TryReadIconDataUrl(skillDir, iconSmall, pluginRoot),
            IconLargeDataUrl = TryReadIconDataUrl(skillDir, iconLarge, pluginRoot)
        };
    }

    /// <summary>
    /// Load specific skills for inclusion in agent context.
    /// </summary>
    public string LoadSkillsForContext(IEnumerable<string> skillNames)
    {
        var parts = new List<string>();

        foreach (var name in skillNames)
        {
            if (_disabledSkills.Contains(name))
                continue;
            var skill = LoadSkillBody(name);
            if (skill == null)
                continue;

            parts.Add($"### Skill: {name}\n\n{skill.Instructions}");
        }

        return parts.Count > 0 ? string.Join("\n\n---\n\n", parts) : string.Empty;
    }

    /// <summary>
    /// Get skills marked as always=true.
    /// </summary>
    public List<string> GetAlwaysSkills()
    {
        var result = new List<string>();

        foreach (var skill in ListSkills())
        {
            if (!skill.Enabled)
                continue;

            var metadata = GetSkillMetadata(skill.Name);
            if (metadata != null && metadata.GetValueOrDefault("always", "false").ToLowerInvariant() == "true")
            {
                result.Add(skill.Name);
            }
        }

        return result;
    }

    /// <summary>
    /// Get skill metadata from frontmatter (simple YAML parsing).
    /// </summary>
    public Dictionary<string, string>? GetSkillMetadata(string name)
    {
        var skillFile = ResolveSkillFileDirect(name, out _);
        if (skillFile == null)
            return null;

        return GetSkillMetadataFromFile(skillFile);
    }

    /// <summary>
    /// Reads frontmatter metadata from a specific <c>SKILL.md</c> file.
    /// </summary>
    public static Dictionary<string, string>? GetSkillMetadataFromFile(string skillFile) =>
        MetadataCache.Get(skillFile) is { } metadata
            ? new Dictionary<string, string>(metadata, StringComparer.OrdinalIgnoreCase)
            : null;

    private static Dictionary<string, string>? ReadSkillMetadata(string skillFile)
    {
        var content = File.ReadAllText(skillFile, Encoding.UTF8);
        if (content == null || !content.StartsWith("---"))
            return null;

        var match = Regex.Match(content, @"^---\r?\n(.*?)\r?\n---", RegexOptions.Singleline);
        if (!match.Success)
            return null;

        var metadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in match.Groups[1].Value.Split('\n'))
        {
            if (!line.Contains(':'))
                continue;

            var parts = line.Split(':', 2);
            if (parts.Length == 2)
            {
                var key = parts[0].Trim();
                var value = parts[1].Trim().Trim('"', '\'');
                metadata[key] = value;
            }
        }

        return metadata;
    }

    private string? ResolveSkillFileDirect(string name, out string? pluginRoot)
    {
        pluginRoot = null;
        var workspaceSkill = Path.Combine(WorkspaceSkillsPath, name, "SKILL.md");
        if (File.Exists(workspaceSkill) && !File.Exists(Path.Combine(WorkspaceSkillsPath, name, ".builtin")))
            return workspaceSkill;

        foreach (var root in WorkspaceSharedSkillsPaths)
        {
            if (ResolveFromRoot(root, name) is { } sharedSkill)
                return sharedSkill;
        }

        foreach (var source in _pluginSkillSources)
        {
            var pluginSkill = Path.Combine(source.SkillsPath, name, "SKILL.md");
            if (File.Exists(pluginSkill))
            {
                pluginRoot = source.PluginRoot;
                return pluginSkill;
            }
        }

        if (File.Exists(workspaceSkill) && _availableBuiltInSkills.Contains(name) && !_disabledPluginSkillNames.Contains(name))
            return workspaceSkill;

        return ResolveFromRoot(UserSkillsPath, name) ?? ResolveFromRoot(SharedSkillsPath, name);
    }

    private static string? ResolveFromRoot(string? root, string name)
    {
        if (root is null)
            return null;

        var skillFile = Path.Combine(root, name, "SKILL.md");
        return File.Exists(skillFile) ? skillFile : null;
    }

    /// <summary>Finds the Skill directory, a direct child of a configured Skill root, that contains <paramref name="fullPath"/>.</summary>
    public bool TryResolveSkillDirectory(string fullPath, out string skillName, out string skillDirectory)
    {
        foreach (var root in EnumerateSkillRoots())
        {
            var relative = Path.GetRelativePath(root, fullPath);
            var first = relative.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)[0];
            if (Path.IsPathRooted(relative) || first is "." or ".." or "")
                continue;

            skillName = first;
            skillDirectory = Path.Combine(root, first);
            return true;
        }

        skillName = string.Empty;
        skillDirectory = string.Empty;
        return false;
    }

    private IEnumerable<string> EnumerateSkillRoots()
    {
        yield return WorkspaceSkillsPath;
        foreach (var root in WorkspaceSharedSkillsPaths)
            yield return root;
        foreach (var source in _pluginSkillSources)
            yield return source.SkillsPath;
        if (UserSkillsPath is not null)
            yield return UserSkillsPath;
        if (SharedSkillsPath is not null)
            yield return SharedSkillsPath;
    }

    /// <summary>
    /// Resolves a source skill descriptor by name.
    /// </summary>
    public SkillInfo? ResolveSkillInfo(string name) =>
        ListSkills()
            .FirstOrDefault(skill => string.Equals(skill.Name, name, StringComparison.OrdinalIgnoreCase));

    private static Dictionary<string, string> ParseOpenAiInterfaceManifest(string content)
    {
        var metadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var inInterface = false;

        foreach (var rawLine in content.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            if (string.IsNullOrWhiteSpace(rawLine))
                continue;

            var trimmed = rawLine.Trim();
            if (trimmed.StartsWith('#'))
                continue;

            if (!char.IsWhiteSpace(rawLine[0]))
            {
                inInterface = string.Equals(trimmed, "interface:", StringComparison.OrdinalIgnoreCase);
                continue;
            }

            if (!inInterface)
                continue;

            var separator = trimmed.IndexOf(':');
            if (separator <= 0)
                continue;

            var key = trimmed[..separator].Trim();
            var value = trimmed[(separator + 1)..].Trim().Trim('"', '\'');
            metadata[key] = value;
        }

        return metadata;
    }

    private static string? TryReadIconDataUrl(string skillDir, string? relativePath, string? pluginRoot)
    {
        if (string.IsNullOrWhiteSpace(relativePath))
            return null;

        try
        {
            var normalizedRelativePath = relativePath
                .Replace('/', Path.DirectorySeparatorChar)
                .Replace('\\', Path.DirectorySeparatorChar);
            if (Path.IsPathRooted(normalizedRelativePath))
                return null;

            var hasParentTraversal = normalizedRelativePath
                .Split(Path.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries)
                .Any(segment => segment == "..");
            var allowedRoot = hasParentTraversal
                ? pluginRoot == null ? null : Path.Combine(pluginRoot, "assets")
                : Path.Combine(skillDir, "assets");
            if (allowedRoot == null)
                return null;

            var fullPath = Path.GetFullPath(Path.Combine(skillDir, normalizedRelativePath));
            if (!IsPathInsideDirectory(fullPath, allowedRoot))
                return null;
            if (!File.Exists(fullPath))
                return null;

            return IconDataUrlCache.Get(fullPath);
        }
        catch
        {
            return null;
        }
    }

    private static string? ReadIconDataUrl(string fullPath)
    {
        var mimeType = Path.GetExtension(fullPath).ToLowerInvariant() switch
        {
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            _ => null
        };
        if (mimeType == null)
            return null;

        var info = new FileInfo(fullPath);
        if (info.Length <= 0 || info.Length > MaxIconBytes)
            return null;

        var bytes = File.ReadAllBytes(fullPath);
        return $"data:{mimeType};base64,{Convert.ToBase64String(bytes)}";
    }

    private static bool IsPathInsideDirectory(string path, string directory)
    {
        var normalizedPath = Path.GetFullPath(path);
        var normalizedDirectory = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
        var comparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;
        return normalizedPath.Equals(normalizedDirectory, comparison)
            || normalizedPath.StartsWith(normalizedDirectory + Path.DirectorySeparatorChar, comparison);
    }

    private static string? ReadFrontmatterValue(string content, string key)
    {
        if (!content.StartsWith("---"))
            return null;

        var match = Regex.Match(content, @"^---\r?\n(.*?)\r?\n---", RegexOptions.Singleline);
        if (!match.Success)
            return null;

        foreach (var line in match.Groups[1].Value.Split('\n'))
        {
            if (!line.Contains(':'))
                continue;

            var parts = line.Split(':', 2);
            if (parts.Length == 2 && string.Equals(parts[0].Trim(), key, StringComparison.OrdinalIgnoreCase))
                return parts[1].Trim().Trim('"', '\'');
        }

        return null;
    }

    /// <summary>
    /// Human-readable description from frontmatter, or the skill name.
    /// </summary>
    public string GetSkillDescription(string name)
    {
        var metadata = GetSkillMetadata(name);
        return metadata?.GetValueOrDefault("description", name) ?? name;
    }

    /// <summary>
    /// Reads the human-readable description from a specific <c>SKILL.md</c> file, or returns null.
    /// </summary>
    public static string? GetSkillDescriptionFromFile(string skillFile)
    {
        var metadata = GetSkillMetadataFromFile(skillFile);
        return metadata?.GetValueOrDefault("description");
    }

    public static string StripFrontmatter(string content)
    {
        if (!content.StartsWith("---"))
            return content;

        var match = Regex.Match(content, @"^---\r?\n.*?\r?\n---\r?\n", RegexOptions.Singleline);
        return match.Success ? content[match.Length..].Trim() : content;
    }

    public sealed record LoadedSkill(string Name, string Content, string Path, string Source, string? PluginId)
    {
        public string Instructions =>
            $"Base directory for this skill: {System.IO.Path.GetDirectoryName(Path)}\n\n{Content}";
    }

    public sealed class SkillInfo
    {
        public string Name { get; set; } = string.Empty;

        public string Path { get; set; } = string.Empty;

        public string Source { get; set; } = string.Empty;

        public string? PluginId { get; set; }

        public string? PluginKey { get; set; }

        public string? PluginDisplayName { get; set; }

        /// <summary>
        /// When false, the skill is disabled via workspace config and omitted from agent context.
        /// </summary>
        public bool Enabled { get; set; } = true;
    }

    /// <summary>Identifies a plugin-contained skill directory and its owning plugin root.</summary>
    /// <param name="PluginId">Canonical plugin id.</param>
    /// <param name="PluginKey">Installed plugin key, <c>plugin@marketplace</c> for marketplace plugins.</param>
    /// <param name="PluginDisplayName">User-facing plugin name.</param>
    /// <param name="SkillsPath">Validated plugin skill directory.</param>
    /// <param name="PluginRoot">Validated owning plugin root.</param>
    public sealed record PluginSkillSource(
        string PluginId,
        string PluginKey,
        string PluginDisplayName,
        string SkillsPath,
        string PluginRoot);

    public sealed class SkillInterfaceInfo
    {
        public string? DisplayName { get; set; }

        public string? ShortDescription { get; set; }

        public string? IconSmallDataUrl { get; set; }

        public string? IconLargeDataUrl { get; set; }

        public string? DefaultPrompt { get; set; }
    }

}
