# Work with Threads and Turns

A Thread is a durable conversation. Submitting input starts a Turn and returns an event stream carrying text generation, tool activity, approval requests, and the Turn's final outcome.

![Thread and Turn lifecycle: a Thread is created from an identity and becomes active, and from active it can be archived and restored. While it is active, submitting input runs one Turn whose event stream carries every Item from start to completion, an approval request blocks the Turn until the application answers, and the Turn ends completed or failed while the Thread stays active.](/thread-turn-lifecycle.svg)

## Resolve the session service

Resolve the host-owned `ISessionService` after the [Host](./hosting-lifecycle) has started:

```csharp
using DotCraft.Sessions;
using Microsoft.Extensions.DependencyInjection;

var sessions = host.Services.GetRequiredService<ISessionService>();
```

Reuse this service for the lifetime of the running Host. It is the central API for Thread and Turn operations.

## Create a Thread

Every Thread starts with a `SessionIdentity`. The identity tells Harness which application surface, user, context, and workspace own the conversation.

```csharp
var identity = new SessionIdentity
{
    ChannelName = "my-app",
    UserId = currentUser.Id,
    ChannelContext = activeDocument.Id,
    WorkspacePath = workspacePath
};

var thread = await sessions.CreateThreadAsync(
    identity,
    displayName: "Workspace review",
    ct: cancellationToken);
```

Choose stable identity values. They are also used to discover existing Threads:

```csharp
var recentThreads = await sessions.FindThreadsAsync(
    identity,
    includeArchived: false,
    ct: cancellationToken);
```

## Replace a built-in prompt section

To keep DotCraft's system prompt but change one of its sections, register a `SystemPromptSectionReplacement` that names the section from `SystemPromptSectionNames`. The replacement takes the section's place in the prompt. Return `null` from `GetContent` to leave the section out.

```csharp
using DotCraft.Contributions;

builder.Services.AddSingleton(new SystemPromptSectionReplacement(
    SystemPromptSectionNames.FileReferences,
    new OmittedSection()));

sealed class OmittedSection : ISystemPromptSection
{
    public string Name => "omitted-file-references";
    public string? GetContent(SystemPromptSectionContext context) => null;
}
```

A name that is not a built-in section stops the Runtime from starting. A plugin that replaces the same section takes precedence over your replacement.

The identity section tells the model that DotCraft runs within the DotCraft Harness, so it does not take your application for DotCraft's own. Set `IdentifyAsEmbedded = false` in the Harness options to leave that out.

## Use an explicit Thread composition

For an application that supplies its own system prompt and tools, register the tool sources in the Harness options at startup. Use the same [`IToolSource`](./tools-approvals) contract as other Harness tools. This registration does not expose the source to ordinary Threads.

```csharp
builder.Services.AddDotCraftHarness(appConfig, options =>
{
    options.WorkspacePath = workspacePath;
    options.AddThreadToolSource<InventoryToolSource>();
});
```

After starting the Host, pass a composition when you create the Thread. Use the registered source's `SourceId`:

```csharp
var thread = await sessions.CreateThreadAsync(
    identity,
    composition: new ThreadComposition
    {
        SystemPrompt = "Answer questions about the current inventory.",
        ToolSources = ["inventory"]
    },
    ct: cancellationToken);
```

An empty composition starts with no system prompt and no tools. Omitting the composition uses DotCraft's ordinary defaults. An explicit Thread does not inherit workspace instructions, skills, or discovered tools. Its tool calls still follow the host's authorization and approval rules.

DotCraft saves the composition with the Thread. Register the same sources when you restart the Host to continue the conversation. A missing source prevents execution but does not prevent reading the saved history.

## Attach shared memory stores

A Thread keeps its own memory store. To let several Threads share knowledge, such as what every agent of a team should know, attach up to eight stores beside it in the Thread configuration. Each attachment has an `Id`, a `Name`, a `Description` the model uses to decide what belongs there, and an access of `read` or `readWrite`:

