using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Agents;
using DotCraft.Tools;

namespace DotCraft.Sessions;

public sealed partial class SessionService
{
    private sealed class ThreadCreationCoordinator(SessionService owner)
    {
        public async Task<SessionThread> CreateAsync(
            SessionIdentity identity,
            ThreadConfiguration? config,
            HistoryMode historyMode,
            string? threadId,
            string? displayName,
            CancellationToken ct,
            ThreadSource? source,
            bool ephemeral,
            IReadOnlyList<ThreadDynamicToolDeclaration> dynamicToolDeclarations,
            IReadOnlyList<DotCraft.Mcp.McpServerConfig>? additionalMcpServers,
            ThreadComposition? composition)
        {
            if (composition != null)
            {
                ValidateExplicitThreadConfiguration(config);
                if (dynamicToolDeclarations.Count > 0 || additionalMcpServers is { Count: > 0 } || source?.SubAgent != null)
                    throw new ArgumentException("An explicit Thread cannot inherit additional tool sources.", nameof(composition));
                owner._threadToolSources.Resolve(composition.ToolSources);
            }

            if (source?.SubAgent?.ParentThreadId is { } parentId
                && owner._runtimeRegistry.TryGetThread(parentId, out var parent))
                ThrowIfExplicitCompositionFork(parent);

            using var idLease = threadId == null ? null : await owner.AcquireRequestedThreadIdAsync(threadId, ct);
            if (threadId != null)
            {
                var existing = owner._runtimeRegistry.TryGetThread(threadId, out var cached)
                    ? cached
                    : await owner.Persistence.LoadThreadWorkingSetAsync(threadId, ct).ConfigureAwait(false);
                if (existing != null && (composition != null || existing.Composition != null))
                    throw new InvalidOperationException($"Thread '{threadId}' already exists. Reopen it instead of replacing its composition.");
            }

            await owner.RefreshRuntimeResourcesAsync(ct).ConfigureAwait(false);
            var capturedConfig = owner.CaptureThreadConfigurationForNewThread(config);
            capturedConfig = ThreadWorkspaceResolver.Apply(
                identity.WorkspacePath,
                capturedConfig,
                capturedConfig.Cwd,
                capturedConfig.RuntimeWorkspaceRoots);
            var thread = new SessionThread
            {
                Id = threadId ?? SessionIdGenerator.NewThreadId(),
                WorkspacePath = identity.WorkspacePath,
                UserId = identity.UserId,
                OriginChannel = identity.ChannelName,
                Status = ThreadStatus.Active,
                CreatedAt = DateTimeOffset.UtcNow,
                LastActiveAt = DateTimeOffset.UtcNow,
                HistoryMode = historyMode,
                Configuration = capturedConfig,
                Composition = composition,
                DynamicToolDeclarations = dynamicToolDeclarations,
                DisplayName = displayName,
                Source = source ?? ThreadSource.User(),
                Ephemeral = ephemeral,
                ProviderHistorySchemaVersion = ProviderHistorySchema.CurrentSchemaVersion
            };

            if (identity.ChannelContext != null)
            {
                thread.ChannelContext = identity.ChannelContext;
                thread.Metadata["channelContext"] = identity.ChannelContext;
            }

            // Mirror a non-subagent spawn origin into metadata so the client can durably
            // render a "from another thread" affordance after restart (Source is not persisted).
            if (!string.IsNullOrWhiteSpace(thread.Source.SpawnedFromThreadId))
                thread.Metadata["spawnedFromThreadId"] = thread.Source.SpawnedFromThreadId!;

            var runtime = owner._runtimeRegistry.SetThread(thread);
            if (ephemeral)
                runtime.EphemeralHistory = [];
            if (additionalMcpServers is { Count: > 0 })
            {
                runtime.SetAdditionalMcpServers(additionalMcpServers);
            }
            else if (thread.Source.SubAgent?.ParentThreadId is { } parentThreadId
                && owner._runtimeRegistry.TryGetRuntime(parentThreadId, out var parentRuntime))
            {
                var inheritedAdditional = parentRuntime.GetAdditionalMcpServers();
                if (inheritedAdditional.Count > 0)
                    runtime.SetAdditionalMcpServers(inheritedAdditional);
            }
            owner._runtimeRegistry.ClearPendingPermanentDeletion(thread.Id);
            var broker = owner.GetOrCreateBroker(thread.Id);

            try
            {
                using (await owner.AcquireThreadAgentLockAsync(thread.Id, ct))
                {
                    var threadAgent = await owner.BuildAgentForThreadAsync(thread, ct);
                    if (owner._forcePerThreadAgents || owner.RequiresPerThreadAgent(thread, threadAgent.ResponsesDialect is not null))
                        owner.SetThreadAgent(thread.Id, threadAgent);
                }
                await owner.PersistThreadWithMaterializationAsync(thread, ct);
                await owner.SaveContextUsageSnapshotAsync(thread.Id, 0, ct);
            }
            catch
            {
                if (owner._runtimeRegistry.TryRemove(runtime))
                    await runtime.DisposeAsync();
                owner._runtimeRegistry.ForgetBroker(thread.Id);
                throw;
            }

            broker.PublishThreadEvent(SessionEventType.ThreadCreated, thread);
            owner.ObserveUsageThread(thread);

            owner.ThreadCreatedForBroadcast?.Invoke(thread);
            await owner.ContributionLifecycle.ThreadStartedAsync(thread, ct);

            return thread;
        }

