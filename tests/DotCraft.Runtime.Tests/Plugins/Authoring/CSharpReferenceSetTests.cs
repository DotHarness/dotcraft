using System.Collections.Frozen;
using System.IO.Compression;
using DotCraft.CSharp;
using DotCraft.Runtime;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Xunit;

namespace DotCraft.Tests.Runtime.Plugins.Authoring;

public sealed class CSharpReferenceSetTests(
    AuthoringReferencePackFixture fixture) : IClassFixture<AuthoringReferencePackFixture>
{
    [Fact]
    public void LoadCurrentHost_UsesThePreservedCompilationContext()
    {
        var names = CSharpReferenceSet.LoadCurrentHost(FrozenSet<string>.Empty).References
            .Cast<PortableExecutableReference>()
            .Select(static reference => Path.GetFileNameWithoutExtension(reference.FilePath))
            .ToArray();

        Assert.Contains("DotCraft.Core", names);
        Assert.Contains("DotCraft.Agents", names);
        Assert.Contains("System.Runtime", names);
    }

    [Fact]
    public void Load_SelectsOnlySupportedReferenceKindsInStableOrder()
    {
        var references = fixture.Load();
        var names = references.References
            .Cast<PortableExecutableReference>()
            .Select(static reference => Path.GetFileNameWithoutExtension(reference.FilePath))
            .ToArray();

        Assert.Contains("DotCraft.Core", names);
        Assert.Contains("DotCraft.Agents", names);
        Assert.Contains("System.Runtime", names);
        Assert.DoesNotContain("DotCraft.Runtime", names);
        Assert.DoesNotContain("DotCraft.Generators", names);
        Assert.DoesNotContain("Microsoft.CodeAnalysis", names);
        Assert.DoesNotContain("Microsoft.CodeAnalysis.CSharp", names);
        Assert.Equal(names.OrderBy(static name => name, StringComparer.Ordinal), names);

        var shippedSharedPackage = PluginHostAssemblies.SharedPackageAssemblies
            .FirstOrDefault(name => File.Exists(Path.Combine(fixture.Root, name + ".dll")));
        Assert.NotNull(shippedSharedPackage);
        Assert.Contains(shippedSharedPackage, names);
    }

    [Fact]
    public void Load_ReferencesHostDeclaredSharedAssemblies()
    {
        var hostContract = typeof(Assert).Assembly;
        var declared = new[] { hostContract.GetName().Name! }.ToFrozenSet(StringComparer.OrdinalIgnoreCase);

        var references = CSharpReferenceSet.Load(fixture.HostAssemblyPath, declared);

        Assert.Contains(
            references.References.Cast<PortableExecutableReference>(),
            reference => reference.FilePath == hostContract.Location);
        Assert.True(references.IsPluginApiAssembly(hostContract.GetName().Name!));
        Assert.False(fixture.Load().IsPluginApiAssembly(hostContract.GetName().Name!));
    }

    [Fact]
    public void Load_RequiresSiblingReferenceDirectory()
    {
        var root = Path.Combine(fixture.Root, "missing-pack");
        Directory.CreateDirectory(root);
        var hostPath = Path.Combine(root, "DotCraft.Core.dll");

        var error = Assert.Throws<DirectoryNotFoundException>(
            () => CSharpReferenceSet.Load(hostPath, FrozenSet<string>.Empty));

        Assert.DoesNotContain(root, error.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("DotCraft.Core.xml")]
    public void Load_RequiresPluginApiDocumentation(string missingFile)
    {
        var root = Path.Combine(fixture.Root, Path.GetFileNameWithoutExtension(missingFile));
        Directory.CreateDirectory(Path.Combine(root, "refs"));

        foreach (var name in new[]
                 {
                     "DotCraft.Core.dll",
                     "DotCraft.Core.xml",
                     "DotCraft.Agents.dll",
                     "DotCraft.Agents.xml"
                 })
        {
            File.Copy(
                Path.Combine(fixture.Root, name),
                Path.Combine(root, name));
        }

        File.Delete(Path.Combine(root, missingFile));

        var error = Assert.Throws<FileNotFoundException>(
            () => CSharpReferenceSet.Load(Path.Combine(root, "DotCraft.Core.dll"), FrozenSet<string>.Empty));

        Assert.Contains(missingFile, error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(root, error.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void LoadFromArchive_LoadsInMemoryReferencesAndXmlDocumentation()
    {
        using var archiveStream = CreateReferencePackArchive();
        var hostContract = typeof(Assert).Assembly;
        var declared = new[] { hostContract.GetName().Name! }.ToFrozenSet(StringComparer.OrdinalIgnoreCase);

        var references = CSharpReferenceSet.LoadFromArchive(archiveStream, declared);

        var names = references.References
            .Select(static reference => Path.GetFileNameWithoutExtension(reference.Display ?? string.Empty))
            .ToArray();

        Assert.Contains("DotCraft.Core", names);
        Assert.Contains("DotCraft.Agents", names);
        Assert.Contains("System.Runtime", names);
        Assert.Contains(hostContract.GetName().Name!, names);

        var inspector = new CSharpApiInspector(references);
        var symbols = inspector.Inspect("DotCraft.Plugins.IDotCraftPlugin");
        var pluginInterface = Assert.Single(symbols, symbol => symbol.Signature == "public interface DotCraft.Plugins.IDotCraftPlugin");
        Assert.False(string.IsNullOrWhiteSpace(pluginInterface.Summary));

        var compilation = CSharpCompilation.Create(
            "InMemoryArchiveProbe",
            [CSharpSyntaxTree.ParseText("""
                using System.Threading;
                using System.Threading.Tasks;
                using DotCraft.Plugins;
                using DotCraft.Agents;
                public sealed class ProbePlugin : IDotCraftPlugin
                {
                    public ValueTask ActivateAsync(IPluginActivationContext context, CancellationToken cancellationToken)
                    {
                        _ = typeof(ChatClientAgent);
                        return ValueTask.CompletedTask;
                    }
                }
                """)],
            references.References,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        using var pe = new MemoryStream();
        var emit = compilation.Emit(pe);
        Assert.True(emit.Success, string.Join(Environment.NewLine, emit.Diagnostics));
    }

    private MemoryStream CreateReferencePackArchive()
    {
        var stream = new MemoryStream();
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var path in Directory.EnumerateFiles(fixture.ReferencesRoot, "*.dll"))
                archive.CreateEntryFromFile(path, "refs/" + Path.GetFileName(path));

            archive.CreateEntryFromFile(Path.Combine(fixture.Root, "DotCraft.Core.xml"), "DotCraft.Core.xml");
            archive.CreateEntryFromFile(Path.Combine(fixture.Root, "DotCraft.Agents.xml"), "DotCraft.Agents.xml");
        }

        stream.Position = 0;
        return stream;
    }
}
