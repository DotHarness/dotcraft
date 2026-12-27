using System.Collections;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Configuration;

public sealed class ConfigurationService
{
    private readonly IAppConfigMonitor _monitor;
    private readonly string _userConfigPath;
    private readonly string _workspaceConfigPath;
    private readonly ConfigLayerPolicy _layerPolicy;
    private readonly IReadOnlyList<ConfigFieldDescriptor> _fields;
    private readonly Dictionary<string, ConfigFieldDescriptor> _fieldsByKeyPath;
    private readonly ConfigFieldDescriptor[] _objectFields;
    private readonly IReadOnlySet<string> _sensitiveKeys;
    private readonly JsonObject _defaults = new();
    private readonly SemaphoreSlim _writeGate = new(1, 1);
    private readonly Dictionary<string, Func<IReadOnlyList<string>, CancellationToken, Task>> _subsystemHandlers =
        new(StringComparer.Ordinal);
    private readonly Dictionary<string, Func<AppConfig, AppConfig, string?>> _validators = new(StringComparer.Ordinal);
    private JsonObject _appliedUser;
    private (DateTime WriteTime, long Length)? _appliedUserStamp;

    public ConfigurationService(
        IConfigDescriptorRegistry registry,
        IAppConfigMonitor monitor,
        string userConfigPath,
        string workspaceConfigPath)
    {
        _monitor = monitor;
        _userConfigPath = Path.GetFullPath(userConfigPath);
        _workspaceConfigPath = Path.GetFullPath(workspaceConfigPath);
        _layerPolicy = new ConfigLayerPolicy(registry.UserLayerOnlySections);
        _fields = registry.Fields;
        _fieldsByKeyPath = _fields.ToDictionary(f => f.KeyPath, StringComparer.Ordinal);
        _objectFields = _fields.Where(f => IsObjectValued(f.ValueType)).ToArray();
        _sensitiveKeys = _fields
            .Where(f => f.Sensitive)
            .Select(f => ConfigJsonPath.Split(f.KeyPath)[^1])
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var field in _fields)
            ConfigJsonPath.Set(_defaults, ConfigJsonPath.Split(field.KeyPath), Serialize(field, field.DefaultValue));
        _appliedUserStamp = FileStamp(_userConfigPath);
        _appliedUser = TryReadLayer(_userConfigPath) ?? new JsonObject();
    }

    public const string ConfigReloadSource = "config/reload";

    public string UserConfigPath => _userConfigPath;

    public void RegisterSubsystemHandler(string subsystemKey, Func<IReadOnlyList<string>, CancellationToken, Task> handler) =>
        _subsystemHandlers[subsystemKey] = handler;

    public void RegisterValidator(string keyPath, Func<AppConfig, string?> validator) =>
        _validators[keyPath] = (_, candidate) => validator(candidate);

    public void RegisterValidator(string keyPath, Func<AppConfig, AppConfig, string?> validator) =>
        _validators[keyPath] = validator;

    public ConfigReadResult Read(bool includeLayers = false)
    {
        var user = ReadLayer(_userConfigPath);
        var workspace = ReadLayer(_workspaceConfigPath);
        var userInfo = LayerInfo(ConfigLayerType.User, user);
        var workspaceInfo = LayerInfo(ConfigLayerType.Workspace, workspace);

        var effectiveWorkspace = _layerPolicy.FilterWorkspace(workspace);
        var origins = new Dictionary<string, ConfigLayerInfo>(StringComparer.Ordinal);
        foreach (var field in _fields)
        {
            var path = ConfigJsonPath.Split(field.KeyPath);
            if (ConfigJsonPath.TryGet(effectiveWorkspace, path, out _))
                origins[field.KeyPath] = workspaceInfo;
            else if (ConfigJsonPath.TryGet(user, path, out _))
                origins[field.KeyPath] = userInfo;
        }

        IReadOnlyList<ConfigLayerSnapshot>? layers = includeLayers
            ? [new(userInfo, Mask(user)), new(workspaceInfo, Mask(workspace))]
            : null;
        return new ConfigReadResult(Mask(Effective(user, effectiveWorkspace)), origins, layers);
    }

    public async Task<ConfigWriteResult> WriteAsync(
        IReadOnlyList<ConfigEdit> edits,
        string? filePath,
        string? expectedVersion,
        string source,
        CancellationToken cancellationToken = default)
    {
        var target = ResolveWriteTarget(edits, filePath);
        return await CommitAsync(target, source, current =>
        {
            var currentVersion = ConfigJsonPath.Version(current);
            if (expectedVersion != null && !string.Equals(expectedVersion, currentVersion, StringComparison.Ordinal))
            {
                throw new ConfigWriteException(
                    ConfigWriteErrorCode.ConfigVersionConflict,
                    $"The {LayerName(target)} configuration changed since version '{expectedVersion}'.");
            }

            if (edits.Count == 0)
                throw ValidationError("At least one edit is required.");
            var paths = edits.Select(edit => ResolveEditPath(edit, target)).ToArray();

            var edited = (JsonObject)current.DeepClone();
            for (var i = 0; i < edits.Count; i++)
            {
                if (RestoreMaskedEdit(current, paths[i], edits[i]) is { } edit)
                    ApplyEdit(edited, paths[i], edit);
            }

            return new LayerEdit(edited, edits.Select(e => e.KeyPath).ToArray());
        }, cancellationToken).ConfigureAwait(false);
    }

    public Task<ConfigWriteResult> ReplaceLayerAsync(
        ConfigLayerType layer,
        JsonObject document,
        string source,
        CancellationToken cancellationToken = default) =>
        CommitAsync(layer, source, current =>
        {
            var replacement = (JsonObject)document.DeepClone();
            RestoreMasked(replacement, current);
            if (!JsonNode.DeepEquals(
                    AtomicConfigDocument.Value(current, ProviderConfiguration.KeyPath),
                    AtomicConfigDocument.Value(replacement, ProviderConfiguration.KeyPath)))
            {
                CheckProviderTarget(layer);
            }

            return new LayerEdit(replacement, null);
        }, cancellationToken);

    private async Task<ConfigWriteResult> CommitAsync(
        ConfigLayerType target,
        string source,
        Func<JsonObject, LayerEdit> edit,
        CancellationToken cancellationToken)
    {
        await _writeGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await ApplyUserLayerChangeAsync().ConfigureAwait(false);
            var targetPath = target == ConfigLayerType.User ? _userConfigPath : _workspaceConfigPath;
            WriteOutcome outcome = null!;
            AtomicConfigDocument.WithLock(targetPath, () => outcome = CommitLocked(target, targetPath, edit));
            _appliedUser = outcome.UserLayer;
            _appliedUserStamp = outcome.UserStamp;

            await ApplyAsync(outcome.Changed, source, [], forceThreadAgents: false, cancellationToken).ConfigureAwait(false);

            return new ConfigWriteResult(
                outcome.Overridden == null ? ConfigWriteStatus.Ok : ConfigWriteStatus.OkOverridden,
                outcome.Version,
                targetPath,
                outcome.Overridden);
        }
        finally
        {
            _writeGate.Release();
        }
    }

    public async Task ReloadUserLayerAsync()
    {
        if (!await _writeGate.WaitAsync(0).ConfigureAwait(false))
            return;
        try
        {
            await ApplyUserLayerChangeAsync().ConfigureAwait(false);
        }
        catch (Exception)
        {
            // A failing subsystem must not fail the unrelated request that triggered the reload.
        }
        finally
        {
            _writeGate.Release();
        }
    }

    private async Task ApplyUserLayerChangeAsync()
    {
        var stamp = FileStamp(_userConfigPath);
        if (stamp == _appliedUserStamp)
            return;
        if (TryReadLayer(_userConfigPath) is not { } user)
            return;
        if (JsonNode.DeepEquals(user, _appliedUser))
        {
            _appliedUserStamp = stamp;
            return;
        }
        if (TryReadLayer(_workspaceConfigPath) is not { } workspace
            || TryBuild(user, workspace) is not { } next
            || TryBuild(_appliedUser, workspace) is not { } previous)
            return;

        List<(ConfigFieldDescriptor Field, object? Value)> changed;
        try
        {
            changed = Diff(previous, next);
            Validate(previous, next, changed, changed.Select(c => c.Field.KeyPath).ToArray());
        }
        catch (ConfigWriteException)
        {
            return;
        }

        var subAgentChanged = !JsonNode.DeepEquals(SubAgentNode(_appliedUser), SubAgentNode(user));
        _appliedUser = user;
        _appliedUserStamp = stamp;
        if (subAgentChanged)
            _monitor.Current.SubAgent = next.SubAgent;

        await ApplyAsync(
            changed,
            ConfigReloadSource,
            subAgentChanged ? [ConfigChangeRegions.SubAgent] : [],
            subAgentChanged,
            CancellationToken.None).ConfigureAwait(false);
    }

    private static JsonNode? SubAgentNode(JsonObject layer) =>
        AtomicConfigDocument.Value(layer, "SubAgent")?.DeepClone();

    private async Task ApplyAsync(
        IReadOnlyList<(ConfigFieldDescriptor Field, object? Value)> changed,
        string source,
        IReadOnlyList<string> extraRegions,
        bool forceThreadAgents,
        CancellationToken cancellationToken)
    {
        if (_monitor.Current.ModelService is { IsHostSupplied: true })
            changed = changed.Where(c => c.Field.KeyPath != ModelServiceConfiguration.KeyPath).ToArray();
        foreach (var (field, value) in changed)
        {
            if (field.KeyPath == ProviderConfiguration.KeyPath)
                _monitor.Current.SetLocalProviders((Dictionary<string, AppConfig.ModelProviderConfig>)value!);
            else
                field.Set(_monitor.Current, value);
        }
        var changedKeyPaths = changed.Select(c => c.Field.KeyPath).ToArray();
        try
        {
            await DispatchSubsystemsAsync(changed.Select(c => c.Field), forceThreadAgents, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            if (changedKeyPaths.Length > 0 || extraRegions.Count > 0)
                _monitor.NotifyChanged(source, [.. ChangeRegions(changedKeyPaths), .. extraRegions]);
        }
    }

    private WriteOutcome CommitLocked(ConfigLayerType target, string targetPath, Func<JsonObject, LayerEdit> edit)
    {
        var userStamp = FileStamp(_userConfigPath);
        var current = AtomicConfigDocument.Read(targetPath);
        var other = ReadLayer(target == ConfigLayerType.User ? _workspaceConfigPath : _userConfigPath);
        var (edited, editedKeyPaths) = edit(current);
        if (target == ConfigLayerType.Workspace
            && _layerPolicy.FindChangedUserOnlySection(current, edited) is { } protectedSection)
            throw UserLayerOnlyError(protectedSection);

        var previousWorkspace = target == ConfigLayerType.User ? other : current;
        var (user, workspace) = target == ConfigLayerType.User ? (edited, other) : (other, edited);
        var applied = TryBuild(_appliedUser, previousWorkspace);
        var previous = applied ?? _monitor.Current;
        var next = Build(user, workspace);
        var changed = Diff(previous, next);
        if (applied == null)
        {
            // The running values of these keys include what a model service or the host supplied.
            changed.RemoveAll(c => c.Field.KeyPath is ProviderConfiguration.KeyPath or ModelServiceConfiguration.KeyPath
                && JsonNode.DeepEquals(
                    AtomicConfigDocument.Value(_appliedUser, c.Field.KeyPath),
                    AtomicConfigDocument.Value(user, c.Field.KeyPath)));
        }

        Validate(previous, next, changed, editedKeyPaths ?? changed.Select(c => c.Field.KeyPath).ToArray());

        var version = ConfigJsonPath.Version(current);
        if (!JsonNode.DeepEquals(current, edited))
        {
            AtomicConfigDocument.Write(targetPath, edited);
            version = ConfigJsonPath.Version(edited);
            if (target == ConfigLayerType.User)
                userStamp = FileStamp(_userConfigPath);
        }

        var overridden = target == ConfigLayerType.User && editedKeyPaths != null
            ? FindOverride(editedKeyPaths, user, workspace, _layerPolicy.FilterWorkspace(workspace))
            : null;
        return new WriteOutcome(changed, version, overridden, user, userStamp);
    }

    private static void RestoreMasked(JsonNode? node, JsonNode? current)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var (key, value) in obj.ToArray())
                {
                    var existing = current is JsonObject currentObject ? AtomicConfigDocument.Value(currentObject, key) : null;
                    if (IsMask(value))
                    {
                        if (existing is null)
                            obj.Remove(key);
                        else
                            obj[key] = existing.DeepClone();
                    }
                    else
                    {
                        RestoreMasked(value, existing);
                    }
                }

                break;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                    RestoreMasked(array[i], current is JsonArray currentArray && i < currentArray.Count ? currentArray[i] : null);
                break;
        }
    }

    private static ConfigEdit? RestoreMaskedEdit(JsonObject current, string[] path, ConfigEdit edit)
    {
        if (edit.Value is null)
            return edit;

        ConfigJsonPath.TryGet(current, path, out var existing);
        if (IsMask(edit.Value))
            return existing is null ? null : edit with { Value = existing };

        var value = edit.Value.DeepClone();
        RestoreMasked(value, existing);
        return edit with { Value = value };
    }

    private static bool IsMask(JsonNode? node) =>
        node is JsonValue scalar && scalar.TryGetValue<string>(out var text) && text == "***";

    private string[] ResolveEditPath(ConfigEdit edit, ConfigLayerType target)
    {
        string[] path;
        try
        {
            path = ConfigJsonPath.Split(edit.KeyPath);
        }
        catch (FormatException ex)
        {
            throw new ConfigWriteException(ConfigWriteErrorCode.ConfigSchemaUnknownKey, ex.Message);
        }

        if (target == ConfigLayerType.Workspace && _layerPolicy.FindUserOnlySection(path) is { } protectedSection)
            throw UserLayerOnlyError(protectedSection);

        if (_fieldsByKeyPath.ContainsKey(edit.KeyPath))
            return path;

        if (path.All(segment => segment.Length > 0)
            && _objectFields.Any(f => edit.KeyPath.StartsWith(f.KeyPath + ".", StringComparison.Ordinal)))
        {
            return path;
        }

        throw new ConfigWriteException(
            ConfigWriteErrorCode.ConfigSchemaUnknownKey,
            $"'{edit.KeyPath}' is not a configuration key.");
    }

    private static void ApplyEdit(JsonObject layer, string[] path, ConfigEdit edit)
    {
        try
        {
            if (edit.Value is null)
                ConfigJsonPath.Remove(layer, path);
            else if (edit.MergeStrategy == ConfigMergeStrategy.Upsert)
                ConfigJsonPath.Upsert(layer, path, edit.Value.DeepClone());
            else
                ConfigJsonPath.Set(layer, path, edit.Value.DeepClone());
        }
        catch (InvalidDataException)
        {
            throw new ConfigWriteException(
                ConfigWriteErrorCode.ConfigValidationError,
                $"'{edit.KeyPath}' cannot be written because a parent value is not an object.");
        }
    }

    private List<(ConfigFieldDescriptor Field, object? Value)> Diff(AppConfig previous, AppConfig next)
    {
        var changed = new List<(ConfigFieldDescriptor, object?)>();
        foreach (var field in _fields)
        {
            var before = TrySerialize(field, previous);
            object? value;
            JsonNode? after;
            try
            {
                value = field.Get(next);
                after = Serialize(field, value);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException)
            {
                var path = ConfigJsonPath.Split(field.KeyPath);
                if (_layerPolicy.FindUserOnlySection(path) != null)
                {
                    if (!before.Failed || ExtensionSectionChanged(previous, next, path[0]))
                        throw ValidationError($"'{field.KeyPath}' has an invalid configuration value.");
                    continue;
                }
                if (before.Failed)
                    continue;
                throw ValidationError($"'{field.KeyPath}' is invalid: {ex.Message}");
            }

            if (before.Failed || !JsonNode.DeepEquals(before.Node, after))
                changed.Add((field, value));
        }

        return changed;
    }

    private static bool ExtensionSectionChanged(AppConfig previous, AppConfig next, string section)
    {
        static JsonElement Value(AppConfig config, string name) =>
            config.ExtensionData?.FirstOrDefault(pair => pair.Key.Equals(name, StringComparison.OrdinalIgnoreCase)).Value
            ?? default;

        var before = Value(previous, section);
        var after = Value(next, section);
        if (before.ValueKind == JsonValueKind.Undefined || after.ValueKind == JsonValueKind.Undefined)
            return before.ValueKind != after.ValueKind;
        return !JsonElement.DeepEquals(before, after);
    }

    private static (bool Failed, JsonNode? Node) TrySerialize(ConfigFieldDescriptor field, AppConfig config)
    {
        try
        {
            return (false, Serialize(field, field.Get(config)));
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException)
        {
            return (true, null);
        }
    }

    private void Validate(
        AppConfig previous,
        AppConfig candidate,
        IEnumerable<(ConfigFieldDescriptor Field, object? Value)> changed,
        IReadOnlyList<string> editedKeyPaths)
    {
        foreach (var (field, value) in changed)
        {
            if (CheckField(field, value) is { } error)
                throw ValidationError(error);
        }

        foreach (var (keyPath, validator) in _validators)
        {
            if (editedKeyPaths.Any(p => p == keyPath || p.StartsWith(keyPath + ".", StringComparison.Ordinal))
                && validator(previous, candidate) is { } error)
            {
                throw ValidationError(error);
            }
        }
    }

    private static string? CheckField(ConfigFieldDescriptor field, object? value)
    {
        if (value is null)
            return null;

        if (value is int or long or short or byte or double or float or decimal)
        {
            var number = Convert.ToDouble(value, CultureInfo.InvariantCulture);
            if (field.Min is { } min && number < min)
                return $"'{field.KeyPath}' must be at least {min.ToString(CultureInfo.InvariantCulture)}.";
            if (field.Max is { } max && number > max)
                return $"'{field.KeyPath}' must be at most {max.ToString(CultureInfo.InvariantCulture)}.";
        }

        if (field.Options is { Count: > 0 } options
            && value is string or Enum
            && !options.Contains(value.ToString(), StringComparer.OrdinalIgnoreCase))
        {
            return $"'{field.KeyPath}' must be one of: {string.Join(", ", options)}.";
        }

        return value is IConfigValueValidator validator && validator.Validate() is { } error
            ? $"'{field.KeyPath}': {error}"
            : null;
    }

    private ConfigOverriddenMetadata? FindOverride(
        IReadOnlyList<string> keyPaths,
        JsonObject user,
        JsonObject workspace,
        JsonObject effectiveWorkspace)
    {
        foreach (var keyPath in keyPaths)
        {
            var path = ConfigJsonPath.Split(keyPath);
            if (!ConfigJsonPath.TryGet(effectiveWorkspace, path, out _))
                continue;
            ConfigJsonPath.TryGet(Mask(Effective(user, effectiveWorkspace)), path, out var effectiveValue);
            return new ConfigOverriddenMetadata(
                $"'{keyPath}' is overridden by the workspace configuration.",
                LayerInfo(ConfigLayerType.Workspace, workspace),
                effectiveValue?.DeepClone());
        }

        return null;
    }

    private async Task DispatchSubsystemsAsync(
        IEnumerable<ConfigFieldDescriptor> changed,
        bool forceThreadAgents,
        CancellationToken cancellationToken)
    {
        var groups = changed
            .Where(f => f.Reload == ReloadBehavior.SubsystemRestart && f.SubsystemKey != null)
            .GroupBy(f => f.SubsystemKey!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Select(f => f.KeyPath).ToArray(), StringComparer.Ordinal);
        if (forceThreadAgents)
            groups.TryAdd(ConfigurationSubsystems.ThreadAgents, []);
        foreach (var (key, keyPaths) in groups)
        {
            if (_subsystemHandlers.TryGetValue(key, out var handler))
                await handler(keyPaths, cancellationToken).ConfigureAwait(false);
        }
    }

    private ConfigLayerType ResolveWriteTarget(IReadOnlyList<ConfigEdit> edits, string? filePath)
    {
        var target = ResolveTarget(filePath);
        if (edits.Any(e => ProviderConfiguration.IsProviderKeyPath(e.KeyPath)))
            CheckProviderTarget(target);
        return target;
    }

    private static void CheckProviderTarget(ConfigLayerType target)
    {
        if (target != ConfigLayerType.User)
            throw ValidationError("'Providers' can only be written to the user layer.");
    }

    private static IReadOnlyList<string> ChangeRegions(string[] changedKeyPaths) =>
        changedKeyPaths.Contains(ProviderConfiguration.KeyPath)
            ? [.. changedKeyPaths, ConfigChangeRegions.ProviderRegistry]
            : changedKeyPaths;

    private ConfigLayerType ResolveTarget(string? filePath)
    {
        if (filePath == null)
            return ConfigLayerType.User;

        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        var fullPath = Path.GetFullPath(filePath);
        if (string.Equals(fullPath, _workspaceConfigPath, comparison))
            return ConfigLayerType.Workspace;
        if (string.Equals(fullPath, _userConfigPath, comparison))
            return ConfigLayerType.User;

        throw new ConfigWriteException(
            ConfigWriteErrorCode.ConfigLayerReadonly,
            $"'{filePath}' is not a writable configuration layer.");
    }

    private JsonObject Effective(JsonObject user, JsonObject workspace)
    {
        var effective = AppConfig.MergeNodes(_defaults, AppConfig.MergeNodes(user, workspace));
        AppConfig.ExpandEnvironmentVariables(effective);
        return (JsonObject)effective;
    }

    private AppConfig Build(JsonObject user, JsonObject workspace)
    {
        try
        {
            var merged = AppConfig.MergeNodes(user, _layerPolicy.FilterWorkspace(workspace));
            AppConfig.ExpandEnvironmentVariables(merged);
            return merged.Deserialize<AppConfig>(AppConfig.SerializerOptions) ?? new AppConfig();
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException)
        {
            throw ValidationError($"The configuration is invalid: {ex.Message}");
        }
    }

    private AppConfig? TryBuild(JsonObject user, JsonObject workspace)
    {
        try
        {
            return Build(user, workspace);
        }
        catch (ConfigWriteException)
        {
            return null;
        }
    }

    private JsonObject Mask(JsonObject node)
    {
        var copy = (JsonObject)node.DeepClone();
        ConfigSchemaUtilities.MaskSensitiveKeys(copy, _sensitiveKeys);
        return copy;
    }

    private ConfigLayerInfo LayerInfo(ConfigLayerType type, JsonObject content) =>
        new(type, type == ConfigLayerType.User ? _userConfigPath : _workspaceConfigPath, ConfigJsonPath.Version(content));

    private static (DateTime WriteTime, long Length)? FileStamp(string path)
    {
        var info = new FileInfo(path);
        return info.Exists ? (info.LastWriteTimeUtc, info.Length) : null;
    }

    private static JsonObject? TryReadLayer(string path)
    {
        try
        {
            return ReadLayer(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or InvalidDataException)
        {
            return null;
        }
    }

    private static JsonObject ReadLayer(string path) =>
        File.Exists(path)
            ? JsonNode.Parse(File.ReadAllText(path)) as JsonObject
              ?? throw new InvalidDataException("The configuration root must be an object.")
            : new JsonObject();

    private static JsonNode? Serialize(ConfigFieldDescriptor field, object? value) =>
        JsonSerializer.SerializeToNode(value, field.ValueType, AppConfig.SerializerOptions);

    private static bool IsObjectValued(Type type)
    {
        type = Nullable.GetUnderlyingType(type) ?? type;
        if (type.IsPrimitive || type.IsEnum || type == typeof(string) || type == typeof(decimal)
            || type == typeof(TimeSpan) || type == typeof(DateTime) || type == typeof(DateTimeOffset) || type == typeof(Guid))
        {
            return false;
        }

        return typeof(IDictionary).IsAssignableFrom(type) || !typeof(IEnumerable).IsAssignableFrom(type);
    }

    private static string LayerName(ConfigLayerType type) => type == ConfigLayerType.User ? "user" : "workspace";

    private static ConfigWriteException UserLayerOnlyError(string section) =>
        ValidationError($"'{section}' can only be written to the user layer.");

    private static ConfigWriteException ValidationError(string message) =>
        new(ConfigWriteErrorCode.ConfigValidationError, message);

    private sealed record LayerEdit(JsonObject Edited, IReadOnlyList<string>? EditedKeyPaths);

    private sealed record WriteOutcome(
        IReadOnlyList<(ConfigFieldDescriptor Field, object? Value)> Changed,
        string Version,
        ConfigOverriddenMetadata? Overridden,
        JsonObject UserLayer,
        (DateTime WriteTime, long Length)? UserStamp);
}
