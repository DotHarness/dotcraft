using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;

namespace DotCraft.CodeMode;

public sealed record CodeModeNestedTool(string JsName, ToolRegistration Registration, bool Listed, string Declaration);

public sealed record CodeModeToolSearchMatch(
    string Name,
    string? Namespace,
    string? NamespaceDescription,
    string Description);

internal sealed record CodeModeCatalogSnapshot(string Id, string ToolsJson, string AliasesJson);

public sealed class CodeModeSurface
{
    public static readonly ToolName CodeModeToolName = new(null, "CodeMode");
    public const string NestedSearchToolName = "SearchTools";
    public const int DefaultNestedSearchResults = 8;
    public const int MaxNestedSearchResults = 20;

    public const string NestedSearchToolDeclaration = """
        Search deferred tools available in CodeMode by keyword, namespace prefix, "+term" required terms, or "select:<name>". Returns callable names, namespace descriptions when present, and full TypeScript declarations.
        declare const tools: {
          SearchTools(args: {
            // Maximum number of matching tools to return (default: 8, max: 20).
            max_results?: number;
            // Keywords, namespace prefix, "+term" required terms, or "select:<name>".
            query: string;
          }): Promise<{
            tools: {
              description: string;
              name: string;
              namespace?: string;
              namespaceDescription?: string;
            }[];
          }>;
        };
        """;

    private readonly Dictionary<string, CodeModeNestedTool> _byJsName;
    private CodeModeCatalogSnapshot? _catalog;
    private DeferredToolActivationIndex? _unlistedSearchIndex;

    private CodeModeSurface(
        IReadOnlyList<CodeModeNestedTool> tools,
        IReadOnlyDictionary<string, string> aliases,
        IReadOnlyDictionary<string, string> namespaceDescriptions)
    {
        Tools = tools;
        Aliases = aliases;
        NamespaceDescriptions = namespaceDescriptions;
        _byJsName = tools.ToDictionary(static tool => tool.JsName, StringComparer.Ordinal);
        HasUnlistedTools = tools.Any(static tool => !tool.Listed);
        HasNestedSearchTool = HasUnlistedTools && !_byJsName.ContainsKey(NestedSearchToolName);
    }

    public IReadOnlyList<CodeModeNestedTool> Tools { get; }

    public IReadOnlyDictionary<string, string> Aliases { get; }

    public IReadOnlyDictionary<string, string> NamespaceDescriptions { get; }

    public bool HasUnlistedTools { get; }

    public bool HasNestedSearchTool { get; }

    public IReadOnlyList<CodeModeToolSearchMatch> SearchUnlisted(string query, int maxResults = DefaultNestedSearchResults)
    {
        if (!HasUnlistedTools || string.IsNullOrWhiteSpace(query))
            return [];

        var limit = Math.Clamp(maxResults, 1, MaxNestedSearchResults);
        var index = _unlistedSearchIndex ??= BuildUnlistedSearchIndex();
        var matches = index.Search(query, limit);
        var results = new List<CodeModeToolSearchMatch>(matches.Count);
        foreach (var match in matches)
        {
            if (!_byJsName.TryGetValue(match.Name, out var nested))
                continue;

            var ns = nested.Registration.Definition.Name.Namespace;
            string? nsDesc = null;
            if (!string.IsNullOrWhiteSpace(ns)
                && NamespaceDescriptions.TryGetValue(ns, out var resolved)
                && !ToolNamespaceDescriptionResolver.IsDefaultDescription(ns, resolved))
            {
                nsDesc = resolved.Trim();
            }

            results.Add(new CodeModeToolSearchMatch(nested.JsName, ns, nsDesc, nested.Declaration));
        }

        return results;
    }

    internal CodeModeCatalogSnapshot GetCatalogSnapshot() => _catalog ??= BuildCatalogSnapshot();

    private DeferredToolActivationIndex BuildUnlistedSearchIndex()
    {
        var entries = Tools
            .Where(static tool => !tool.Listed)
            .Select(tool =>
            {
                var def = tool.Registration.Definition;
                var ns = def.Name.Namespace;
                var nsDesc = ns is not null && NamespaceDescriptions.TryGetValue(ns, out var resolved)
                    ? resolved
                    : def.NamespaceDescription;
                return new DeferredToolEntry(
                    new SearchableNestedTool(tool.JsName, def, nsDesc),
                    def.Provenance.SourceId,
                    ns,
                    nsDesc);
            });
        return DeferredToolActivationIndex.CreateSearchIndex(entries);
    }

