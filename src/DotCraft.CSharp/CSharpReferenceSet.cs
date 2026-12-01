using System.Globalization;
using System.IO.Compression;
using System.Reflection;
using System.Reflection.Metadata;
using System.Xml.Linq;
using DotCraft.Plugins;
using DotCraft.Runtime;
using Microsoft.CodeAnalysis;

namespace DotCraft.CSharp;

internal sealed class CSharpReferenceSet
{
    private const string EmbeddedReferencePackResourceName = "DotCraft.AuthoringReferencePack.zip";
    private const string CoreAssemblyName = "DotCraft.Core";
    private const string AgentsAssemblyName = "DotCraft.Agents";

    private readonly IReadOnlySet<string> _hostSharedAssemblies;

    private CSharpReferenceSet(
        IReadOnlyList<MetadataReference> references,
        IReadOnlySet<string> hostSharedAssemblies)
    {
        References = references;
        _hostSharedAssemblies = hostSharedAssemblies;
    }

    public IReadOnlyList<MetadataReference> References { get; }

    /// <summary>Loads the reference pack shipped beside or embedded inside the running Host.</summary>
    public static CSharpReferenceSet LoadCurrentHost(IReadOnlySet<string> hostSharedAssemblies)
    {
        var hostApiAssemblyPath = typeof(IDotCraftPlugin).Assembly.Location;
        if (!string.IsNullOrWhiteSpace(hostApiAssemblyPath))
            return Load(hostApiAssemblyPath, hostSharedAssemblies);

        using var archive = Assembly.GetEntryAssembly()?.GetManifestResourceStream(EmbeddedReferencePackResourceName)
            ?? throw new FileNotFoundException("The DotCraft authoring reference pack is missing.");
        return LoadFromArchive(archive, hostSharedAssemblies);
    }

    internal static CSharpReferenceSet Load(string hostApiAssemblyPath, IReadOnlySet<string> hostSharedAssemblies)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(hostApiAssemblyPath);

        var hostRoot = Path.GetDirectoryName(Path.GetFullPath(hostApiAssemblyPath))
            ?? throw new InvalidOperationException("The Host assembly has no containing directory.");
        var referencesRoot = Path.Combine(hostRoot, "refs");
        if (!Directory.Exists(referencesRoot))
            throw new DirectoryNotFoundException("The DotCraft authoring reference pack is missing.");

        RequireFile(hostRoot, CoreAssemblyName, ".dll");
        RequireFile(hostRoot, AgentsAssemblyName, ".dll");
        RequireFile(hostRoot, CoreAssemblyName, ".xml");
        RequireFile(hostRoot, AgentsAssemblyName, ".xml");

        var references = Directory.EnumerateFiles(referencesRoot, "*.dll", SearchOption.TopDirectoryOnly)
            .Where(static path => IsBclReference(Path.GetFileNameWithoutExtension(path)))
            .Concat(Directory.EnumerateFiles(hostRoot, "*.dll", SearchOption.TopDirectoryOnly)
                .Where(IsHostContractReference))
            .Concat(hostSharedAssemblies.Select(ResolveHostSharedAssembly))
            .OrderBy(static path => Path.GetFileNameWithoutExtension(path), StringComparer.Ordinal)
            .Select(CreateReference)
            .ToArray();

