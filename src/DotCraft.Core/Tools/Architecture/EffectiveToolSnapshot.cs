using System.Collections.Frozen;

namespace DotCraft.Tools;

/// <summary>A stable, safe diagnostic produced while building an effective snapshot.</summary>
public sealed record ToolSnapshotDiagnostic(
    string Code,
    ToolName ToolName,
    IReadOnlyList<ToolProvenance> Provenances,
    string Message);

/// <summary>Stable diagnostic codes emitted by <see cref="EffectiveToolSnapshotBuilder"/>.</summary>
public static class ToolSnapshotDiagnosticCodes
{
    /// <summary>Two or more registrations declared the same canonical tool name.</summary>
    public const string DuplicateCanonicalName = "duplicate_canonical_tool_name";
    /// <summary>Two or more registrations projected to the same provider flat name.</summary>
    public const string DuplicateProviderFlatName = "duplicate_provider_flat_name";
    /// <summary>One canonical namespace declared multiple distinct model-visible descriptions.</summary>
    public const string ConflictingNamespaceDescription = "conflicting_namespace_description";
}

public enum DeferredToolDiscoveryChannel
{
    CodeMode,
    SearchTools
}

public sealed record DeferredToolNamespaceCatalogEntry(
    string Namespace,
    string? Description,
    IReadOnlyList<string> ToolNames,
    DeferredToolDiscoveryChannel Channel);

/// <summary>An immutable per-Turn registry and its model/deferred projections.</summary>
public sealed class EffectiveToolSnapshot
{
    internal EffectiveToolSnapshot(
        long revision,
        FrozenDictionary<ToolName, ToolRegistration> registrations,
        FrozenDictionary<ToolName, string> providerFlatNames,
        FrozenDictionary<string, ToolName> providerFlatNameIndex,
        IReadOnlyList<ToolDefinition> modelVisibleDefinitions,
        FrozenDictionary<string, IReadOnlyList<ToolDefinition>> deferredDefinitions,
        FrozenDictionary<string, string> namespaceDescriptions,
        IReadOnlyList<ToolSnapshotDiagnostic> diagnostics,
        ProviderHostedCapabilityPlan? providerHostedCapabilities = null,
        IReadOnlyList<ToolRegistration>? sourceRegistrations = null,
        Func<ToolDefinition, bool>? modelExposurePredicate = null)
    {
        Revision = revision;
        Registrations = registrations;
        ProviderFlatNames = providerFlatNames;
        ProviderFlatNameIndex = providerFlatNameIndex;
        ModelVisibleDefinitions = modelVisibleDefinitions;
        DeferredDefinitions = deferredDefinitions;
        NamespaceDescriptions = namespaceDescriptions;
        Diagnostics = diagnostics;
        ProviderHostedCapabilities = providerHostedCapabilities ?? new ProviderHostedCapabilityPlan();
        SourceRegistrations = sourceRegistrations ?? registrations.Values.ToArray();
        _modelExposurePredicate = modelExposurePredicate ?? (static _ => true);
    }

    private readonly Func<ToolDefinition, bool> _modelExposurePredicate;

    /// <summary>Gets the immutable snapshot revision.</summary>
    public long Revision { get; }

    /// <summary>Gets every non-conflicting authorized registration, including hidden entries.</summary>
    public IReadOnlyDictionary<ToolName, ToolRegistration> Registrations { get; }

    /// <summary>Gets the exact provider-visible name for each canonical name.</summary>
    public IReadOnlyDictionary<ToolName, string> ProviderFlatNames { get; }

    /// <summary>Gets the exact canonical name for each provider-visible call name.</summary>
    public IReadOnlyDictionary<string, ToolName> ProviderFlatNameIndex { get; }

    /// <summary>Gets definitions published directly to the model.</summary>
    public IReadOnlyList<ToolDefinition> ModelVisibleDefinitions { get; }

    /// <summary>Gets deferred definitions grouped by their search namespace.</summary>
    public IReadOnlyDictionary<string, IReadOnlyList<ToolDefinition>> DeferredDefinitions { get; }

