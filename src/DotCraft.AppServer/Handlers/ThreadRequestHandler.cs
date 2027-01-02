using System.Globalization;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Logging;
using DotCraft.Memory;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using Microsoft.Extensions.Logging;
using SessionThread = DotCraft.Sessions.SessionThread;
using SessionTurn = DotCraft.Sessions.SessionTurn;
using ThreadGoal = DotCraft.Sessions.ThreadGoal;
using ThreadSource = DotCraft.Sessions.ThreadSource;

namespace DotCraft.AppServer;

internal sealed partial class ThreadRequestHandler(
    ISessionService sessionService,
    AppServerConnection connection,
    IAppServerTransport transport,
    AppServerResponseWriter responseWriter,
    AppServerThreadBinder threadBinder,
    AppServerThreadWireProjector threadProjector,
    WorkspaceConfigEditor workspaceConfig,
    IAppConfigMonitor? appConfigMonitor,
    string? hostWorkspacePath,
    AgentProfileThreadConfigResolver profileResolver,
    SessionStreamDebugLogger? streamDebugLogger,
    AppServerThreadSubscribers? subscribers,
    ILogger<ThreadRequestHandler>? logger,
    bool workspacePublishesThreadLifecycle) : IAppServerDomainHandler
{
    private const int ThreadListDefaultPageLimit = 50;
    private const int ThreadListMaxPageLimit = 100;
    private const string ThreadListCursorKind = "thread-list";

    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Contract.AppServerRpc.ThreadStart, HandleThreadStartAsync);
        table.Map(Contract.AppServerRpc.ThreadFork, HandleThreadForkAsync);
        table.Map(Contract.AppServerRpc.ThreadResume, HandleThreadResumeAsync);
        table.Map(Contract.AppServerRpc.ThreadList, HandleThreadListAsync);
        table.Map(Contract.AppServerRpc.ThreadSearch, HandleThreadSearchAsync);
        table.Map(Contract.AppServerRpc.ThreadRead, HandleThreadReadAsync);
        table.Map(Contract.AppServerRpc.ThreadTurnsList, HandleThreadTurnsListAsync);
        table.Map(Contract.AppServerRpc.ThreadItemsList, HandleThreadItemsListAsync);
        table.Map(Contract.AppServerRpc.ThreadSearchOccurrences, HandleThreadSearchOccurrencesAsync);
        table.Map(Contract.AppServerRpc.ThreadAttachmentList, HandleThreadAttachmentListAsync);
        table.Map(Contract.AppServerRpc.ThreadItemsRead, HandleThreadItemsReadAsync);
        table.Map(Contract.AppServerRpc.ThreadImageRead, HandleThreadImageReadAsync);
        table.Map(Contract.AppServerRpc.ThreadTimelineList, HandleThreadTimelineListAsync);
        table.Map(Contract.AppServerRpc.ThreadGoalGet, HandleThreadGoalGetAsync);
        table.Map(Contract.AppServerRpc.ThreadGoalSet, HandleThreadGoalSetAsync);
        table.Map(Contract.AppServerRpc.ThreadGoalClear, HandleThreadGoalClearAsync);
        table.Map(Contract.AppServerRpc.ThreadCompactStart, HandleThreadCompactStartAsync);
        table.Map(Contract.AppServerRpc.ThreadContextUsageRead, HandleThreadContextUsageReadAsync);
        table.Map(Contract.AppServerRpc.ThreadMaintenanceInterrupt, HandleThreadMaintenanceInterruptAsync);
        table.Map(Contract.AppServerRpc.ThreadRollback, HandleThreadRollbackAsync);
        table.Map(Contract.AppServerRpc.ThreadUnsubscribe, HandleThreadUnsubscribeAsync);
        table.Map(Contract.AppServerRpc.ThreadArchive, HandleThreadArchiveAsync);
        table.Map(Contract.AppServerRpc.ThreadUnarchive, HandleThreadUnarchiveAsync);
        table.Map(Contract.AppServerRpc.ThreadDelete, HandleThreadDeleteAsync);
        table.Map(Contract.AppServerRpc.ThreadRename, HandleThreadRenameAsync);
        table.Map(Contract.AppServerRpc.ThreadReadStateUpdate, HandleThreadReadStateUpdateAsync);
        table.Map(Contract.AppServerRpc.ThreadModeSet, HandleThreadModeSetAsync);
        table.Map(Contract.AppServerRpc.ThreadConfigUpdate, HandleThreadConfigUpdateAsync);
    }

    private SessionIdentity NormalizeIdentityWorkspace(SessionIdentity identity) =>
        string.IsNullOrEmpty(hostWorkspacePath) ? identity : identity with { WorkspacePath = hostWorkspacePath };

    private async Task<AppServerTypedResult<Contract.ThreadStartResult>> HandleThreadStartAsync(
        AppServerTypedRequest<Contract.ThreadStartParams> request,
        CancellationToken ct)
    {
        var msg = request.Message;
        var p = request.Params;
        var composition = ThreadCompositionRequest.Resolve(connection, p);
        var dynamicTools = WorktreeContractMapper.ToDynamicTools(p.DynamicTools);
        var additionalContext = WorktreeContractMapper.ToAdditionalContext(p.AdditionalContext);
        var additionalMcpServers = ThreadConfigurationContractMapper.FromAdditionalMcpServers(p.AdditionalMcpServers);
        threadBinder.ValidateRuntimeInputs(dynamicTools, additionalContext, additionalMcpServers);
        var chat = threadBinder.ValidateChat(p.Chat);

        var identity = NormalizeIdentityWorkspace(WorktreeContractMapper.ToDomain(p.Identity)!);
        var config = p.Config is null ? null : ThreadConfigurationContractMapper.FromContract(p.Config);
        config = profileResolver.Resolve(config, msg);
        config = ThreadWorkspaceResolver.Apply(
            identity.WorkspacePath,
            config,
            p.Cwd,
            p.RuntimeWorkspaceRoots);
        var historyMode = p.HistoryMode?.ToLowerInvariant() == "client"
            ? HistoryMode.Client
            : HistoryMode.Server;
        ValidateRuntimeConfiguration(config);

        var spawnSource = !string.IsNullOrWhiteSpace(p.SpawnedFromThreadId)
            ? ThreadSource.SpawnedFromThread(p.SpawnedFromThreadId.Trim())
            : null;

        var threadId = SessionIdGenerator.NewThreadId();
        using var startup = connection.BufferMcpUntilSubscribed(threadId, transport);
        var dynamicToolDeclarations = dynamicTools is null ? null : WireDynamicToolProxy.Describe(dynamicTools);
        threadBinder.BindThreadRuntimeInputs(threadId, dynamicToolDeclarations, additionalContext);
        SessionThread thread;
        try
        {
            thread = await sessionService.CreateThreadAsync(
                identity,
                config,
                historyMode,
                threadId: threadId,
                displayName: p.DisplayName,
                ct: ct,
                source: spawnSource,
                ephemeral: p.Ephemeral ?? false,
                dynamicToolDeclarations: dynamicToolDeclarations,
                additionalMcpServers: additionalMcpServers,
                composition: composition);
        }
        catch (Exception exception)
        {
            threadBinder.UnbindThreadRuntimeInputs(threadId);
            if (composition != null && exception is ArgumentException)
                throw AppServerErrors.InvalidParams(exception.Message);
            throw;
        }

        threadBinder.BindThreadAssets(thread);
        threadBinder.BindChat(thread.Id, chat);

        var instructionSources = await sessionService.GetInstructionSourcesAsync(thread.Id, ct);
        await AttachCreatedThreadAsync(thread, async startedWire =>
        {
            await responseWriter.SendNotificationAfterResponseAsync(
                msg.Id,
                new Contract.ThreadStartResult
                {
                    Thread = AppServerContractMapper.ToContract(startedWire),
                    InstructionSources = instructionSources,
                    CompositionApplied = composition != null
                },
                Contract.AppServerRpc.ThreadStarted,
                new Contract.ThreadNotification { Thread = AppServerContractMapper.ToContract(startedWire) },
                ct);
        }, ct);

        return AppServerTypedResult<Contract.ThreadStartResult>.Written;
    }

    internal static readonly TimeSpan PromptSuggestionForkTimeout = TimeSpan.FromSeconds(30);

    private async Task<AppServerTypedResult<Contract.ThreadForkResult>> HandleThreadForkAsync(
        AppServerTypedRequest<Contract.ThreadForkParams> request,
        CancellationToken ct)
    {
        var msg = request.Message;
        var p = request.Params;
        var promptSuggestion = ValueOrDefault(p.PromptSuggestion) == true;
        var sideChat = ValueOrDefault(p.SideChat) == true;
        if (promptSuggestion && ValueOrDefault(p.Ephemeral) != true)
            throw AppServerErrors.InvalidParams("'promptSuggestion' requires 'ephemeral' to be true.");
        if (sideChat && (ValueOrDefault(p.Ephemeral) == true || promptSuggestion || ValueOrDefault(p.ForkPoint) != null))
            throw AppServerErrors.InvalidParams("'sideChat' cannot be combined with 'ephemeral', 'promptSuggestion', or 'forkPoint'.");
        var threadId = Require(p.ThreadId, "'threadId' is required.");
        var dynamicTools = WorktreeContractMapper.ToDynamicTools(ValueOrDefault(p.DynamicTools));
        var additionalContext = WorktreeContractMapper.ToAdditionalContext(ValueOrDefault(p.AdditionalContext));
        var additionalMcpServers = ThreadConfigurationContractMapper.FromAdditionalMcpServers(ValueOrDefault(p.AdditionalMcpServers));
        var config = ValueOrDefault(p.Config) is { } contractConfig
            ? ThreadConfigurationContractMapper.FromContract(contractConfig)
            : null;
        threadBinder.ValidateRuntimeInputs(dynamicTools, additionalContext, additionalMcpServers);
        ValidateRuntimeConfiguration(config);

        var identity = WorktreeContractMapper.ToDomain(ValueOrDefault(p.Identity));
        if (identity is not null)
            identity = NormalizeIdentityWorkspace(identity);
        var destinationThreadId = SessionIdGenerator.NewThreadId();
        using var forkTimeoutCts = promptSuggestion ? CancellationTokenSource.CreateLinkedTokenSource(ct) : null;
        forkTimeoutCts?.CancelAfter(PromptSuggestionForkTimeout);
        var forkCt = forkTimeoutCts?.Token ?? ct;
        using var startup = connection.BufferMcpUntilSubscribed(destinationThreadId, transport);
        SessionThread? thread = null;
        var responseSent = false;
        try
        {
            thread = await sessionService.ForkThreadAsync(
                threadId,
                new ThreadForkOptions
                {
                    DestinationThreadId = destinationThreadId,
                    Path = ValueOrDefault(p.Path),
                    ForkPoint = WorktreeContractMapper.ToDomain(ValueOrDefault(p.ForkPoint)),
                    Identity = identity,
                    Config = config,
                    Cwd = ValueOrDefault(p.Cwd),
                    RuntimeWorkspaceRoots = ValueOrDefault(p.RuntimeWorkspaceRoots),
                    DisplayName = ValueOrDefault(p.DisplayName),
                    Ephemeral = ValueOrDefault(p.Ephemeral) ?? false,
                    Purpose = promptSuggestion ? ThreadForkPurpose.PromptSuggestion
                        : sideChat ? ThreadForkPurpose.SideChat
                        : null
                },
                forkCt);

            if (promptSuggestion || sideChat)
                threadBinder.ForkAdditionalContext(threadId, thread.Id);
            if (dynamicTools is null)
                threadBinder.ForkDynamicToolClients(threadId, thread.Id);
            else
                threadBinder.ClearForkDynamicToolClients(thread.Id);

            await threadBinder.BindThreadRuntimeAsync(thread, dynamicTools, additionalContext, forkCt,
                additionalMcpServers: additionalMcpServers);

            var instructionSources = await sessionService.GetInstructionSourcesAsync(thread.Id, forkCt);
            await AttachCreatedThreadAsync(thread, async responseWire =>
            {
                await responseWriter.SendNotificationAfterResponseAsync(
                    msg.Id,
                    new Contract.ThreadForkResult
                    {
                        Thread = Protocol.Optional<Contract.SessionThread>.FromValue(
                            AppServerContractMapper.ToContract(responseWire)),
                        InstructionSources = instructionSources
                    },
                    Contract.AppServerRpc.ThreadStarted,
                    new Contract.ThreadNotification { Thread = AppServerContractMapper.ToContract(responseWire) },
                    forkCt);
                responseSent = true;
            }, forkCt);
        }
        catch (Exception ex) when (promptSuggestion && !responseSent)
        {
            if (thread is not null)
                await sessionService.DeleteThreadPermanentlyAsync(thread.Id, CancellationToken.None);
            if (ex is OperationCanceledException && !ct.IsCancellationRequested)
                throw AppServerErrors.InternalError("Prompt suggestion thread fork timed out.");
            throw;
        }

        return AppServerTypedResult<Contract.ThreadForkResult>.Written;
    }



    private async Task<AppServerTypedResult<Contract.ThreadListResult>> HandleThreadListAsync(
        AppServerTypedRequest<Contract.ThreadListParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var identity = NormalizeIdentityWorkspace(WorktreeContractMapper.ToDomain(p.Identity)!);
        var scope = ResolveThreadDiscoveryScope(p.Scope);
        var crossOrigins = scope == ThreadDiscoveryScope.Workspace
            ? null
            : p.CrossChannelOrigins;
        var isPaged = p.Limit.HasValue || !string.IsNullOrWhiteSpace(p.Cursor);
        var limit = isPaged
            ? NormalizePageLimit(p.Limit, ThreadListDefaultPageLimit, ThreadListMaxPageLimit, "limit")
            : (int?)null;
        var cursor = DecodeThreadListCursor(p.Cursor);
        var resultPage = await sessionService.ListThreadsAsync(new ThreadListQuery
        {
            Identity = identity,
            Scope = scope,
            IncludeArchived = p.IncludeArchived ?? false,
            IncludeSubAgents = p.IncludeSubAgents ?? false,
            IncludeInternal = p.IncludeInternal ?? false,
            AttachedToThreadId = p.AttachedToThreadId,
            CrossChannelOrigins = crossOrigins,
            ChannelName = p.ChannelName,
            Query = p.Query,
            Cursor = cursor,
            Limit = limit
        }, ct);
        var page = resultPage.Items;
        var totalMatched = resultPage.TotalMatched;
        var nextCursor = resultPage.HasMore
            ? EncodeThreadListCursor(new ThreadListCursor(page[^1].LastActiveAt, page[^1].Id))
            : null;

        var data = new List<Contract.ThreadSummary>();
        foreach (var summary in page)
        {
            await threadProjector.EnrichSummaryAsync(summary, ct);
            data.Add(ThreadContractMapper.ToContract(summary));
        }

        var result = new Contract.ThreadListResult
        {
            Data = data,
            NextCursor = nextCursor,
            TotalMatched = isPaged || !string.IsNullOrWhiteSpace(p.Query) ? totalMatched : null,
            ReadStates = await threadProjector.GetReadStatesAsync(page, ct)
        };
        return AppServerTypedResult<Contract.ThreadListResult>.FromResult(result);
    }

    private async Task<AppServerTypedResult<Contract.ThreadReadResult>> HandleThreadReadAsync(
        AppServerTypedRequest<Contract.ThreadReadParams> request,
        CancellationToken ct)
    {
        var snapshot = await sessionService.ReadThreadSnapshotAsync(request.Params.ThreadId, ct);
        var result = new Contract.ThreadReadResult
        {
            Thread = AppServerContractMapper.ToContract(await threadProjector.ProjectHeaderAsync(snapshot, ct))
        };
        return AppServerTypedResult<Contract.ThreadReadResult>.FromResult(result);
    }

    private async Task<AppServerTypedResult<Contract.ThreadGoalGetResult>> HandleThreadGoalGetAsync(
        AppServerTypedRequest<Contract.ThreadGoalGetParams> request,
        CancellationToken ct)
    {
        if (!threadProjector.GoalsCapabilityEnabled())
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.ThreadGoalGet);

        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        var goal = await sessionService.GetThreadGoalAsync(threadId, ct);
        return AppServerTypedResult<Contract.ThreadGoalGetResult>.FromResult(new()
        {
            Goal = Protocol.Optional<Contract.ThreadGoal?>.FromValue(
                goal is null ? null : ThreadContractMapper.ToContract(ThreadGoalSnapshot.FromGoal(goal)))
        });
    }

    private async Task<AppServerTypedResult<Contract.ThreadGoalSetResult>> HandleThreadGoalSetAsync(
        AppServerTypedRequest<Contract.ThreadGoalSetParams> request,
        CancellationToken ct)
    {
        if (!threadProjector.GoalsCapabilityEnabled())
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.ThreadGoalSet);

        var msg = request.Message;
        if (msg.Params is { ValueKind: JsonValueKind.Object } paramsElement
            && paramsElement.TryGetProperty("mode", out _))
        {
            throw AppServerErrors.InvalidParams("'mode' is not supported by thread/goal/set.");
        }

        var p = request.Params;
        var threadId = Require(p.ThreadId, "'threadId' is required.");
        var update = new ThreadGoalUpdate
        {
            Objective = ValueOrDefault(p.Objective),
            Status = ParseThreadGoalStatus(ValueOrDefault(p.Status)),
            HasTokenBudget = p.TokenBudget.IsSet,
            TokenBudget = ParseThreadGoalBudget(p.TokenBudget)
        };
        ThreadGoal goal;
        using (SessionService.SuppressGoalBroadcastNotifications())
        {
            goal = await sessionService.SetThreadGoalAsync(threadId, update, ct: ct);
        }

        var wireGoal = ThreadContractMapper.ToContract(ThreadGoalSnapshot.FromGoal(goal));
        var result = new Contract.ThreadGoalSetResult { Goal = wireGoal };
        await responseWriter.SendNotificationAfterResponseAsync(
            msg.Id,
            result,
            Contract.AppServerRpc.ThreadGoalUpdated,
            new Contract.ThreadGoalUpdatedNotification
            {
                ThreadId = goal.ThreadId,
                Goal = Protocol.Optional<Contract.ThreadGoal?>.FromValue(wireGoal)
            },
            ct);
        return AppServerTypedResult<Contract.ThreadGoalSetResult>.Written;
    }

    private async Task<AppServerTypedResult<Contract.ThreadGoalClearResult>> HandleThreadGoalClearAsync(
        AppServerTypedRequest<Contract.ThreadGoalClearParams> request,
        CancellationToken ct)
    {
        if (!threadProjector.GoalsCapabilityEnabled())
            throw AppServerErrors.MethodNotFound(Protocol.AppServer.AppServerMethodNames.ThreadGoalClear);

        var msg = request.Message;
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        ThreadGoalClearResult result;
        using (SessionService.SuppressGoalBroadcastNotifications())
        {
            result = await sessionService.ClearThreadGoalAsync(threadId, ct);
        }

        var wireResult = new Contract.ThreadGoalClearResult { Cleared = result.Cleared };
        if (!result.Cleared)
            return AppServerTypedResult<Contract.ThreadGoalClearResult>.FromResult(wireResult);

        await responseWriter.SendNotificationAfterResponseAsync(
            msg.Id,
            wireResult,
            Contract.AppServerRpc.ThreadGoalCleared,
            new Contract.ThreadGoalClearedNotification { ThreadId = threadId },
            ct);
        return AppServerTypedResult<Contract.ThreadGoalClearResult>.Written;
    }

    private async Task<AppServerTypedResult<Contract.ThreadCompactStartResponse>> HandleThreadCompactStartAsync(
        AppServerTypedRequest<Contract.ThreadCompactStartParams> request,
        CancellationToken ct)
    {
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        var result = await sessionService.CompactThreadAsync(threadId, ct);
        return AppServerTypedResult<Contract.ThreadCompactStartResponse>.FromResult(new()
        {
            Outcome = result.Outcome,
            Message = OmitIfNull(result.Message),
            ContextUsage = result.ContextUsage is null
                ? default
                : Protocol.Optional<Contract.ContextUsageSnapshot?>.FromValue(
                    ThreadContractMapper.ToContract(result.ContextUsage))
        });
    }

    private Task<AppServerTypedResult<Contract.ThreadContextUsageReadResult>> HandleThreadContextUsageReadAsync(
        AppServerTypedRequest<Contract.ThreadContextUsageReadParams> request,
        CancellationToken ct)
    {
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        var breakdown = sessionService.TryGetContextUsageBreakdown(threadId);
        return Task.FromResult(AppServerTypedResult<Contract.ThreadContextUsageReadResult>.FromResult(new()
        {
            Breakdown = Protocol.Optional<Contract.ContextUsageBreakdown?>.FromValue(
                breakdown is null ? null : ThreadContractMapper.ToContract(breakdown))
        }));
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadMaintenanceInterruptAsync(
        AppServerTypedRequest<Contract.ThreadMaintenanceInterruptParams> request,
        CancellationToken ct)
    {
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        await sessionService.CancelThreadMaintenanceAsync(threadId, ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private async Task<AppServerTypedResult<Contract.ThreadRollbackResponse>> HandleThreadRollbackAsync(
        AppServerTypedRequest<Contract.ThreadRollbackParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var threadId = Require(p.ThreadId, "'threadId' is required.");
        var numTurns = Require(p.NumTurns, "'numTurns' is required.");
        if (numTurns <= 0)
            throw AppServerErrors.InvalidParams("'numTurns' must be >= 1.");

        var thread = await sessionService.RollbackThreadAsync(threadId, numTurns, ct);
        connection.RevokeMcpAppThreadEligibility(threadId);
        subscribers?.NotifyOthers(
            Contract.AppServerRpc.ThreadRolledBack,
            threadId,
            connection,
            static _ => true,
            new Contract.ThreadRolledBackNotification { ThreadId = threadId });
        return AppServerTypedResult<Contract.ThreadRollbackResponse>.FromResult(new()
        {
            Thread = Protocol.Optional<Contract.SessionThread>.FromValue(
                AppServerContractMapper.ToContract(
                    await threadProjector.ProjectAsync(thread, false, true, ct)))
        });
    }



    private Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadUnsubscribeAsync(
        AppServerTypedRequest<Contract.ThreadUnsubscribeParams> request,
        CancellationToken ct)
    {
        _ = ct;
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        connection.TryCancelSubscription(threadId);
        return Task.FromResult(
            AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new()));
    }



    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadArchiveAsync(
        AppServerTypedRequest<Contract.ThreadArchiveParams> request,
        CancellationToken ct)
    {
        var msg = request.Message;
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        if (!await sessionService.ArchiveThreadAsync(threadId, ct) || workspacePublishesThreadLifecycle)
            return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());

        if (connection.HasSubscription(threadId))
        {
            await responseWriter.WriteResponseAsync(msg.Id, new Protocol.RpcEmpty(), ct);
            return AppServerTypedResult<Protocol.RpcEmpty>.Written;
        }

        await responseWriter.WriteResponseAsync(msg.Id, new Protocol.RpcEmpty(), ct);
        await transport.NotifyContractAsync(
            Contract.AppServerRpc.ThreadArchived,
            new Contract.ThreadArchivedNotification { ThreadId = threadId },
            ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.Written;
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadUnarchiveAsync(
        AppServerTypedRequest<Contract.ThreadUnarchiveParams> request,
        CancellationToken ct)
    {
        var msg = request.Message;
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        if (!await sessionService.UnarchiveThreadAsync(threadId, ct) || workspacePublishesThreadLifecycle)
            return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());

        if (connection.HasSubscription(threadId))
        {
            await responseWriter.WriteResponseAsync(msg.Id, new Protocol.RpcEmpty(), ct);
            return AppServerTypedResult<Protocol.RpcEmpty>.Written;
        }

        await responseWriter.SendNotificationAfterResponseAsync(
            msg.Id,
            new Protocol.RpcEmpty(),
            Contract.AppServerRpc.ThreadUnarchived,
            new Contract.ThreadUnarchivedNotification { ThreadId = threadId },
            ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.Written;
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadDeleteAsync(
        AppServerTypedRequest<Contract.ThreadDeleteParams> request,
        CancellationToken ct)
    {
        var threadId = Require(request.Params.ThreadId, "'threadId' is required.");
        await sessionService.DeleteThreadPermanentlyAsync(threadId, ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadRenameAsync(
        AppServerTypedRequest<Contract.ThreadRenameParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var threadId = Require(p.ThreadId, "'threadId' is required.");
        var displayName = Require(p.DisplayName, "'displayName' is required.");
        if (string.IsNullOrWhiteSpace(displayName))
            throw AppServerErrors.InvalidParams("'displayName' must not be empty.");
        await sessionService.RenameThreadAsync(threadId, displayName, ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadModeSetAsync(
        AppServerTypedRequest<Contract.ThreadModeSetParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var mode = Require(p.Mode, "'mode' is required.");
        if (mode is not ("agent" or "plan"))
            throw AppServerErrors.InvalidParams("'mode' must be 'agent' or 'plan'.");
        await sessionService.SetThreadModeAsync(
            Require(p.ThreadId, "'threadId' is required."), mode, ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleThreadConfigUpdateAsync(
        AppServerTypedRequest<Contract.ThreadConfigUpdateParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var threadId = Require(p.ThreadId, "'threadId' is required.");
        var contractConfig = Require(p.Config, "'config' is required.");
        ThreadCompositionRequest.RejectMisplacedComposition(p, contractConfig);
        var current = await sessionService.GetThreadAsync(threadId, ct);
        var config = ThreadConfigurationContractMapper.FromContract(contractConfig, current.Configuration);
        ValidateRuntimeConfiguration(config);
        await sessionService.UpdateThreadConfigurationAsync(threadId, config, ct);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private const int MaxDeveloperInstructionsLength = 32768;

    private void ValidateRuntimeConfiguration(ThreadConfiguration? config)
    {
        if (config == null)
            return;

        foreach (var server in config.McpServers ?? [])
        {
            try { server.ValidateOAuth(); }
            catch (InvalidOperationException ex) { throw AppServerErrors.McpServerValidationFailed(ex.Message); }
        }
        var currentConfig = appConfigMonitor?.Current ?? workspaceConfig.LoadCurrentMergedConfig();
        if (config.Reasoning != null)
        {
            AppServerRuntimeRequestValidator.ValidateReasoningForRuntime(
                currentConfig,
                config.ProviderId,
                config.Model,
                config.Reasoning);
        }

        try { MemoryScopes.ValidateShared(config.SharedMemory); }
        catch (ArgumentException ex) { throw AppServerErrors.InvalidParams($"'config.sharedMemory' is invalid: {ex.Message}"); }

        if (config.DeveloperInstructions is { Length: > MaxDeveloperInstructionsLength })
            throw AppServerErrors.InvalidParams($"'config.developerInstructions' must be at most {MaxDeveloperInstructionsLength} characters.");
    }

    private static ThreadDiscoveryScope ResolveThreadDiscoveryScope(string? scope)
    {
        if (string.IsNullOrWhiteSpace(scope)
            || string.Equals(scope, "identity", StringComparison.OrdinalIgnoreCase))
        {
            return ThreadDiscoveryScope.Identity;
        }

        if (string.Equals(scope, "workspace", StringComparison.OrdinalIgnoreCase))
            return ThreadDiscoveryScope.Workspace;

        throw new ArgumentException(
            "scope must be 'identity' or 'workspace'.",
            nameof(scope));
    }

    private static int NormalizePageLimit(int? limit, int defaultLimit, int maxLimit, string fieldName)
    {
        var value = limit ?? defaultLimit;
        if (value <= 0)
            throw AppServerErrors.InvalidParams($"'{fieldName}' must be a positive integer.");
        if (value > maxLimit)
            throw AppServerErrors.InvalidParams($"'{fieldName}' must be at most {maxLimit}.");
        return value;
    }

    private static string EncodeCursor(string kind, int offset)
    {
        var raw = $"{kind}:{offset.ToString(CultureInfo.InvariantCulture)}";
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(raw))
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    private static int DecodeCursorOffset(string? cursor, string expectedKind)
    {
        if (string.IsNullOrWhiteSpace(cursor))
            return 0;

        try
        {
            var token = cursor.Trim().Replace('-', '+').Replace('_', '/');
            token = token.PadRight(token.Length + ((4 - token.Length % 4) % 4), '=');
            var raw = Encoding.UTF8.GetString(Convert.FromBase64String(token));
            var prefix = expectedKind + ":";
            if (!raw.StartsWith(prefix, StringComparison.Ordinal)
                || !int.TryParse(raw[prefix.Length..], NumberStyles.None, CultureInfo.InvariantCulture, out var offset)
                || offset < 0)
            {
                throw AppServerErrors.InvalidParams("'cursor' is invalid.");
            }

            return offset;
        }
        catch (FormatException)
        {
            throw AppServerErrors.InvalidParams("'cursor' is invalid.");
        }
    }

    private static ThreadGoalStatus? ParseThreadGoalStatus(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        return value.Trim() switch
        {
            "active" => ThreadGoalStatus.Active,
            "paused" => ThreadGoalStatus.Paused,
            "blocked" => ThreadGoalStatus.Blocked,
            "usageLimited" => ThreadGoalStatus.UsageLimited,
            "budgetLimited" => ThreadGoalStatus.BudgetLimited,
            "complete" => ThreadGoalStatus.Complete,
            _ => throw AppServerErrors.InvalidParams("'status' must be active, paused, blocked, usageLimited, budgetLimited, or complete.")
        };
    }

    private static long? ParseThreadGoalBudget(
        Protocol.Optional<long?> value)
    {
        if (!value.IsSet || value.Value is null)
            return null;
        var budget = value.Value.Value;
        if (budget <= 0)
            throw AppServerErrors.InvalidParams("'tokenBudget' must be a positive integer or null.");
        return budget;
    }

    private static T Require<T>(Protocol.Optional<T> value, string message)
    {
        if (!value.IsSet || value.Value is null)
            throw AppServerErrors.InvalidParams(message);
        return value.Value;
    }

    private static T? ValueOrDefault<T>(Protocol.Optional<T> value) =>
        value.IsSet ? value.Value : default;

    private static Protocol.Optional<T?> OmitIfNull<T>(T? value) =>
        value is null ? default : Protocol.Optional<T?>.FromValue(value);
}