        public async Task<SessionThread> ForkAsync(
            string threadId,
            ThreadForkOptions? options,
            CancellationToken ct)
        {
            options ??= new ThreadForkOptions();
            var normalizedThreadId = NormalizeRequiredThreadId(threadId);
            var source = await LoadForkSourceThreadAsync(normalizedThreadId, options.Path, ct);
            ThrowIfExplicitCompositionFork(source);
            if (options.Purpose == ThreadForkPurpose.SideChat)
            {
                if (options.Ephemeral || options.ForkPoint is not null)
                    throw new ArgumentException("A side chat must be persistent and copy the whole source thread.", nameof(options));
                if (source.Ephemeral || IsSubAgentThread(source) || CacheSharingFork.PurposeOf(source) == ThreadForkPurpose.SideChat)
                    throw new ArgumentException("A side chat needs a persistent top-level source that is not itself a side chat.", nameof(options));
            }
            else if (options.Purpose is not null && (!options.Ephemeral
                || options.ForkPoint is not { } forkPoint
                || forkPoint.TurnId != source.Turns.LastOrDefault()?.Id
                || !string.IsNullOrWhiteSpace(forkPoint.ItemId)
                || !ResolveForkPosition(forkPoint.Position)
                || source.Turns.LastOrDefault()?.Status != TurnStatus.Completed))
            {
                throw new ArgumentException("An internal fork must be ephemeral and taken after the latest completed Turn.", nameof(options));
            }
            var isPromptSuggestion = options.Purpose == ThreadForkPurpose.PromptSuggestion;
            if (!isPromptSuggestion && source.OmittedTurnCount > 0)
                source = source.WithTurns(await owner.ReadAllTurnsAsync(source, ct));
            var identity = ResolveForkIdentity(source, options.Identity);
            var now = DateTimeOffset.UtcNow;
            var config = options.Config != null
                ? owner.CaptureThreadConfigurationForNewThread(options.Config)
                : source.Configuration != null
                    ? ThreadConfigurationCloner.Clone(source.Configuration)
                    : owner.CaptureThreadConfigurationForNewThread(null);
            if (options.Purpose == ThreadForkPurpose.SideChat && config.Reasoning is { Effort: ModelReasoningEffort.Persistent } reasoning)
                reasoning.Effort = owner.ResolveDefaultEffort(config);
            config.MemoryScope = source.Configuration?.MemoryScope;
            config.MemoryStores = source.Configuration?.MemoryStores is { } stores ? [.. stores] : null;
            config.SharedMemory = source.Configuration?.SharedMemory;
            config.MemoryEnabled = source.Configuration?.MemoryEnabled;
            config.MemoryPersonal = source.Configuration?.MemoryPersonal;
            config = ThreadWorkspaceResolver.Apply(
                identity.WorkspacePath,
                config,
                options.Cwd,
                options.RuntimeWorkspaceRoots);
            var forkedThreadId = options.DestinationThreadId ?? SessionIdGenerator.NewThreadId();
            var sourceRequest = owner.TryGetLastPromptRequestSnapshot(source.Id);
            var (forkedTurns, activeSourceTurnId, completedActiveItems) = isPromptSuggestion
                ? CreatePromptSuggestionAnchorTurns(source, forkedThreadId)
                : CloneForkTurns(source, options.ForkPoint, forkedThreadId, source.Id, now);
            var metadata = CopyForkMetadata(source, identity);
            if (options.Purpose is { } purpose)
            {
                metadata[ThreadVisibility.InternalMetadataKey] = CacheSharingFork.InternalValue(purpose);
                metadata[CacheSharingFork.CacheRootKey] = string.IsNullOrWhiteSpace(source.Source.SubAgent?.RootThreadId)
                    ? source.Id
                    : source.Source.SubAgent.RootThreadId;
                if ((options.ForkPoint?.TurnId ?? source.Turns.LastOrDefault()?.Id) is { } parentTurnId)
                    metadata[CacheSharingFork.ParentTurnKey] = parentTurnId;
                metadata[CacheSharingFork.ToolKindKey] = ToolPlanningThreadClassifier.Classify(source).ToString();
            }
            var forked = new SessionThread
            {
                Id = forkedThreadId,
                WorkspacePath = identity.WorkspacePath,
                UserId = identity.UserId,
                OriginChannel = identity.ChannelName,
                ChannelContext = identity.ChannelContext,
                Status = ThreadStatus.Active,
                CreatedAt = now,
                LastActiveAt = now,
                HistoryMode = source.HistoryMode,
                Configuration = config,
                DynamicToolDeclarations = source.DynamicToolDeclarations,
                DisplayName = options.Purpose == ThreadForkPurpose.SideChat
                    ? null
                    : ResolveForkDisplayName(options.DisplayName, source, forkedTurns),
                Source = CloneThreadSourceForFork(source.Source),
                ForkedFromId = source.Id,
                Ephemeral = options.Ephemeral,
                Worktree = options.Worktree,
                Metadata = metadata,
                Turns = forkedTurns,
                QueuedInputs = [],
                ProviderHistorySchemaVersion = ProviderHistorySchema.CurrentSchemaVersion
            };

            owner.BindCacheSharingForkTrace(forked);
            var forkRuntime = owner._runtimeRegistry.SetThread(forked);
            owner._runtimeRegistry.ClearPendingPermanentDeletion(forked.Id);
            var broker = owner.GetOrCreateBroker(forked.Id);

            try
            {
                if (options.Purpose is not null)
                    ((IThreadForkToolBindingService)owner).TryForkThreadToolBindings(source.Id, forked.Id);

                using (await owner.AcquireThreadAgentLockAsync(forked.Id, ct))
                {
                    var threadAgent = await owner.BuildAgentForThreadAsync(forked, ct);
                    if (owner._forcePerThreadAgents || owner.RequiresPerThreadAgent(forked, threadAgent.ResponsesDialect is not null))
                        owner.SetThreadAgent(forked.Id, threadAgent);
                }

                await owner.MaterializeThreadForkContextAsync(
                    source, forked, activeSourceTurnId, sourceRequest, completedActiveItems,
                    string.IsNullOrWhiteSpace(options.ForkPoint?.ItemId), ct);

                broker.PublishThreadEvent(SessionEventType.ThreadCreated, forked);
                owner.ObserveUsageThread(forked);

                owner.ThreadCreatedForBroadcast?.Invoke(forked);
                // A fork is a new thread: the source thread's thread-scoped contributions are not copied over.
                await owner.ContributionLifecycle.ThreadStartedAsync(forked, ct);
                return forked;
            }
            catch
            {
                if (owner._runtimeRegistry.TryRemove(forkRuntime))
                    await forkRuntime.DisposeAsync();
                await owner.ReleaseEphemeralThreadResourcesAsync(forked);
                throw;
            }
        }

