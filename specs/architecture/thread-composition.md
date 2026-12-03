# Thread Composition

| Field | Value |
|---|---|
| Version | 0.16.2 |
| Status | Living |
| Date | 2026-12-03 |

Thread Composition lets a host choose the system prompt and tools of a Thread. The host can also accept a restricted composition request from an authorized AppServer connection. It uses the same Thread, Turn, and Item lifecycle as [Session Core](session-core.md).

## Host contract

When creating a Thread through `ISessionService`, the host can provide a `ThreadComposition` as the optional `composition` argument. The Thread captures that value at creation.

| Input | Meaning |
|---|---|
| Composition omitted or null | Use the ordinary DotCraft composition path. |
| Composition supplied | Use only the supplied system prompt and selected tool sources. Empty values do not restore defaults. |
| `SystemPrompt` omitted, null, or empty | The Thread sends no DotCraft-authored system instructions. |
| `ToolSources` omitted or empty | The Thread exposes and executes no tools. |
| `ToolSources` populated | Select the exact host-registered `IToolSource.SourceId` values listed. |

An [Agent Profile](../features/agent-profiles.md) configures an ordinary Thread. A host-supplied composition replaces that path and cannot be combined with an Agent Profile or ordinary prompt or tool inheritance. Model and approval settings remain part of Thread configuration.

The host may authorize a client to override the default prompt and tools independently. Invalid creation requests leave no new Thread. Ordinary Thread configuration cannot supply or replace a composition.

## Tool authority

Hosts register explicitly selectable sources through `DotCraftHarnessOptions.AddThreadToolSource<TSource>()`. Registration uses the host service container and the existing `IToolSource` contract. A source registered that way is not automatically added to the ordinary tool catalog. Source IDs are unique in the host's selectable catalog, and unknown or duplicate selections are rejected. Selected sources that own Thread resources participate in release on archive and delete.

With an explicit tool selection, the Turn's tool snapshot draws only from selected sources or selected host-approved built-in bindings, according to [Tool Architecture](tools-architecture.md). Built-in selections use exact names to resolve the stable identities of active profile-managed registrations. An unknown, ambiguous, unavailable, or duplicate selection is rejected. The persisted selection cannot retarget to a different registration with the same name. Model declarations and dispatch share that snapshot. A call without a binding in it cannot run, including a guessed name or a tool present on an ordinary Thread in the same host. Runtime coordination tools, workspace-discovered capabilities, MCP and plugin contributions, implicit provider tools, and generated tool search do not augment the snapshot.

Selection is not permission to execute. Tool authority, approval, cancellation, timeouts, and current binding checks still apply at dispatch. The host can select a source without granting it access outside its existing authority.

## Model input

With a replaced system prompt, the request includes the supplied instructions, the Thread's conversation history, the current admitted input, and the effective tool schemas. The normal [prompt composition](prompt-composition.md) pipeline does not add product instructions, project instructions, environment context, skills, memory, or hidden reminders. An explicitly blank prompt does not emit the default prompt disguised as another message role. Client-managed history cannot supply system or developer messages on this path. The composition owns those instructions.

When the base prompt is replaced, configured `UserPromptSubmit` and `PrePrompt` hooks keep their blocking decisions at their usual input boundaries. Their context output is not included in the model request.

There is no implicit model call for title generation, memory extraction, model-driven compaction, or goal continuation when the base prompt is replaced. A manual compaction request is rejected because it would replace the supplied instructions or history. Provider serialization and runtime policy continue to apply. Failing a model constraint must not restart the Turn under ordinary composition.

## Persistence and recovery

The Thread persists the explicit choice, prompt text, and source IDs with its state. It does not serialize executable sources, callbacks, or credentials. Reopening a Thread resolves those IDs against the current host's selectable catalog before execution. The host retains responsibility for the capabilities it registers under each ID.

A missing selected source or built-in binding makes the Thread unavailable for execution until the host restores it. History remains available under the usual access rules. Changes to ordinary configuration, a reconnect, or a Thread fork cannot convert an explicitly composed Thread into an ordinary Thread. A fork either preserves the composition under the same host authority or is rejected. A recovery export that cannot preserve the composition is rejected. A host selects a different composition by creating a new Thread.
