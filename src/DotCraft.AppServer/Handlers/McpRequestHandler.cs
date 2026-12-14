using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Tools;
using ModelContextProtocol.Protocol;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using McpServerOrigin = DotCraft.Mcp.McpServerOrigin;

namespace DotCraft.AppServer;

internal sealed class McpRequestHandler(
    McpClientManager? mcpClientManager,
    AppServerMcpConfigService configService,
    IAppServerTransport transport,
    IAppConfigMonitor? appConfigMonitor,
    IThreadToolDispatchService? threadToolDispatcher,
    IThreadToolSnapshotService? threadToolSnapshots,
    IThreadMcpRuntimeService? threadMcpRuntimeService,
    IThreadAgentRefreshService? threadAgentRefreshService) : IAppServerDomainHandler
{
    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Protocol.AppServer.AppServerRpc.McpList, HandleMcpListAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpGet, HandleMcpGetAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpUpsert, HandleMcpUpsertAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpRemove, HandleMcpRemoveAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpTest, HandleMcpTestAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpServerStatusList, HandleMcpServerStatusListAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpServerResourceRead, HandleMcpServerResourceReadAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpServerToolCall, HandleMcpServerToolCallAsync);
        table.Map(Protocol.AppServer.AppServerRpc.McpServerOAuthLogin, HandleMcpServerOAuthLoginAsync);
        table.Map(Protocol.AppServer.AppServerRpc.ConfigMcpServerReload, HandleMcpServerReloadAsync);
    }

    private async Task<object?> HandleMcpListAsync(AppServerTypedRequest<Protocol.RpcEmpty> request, CancellationToken ct)
    {
        _ = request;
        configService.EnsureManagementAvailable();
        var servers = await mcpClientManager!.ListConfigsAsync(ct);
        return new Contract.McpListResult
        {
            Servers = new Protocol.Optional<IReadOnlyList<Contract.McpServerConfig>>(
                servers.Select(server => McpContractMapper.ToContract(Stored(server))).ToArray())
        };
    }

    private async Task<object?> HandleMcpGetAsync(AppServerTypedRequest<Contract.McpGetParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var name = ValueOrDefault(p.Name);
        configService.EnsureManagementAvailable();
        if (string.IsNullOrWhiteSpace(name))
            throw AppServerErrors.InvalidParams("'name' is required.");

        var server = await mcpClientManager!.GetConfigAsync(name, ct);
        if (server == null)
            throw AppServerErrors.McpServerNotFound(name);

        return new Contract.McpGetResult { Server = McpContractMapper.ToContract(Stored(server)) };
    }

    // The runtime holds expanded values; editable projections return the stored declaration so a client
    // that saves what it read never writes resolved environment references back to disk.
    private McpServerConfig Stored(McpServerConfig server) =>
        server.ReadOnly ? server : configService.GetScoped(server.Origin.Kind, server.Name) ?? server;

    private async Task<object?> HandleMcpUpsertAsync(AppServerTypedRequest<Contract.McpUpsertParams> request, CancellationToken ct)
    {
        var p = request.Params;
        configService.EnsureManagementAvailable();
        var serverContract = Require(p.Server, "'server' is required.");
        McpContractMapper.ValidateContract(serverContract);

        var scopedExisting = configService.GetScoped(p.Scope, ValueOrDefault(serverContract.Name) ?? string.Empty);
        var server = McpContractMapper.FromContract(serverContract, scopedExisting);
        try { server.ValidateOAuth(); }
        catch (InvalidOperationException ex) { throw AppServerErrors.McpServerValidationFailed(ex.Message); }
        server.Origin = new McpServerOrigin { Kind = p.Scope };

        var existing = await mcpClientManager!.GetConfigAsync(server.Name, ct);
        if (existing?.ReadOnly == true)
            throw AppServerErrors.McpServerReadOnly(server.Name);

        configService.UpsertScoped(p.Scope, server);
        await configService.ReloadAsync(ct);
        threadAgentRefreshService?.InvalidateThreadAgents();
        appConfigMonitor?.NotifyChanged(
            Protocol.AppServer.AppServerMethodNames.McpUpsert,
            [ConfigChangeRegions.Mcp]);

        var updated = await mcpClientManager.GetConfigAsync(server.Name, ct) ?? server;
        return new Contract.McpUpsertResult { Server = McpContractMapper.ToContract(Stored(updated)) };
    }

    private async Task<object?> HandleMcpRemoveAsync(AppServerTypedRequest<Contract.McpRemoveParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var name = ValueOrDefault(p.Name);
        configService.EnsureManagementAvailable();
        if (string.IsNullOrWhiteSpace(name))
            throw AppServerErrors.InvalidParams("'name' is required.");

        var existing = await mcpClientManager!.GetConfigAsync(name, ct);
        if (existing == null)
            throw AppServerErrors.McpServerNotFound(name);
        if (existing.ReadOnly)
            throw AppServerErrors.McpServerReadOnly(name);

        if (!configService.RemoveScoped(p.Scope, name)) throw AppServerErrors.McpServerNotFound(name);
        await configService.ReloadAsync(ct);
        threadAgentRefreshService?.InvalidateThreadAgents();
        appConfigMonitor?.NotifyChanged(
            Protocol.AppServer.AppServerMethodNames.McpRemove,
            [ConfigChangeRegions.Mcp]);
        return new Contract.McpRemoveResult { Removed = true };
    }

    private async Task<object?> HandleMcpTestAsync(AppServerTypedRequest<Contract.McpTestParams> request, CancellationToken ct)
    {
        var p = request.Params;
        if (mcpClientManager == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpTest);

        var serverContract = Require(p.Server, "'server' is required.");
        McpContractMapper.ValidateContract(serverContract);
        var existing = await mcpClientManager.GetConfigAsync(ValueOrDefault(serverContract.Name) ?? string.Empty, ct);
        var server = McpContractMapper.FromContract(serverContract, existing);
        try { server.ValidateOAuth(); }
        catch (InvalidOperationException ex) { throw AppServerErrors.McpServerValidationFailed(ex.Message); }
        var status = await mcpClientManager.TestAsync(server, ct);
        return new Contract.McpTestResult
        {
            Success = string.Equals(status.StartupState, "ready", StringComparison.OrdinalIgnoreCase),
            ErrorCode = status.LastError == null ? null : "McpServerTestFailed",
            ErrorMessage = status.LastError,
            ToolCount = string.Equals(status.StartupState, "ready", StringComparison.OrdinalIgnoreCase) ? status.ToolCount : null
        };
    }

    private async Task<object?> HandleMcpServerStatusListAsync(AppServerTypedRequest<Contract.McpServerStatusListParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var detail = ValueOrDefault(p.Detail);
        var threadId = ValueOrDefault(p.ThreadId);
        if (mcpClientManager == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpServerStatusList);
        if (detail is not null && detail is not "full" and not "toolsAndAuthOnly")
            throw AppServerErrors.InvalidParams("'detail' must be 'full' or 'toolsAndAuthOnly'.");

        var threadManager = await GetThreadRuntimeAsync(threadId, Contract.AppServerMethodNames.McpServerStatusList, ct);
        var includeFullInventory = detail is null or "full";
        if (threadManager != null)
        {
            var (page, next) = GetPage(await threadManager.ListStatusesAsync(ct), p, static status => status.Name);
            await Task.WhenAll(page.Where(static status => status.Enabled)
                .Select(status => threadManager.EnsureServerReadyAsync(status.Name, ct)));

            var names = page.Select(static status => status.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var current = (await threadManager.ListStatusesAsync(ct)).Where(status => names.Contains(status.Name)).ToArray();
            return await BuildStatusListAsync(threadManager, current, next, includeFullInventory, ct);
        }

        var (servers, nextCursor) = GetPage(await mcpClientManager.ListConfigsAsync(ct), p, static server => server.Name);
        await using var temporary = await mcpClientManager.OpenTemporaryAsync(servers, ct);
        return await BuildStatusListAsync(temporary, await temporary.ListStatusesAsync(ct), nextCursor, includeFullInventory, ct);
    }

    private static async Task<Contract.McpServerStatusListResult> BuildStatusListAsync(
        McpClientManager effectiveManager,
        IReadOnlyList<McpServerStatusSnapshot> page,
        string? nextCursor,
        bool includeFullInventory,
        CancellationToken ct)
    {
        if (includeFullInventory)
        {
            await Task.WhenAll(page
                .Where(static status => string.Equals(status.StartupState, "ready", StringComparison.Ordinal))
                .Select(status => RefreshOptionalInventoryAsync(effectiveManager, status.Name, ct)));
        }
        var data = new List<Contract.McpServerRuntimeStatus>(page.Count);
        foreach (var status in page)
        {
            var inventory = await effectiveManager.GetInventoryAsync(status.Name, ct);
            var resources = includeFullInventory
                ? inventory?.Resources.Select(ToRequiredElement).ToArray() ?? []
                : [];
            var resourceTemplates = includeFullInventory
                ? inventory?.ResourceTemplates.Select(ToRequiredElement).ToArray() ?? []
                : [];
            var tools = inventory?.Tools.ToDictionary(
                            static tool => tool.Name,
                            static tool => new Contract.McpRuntimeTool
                            {
                                Name = tool.Name,
                                Description = tool.Description,
                                InputSchema = tool.JsonSchema,
                                OutputSchema = tool.ReturnJsonSchema
                            },
                            StringComparer.Ordinal)
                        ?? new Dictionary<string, Contract.McpRuntimeTool>(StringComparer.Ordinal);
            data.Add(new Contract.McpServerRuntimeStatus
            {
                Name = status.Name,
                DeclaredName = status.Origin.DeclaredName ?? status.Name,
                RuntimeName = status.Name,
                Enabled = status.Enabled,
                StartupState = status.StartupState,
                LastError = status.LastError,
                AuthState = string.Equals(status.AuthStatus, McpAuthenticationStatuses.NotLoggedIn, StringComparison.Ordinal)
                    ? "loginRequired"
                    : "notRequired",
                ServerInfo = inventory?.ServerInfo is null ? null : ToElement(inventory.ServerInfo),
                ServerCapabilities = inventory?.ServerCapabilities is null ? null : ToElement(inventory.ServerCapabilities),
                Tools = new Protocol.Optional<IReadOnlyDictionary<string, Contract.McpRuntimeTool>>(tools),
                Resources = new Protocol.Optional<IReadOnlyList<JsonElement>>(resources),
                ResourceTemplates = new Protocol.Optional<IReadOnlyList<JsonElement>>(resourceTemplates),
                AuthStatus = status.AuthStatus,
                Transport = status.Transport,
                ToolCount = status.ToolCount,
                ResourceCount = resources.Length,
                ResourceTemplateCount = resourceTemplates.Length,
                Generation = await effectiveManager.GetGenerationAsync(status.Name, ct),
                Origin = McpContractMapper.ToContract(status.Origin),
                FailureReason = status.FailureReason
            });
        }

        return new Contract.McpServerStatusListResult
        {
            Data = new Protocol.Optional<IReadOnlyList<Contract.McpServerRuntimeStatus>>(data),
            NextCursor = nextCursor
        };
    }

    private async Task<object?> HandleMcpServerResourceReadAsync(AppServerTypedRequest<Contract.McpServerResourceReadParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var serverName = ValueOrDefault(p.Server) ?? string.Empty;
        var uri = ValueOrDefault(p.Uri) ?? string.Empty;
        var threadId = ValueOrDefault(p.ThreadId);
        EnsureRuntimeCallParams(serverName, uri, "uri");
        if (mcpClientManager == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpServerResourceRead);

        var threadManager = await GetThreadRuntimeAsync(threadId, Contract.AppServerMethodNames.McpServerResourceRead, ct);
        ReadResourceResult result;
        if (threadManager != null)
        {
            result = await threadManager.ReadResourceAsync(serverName, uri, ct);
        }
        else
        {
            var server = await mcpClientManager.GetConfigAsync(serverName, ct)
                         ?? throw AppServerErrors.McpServerNotFound(serverName);
            await using var temporary = await mcpClientManager.OpenTemporaryAsync([server], ct);
            result = await temporary.ReadResourceAsync(serverName, uri, ct);
        }
        return new Contract.McpServerResourceReadResult { Contents = ToElement(result.Contents) };
    }

    private async Task<object?> HandleMcpServerToolCallAsync(AppServerTypedRequest<Contract.McpServerToolCallParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var threadId = ValueOrDefault(p.ThreadId) ?? string.Empty;
        var serverName = ValueOrDefault(p.Server) ?? string.Empty;
        var toolName = ValueOrDefault(p.Tool) ?? string.Empty;
        if (string.IsNullOrWhiteSpace(threadId))
            throw AppServerErrors.InvalidParams("'threadId' is required.");
        EnsureRuntimeCallParams(serverName, toolName, "tool");
        if (mcpClientManager == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpServerToolCall);

        if (threadToolDispatcher == null || threadToolSnapshots == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpServerToolCall);

        var arguments = new JsonObject();
        var contractArguments = ValueOrDefault(p.Arguments);
        if (contractArguments != null)
        {
            foreach (var (name, value) in contractArguments)
                arguments[name] = JsonNode.Parse(value.GetRawText());
        }

        if (threadMcpRuntimeService != null
            && await threadMcpRuntimeService.GetEffectiveMcpRuntimeAsync(threadId, ct) is { } manager)
            await manager.EnsureServerReadyAsync(serverName, ct);

        var snapshot = await threadToolSnapshots.GetEffectiveToolSnapshotAsync(threadId, ct);
        var registration = snapshot.Registrations.Values.SingleOrDefault(candidate =>
            candidate.Definition.Id.Kind == ToolSourceKind.Mcp
            && McpToolRouting.ServerName(candidate) == serverName
            && candidate.Definition.Id.SourceToolId.Value == toolName);
        var dispatched = registration is null
            ? ToolExecutionResult.Failed(new ToolError(ToolErrorCodes.NotFound, "The MCP tool is not registered in this thread."))
            : await threadToolDispatcher.DispatchThreadToolAsync(
                threadId, registration.Definition.Name, arguments,
                $"host_{Guid.NewGuid():N}", ToolInvocationAudience.Host, ct);
        var result = dispatched.RawSourceResult is { } raw
            ? raw.Deserialize<CallToolResult>(SessionWireJsonOptions.Default)
            : null;
        return new Contract.McpServerToolCallResult
        {
            Content = ToElement(result != null
                ? result.Content
                : dispatched.Content == null
                    ? null
                    : new object[] { new { type = "text", text = dispatched.Content } }),
            StructuredContent = ToElement(result != null ? result.StructuredContent : dispatched.StructuredContent),
            IsError = result?.IsError ?? !dispatched.Success,
            Meta = ToElement(result != null ? result.Meta : dispatched.Meta)
        };
    }

    private async Task<object?> HandleMcpServerReloadAsync(AppServerTypedRequest<Protocol.RpcEmpty> request, CancellationToken ct)
    {
        _ = request;
        configService.EnsureManagementAvailable();
        var workspaceServers = await configService.GetWorkspaceServersAsync(ct);
        await configService.RefreshEffectiveServersAsync(workspaceServers, ct);
        threadAgentRefreshService?.InvalidateThreadAgents();
        return new Contract.McpServerReloadResult();
    }

    private async Task<object?> HandleMcpServerOAuthLoginAsync(AppServerTypedRequest<Contract.McpServerOAuthLoginParams> request, CancellationToken ct)
    {
        var p = request.Params;
        var name = ValueOrDefault(p.Name) ?? string.Empty;
        var threadId = ValueOrDefault(p.ThreadId);
        if (string.IsNullOrWhiteSpace(name))
            throw AppServerErrors.InvalidParams("'name' is required.");
        if (mcpClientManager == null)
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.McpServerOAuthLogin);

        var threadManager = await GetThreadRuntimeAsync(threadId, Contract.AppServerMethodNames.McpServerOAuthLogin, ct);
        var owner = threadManager ?? mcpClientManager;
        var server = await owner.GetConfigAsync(name, ct)
                     ?? throw AppServerErrors.McpServerNotFound(name);
        await using var temporary = threadManager == null
            ? await mcpClientManager.OpenTemporaryAsync([server], ct)
            : null;
        if (threadManager != null)
            await threadManager.EnsureServerReadyAsync(server.Name, ct);
        var runtimeStatus = (await (temporary ?? owner).ListStatusesAsync(ct))
            .FirstOrDefault(status => string.Equals(status.Name, name, StringComparison.OrdinalIgnoreCase));
        if (runtimeStatus == null
            || !string.Equals(runtimeStatus.AuthStatus, McpAuthenticationStatuses.NotLoggedIn, StringComparison.Ordinal))
        {
            throw AppServerErrors.InvalidRequest(
                $"MCP server '{name}' does not currently require OAuth authentication.");
        }
        var authorizationUrl = await McpOAuthLoginCoordinator.BeginAsync(
            server,
            ValueOrDefault(p.Scopes)?.ToList(),
            ValueOrDefault(p.TimeoutSecs),
            owner.UserDataPath,
            async (success, error) =>
            {
                if (success)
                {
                    try
                    {
                        if (threadManager != null)
                            await threadManager.UpsertAsync(server, CancellationToken.None);
                        threadAgentRefreshService?.InvalidateThreadAgents();
                    }
                    catch (Exception reloadError)
                    {
                        success = false;
                        error = reloadError.Message;
                    }
                }

                await transport.NotifyContractAsync(
                    Contract.AppServerRpc.McpServerOAuthLoginCompleted,
                    new Contract.McpServerOAuthLoginCompletedNotification
                    {
                        Name = server.Name,
                        ThreadId = threadId,
                        Success = success,
                        Error = error
                    },
                    CancellationToken.None);
            },
            ct);

        return new Contract.McpServerOAuthLoginResult { AuthorizationUrl = authorizationUrl };
    }

    private async Task<McpClientManager?> GetThreadRuntimeAsync(string? threadId, string method, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(threadId))
            return null;
        if (threadMcpRuntimeService == null)
            throw AppServerErrors.MethodNotFound(method);
        return await threadMcpRuntimeService.GetEffectiveMcpRuntimeAsync(threadId, ct)
               ?? throw AppServerErrors.MethodNotFound(method);
    }

    private static (T[] Page, string? NextCursor) GetPage<T>(
        IReadOnlyList<T> items, Contract.McpServerStatusListParams parameters, Func<T, string> runtimeName)
    {
        if (ValueOrDefault(parameters.ServerName) is { } name)
            items = items.Where(item => string.Equals(runtimeName(item), name, StringComparison.OrdinalIgnoreCase)).ToArray();

        var cursor = ValueOrDefault(parameters.Cursor);
        var limit = Math.Clamp(ValueOrDefault(parameters.Limit) ?? 100, 1, 500);
        var start = 0;
        if (!string.IsNullOrWhiteSpace(cursor)
            && (!int.TryParse(cursor, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out start) || start < 0 || start > items.Count))
            throw AppServerErrors.InvalidParams("'cursor' is invalid.");
        var page = items.Skip(start).Take(limit).ToArray();
        var next = start + page.Length;
        return (page, next < items.Count ? next.ToString(System.Globalization.CultureInfo.InvariantCulture) : null);
    }

    private static async Task RefreshOptionalInventoryAsync(
        McpClientManager manager,
        string serverName,
        CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            await manager.RefreshResourceInventoryAsync(serverName, timeout.Token);
        }
        catch
        {
            // Resource inventory is optional: a timeout or failure leaves it empty without affecting readiness.
        }
    }

    private static void EnsureRuntimeCallParams(string server, string value, string valueName)
    {
        if (string.IsNullOrWhiteSpace(server))
            throw AppServerErrors.InvalidParams("'server' is required.");
        if (string.IsNullOrWhiteSpace(value))
            throw AppServerErrors.InvalidParams($"'{valueName}' is required.");
    }

    private static T? ValueOrDefault<T>(Protocol.Optional<T> value) =>
        value.IsSet ? value.Value : default;

    private static T Require<T>(Protocol.Optional<T> value, string message)
        where T : class =>
        value.IsSet && value.Value is { } present ? present : throw AppServerErrors.InvalidParams(message);

    private static JsonElement? ToElement(object? value) =>
        value is null ? null : JsonSerializer.SerializeToElement(value, SessionWireJsonOptions.Default);

    private static JsonElement ToRequiredElement(object value) =>
        JsonSerializer.SerializeToElement(value, SessionWireJsonOptions.Default);
}