```csharp
using DotCraft.Memory;

var thread = await sessions.CreateThreadAsync(
    identity,
    new ThreadConfiguration
    {
        MemoryStores =
        [
            new MemoryStoreAttachment("team", "Team", "What every agent of this team should know.", MemoryStoreAccess.ReadWrite),
            new MemoryStoreAttachment("policy", "Policy", "Rules maintained by administrators.", MemoryStoreAccess.Read)
        ]
    },
    ct: cancellationToken);
```

An attached store lives at `<data>/memory-stores/<id>/` and uses the ordinary memory file format. Its content belongs to the application, which may replace the files at any time; running Threads see the change at their next step. Passing a configuration with `MemoryStores` to `UpdateThreadConfigurationAsync` replaces a Thread's attachments.

To check writes before they reach disk, register an `IMemoryWriteGate`. The agent writes attached stores with its ordinary file tools, and every gate must admit each write to a `readWrite` store. A rejection fails the tool call with your reason, so the agent can rewrite the memory or keep it in its own store:

```csharp
builder.Services.AddSingleton<IMemoryWriteGate, TeamMemoryGate>();

sealed class TeamMemoryGate : IMemoryWriteGate
{
    public ValueTask<MemoryWriteDecision> EvaluateAsync(MemoryWriteRequest request, CancellationToken cancellationToken) =>
        ValueTask.FromResult(request.Content?.Contains('@') == true
            ? MemoryWriteDecision.Reject("Shared memories must not contain email addresses.")
            : MemoryWriteDecision.Admit);
}
```

The request names the store, the file's path in it, whether the write creates, edits, or deletes the file, and its content before and after. The agent deletes an attached memory by writing it empty. See [Memory specification](https://github.com/DotHarness/dotcraft/blob/main/specs/features/memory.md) for the full contract.

## Submit input

Use the string overload for text input. Read the returned event stream until the Turn ends.

```csharp
await foreach (var sessionEvent in sessions.SubmitInputAsync(
    thread.Id,
    "Summarize the current workspace.",
    ct: cancellationToken))
{
    if (sessionEvent.DeltaPayload?.TextDelta is { } text)
        Console.Write(text);
}
```

For images and other rich input, call the `IList<AIContent>` overload from `Microsoft.Extensions.AI`.

A Thread runs one Turn at a time. Calling `SubmitInputAsync` again before the previous Turn ends fails. Pass the input to `EnqueueTurnInputAsync` instead to queue it and start it automatically once the active Turn completes successfully.

Each event carries an `EventType` from `SessionEventType`. These are the ones applications handle most:

| Event | Meaning |
| --- | --- |
| `ItemDelta` | Streaming text or reasoning content is available. |
| `ItemStarted` | An Item such as a tool call has started. |
| `ItemCompleted` | An Item has completed and may contain a result. |
| `ApprovalRequested` | The Turn is waiting for an application decision. |
| `TurnCompleted` | The Turn completed successfully. |
| `TurnFailed` | The Turn stopped with an error. |

> [!TIP]
> Treat the event stream as the source of truth for the active Turn. Update UI incrementally and retain the Thread ID for future resume or history operations.

## Resume a conversation

Resume a known Thread before continuing a conversation that is not active in memory. Resuming rebuilds the agent session from persisted history:

```csharp
var resumed = await sessions.ResumeThreadAsync(threadId, cancellationToken);

await foreach (var sessionEvent in sessions.SubmitInputAsync(
    resumed.Id,
    "Continue from the previous result.",
    ct: cancellationToken))
{
    // Project events into the application UI.
}
```

## Archive a conversation

Archived Threads remain durable but become read-only until restored.

```csharp
await sessions.ArchiveThreadAsync(threadId, cancellationToken);
await sessions.UnarchiveThreadAsync(threadId, cancellationToken);
```

`ResetConversationAsync` archives the reusable Threads of an identity and creates a fresh one.

## Related docs

- [Tools and approvals](./tools-approvals) — answer the approval requests in this event stream and add application-owned tools.
- [Session Core](../../contribute/architecture/session-core) — how the Thread, Turn, and Item model looks from the engine side.
