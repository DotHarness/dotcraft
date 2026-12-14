using DotCraft.Mcp;
using DotCraft.Tools;
using DotCraft.Sessions;

namespace DotCraft.AppServer;

internal sealed record McpAppEligibility(
    McpToolCallPayload Payload,
    ToolRegistration Registration,
    McpAppToolMetadata AppMetadata,
    McpClientManager Manager,
    long Generation,
    EffectiveToolSnapshot Snapshot);

internal static class McpAppEligibilityResolver
{
    public static async ValueTask<McpAppEligibility?> ResolveAsync(
        string threadId,
        string turnId,
        SessionItem? item,
        IThreadToolSnapshotService? snapshots,
        IThreadMcpRuntimeService? mcpRuntime,
        CancellationToken cancellationToken)
    {
        if (snapshots is null || mcpRuntime is null)
            return null;

        if (item is null
            || item.Type != ItemType.McpToolCall
            || item.Status != ItemStatus.Completed
            || !string.Equals(item.TurnId, turnId, StringComparison.Ordinal)
            || item.AsMcpToolCall is not { } payload
            || payload.Status is not ("completed" or "failed")
            || string.IsNullOrWhiteSpace(payload.McpAppResourceUri)
            || !Uri.TryCreate(payload.McpAppResourceUri, UriKind.Absolute, out var persistedResourceUri)
            || !string.Equals(persistedResourceUri.Scheme, "ui", StringComparison.OrdinalIgnoreCase))
            return null;

        ToolName canonicalName;
        try
        {
            canonicalName = new ToolName(payload.Namespace, payload.ToolName);
        }
        catch (ArgumentException)
        {
            return null;
        }

        McpClientManager? manager;
        EffectiveToolSnapshot snapshot;
        try
        {
            manager = await mcpRuntime
                .GetEffectiveMcpRuntimeAsync(threadId, cancellationToken)
                .ConfigureAwait(false);
            if (manager is null)
                return null;

            await manager.EnsureServerReadyAsync(payload.Server, cancellationToken).ConfigureAwait(false);
            snapshot = await snapshots
                .GetEffectiveToolSnapshotAsync(threadId, cancellationToken)
                .ConfigureAwait(false);
            var statuses = await manager.ListStatusesAsync(cancellationToken).ConfigureAwait(false);
            if (!statuses.Any(status => status.Enabled && status.StartupState == "ready"
                && string.Equals(status.Name, payload.Server, StringComparison.OrdinalIgnoreCase)))
                return null;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return null;
        }

        if (!snapshot.Registrations.TryGetValue(canonicalName, out var registration)
            || registration.Definition.Id.ToString() != payload.ToolDefinitionId
            || registration.Definition.Id.Kind != ToolSourceKind.Mcp
            || !string.Equals(McpToolRouting.ServerName(registration), payload.Server, StringComparison.Ordinal)
            || !string.Equals(registration.Definition.Id.SourceToolId.Value, payload.SourceToolId, StringComparison.Ordinal)
            || !McpAppMetadataParser.TryGetToolMetadata(registration.Definition, out var appMetadata)
            || appMetadata.ResourceUri is null
            || Uri.Compare(
                    appMetadata.ResourceUri,
                    persistedResourceUri,
                    UriComponents.AbsoluteUri,
                    UriFormat.SafeUnescaped,
                    StringComparison.Ordinal) != 0)
            return null;

        // Binding MCP sessions carry thread-scoped authority. A rebind must not make a result
        // from an older authority revision interactive again.
        if (string.Equals(payload.Origin, "binding", StringComparison.OrdinalIgnoreCase)
            && registration.Binding.Revision != payload.BindingRevision)
            return null;

        if (McpToolRouting.Generation(registration) is not { } generation)
            return null;

        var context = new ToolInvocationContext(
            threadId, turnId, payload.CallId, ToolInvocationAudience.App, canonicalName,
            registration.Definition.Id, registration.Binding.Id, snapshot.Revision, DateTimeOffset.UtcNow);
        var lease = await registration.Binding.Lease.CheckAsync(context, cancellationToken).ConfigureAwait(false);
        if (!lease.IsAvailable)
            return null;

        return new McpAppEligibility(
            payload,
            registration,
            appMetadata,
            manager,
            generation,
            snapshot);
    }
}
