using System.Text;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Contract = DotCraft.Protocol.AppServer;
using SessionThread = DotCraft.Sessions.SessionThread;

namespace DotCraft.AppServer;

internal sealed class AppServerThreadWireProjector(
    ISessionService sessionService,
    AppServerConnection connection,
    IAppConfigMonitor? appConfigMonitor,
    PlanStore? planStore,
    IReadOnlyList<IThreadOriginPresentationProvider>? originPresentationProviders,
    string? workspaceDataPath)
{
    public async Task<SessionWireThread> ProjectAsync(
        SessionThread thread,
        bool includeTurns,
        bool filterToolExecutions,
        CancellationToken ct)
    {
        var wire = string.IsNullOrWhiteSpace(workspaceDataPath)
            ? thread.ToWire(includeTurns)
            : thread.ToWire(workspaceDataPath, includeTurns);
        if (filterToolExecutions)
            wire = FilterToolExecutionItemsForConnection(wire);
        return await EnrichAsync(
            WithRuntimeSnapshot(WithContextUsage(wire, thread), thread),
            thread,
            ct);
    }

    public async Task<SessionWireThread> ProjectHeaderAsync(ThreadHistorySnapshot snapshot, CancellationToken ct)
    {
        var thread = snapshot.Thread;
        var wire = thread.ToWire(includeTurns: false) with
        {
            Runtime = snapshot.PersistedRuntime.ToWireRuntimeState()
        };
        wire = await WithPlanAsync(WithContextUsage(wire, thread), thread.Id, ct);
        wire = wire with { ReadState = await sessionService.GetThreadReadStateAsync(thread, ct) };
        return await EnrichAsync(wire, thread, ct);
    }

    public async Task<IReadOnlyDictionary<string, Contract.ThreadReadState>?> GetReadStatesAsync(
        IReadOnlyList<ThreadSummary> page,
        CancellationToken ct)
    {
        var states = await sessionService.GetThreadReadStatesAsync(page, ct);
        return states?.ToDictionary(
            static entry => entry.Key,
            static entry => AppServerContractMapper.ToContract(entry.Value),
            StringComparer.Ordinal);
    }

    public async Task<SessionWireThread> EnrichAsync(
        SessionWireThread wire,
        SessionThread thread,
        CancellationToken ct)
    {
        return await HydrateThreadGoalAsync(
            WithOriginPresentation(wire),
            ct).ConfigureAwait(false);
    }

    public SessionWireThread EnrichForNotification(SessionWireThread wire) => WithOriginPresentation(wire);

    public Task<ThreadGoalSnapshot?> TryGetGoalSnapshotAsync(string threadId, CancellationToken ct) =>
        TryReadGoalSnapshotAsync(() => sessionService.GetStoredThreadGoalAsync(threadId, ct));

    private async Task<ThreadGoalSnapshot?> TryReadGoalSnapshotAsync(Func<Task<ThreadGoal?>> readGoal)
    {
        if (!GoalsCapabilityEnabled())
            return null;

        try
        {
            var goal = await readGoal();
            return goal is null ? null : ThreadGoalSnapshot.FromGoal(goal);
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    public async Task EnrichSummaryAsync(ThreadSummary summary, CancellationToken ct)
    {
        summary.Goal = await TryReadGoalSnapshotAsync(() => sessionService.GetStoredThreadGoalAsync(summary.Id, ct));
        summary.OriginPresentation = ResolveOriginPresentation(
            summary.Id,
            summary.WorkspacePath,
            summary.OriginChannel,
            summary.ChannelContext);
    }

    public bool GoalsCapabilityEnabled()
    {
        var config = appConfigMonitor?.Current ?? new AppConfig();
        return config.Goals.Enabled;
    }

    public SessionWireThread FilterToolExecutionItemsForConnection(SessionWireThread wire)
    {
        if (connection.SupportsToolExecutionLifecycle || wire.Turns is null)
            return wire;

        foreach (var turn in wire.Turns)
            turn.Items?.RemoveAll(item => item.Type == ItemType.ToolExecution);
        return wire;
    }

    public IReadOnlyList<(string TurnId, SessionWireItem Item)> ProjectHistoryItems(
        IReadOnlyList<ThreadHistoryItem> entries) =>
        entries
            .Where(entry => connection.SupportsToolExecutionLifecycle || entry.Item.Type != ItemType.ToolExecution)
            .Select(entry => (entry.TurnId, DeferImagesForHistory(entry.TurnId, entry.Item).ToWire()))
            .ToList();

    public SessionWireTurn ProjectHistoryTurn(SessionTurn turn, ThreadObservationView view)
    {
        var header = turn.ToWire(includeItems: false);
        if (view == ThreadObservationView.Metadata)
            return header;

        var items = view == ThreadObservationView.Summary ? DeferFileChanges(turn.Items) : turn.Items;
        return header with
        {
            Items = items
                .Where(item => connection.SupportsToolExecutionLifecycle || item.Type != ItemType.ToolExecution)
                .Select(item => DeferImagesForHistory(turn.Id, item).ToWire()).ToList()
        };
    }

    private static List<SessionItem> DeferFileChanges(List<SessionItem> items)
    {
        List<SessionItem>? projected = null;
        var fileCalls = new Dictionary<string, bool>(StringComparer.Ordinal);
        var patches = new List<(string Path, string Diff, JsonObject Summary)>();
        for (var index = 0; index < items.Count; index++)
        {
            var item = items[index];
            if (item.AsToolResult is not { } result || result.StructuredContent is not JsonObject content
                || content["kind"] is not JsonValue kind || !kind.TryGetValue<string>(out var type) || type != "fileChange"
                || content["changes"] is not JsonArray changes)
                continue;

            var compact = CopyExcept(content, "changes");
            compact["diffDeferred"] = true;
            var entries = new JsonArray();
            foreach (var change in changes.OfType<JsonObject>())
            {
                var entry = CopyExcept(change, "diff");
                entries.Add(entry);
                if (change["path"] is JsonValue path && path.TryGetValue<string>(out var name)
                    && change["diff"] is JsonValue diff && diff.TryGetValue<string>(out var text))
                    patches.Add((name.Replace('\\', '/'), text, entry));
            }
            compact["changes"] = entries;
            projected ??= [.. items];
            projected[index] = WithPayload(item, result with { StructuredContent = compact });
            fileCalls[result.CallId] = changes.Count == 0;
        }
        if (projected is null)
            return items;

        foreach (var group in patches.GroupBy(patch => patch.Path).Where(group => group.Count() > 1))
        {
            var lines = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var patch in group)
                patch.Summary["lineMap"] = MapPatchLines(patch.Diff, lines);
        }
        for (var index = 0; index < items.Count; index++)
        {
            var item = items[index];
            if (item.AsToolCall is not { } call || !fileCalls.TryGetValue(call.CallId, out var keepPath))
                continue;
            var arguments = new JsonObject();
            if (keepPath && call.Arguments?["path"] is JsonValue path && path.TryGetValue<string>(out var name))
                arguments["path"] = name;
            projected[index] = WithPayload(item, call with { Arguments = arguments });
        }
        return projected;

        static JsonObject CopyExcept(JsonObject source, string key) =>
            new(source.Where(pair => pair.Key != key)
                .Select(pair => KeyValuePair.Create(pair.Key, pair.Value?.DeepClone())));
    }

    private static string? MapPatchLines(string diff, Dictionary<string, int> lines)
    {
        var map = new StringBuilder();
        using var reader = new StringReader(diff);
        while (reader.ReadLine() is { } line)
        {
            if (line.StartsWith("@@ -", StringComparison.Ordinal) && line.EndsWith(" @@", StringComparison.Ordinal))
                map.Append(line).Append('\n');
            else if (map.Length > 0 && line.Length > 0 && line[0] is ' ' or '+' or '-')
            {
                var text = line[1..];
                if (!lines.TryGetValue(text, out var id))
                    lines[text] = id = lines.Count;
                map.Append(line[0]).Append(id).Append('\n');
            }
            else if (map.Length > 0 && line.StartsWith('\\'))
                map.Append("\\ No newline at end of file\n");
        }
        return map.Length == 0 ? null : map.ToString();
    }

    private static SessionItem DeferImagesForHistory(string turnId, SessionItem item)
    {
        switch (item.Payload)
        {
            case ImageGenerationPayload image when !string.IsNullOrWhiteSpace(image.Result):
            {
                var mediaType = string.IsNullOrWhiteSpace(image.MediaType) ? "image/png" : image.MediaType;
                return WithPayload(item, image with
                {
                    Result = null,
                    ImageRef = new ThreadImageReference(turnId, item.Id, 0, mediaType)
                });
            }
            case ToolResultPayload tool when DeferContentImages(turnId, item.Id, tool.ContentItems) is { } deferred:
                return WithPayload(item, tool with { ContentItems = deferred });
            case McpToolCallPayload mcp when DeferContentImages(turnId, item.Id, mcp.ModelContentItems) is { } deferred:
                return WithPayload(item, mcp with { ModelContentItems = deferred });
            case DynamicToolCallPayload dynamic when DeferContentImages(turnId, item.Id, dynamic.ContentItems) is { } deferred:
                return WithPayload(item, dynamic with { ContentItems = deferred });
            default:
                return item;
        }
    }

    private static SessionItem WithPayload(SessionItem item, object payload) => new()
    {
        Id = item.Id,
        TurnId = item.TurnId,
        Type = item.Type,
        Status = item.Status,
        CreatedAt = item.CreatedAt,
        CompletedAt = item.CompletedAt,
        InvocationOrigin = item.InvocationOrigin,
        InvocationSourceId = item.InvocationSourceId,
        FreeformCall = item.FreeformCall,
        Payload = payload
    };

    private static IReadOnlyList<DotCraft.Plugins.PluginFunctionContentItem>? DeferContentImages(
        string turnId,
        string itemId,
        IReadOnlyList<DotCraft.Plugins.PluginFunctionContentItem>? contentItems)
    {
        if (contentItems is not { Count: > 0 })
            return null;

        List<DotCraft.Plugins.PluginFunctionContentItem>? updated = null;
        for (var i = 0; i < contentItems.Count; i++)
        {
            var entry = contentItems[i];
            if (!string.Equals(entry.Type, "image", StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(entry.DataBase64))
            {
                continue;
            }

            updated ??= [.. contentItems];
            updated[i] = entry with
            {
                DataBase64 = null,
                ImageRef = new ThreadImageReference(
                    turnId,
                    itemId,
                    i,
                    string.IsNullOrWhiteSpace(entry.MediaType) ? "image/png" : entry.MediaType)
            };
        }

        return updated;
    }

    public SessionWireThread WithContextUsage(SessionWireThread wire, SessionThread thread)
    {
        var snapshot = sessionService.TryGetContextUsageSnapshot(thread);
        return snapshot is null ? wire : wire with { ContextUsage = snapshot };
    }

    public SessionWireThread WithRuntimeSnapshot(SessionWireThread wire, SessionThread thread) =>
        wire with { Runtime = sessionService.GetThreadRuntimeSnapshot(thread).ToWireRuntimeState() };

    public async Task<SessionWireThread> WithPlanAsync(
        SessionWireThread wire,
        string threadId,
        CancellationToken ct)
    {
        if (planStore == null)
            return wire;

        var plan = await planStore.LoadStructuredPlanAsync(threadId);
        ct.ThrowIfCancellationRequested();
        return wire with { Plan = plan == null ? null : SessionWireMapper.ToWire(plan) };
    }

    public SessionWireThread WithOriginPresentation(SessionWireThread wire)
    {
        var presentation = ResolveOriginPresentation(
            wire.Id,
            wire.WorkspacePath,
            wire.OriginChannel,
            wire.ChannelContext);
        return presentation is null ? wire : wire with { OriginPresentation = presentation };
    }

    private ThreadOriginPresentationSnapshot? ResolveOriginPresentation(
        string threadId,
        string workspacePath,
        string originChannel,
        string? channelContext)
    {
        if (originPresentationProviders is null || originPresentationProviders.Count == 0)
            return null;

        var context = new ThreadOriginPresentationContext(
            threadId,
            workspacePath,
            originChannel,
            channelContext);
        foreach (var provider in originPresentationProviders)
        {
            var presentation = provider.Resolve(context);
            if (presentation is not null)
                return presentation;
        }

        return null;
    }

    public async Task<SessionWireThread> HydrateThreadGoalAsync(SessionWireThread wire, CancellationToken ct)
    {
        var goal = await TryGetGoalSnapshotAsync(wire.Id, ct);
        return goal is null ? wire : wire with { Goal = goal };
    }
}