        private async Task<SessionThread> LoadForkSourceThreadAsync(
            string threadId,
            string? rolloutPath,
            CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(rolloutPath))
                return await owner.GetOrLoadThreadAsync(threadId, ct);

            var source = await owner.Persistence.LoadThreadFromPathAsync(rolloutPath, ct)
                ?? throw new KeyNotFoundException($"Thread rollout path '{rolloutPath}' was not found.");
            if (!string.Equals(source.Id, threadId, StringComparison.Ordinal))
            {
                throw new ArgumentException(
                    $"Thread rollout path belongs to '{source.Id}', not requested thread '{threadId}'.",
                    nameof(rolloutPath));
            }

            return source;
        }

        private static SessionIdentity ResolveForkIdentity(SessionThread source, SessionIdentity? requested)
        {
            if (requested == null)
            {
                return new SessionIdentity
                {
                    ChannelName = source.OriginChannel,
                    UserId = source.UserId,
                    ChannelContext = source.ChannelContext,
                    WorkspacePath = source.WorkspacePath
                };
            }

            return requested with
            {
                ChannelName = string.IsNullOrWhiteSpace(requested.ChannelName) ? source.OriginChannel : requested.ChannelName,
                UserId = requested.UserId ?? source.UserId,
                ChannelContext = requested.ChannelContext ?? source.ChannelContext,
                WorkspacePath = string.IsNullOrWhiteSpace(requested.WorkspacePath) ? source.WorkspacePath : requested.WorkspacePath
            };
        }