    /// <summary>Gets definitions a finalizer withheld from the model tool list, such as tools a Code Mode script calls.</summary>
    public IReadOnlyList<ToolDefinition> ModelHiddenDefinitions { get; private set; } = [];

    /// <summary>Gets the resolved model-visible description for each canonical namespace.</summary>
    public IReadOnlyDictionary<string, string> NamespaceDescriptions { get; }

    /// <summary>Gets safe diagnostics for registrations left out of the snapshot.</summary>
    public IReadOnlyList<ToolSnapshotDiagnostic> Diagnostics { get; }

    /// <summary>Gets capabilities executed directly by the selected model provider.</summary>
    public ProviderHostedCapabilityPlan ProviderHostedCapabilities { get; }

    internal IReadOnlyList<ToolRegistration> SourceRegistrations { get; }

    public static bool IsDeferredToolSearch(ToolRegistration registration) =>
        DeferredToolSearchRuntime.IsRegistration(registration);

    public IReadOnlyList<DeferredToolNamespaceCatalogEntry> GetDeferredToolCatalog()
    {
        var entries = new List<DeferredToolNamespaceCatalogEntry>();

        var codeModeDeferred = ModelHiddenDefinitions
            .Where(definition =>
                Registrations.TryGetValue(definition.Name, out var registration)
                && registration.Exposure == ToolExposure.Deferred
                && registration.Binding.Availability == ToolBindingAvailability.Available)
            .GroupBy(static definition => definition.Name.Namespace ?? string.Empty, StringComparer.Ordinal)
            .OrderBy(static group => group.Key, StringComparer.Ordinal);
        AppendGroup(entries, codeModeDeferred, DeferredToolDiscoveryChannel.CodeMode);

        if (Registrations.Values.Any(IsDeferredToolSearch))
        {
            var directDeferred = DeferredDefinitions
                .OrderBy(static pair => pair.Key, StringComparer.Ordinal)
                .Select(static pair => (Namespace: pair.Key, Definitions: (IEnumerable<ToolDefinition>)pair.Value));
            foreach (var (ns, definitions) in directDeferred)
                AppendNamespace(entries, ns, definitions, DeferredToolDiscoveryChannel.SearchTools);
        }

        return entries;

        void AppendGroup(
            List<DeferredToolNamespaceCatalogEntry> target,
            IEnumerable<IGrouping<string, ToolDefinition>> groups,
            DeferredToolDiscoveryChannel channel)
        {
            foreach (var group in groups)
                AppendNamespace(target, group.Key, group, channel);
        }

        void AppendNamespace(
            List<DeferredToolNamespaceCatalogEntry> target,
            string ns,
            IEnumerable<ToolDefinition> definitions,
            DeferredToolDiscoveryChannel channel)
        {
            var definitionList = definitions as IReadOnlyList<ToolDefinition> ?? definitions.ToArray();
            var toolNames = definitionList
                .Select(definition => ProviderFlatNames.TryGetValue(definition.Name, out var flatName)
                    ? flatName
                    : definition.Name.ToString())
                .Distinct(StringComparer.Ordinal)
                .OrderBy(static name => name, StringComparer.Ordinal)
                .ToArray();
            if (toolNames.Length == 0)
                return;

            string? description = null;
            if (!string.IsNullOrEmpty(ns))
            {
                var resolved = NamespaceDescriptions.TryGetValue(ns, out var existing)
                    ? existing
                    : ToolNamespaceDescriptionResolver.Resolve(
                        ns,
                        definitionList.Select(static definition => definition.NamespaceDescription),
                        out _);
                if (!ToolNamespaceDescriptionResolver.IsDefaultDescription(ns, resolved))
                    description = resolved.Trim();
            }

            target.Add(new DeferredToolNamespaceCatalogEntry(ns, description, toolNames, channel));
        }
    }

    /// <summary>Resolves a provider-visible name using ordinal, case-sensitive comparison.</summary>
    public bool TryResolveProviderFlatName(string providerFlatName, out ToolName toolName) =>
        ProviderFlatNameIndex.TryGetValue(providerFlatName, out toolName);