        return new CSharpReferenceSet(Array.AsReadOnly(references), hostSharedAssemblies);
    }

    internal static CSharpReferenceSet LoadFromArchive(
        Stream archiveStream,
        IReadOnlySet<string> hostSharedAssemblies)
    {
        ArgumentNullException.ThrowIfNull(archiveStream);

        using var archive = new ZipArchive(archiveStream, ZipArchiveMode.Read, leaveOpen: true);
        var documentationByAssembly = new Dictionary<string, DocumentationProvider>(StringComparer.OrdinalIgnoreCase);
        var referencesByAssembly = new Dictionary<string, MetadataReference>(StringComparer.OrdinalIgnoreCase);
        var hasBclReferences = false;

        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name))
                continue;

            var normalized = entry.FullName.Replace('\\', '/');
            if (normalized.StartsWith("refs/", StringComparison.OrdinalIgnoreCase)
                && normalized.EndsWith(".dll", StringComparison.OrdinalIgnoreCase))
            {
                var assemblyName = Path.GetFileNameWithoutExtension(entry.Name);
                if (!IsBclReference(assemblyName))
                    continue;

                hasBclReferences = true;
                referencesByAssembly[assemblyName] = CreateReferenceFromZipEntry(entry);
            }
            else if (!normalized.Contains('/')
                     && normalized.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
            {
                var assemblyName = Path.GetFileNameWithoutExtension(entry.Name);
                using var entryStream = entry.Open();
                documentationByAssembly[assemblyName] = XmlDocumentationProvider.FromStream(assemblyName, entryStream);
            }
        }

        if (!hasBclReferences)
            throw new DirectoryNotFoundException("The DotCraft authoring reference pack is missing.");

        RequireDocumentation(documentationByAssembly, CoreAssemblyName);
        RequireDocumentation(documentationByAssembly, AgentsAssemblyName);

        AddRequiredHostAssembly(referencesByAssembly, documentationByAssembly, CoreAssemblyName);
        AddRequiredHostAssembly(referencesByAssembly, documentationByAssembly, AgentsAssemblyName);

        foreach (var sharedName in PluginHostAssemblies.SharedPackageAssemblies)
        {
            if (PluginHostAssemblies.TryResolveShared(sharedName) is { } sharedAssembly)
                AddResolvedHostAssembly(referencesByAssembly, documentationByAssembly, sharedName, sharedAssembly);
        }

        foreach (var declaredName in hostSharedAssemblies)
            AddRequiredHostAssembly(referencesByAssembly, documentationByAssembly, declaredName);

        var ordered = referencesByAssembly
            .OrderBy(static pair => pair.Key, StringComparer.Ordinal)
            .Select(static pair => pair.Value)
            .ToArray();

        return new CSharpReferenceSet(Array.AsReadOnly(ordered), hostSharedAssemblies);
    }

    internal bool IsPluginApiAssembly(string assemblyName) =>
        IsHostPluginApiAssembly(assemblyName) || _hostSharedAssemblies.Contains(assemblyName);

    private static void AddRequiredHostAssembly(
        Dictionary<string, MetadataReference> references,
        Dictionary<string, DocumentationProvider> documentationByAssembly,
        string assemblyName)
    {
        var assembly = PluginHostAssemblies.TryResolveShared(assemblyName)
            ?? throw new FileNotFoundException(
                $"The DotCraft authoring reference pack is missing {assemblyName}.dll.");
        AddResolvedHostAssembly(references, documentationByAssembly, assemblyName, assembly);
    }

    private static void AddResolvedHostAssembly(
        Dictionary<string, MetadataReference> references,
        Dictionary<string, DocumentationProvider> documentationByAssembly,
        string assemblyName,
        Assembly assembly)
    {
        documentationByAssembly.TryGetValue(assemblyName, out var documentation);
        references[assemblyName] = CreateReferenceFromAssembly(assembly, documentation);
    }

    private static MetadataReference CreateReferenceFromZipEntry(ZipArchiveEntry entry)
    {
        using var entryStream = entry.Open();
        using var buffer = new MemoryStream();
        entryStream.CopyTo(buffer);
        return MetadataReference.CreateFromImage(buffer.ToArray(), filePath: entry.Name);
    }

    private static unsafe MetadataReference CreateReferenceFromAssembly(
        Assembly assembly,
        DocumentationProvider? documentation)
    {
        if (!assembly.TryGetRawMetadata(out var blob, out var length))
            throw new InvalidOperationException(
                $"Assembly '{assembly.GetName().Name}' does not expose raw metadata.");

        // Raw metadata pointers for default-context assemblies stay valid for the process lifetime.
        var metadata = AssemblyMetadata.Create(ModuleMetadata.CreateFromMetadata((nint)blob, length));
        return metadata.GetReference(
            documentation: documentation,
            display: assembly.GetName().Name + ".dll");
    }

    private static bool IsHostContractReference(string path) =>
        IsHostPluginApiAssembly(Path.GetFileNameWithoutExtension(path));

    private static string ResolveHostSharedAssembly(string assemblyName)
    {
        var location = PluginHostAssemblies.TryResolveShared(assemblyName)?.Location;
        if (string.IsNullOrEmpty(location))
            throw new FileNotFoundException(
                $"The DotCraft authoring reference pack is missing {assemblyName}.dll.");
        return location;
    }

    private static bool IsHostPluginApiAssembly(string assemblyName) =>
        string.Equals(assemblyName, CoreAssemblyName, StringComparison.OrdinalIgnoreCase)
        || string.Equals(assemblyName, AgentsAssemblyName, StringComparison.OrdinalIgnoreCase)
        || PluginHostAssemblies.SharedPackageAssemblies.Contains(assemblyName);

    private static bool IsBclReference(string name) =>
        name.StartsWith("System", StringComparison.OrdinalIgnoreCase)
        || name.StartsWith("Microsoft.Win32", StringComparison.OrdinalIgnoreCase)
        || string.Equals(name, "Microsoft.CSharp", StringComparison.OrdinalIgnoreCase)
        || name.StartsWith("Microsoft.VisualBasic", StringComparison.OrdinalIgnoreCase)
        || string.Equals(name, "netstandard", StringComparison.OrdinalIgnoreCase)
        || string.Equals(name, "mscorlib", StringComparison.OrdinalIgnoreCase);

    private static MetadataReference CreateReference(string assemblyPath)
    {
        var documentationPath = Path.ChangeExtension(assemblyPath, ".xml");
        var documentation = File.Exists(documentationPath)
            ? XmlDocumentationProvider.FromFile(documentationPath)
            : null;

        return MetadataReference.CreateFromFile(assemblyPath, documentation: documentation);
    }

    private static void RequireFile(string root, string assemblyName, string extension)
    {
        if (!File.Exists(Path.Combine(root, assemblyName + extension)))
            throw new FileNotFoundException(
                $"The DotCraft authoring reference pack is missing {assemblyName}{extension}.");
    }

    private static void RequireDocumentation(
        Dictionary<string, DocumentationProvider> documentationByAssembly,
        string assemblyName)
    {
        if (!documentationByAssembly.ContainsKey(assemblyName))
            throw new FileNotFoundException(
                $"The DotCraft authoring reference pack is missing {assemblyName}.xml.");
    }

    private sealed class XmlDocumentationProvider : DocumentationProvider
    {
        private readonly string _key;
        private readonly Lazy<IReadOnlyDictionary<string, string>> _documentation;

        private XmlDocumentationProvider(string key, Lazy<IReadOnlyDictionary<string, string>> documentation)
        {
            _key = key;
            _documentation = documentation;
        }

        public static XmlDocumentationProvider FromFile(string path) =>
            new(
                path,
                new Lazy<IReadOnlyDictionary<string, string>>(
                    () => LoadDocumentation(XDocument.Load(path)),
                    LazyThreadSafetyMode.ExecutionAndPublication));

        public static XmlDocumentationProvider FromStream(string assemblyName, Stream stream)
        {
            var members = LoadDocumentation(XDocument.Load(stream));
            return new(
                "memory:" + assemblyName,
                new Lazy<IReadOnlyDictionary<string, string>>(() => members));
        }

        private static IReadOnlyDictionary<string, string> LoadDocumentation(XDocument document) =>
            document
                .Descendants("member")
                .ToDictionary(
                    static member => (string)member.Attribute("name")!,
                    static member => string.Concat(member.Nodes()
                        .Select(static node => node.ToString(SaveOptions.DisableFormatting))),
                    StringComparer.Ordinal);

        protected override string? GetDocumentationForSymbol(
            string documentationMemberID,
            CultureInfo preferredCulture,
            CancellationToken cancellationToken = default) =>
            _documentation.Value.GetValueOrDefault(documentationMemberID);

        public override bool Equals(object? obj) =>
            obj is XmlDocumentationProvider other
            && string.Equals(_key, other._key, StringComparison.Ordinal);

        public override int GetHashCode() => StringComparer.Ordinal.GetHashCode(_key);
    }
}
