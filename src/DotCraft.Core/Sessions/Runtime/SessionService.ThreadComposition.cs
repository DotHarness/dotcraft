using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private static void ValidateExplicitThreadConfiguration(ThreadConfiguration? config)
    {
        if (config is null)
            return;

        if (config.AgentProfileId != null
            || config.AgentBuilderTargetId != null
            || config.ToolProfile != null
            || config.UseToolProfileOnly
            || config.AgentInstructions != null
            || config.RoleInstructions != null
            || config.DeveloperInstructions != null
            || config.SubAgentRoleInstructions != null
            || config.OverrideBasePrompt
            || config.CustomTools is { Length: > 0 }
            || config.McpServers is { Length: > 0 }
            || config.Extensions is { Length: > 0 }
            || config.MemoryStores is { Count: > 0 }
            || config.SharedMemory is not null)
        {
            throw new ArgumentException(
                "An explicit Thread cannot also request ordinary prompt or tool composition.",
                nameof(config));
        }
    }

    private void EnsureThreadCompositionAvailable(SessionThread thread)
    {
        if (thread.Composition is { } composition)
            _threadToolSources.Resolve(composition.ToolSources);
    }

    private static EffectiveToolSnapshot SelectBuiltInTools(
        SessionThread thread,
        ThreadComposition composition,
        EffectiveToolSnapshot snapshot,
        IReadOnlyList<string> globallyEnabledTools)
    {
        var visibleDefinitions = snapshot.ModelVisibleDefinitions
            .Concat(snapshot.DeferredDefinitions.Values.SelectMany(static group => group));
        var catalogNames = BuiltInToolCatalog.Enumerate().Select(tool => tool.Name).ToHashSet(StringComparer.Ordinal);
        var candidates = visibleDefinitions
            .Where(definition => definition.Id.Kind == ToolSourceKind.CoreNative
                && definition.PolicyScope == ToolPolicyScope.ProfileManaged
                && catalogNames.Contains(definition.Name.Name)
                && (globallyEnabledTools.Count == 0 || globallyEnabledTools.Contains(
                    snapshot.ProviderFlatNames[definition.Name], StringComparer.OrdinalIgnoreCase)))
            .Select(definition => snapshot.Registrations[definition.Name])
            .Where(registration => registration.Binding.Availability == ToolBindingAvailability.Available
                && (registration.InvocationAudiences & ToolInvocationAudience.Model) != 0)
            .ToLookup(registration => registration.Definition.Name.Name, StringComparer.Ordinal);

        var resolved = new List<ToolRegistration>();
        if (composition.RequestedToolNames is { } requested)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var name in requested)
            {
                if (string.IsNullOrWhiteSpace(name) || !names.Add(name))
                    throw new ArgumentException("Built-in tool names must be nonempty and unique.", nameof(composition));
                var matches = candidates[name];
                if (matches.Count() != 1)
                    throw new ArgumentException($"Built-in tool '{name}' is unavailable or ambiguous.", nameof(composition));
                resolved.Add(matches.Single());
            }

            thread.Composition = composition with
            {
                RequestedToolNames = null,
                BuiltInTools = Array.AsReadOnly(resolved.Select(static registration =>
                {
                    var id = registration.Definition.Id;
                    return new ThreadComposition.BuiltInToolBinding(registration.Definition.Name.Name, id.SourceId, id.SourceToolId.Value);
                }).ToArray())
            };
        }
        else
        {
            foreach (var selected in composition.BuiltInTools!)
            {
                var matches = candidates[selected.Name].Where(registration => registration.Definition.Id.SourceId == selected.SourceId
                    && registration.Definition.Id.SourceToolId.Value == selected.SourceToolId);
                if (matches.Count() != 1)
                    throw new InvalidOperationException($"Selected built-in tool '{selected.Name}' is no longer available.");
                resolved.Add(matches.Single());
            }
        }

        return new EffectiveToolSnapshotBuilder().Build(resolved.Select(static registration =>
            registration.Exposure is ToolExposure.Direct or ToolExposure.DirectModelOnly
                ? registration
                : new ToolRegistration(registration.Definition, registration.Binding,
                    registration.ProjectionShape, ToolExposure.Direct, registration.InvocationAudiences,
                    providerFlatNameOverride: registration.ProviderFlatNameOverride)),
            snapshot.Revision);
    }

    private async Task<IDisposable> AcquireRequestedThreadIdAsync(string threadId, CancellationToken ct)
    {
        var gate = AddThreadLoadGateReference(threadId);
        try
        {
            await gate.Semaphore.WaitAsync(ct).ConfigureAwait(false);
        }
        catch
        {
            ReleaseThreadLoadGateReference(threadId, gate);
            throw;
        }

        return new RequestedThreadIdLease(this, threadId, gate);
    }

    private sealed class RequestedThreadIdLease(SessionService owner, string threadId, ThreadLoadGate gate) : IDisposable
    {
        public void Dispose()
        {
            gate.Semaphore.Release();
            owner.ReleaseThreadLoadGateReference(threadId, gate);
        }
    }

    private static void ThrowIfExplicitCompositionFork(SessionThread thread)
    {
        if (thread.Composition != null)
            throw new InvalidOperationException("Explicitly composed Threads do not support forks.");
    }
}