    /// <summary>Resolves untrusted namespace-capable provider callback identity without throwing.</summary>
    internal bool TryResolveProviderNamespacedName(string? toolNamespace, string? localName, out ToolName toolName)
    {
        if (!ToolName.TryCreate(toolNamespace, localName, out toolName))
            return false;

        return Registrations.ContainsKey(toolName);
    }

    /// <summary>
    /// Returns a snapshot with the same canonical dispatch registry and diagnostics but a
    /// policy-filtered model/deferred exposure surface.
    /// </summary>
    public EffectiveToolSnapshot WithModelExposure(Func<ToolDefinition, bool> predicate)
    {
        ArgumentNullException.ThrowIfNull(predicate);
        return new EffectiveToolSnapshotBuilder().BuildFiltered(
            SourceRegistrations,
            Revision,
            ProviderHostedCapabilities,
            predicate,
            []);
    }

    /// <summary>
    /// Added registrations are published regardless of the model exposure filter this snapshot was built
    /// with; replacements keep it.
    /// </summary>
    public EffectiveToolSnapshot WithFinalization(ToolSnapshotFinalization finalization)
    {
        ArgumentNullException.ThrowIfNull(finalization);
        if (finalization.IsEmpty)
            return this;

        var replaced = finalization.Registrations.Select(static registration => registration.Definition.Name).ToHashSet();
        var added = replaced.Where(name => !Registrations.ContainsKey(name)).ToHashSet();
        var hidden = finalization.ModelHidden;
        var predicate = _modelExposurePredicate;
        var finalized = new EffectiveToolSnapshotBuilder().BuildFiltered(
            SourceRegistrations
                .Where(registration => !replaced.Contains(registration.Definition.Name))
                .Concat(finalization.Registrations),
            Revision,
            ProviderHostedCapabilities,
            definition => !hidden.Contains(definition.Name)
                          && (added.Contains(definition.Name) || predicate(definition)),
            []);
        finalized.ModelHiddenDefinitions = ModelHiddenDefinitions
            .Concat(ModelVisibleDefinitions.Concat(DeferredDefinitions.Values.SelectMany(static group => group))
                .Where(definition => hidden.Contains(definition.Name) && !replaced.Contains(definition.Name)))
            .Where(definition => finalized.Registrations.ContainsKey(definition.Name))
            .ToArray();
        return finalized;
    }
}

/// <summary>Creates deterministic immutable effective snapshots from source registrations.</summary>
public sealed class EffectiveToolSnapshotBuilder
{
    /// <summary>Collects source registrations in deterministic order, before any snapshot-assembly edit.</summary>
    public async ValueTask<IReadOnlyList<ToolRegistration>> CollectAsync(
        IEnumerable<IToolSource> sources,
        ToolPlanningContext context,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(sources);
        ArgumentNullException.ThrowIfNull(context);

        var registrations = new List<ToolRegistration>();
        foreach (var source in sources
                     .OrderBy(source => source.Priority)
                     .ThenBy(source => source.SourceId, StringComparer.Ordinal))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var contributed = await source.GetRegistrationsAsync(context, cancellationToken).ConfigureAwait(false);
            if (contributed is not null)
                registrations.AddRange(contributed);
        }