        private static Dictionary<string, string> CopyForkMetadata(SessionThread source, SessionIdentity identity)
        {
            var metadata = new Dictionary<string, string>(source.Metadata, StringComparer.Ordinal);
            foreach (var key in metadata.Keys
                .Where(key =>
                    key.StartsWith("subagent.", StringComparison.OrdinalIgnoreCase)
                    || key.StartsWith("dotcraft.worktree", StringComparison.OrdinalIgnoreCase)
                    || key.StartsWith("sourceControl.", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(key, "dotcraft.internal", StringComparison.OrdinalIgnoreCase))
                .ToList())
            {
                metadata.Remove(key);
            }

            if (identity.ChannelContext == null)
                metadata.Remove("channelContext");
            else
                metadata["channelContext"] = identity.ChannelContext;

            return metadata;
        }

        private static (List<SessionTurn> Turns, string? ActiveSourceTurnId, IReadOnlyList<SessionItem> CompletedActiveItems)
            CreatePromptSuggestionAnchorTurns(SessionThread source, string forkedThreadId)
        {
            var boundary = source.Turns[^1];
            return (
                [
                    new SessionTurn
                    {
                        Id = boundary.Id,
                        ThreadId = forkedThreadId,
                        Status = TurnStatus.Completed,
                        StartedAt = boundary.StartedAt,
                        CompletedAt = boundary.CompletedAt,
                        OriginChannel = boundary.OriginChannel,
                        Initiator = boundary.Initiator,
                        Items = []
                    }
                ],
                null,
                []);
        }

        private static ThreadSource CloneThreadSourceForFork(ThreadSource source)
        {
            if (string.Equals(source.Kind, ThreadSourceKinds.SubAgent, StringComparison.OrdinalIgnoreCase)
                || source.SubAgent != null)
            {
                return ThreadSource.User();
            }

            var json = JsonSerializer.Serialize(source, SessionJsonOptions.Default);
            return JsonSerializer.Deserialize<ThreadSource>(json, SessionJsonOptions.Default) ?? ThreadSource.User();
        }

        private static (List<SessionTurn> Turns, string? ActiveTurnId, IReadOnlyList<SessionItem> CompletedActiveItems) CloneForkTurns(
            SessionThread source,
            ThreadForkPoint? forkPoint,
            string forkedThreadId,
            string sourceThreadId,
            DateTimeOffset now)
        {
            var cloned = ForkTurnCloner.Clone(source.Turns);
            // A running source Turn can be mid-append, which serializes its newest item slot as null.
            foreach (var turn in cloned)
                turn.Items.RemoveAll(static item => item is null);

            var activeTurnId = cloned.LastOrDefault(IsActiveTurn)?.Id;
            var selected = forkPoint is null ? cloned : SelectForkTurnPrefix(cloned, forkPoint, now);
            var completedActiveItems = selected.LastOrDefault(IsActiveTurn)?.Items
                .Where(static item => item.Status == ItemStatus.Completed).ToArray() ?? [];
            foreach (var turn in selected.Where(IsActiveTurn))
                MarkForkInterruptedTurn(turn, now, "Forked from an interrupted source turn.");

            RetargetForkTurns(selected, forkedThreadId);
            AppendForkBoundaryNotice(selected, forkedThreadId, sourceThreadId, now);
            return (selected, activeTurnId, completedActiveItems);
        }

        private static string? ResolveForkDisplayName(
            string? explicitDisplayName,
            SessionThread source,
            IReadOnlyList<SessionTurn> forkedTurns)
        {
            if (!string.IsNullOrWhiteSpace(explicitDisplayName))
                return explicitDisplayName;

            if (!string.IsNullOrWhiteSpace(source.DisplayName))
                return source.DisplayName;

            return FirstUserMessageDisplayName(forkedTurns);
        }

        private static string? FirstUserMessageDisplayName(IReadOnlyList<SessionTurn> turns)
        {
            static string? EligibleText(UserMessagePayload? payload) =>
                payload != null && !string.Equals(payload.TriggerKind, TurnTriggerInfo.KickoffKind, StringComparison.Ordinal)
                    ? payload.Text
                    : null;

            foreach (var turn in turns)
            {
                var text = EligibleText(turn.Input?.Payload as UserMessagePayload);
                if (string.IsNullOrWhiteSpace(text))
                {
                    text = turn.Items
                        .Where(item => item.Type == ItemType.UserMessage)
                        .Select(item => EligibleText(item.Payload as UserMessagePayload))
                        .FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
                }

                if (string.IsNullOrWhiteSpace(text))
                    continue;

                var trimmed = text.Trim();
                return trimmed.Length > 50 ? trimmed[..50] + "..." : trimmed;
            }

            return null;
        }

        private static void AppendForkBoundaryNotice(
            List<SessionTurn> turns,
            string forkedThreadId,
            string sourceThreadId,
            DateTimeOffset now)
        {
            if (turns.Count == 0)
            {
                var turn = new SessionTurn
                {
                    Id = SessionIdGenerator.NewTurnId(1),
                    ThreadId = forkedThreadId,
                    Status = TurnStatus.Completed,
                    StartedAt = now,
                    CompletedAt = now,
                    Items = []
                };
                turn.Items.Add(CreateForkBoundaryNoticeItem(turn, 1, sourceThreadId, now));
                turns.Add(turn);
                return;
            }

            var targetTurn = turns[^1];
            targetTurn.Items.Add(CreateForkBoundaryNoticeItem(
                targetTurn,
                targetTurn.Items.Count + 1,
                sourceThreadId,
                now));
        }

        private static SessionItem CreateForkBoundaryNoticeItem(
            SessionTurn turn,
            int seq,
            string sourceThreadId,
            DateTimeOffset now)
        {
            return new SessionItem
            {
                Id = SessionIdGenerator.NewItemId(seq),
                TurnId = turn.Id,
                Type = ItemType.SystemNotice,
                Status = ItemStatus.Completed,
                CreatedAt = now,
                CompletedAt = now,
                Payload = new SystemNoticePayload
                {
                    Kind = "forked",
                    SourceThreadId = sourceThreadId
                }
            };
        }

        private static List<SessionTurn> SelectForkTurnPrefix(
            List<SessionTurn> turns,
            ThreadForkPoint forkPoint,
            DateTimeOffset now)
        {
            if (string.IsNullOrWhiteSpace(forkPoint.TurnId))
                throw new ArgumentException("forkPoint.turnId is required when forkPoint is provided.", nameof(forkPoint));

            var turnIndex = turns.FindIndex(turn => string.Equals(turn.Id, forkPoint.TurnId, StringComparison.Ordinal));
            if (turnIndex < 0)
                throw new ArgumentException($"forkPoint.turnId '{forkPoint.TurnId}' was not found.", nameof(forkPoint));

            var includePoint = ResolveForkPosition(forkPoint.Position);
            if (string.IsNullOrWhiteSpace(forkPoint.ItemId))
                return includePoint ? turns.Take(turnIndex + 1).ToList() : turns.Take(turnIndex).ToList();

            var targetTurn = turns[turnIndex];
            var itemIndex = targetTurn.Items.FindIndex(item => string.Equals(item.Id, forkPoint.ItemId, StringComparison.Ordinal));
            if (itemIndex < 0)
                throw new ArgumentException($"forkPoint.itemId '{forkPoint.ItemId}' was not found in turn '{forkPoint.TurnId}'.", nameof(forkPoint));

            var itemCount = includePoint ? itemIndex + 1 : itemIndex;
            var selected = turns.Take(turnIndex).ToList();
            if (itemCount <= 0)
                return selected;

            var originalItemCount = targetTurn.Items.Count;
            targetTurn.Items = targetTurn.Items.Take(itemCount).ToList();
            if (targetTurn.SampledModel is { } sample
                && SessionIdGenerator.LastItemSequence(targetTurn.Items) <= sample.AfterItemSequence)
            {
                targetTurn.SampledModel = null;
            }
            targetTurn.Input = ResolveTurnInput(targetTurn);
            if (itemCount < originalItemCount || IsActiveTurn(targetTurn))
                MarkForkInterruptedTurn(targetTurn, now, "Forked from a partial source turn.");
            selected.Add(targetTurn);
            return selected;
        }

        private static bool ResolveForkPosition(string? position)
        {
            if (string.IsNullOrWhiteSpace(position)
                || string.Equals(position, ThreadForkPositions.After, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (string.Equals(position, ThreadForkPositions.Before, StringComparison.OrdinalIgnoreCase))
                return false;

            throw new ArgumentException("forkPoint.position must be 'before' or 'after'.", nameof(position));
        }

        private static void RetargetForkTurns(List<SessionTurn> turns, string forkedThreadId)
        {
            foreach (var turn in turns)
            {
                turn.ThreadId = forkedThreadId;
                foreach (var item in turn.Items)
                    item.TurnId = turn.Id;
                turn.Input = ResolveTurnInput(turn);
            }
        }

        private static SessionItem? ResolveTurnInput(SessionTurn turn)
        {
            var inputId = turn.Input?.Id;
            if (!string.IsNullOrWhiteSpace(inputId))
            {
                var input = turn.Items.FirstOrDefault(item => string.Equals(item.Id, inputId, StringComparison.Ordinal));
                if (input != null)
                    return input;
            }

            return turn.Items.FirstOrDefault(item => item.Type == ItemType.UserMessage);
        }

        private static bool IsActiveTurn(SessionTurn turn) =>
            turn.Status is TurnStatus.Running or TurnStatus.WaitingApproval or TurnStatus.WaitingInput;

        private static void MarkForkInterruptedTurn(SessionTurn turn, DateTimeOffset now, string message)
        {
            turn.Status = TurnStatus.Cancelled;
            turn.CompletedAt ??= now;
            turn.Error ??= message;
            foreach (var item in turn.Items.Where(item => item.Status != ItemStatus.Completed))
            {
                item.Status = ItemStatus.Completed;
                item.CompletedAt ??= now;
            }
        }
    }
}
