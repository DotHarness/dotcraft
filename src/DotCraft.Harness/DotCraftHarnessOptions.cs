using DotCraft.Agents.Remote;
using DotCraft.Tools;

namespace DotCraft.Harness;

public sealed class DotCraftHarnessOptions
{
    internal List<Type> ThreadToolSourceTypes { get; } = [];

    public ModelServiceConnection? ModelService { get; set; }
    public ModelServiceCatalog? InitialModelServiceCatalog { get; set; }
    public bool RefreshModelServiceCatalog { get; set; } = true;
    public string WorkspacePath { get; set; } = string.Empty;

    /// <summary>Relative to WorkspacePath and must identify one of its direct children.</summary>
    public string DataPath { get; set; } = ".craft";

    /// <summary>Null disables implicit user-level discovery and persistence.</summary>
    public string? UserDataPath { get; set; }

    public bool DisablePersonalMemory { get; set; }

    /// <summary>When true, the agent's identity says it runs within the DotCraft Harness.</summary>
    public bool IdentifyAsEmbedded { get; set; } = true;

    public IReadOnlyList<string> PluginSharedAssemblies { get; set; } = [];

    /// <summary>Registers a tool source for explicitly composed Threads, not for the ordinary tool catalog.</summary>
    public void AddThreadToolSource<TSource>() where TSource : class, IToolSource =>
        ThreadToolSourceTypes.Add(typeof(TSource));
}