        return registrations;
    }

    /// <summary>Collects sources in deterministic order and builds one snapshot.</summary>
    public async ValueTask<EffectiveToolSnapshot> BuildAsync(
        IEnumerable<IToolSource> sources,
        ToolPlanningContext context,
        CancellationToken cancellationToken = default) =>
        Build(
            await CollectAsync(sources, context, cancellationToken).ConfigureAwait(false),
            context.Revision);

    /// <summary>Collects sources and attaches a provider-hosted capability plan.</summary>
    public async ValueTask<EffectiveToolSnapshot> BuildAsync(
        IEnumerable<IToolSource> sources,
        ToolPlanningContext context,
        ProviderHostedCapabilityPlan providerHostedCapabilities,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(providerHostedCapabilities);
        return Build(
            await CollectAsync(sources, context, cancellationToken).ConfigureAwait(false),
            context.Revision,
            providerHostedCapabilities);
    }

    /// <summary>
    /// Builds a snapshot. Among registrations with the same name, the first one is kept.
    /// </summary>
    public EffectiveToolSnapshot Build(
        IEnumerable<ToolRegistration> registrations,
        long revision,
        ProviderHostedCapabilityPlan? providerHostedCapabilities = null)
        => BuildFiltered(
            registrations,
            revision,
            providerHostedCapabilities,
            static _ => true,
            []);

    internal EffectiveToolSnapshot BuildFiltered(
        IEnumerable<ToolRegistration> registrations,
        long revision,
        ProviderHostedCapabilityPlan? providerHostedCapabilities,
        Func<ToolDefinition, bool> modelExposurePredicate,
        IReadOnlyList<ToolSnapshotDiagnostic> inheritedDiagnostics)
    {
        ArgumentNullException.ThrowIfNull(registrations);
        ArgumentNullException.ThrowIfNull(modelExposurePredicate);

        var materialized = registrations
            .Where(static registration => !DeferredToolSearchRuntime.IsRegistration(registration))
            .ToArray();
        var groups = materialized
            .GroupBy(registration => registration.Definition.Name)
            .OrderBy(group => group.Key.Namespace, StringComparer.Ordinal)
            .ThenBy(group => group.Key.Name, StringComparer.Ordinal)
            .ToArray();

        var accepted = new Dictionary<ToolName, ToolRegistration>();
        var diagnostics = new List<ToolSnapshotDiagnostic>(inheritedDiagnostics);

        foreach (var group in groups)
        {
            var conflicts = group.ToArray();
            accepted.Add(group.Key, conflicts[0]);
            if (conflicts.Length == 1)
                continue;

            var provenances = conflicts
                .Select(registration => registration.Definition.Provenance)
                .OrderBy(provenance => provenance.Kind)
                .ThenBy(provenance => provenance.SourceId, StringComparer.Ordinal)
                .ThenBy(provenance => provenance.Origin, StringComparer.Ordinal)
                .ToArray();
            diagnostics.Add(new ToolSnapshotDiagnostic(
                ToolSnapshotDiagnosticCodes.DuplicateCanonicalName,
                group.Key,
                Array.AsReadOnly(provenances),
                $"Canonical tool name '{group.Key}' is declared by multiple sources."));
        }

        var exposedByNamespace = accepted.Values
            .Where(registration => registration.Definition.Name.Namespace != null
                                   && registration.Binding.Availability == ToolBindingAvailability.Available
                                   && registration.Exposure is ToolExposure.Direct
                                       or ToolExposure.DirectModelOnly
                                       or ToolExposure.Deferred
                                   && modelExposurePredicate(registration.Definition))
            .GroupBy(registration => registration.Definition.Name.Namespace!, StringComparer.Ordinal)
            .OrderBy(group => group.Key, StringComparer.Ordinal)
            .ToArray();
        var namespaceDescriptions = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var namespaceGroup in exposedByNamespace)
        {
            var description = ToolNamespaceDescriptionResolver.Resolve(
                namespaceGroup.Key,
                namespaceGroup.Select(registration => registration.Definition.NamespaceDescription),
                out var hasConflict);
            namespaceDescriptions[namespaceGroup.Key] = description;
            if (!hasConflict)
                continue;

            var registrationsInNamespace = namespaceGroup
                .OrderBy(registration => registration.Definition.Name.Name, StringComparer.Ordinal)
                .ToArray();
            diagnostics.Add(new ToolSnapshotDiagnostic(
                ToolSnapshotDiagnosticCodes.ConflictingNamespaceDescription,
                registrationsInNamespace[0].Definition.Name,
                Array.AsReadOnly(registrationsInNamespace
                    .Select(registration => registration.Definition.Provenance)
                    .ToArray()),
                $"Canonical namespace '{namespaceGroup.Key}' declares conflicting descriptions; provider projection uses the generic namespace description."));
        }

        var deferred = accepted.Values
            .Where(registration => registration.Binding.Availability == ToolBindingAvailability.Available
                                   && registration.Exposure == ToolExposure.Deferred
                                   && modelExposurePredicate(registration.Definition))
            .GroupBy(registration => registration.Definition.Name.Namespace!, StringComparer.Ordinal)
            .OrderBy(group => group.Key, StringComparer.Ordinal)
            .ToFrozenDictionary(
                group => group.Key,
                group => (IReadOnlyList<ToolDefinition>)Array.AsReadOnly(
                    group.Select(registration => registration.Definition)
                        .OrderBy(definition => definition.Name.Name, StringComparer.Ordinal)
                        .ToArray()),
                StringComparer.Ordinal);

        if (deferred.Count > 0 && providerHostedCapabilities?.DeferredToolSearch is { } searchPlan)
        {
            var search = DeferredToolSearchRuntime.CreateRegistration(
                deferred,
                accepted,
                namespaceDescriptions,
                revision,
                searchPlan);
            if (accepted.Remove(search.Definition.Name, out var conflict))
            {
                diagnostics.Add(new ToolSnapshotDiagnostic(
                    ToolSnapshotDiagnosticCodes.DuplicateCanonicalName,
                    search.Definition.Name,
                    Array.AsReadOnly(new[] { conflict.Definition.Provenance, search.Definition.Provenance }),
                    $"Canonical tool name '{search.Definition.Name}' is declared by multiple sources."));
            }

            accepted.Add(search.Definition.Name, search);
        }

        var canonicalNames = accepted.Keys
            .OrderBy(name => name.Namespace, StringComparer.Ordinal)
            .ThenBy(name => name.Name, StringComparer.Ordinal)
            .ToArray();
        var projectedNames = ProviderToolProjector.Project(canonicalNames).ToDictionary();
        foreach (var name in canonicalNames)
        {
            if (accepted[name].ProviderFlatNameOverride is { } providerFlatName)
                projectedNames[name] = providerFlatName;
        }

        var providerConflicts = projectedNames
            .GroupBy(static pair => pair.Value, StringComparer.Ordinal)
            .Where(static group => group.Count() > 1)
            .ToArray();
        foreach (var conflict in providerConflicts)
        {
            var names = conflict
                .Select(static pair => pair.Key)
                .OrderBy(name => Array.IndexOf(materialized, accepted[name]))
                .ToArray();
            var provenances = names.Select(name => accepted[name].Definition.Provenance).ToArray();
            foreach (var name in names.Skip(1))
            {
                accepted.Remove(name);
                projectedNames.Remove(name);
            }
            diagnostics.Add(new ToolSnapshotDiagnostic(
                ToolSnapshotDiagnosticCodes.DuplicateProviderFlatName,
                names[0],
                Array.AsReadOnly(provenances),
                $"Provider call name '{conflict.Key}' is declared by multiple tools."));
        }

        var reverseNames = projectedNames.ToFrozenDictionary(
            pair => pair.Value,
            pair => pair.Key,
            StringComparer.Ordinal);

        var finalCanonicalNames = accepted.Keys
            .OrderBy(name => name.Namespace, StringComparer.Ordinal)
            .ThenBy(name => name.Name, StringComparer.Ordinal)
            .ToArray();
        var modelVisible = finalCanonicalNames
            .Select(name => accepted[name])
            .Where(registration => registration.Binding.Availability == ToolBindingAvailability.Available
                                   && (registration.Exposure is ToolExposure.Direct or ToolExposure.DirectModelOnly)
                                   && modelExposurePredicate(registration.Definition))
            .Select(registration => registration.Definition)
            .ToArray();

        return new EffectiveToolSnapshot(
            revision,
            accepted.ToFrozenDictionary(),
            projectedNames.ToFrozenDictionary(),
            reverseNames,
            Array.AsReadOnly(modelVisible),
            deferred,
            namespaceDescriptions.ToFrozenDictionary(StringComparer.Ordinal),
            Array.AsReadOnly(diagnostics.ToArray()),
            providerHostedCapabilities,
            Array.AsReadOnly(materialized),
            modelExposurePredicate);
    }
}