    private CodeModeCatalogSnapshot BuildCatalogSnapshot()
    {
        var tools = new JsonArray();
        foreach (var tool in Tools)
        {
            tools.Add(new JsonObject
            {
                ["name"] = tool.JsName,
                ["description"] = tool.Declaration
            });
        }
        if (HasNestedSearchTool)
        {
            tools.Add(new JsonObject
            {
                ["name"] = NestedSearchToolName,
                ["description"] = NestedSearchToolDeclaration.ReplaceLineEndings("\n")
            });
        }
        var aliases = new JsonObject();
        foreach (var (alias, target) in Aliases)
            aliases[alias] = target;
        var toolsJson = tools.ToJsonString();
        var aliasesJson = aliases.ToJsonString();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Encoding.UTF8.GetBytes(toolsJson));
        hash.AppendData("\0"u8);
        hash.AppendData(Encoding.UTF8.GetBytes(aliasesJson));
        var id = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
        return new CodeModeCatalogSnapshot(id, toolsJson, aliasesJson);
    }

    public bool TryResolve(string name, out CodeModeNestedTool tool)
    {
        if (Aliases.TryGetValue(name, out var target))
            name = target;
        return _byJsName.TryGetValue(name, out tool!);
    }

    public static CodeModeSurface Build(
        EffectiveToolSnapshot snapshot,
        IReadOnlySet<string> excludedNamespaces,
        ILogger? logger = null)
    {
        var direct = snapshot.ModelVisibleDefinitions.Select(definition => (definition, listed: true));
        var deferred = snapshot.DeferredDefinitions.Values.SelectMany(static group => group)
            .Select(definition => (definition, listed: false));
        var candidates = direct.Concat(deferred)
            .Select(entry => (registration: snapshot.Registrations[entry.definition.Name], entry.listed))
            .Where(entry => entry.registration.Exposure is ToolExposure.Direct or ToolExposure.Deferred
                            && entry.registration.Definition.Name != CodeModeToolName
                            && !EffectiveToolSnapshot.IsDeferredToolSearch(entry.registration)
                            && !(entry.registration.Definition.Name.Namespace is { } ns
                                 && excludedNamespaces.Contains(ns))
                            && entry.registration.InvocationAudiences.HasFlag(ToolInvocationAudience.Model))
            .OrderBy(entry => entry.registration.Definition.Name.Namespace, StringComparer.Ordinal)
            .ThenBy(entry => entry.registration.Definition.Name.Name, StringComparer.Ordinal);

        var tools = new List<CodeModeNestedTool>();
        var taken = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (registration, listed) in candidates)
        {
            var jsName = ToJsName(registration.Definition.Name);
            if (!taken.Add(jsName))
            {
                logger?.LogWarning(
                    "Code mode omitted tool {ToolName} because its JavaScript name {JsName} is already taken.",
                    registration.Definition.Name,
                    jsName);
                continue;
            }
            tools.Add(new CodeModeNestedTool(
                jsName,
                registration,
                listed,
                CodeModeDeclarations.Declaration(jsName, registration.Definition)));
        }

        var aliases = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var tool in tools)
        {
            if (snapshot.ProviderFlatNames.TryGetValue(tool.Registration.Definition.Name, out var flatName)
                && !taken.Contains(flatName))
            {
                aliases.TryAdd(flatName, tool.JsName);
            }
        }

        return new CodeModeSurface(tools, aliases, snapshot.NamespaceDescriptions);
    }

    public static string ToJsName(ToolName name)
    {
        var raw = name.Namespace is null ? name.Name : $"{name.Namespace}__{name.Name}";
        var builder = new StringBuilder(raw.Length);
        foreach (var character in raw)
        {
            builder.Append(character is >= 'a' and <= 'z' or >= 'A' and <= 'Z' or >= '0' and <= '9' or '_' or '$'
                ? character
                : '_');
        }
        return builder.ToString();
    }

    private sealed class SearchableNestedTool(
        string jsName,
        ToolDefinition definition,
        string? namespaceDescription) : AIFunction, ICanonicalToolIdentityMetadata
    {
        public override string Name => jsName;
        public ToolName CanonicalToolName => definition.Name;
        public string ProviderFlatName => jsName;
        public string? ToolNamespaceDescription => namespaceDescription;
        public override string Description => definition.Description;
        public override JsonElement JsonSchema => definition.InputSchema;
        public override JsonElement? ReturnJsonSchema => definition.OutputSchema;
        public override MethodInfo? UnderlyingMethod => null;
        public override JsonSerializerOptions JsonSerializerOptions => JsonSerializerOptions.Default;

        protected override ValueTask<object?> InvokeCoreAsync(
            AIFunctionArguments arguments,
            CancellationToken cancellationToken) =>
            ValueTask.FromException<object?>(new InvalidOperationException(
                "CodeMode search index entries are metadata-only."));
    }
}
