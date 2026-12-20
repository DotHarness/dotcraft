using System.Text.RegularExpressions;
using DotCraft.Security;
using DotCraft.Sessions;

namespace DotCraft.Memory;

/// <summary>Durable knowledge belongs to whoever accumulates it: a Thread that names a scope reads and
/// writes its own store instead of the workspace's, and a scope redirects memory and its history alone.</summary>
public static partial class MemoryScopes
{
    public static MemoryStore ForThread(ThreadConfiguration? configuration, MemoryStore workspaceStore, string dataPath, string? userDataPath) =>
        OwnDataRoot(configuration, dataPath, userDataPath) is { } root
            ? new MemoryStore(root, shared: configuration?.SharedMemory?.Own == true)
            : workspaceStore;

    /// <summary>The directory of the store a Thread with this configuration uses, without creating it.</summary>
    public static string StoreDirectory(ThreadConfiguration? configuration, string dataPath, string? userDataPath) =>
        MemoryStore.DirectoryOf(OwnDataRoot(configuration, dataPath, userDataPath) ?? dataPath);

    public static string? PersonalStoreDirectory(bool enabled, string? userDataPath, string ownDirectory)
    {
        if (!enabled || string.IsNullOrEmpty(userDataPath))
            return null;
        var directory = MemoryStore.DirectoryOf(userDataPath);
        return WorkspaceBoundary.IsWithin(directory, ownDirectory) ? null : directory;
    }

    public static MemoryStore? PersonalStore(bool enabled, string? userDataPath, MemoryStore own) =>
        PersonalStoreDirectory(enabled, userDataPath, own.MemoryDirectoryPath) is not null ? new MemoryStore(userDataPath!) : null;

    /// <summary>Empties the workspace store and every scope store beside it, keeping their directories.</summary>
    public static void ClearAll(MemoryStore workspaceStore)
    {
        workspaceStore.ClearAll();
        var scopesRoot = Path.Combine(Path.GetDirectoryName(workspaceStore.MemoryDirectoryPath)!, "scopes");
        if (!Directory.Exists(scopesRoot))
            return;

        foreach (var scopeRoot in Directory.EnumerateDirectories(scopesRoot))
        {
            if (Segment().IsMatch(Path.GetFileName(scopeRoot))
                && (File.GetAttributes(scopeRoot) & FileAttributes.ReparsePoint) == 0
                && Directory.Exists(MemoryStore.DirectoryOf(scopeRoot)))
            {
                new MemoryStore(scopeRoot).ClearAll();
            }
        }
    }

    private static string? OwnDataRoot(ThreadConfiguration? configuration, string dataPath, string? userDataPath)
    {
        if (configuration?.SharedMemory is { Own: true } shared)
            return SharedRoot(shared, userDataPath);
        if (!string.IsNullOrEmpty(configuration?.MemoryScope))
            return ScopeRoot(configuration.MemoryScope, dataPath);
        return string.IsNullOrEmpty(configuration?.WorkspaceOverride)
            ? null
            : Path.Combine(configuration.WorkspaceOverride, Path.GetFileName(dataPath));
    }

    private static string ScopeRoot(string scope, string dataPath)
    {
        if (!Segment().IsMatch(scope))
            throw new ArgumentException($"Memory scope '{scope}' is not a single safe path segment.", nameof(scope));
        return Path.Combine(dataPath, "scopes", scope);
    }

    private static string SharedRoot(SharedMemory shared, string? userDataPath)
    {
        ValidateShared(shared);
        if (string.IsNullOrEmpty(userDataPath))
            throw new ArgumentException($"Shared memory '{shared.Id}' needs a host with a user data directory.", nameof(shared));
        return Path.Combine(userDataPath, "shared-memory", shared.Id);
    }

    public static void ValidateShared(SharedMemory? shared)
    {
        if (shared is not null)
            ValidateStoreId(shared.Id, nameof(shared));
    }

    private static void ValidateStoreId(string? id, string parameter)
    {
        if (string.IsNullOrEmpty(id) || !Segment().IsMatch(id))
            throw new ArgumentException($"Memory store id '{id}' is not a single safe path segment.", parameter);
        if (string.Equals(id, ThreadMemoryStores.PersonalStoreId, StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException($"Memory store id '{id}' is reserved.", parameter);
    }

    public const int MaxAttachedStores = 8;

    public static IReadOnlyList<AttachedMemoryStore> AttachedStores(ThreadConfiguration? configuration, string dataPath, string? userDataPath)
    {
        var attached = HostAttachedStores(configuration, dataPath);
        if (configuration?.SharedMemory is not { Own: false } shared)
            return attached;

        var directory = MemoryStore.DirectoryOf(SharedRoot(shared, userDataPath));
        if (!Directory.Exists(directory))
            return attached;

        var attachment = new MemoryStoreAttachment(shared.Id, "Shared memory",
            "Goals, decisions, conventions, and responsibilities shared by the chats working together.", MemoryStoreAccess.ReadWrite);
        return [new AttachedMemoryStore(attachment, directory) { IsShared = true }, .. attached];
    }

    private static IReadOnlyList<AttachedMemoryStore> HostAttachedStores(ThreadConfiguration? configuration, string dataPath)
    {
        if (configuration?.MemoryStores is not { Count: > 0 } attachments)
            return [];

        ValidateAttachments(attachments, configuration.SharedMemory);
        return attachments
            .Select(attachment =>
            {
                var directory = Path.Combine(dataPath, "memory-stores", attachment.Id);
                Directory.CreateDirectory(directory);
                return new AttachedMemoryStore(attachment, directory);
            })
            .ToArray();
    }

    internal static void ValidateBindings(ThreadConfiguration config, string? userDataPath)
    {
        if (config.SharedMemory is { } shared)
            _ = SharedRoot(shared, userDataPath);
        ValidateAttachments(config.MemoryStores, config.SharedMemory);
    }

    public static void ValidateAttachments(IReadOnlyList<MemoryStoreAttachment>? attachments, SharedMemory? shared = null)
    {
        if (attachments is not { Count: > 0 })
            return;

        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (shared is { Own: false })
            ids.Add(shared.Id);
        if (attachments.Count + ids.Count > MaxAttachedStores)
            throw new ArgumentException($"A Thread can attach at most {MaxAttachedStores} memory stores.", nameof(attachments));

        foreach (var attachment in attachments)
        {
            if (attachment is null)
                throw new ArgumentException("A memory store attachment cannot be null.", nameof(attachments));
            ValidateStoreId(attachment.Id, nameof(attachments));
            if (!ids.Add(attachment.Id))
                throw new ArgumentException($"Memory store '{attachment.Id}' is attached more than once.", nameof(attachments));
            if (string.IsNullOrWhiteSpace(attachment.Name) || string.IsNullOrWhiteSpace(attachment.Description))
                throw new ArgumentException($"Memory store '{attachment.Id}' needs a name and a description.", nameof(attachments));
            if (attachment.Access is not (MemoryStoreAccess.Read or MemoryStoreAccess.ReadWrite))
                throw new ArgumentException($"Memory store '{attachment.Id}' has unknown access '{attachment.Access}'.", nameof(attachments));
        }
    }

    [GeneratedRegex(@"^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$")]
    private static partial Regex Segment();
}
