# DotCraft Background Tasks Specification

| Field | Value |
|-------|-------|
| **Version** | 0.24.3 |
| **Status** | Living |
| **Date** | 2026-12-25 |
| **Parent Specs** | [Session Core](session-core.md), [Tool Architecture](tools-architecture.md) |
| **Related Specs** | [Prompt Cache](prompt-cache.md), [Remote Tool Host](remote-tool-host.md), [.NET Extensions](dotnet-extensions.md), [Desktop Extensions](desktop-plugins.md) |

Purpose: define one model-facing task model for work that keeps running after the tool call that
started it: background terminals, SubAgents, Dynamic Workflows, and plugin-contributed background
tasks. The model stops any of them with one tool and learns that any of them ended through one
notification envelope, while each kind keeps its own execution runtime, persistence, and client
protocol.

## 1. Goals

- One stop tool for every kind of background task.
- One notification envelope and one delivery path for every task ending, so an idle Thread is woken
  the same way whichever kind of task finished.
- A small model-facing surface: one stop tool, one message tool for continuing children, and
  notifications instead of waiting or polling.

## 2. Non-goals

- One execution runtime. Terminals run in the background terminal runtime, SubAgents in Session Core
  SubAgent control, Workflows in the Dynamic Workflow service.
- A shared task id format. Each kind uses its own id.
- Replacing built-in client protocols with a unified `task/*` contract. `terminal/*`, `subagent/*`,
  and `workflow/run/*` remain the client contracts for built-in kinds. `backgroundTask/*` exposes
  contributed custom `IBackgroundTaskKind` tasks.
- Line-level output monitoring (a Monitor tool).
- The shared discussion board and the Agent mailbox.

## 3. Task model

A background task is one of:

| Kind | Started by | Task id | Owner |
|------|-----------|---------|-------|
| `shell` | `Exec` handed over after its yield time, or `runInBackground` | terminal session id, `term_<12 hex>` | the Thread that ran `Exec` |
| `agent` | `SpawnAgent`, or `SendMessage` that starts an idle child | Agent path, `/root/<taskName>[/...]` | the parent Agent path in the same root tree |
| `workflow` | `Workflow` | run id, `run_<timestamp>_<suffix>` | the parent Thread of the run |
| `<custom>` | a plugin tool or runtime registered through `IBackgroundTaskKind` | kind-defined prefixed id (for example `job_<hex>`) | the Thread that started the task |

Session Core keeps a task registry over every kind, combining built-in kinds (`shell`, `agent`),
module-registered kinds (`workflow`), and workspace-scoped `.NET` plugin contributions (`IBackgroundTaskKind` in the
contribution registry). Custom kind identifiers must use lowercase ASCII letters, digits, hyphens,
or underscores and must not collide with reserved kinds (`shell`, `agent`, `workflow`, `thread`).
The registry holds no task state of its own: each runtime registers its kind, and the registry reads
a task record from that runtime whenever it resolves an id, and asks the runtime to stop it. A task
record carries:

- `taskId`, `kind`, owner Thread, the Turn and tool call that started it (`callId`), and a short label
  (the shortened command, the Agent nickname or path, the Workflow name, or a kind-provided label);
- `status`: `running`, `completed`, `failed`, or `stopped`, plus the kind-specific status the runtime
  reports (for example `timedOut`, `lost`, `interrupted`);
- the output location the model may read (terminal log, Workflow run directory, or plugin log) when
  the kind has one;
- a `notified` latch and the stop origin (`model`, `user`, or `shutdown`).

Each `IBackgroundTaskKind` may declare a `DisplayName`, a `TaskIdPrefix` or `CanHandleTaskId`
matcher, and an optional `PromptDescription` included in the model's background-tasks prompt
section. Because records are read from each runtime's own state, they follow its recovery: terminals
left `running` after a host restart read as `lost`, Workflow runs left `running` as `interrupted`,
open SubAgent edges with their latest Turn state, and plugin tasks according to their plugin runtime.

A shell task that `Exec` started on the Thread's Remote Tool Host route is a shell task of that Thread
like a local one: the registry lists, finds, and stops it, and it notifies its owner through the same
path. Its record comes from the Remote Tool Host client, which keeps the terminals the Host reported for
the route's execution session (see [Remote Tool Host](remote-tool-host.md#54-background-terminals)), and
its output location is a path on the remote machine.

`TaskStop` and notifications resolve a task id by matching non-agent kinds whose `CanHandleTaskId`
claims the id (`term_` for shells, `run_` for Workflows, and contributed plugin matchers/prefixes)
before falling back to Agent path resolution (`/root/...` or relative to the caller's Agent path as
`SendMessage` targets are). An id that matches no task the caller owns is an error.

Authority:

- non-agent tasks (`shell`, `workflow`, and plugin kinds): enforced by each kind's lookup (normally
  the owner Thread).
- `agent` tasks: the caller's own descendants, gated by Agent-control authority. Plugin task ids
  claimed by a non-agent kind are not gated by Agent-control authority.

## 4. Model-facing tools

The background-work tool surface is `Exec`, `WriteStdin`, `SpawnAgent`, `SendMessage`, `ListAgents`,
`Workflow`, and `TaskStop`. Every
schema stays stable across Plan and Agent modes and for the lifetime of a Thread, per
[Prompt Cache](prompt-cache.md); mode and role restrictions are enforced by policy, not by removing
tools.

### 4.1 `TaskStop`

```json
{ "taskId": "term_3f9a1c2b7d10" }
```

- A `shell` task: stops the process tree, including a terminal on the Thread's Remote Tool Host
  route, which Session Core stops through the Remote Tool Host client. Interactive stdin is not required.
- An `agent` task: cancels the child's active Turn and leaves the child open, so a later
  `SendMessage` continues it with its stored configuration. Its slot stays occupied until the
  existing eviction of the oldest idle child frees it.
- A `workflow` task: stops the run with the same semantics as `workflow/run/stop`, so it stays
  resumable within the current AppServer lifetime.

`TaskStop` returns after the task settles or after a bounded wait, whichever comes first. The result
carries `taskId`, `kind`, the label, and the settled status; for an Agent it also carries the child's
last agent message when one exists. A task that settled within the wait is marked `notified`, so no
notification follows. A task that had already ended returns its final status rather than an error. A
task that does not settle within the wait returns `stopping`, and its notification is delivered when
it settles.

Authority:

- shell tasks: the owner Thread, as for `WriteStdin`;
- agent tasks: the caller's own descendants, gated by Agent-control authority;
- workflow tasks: the run's parent Thread.

A SubAgent role that denies Agent control may still stop its own shell tasks. `TaskStop` carries a
`core.task` presentation with `options.operation = "stop"` and `options.kind` set to the task kind.

`Exec` and `WriteStdin` semantics, including the empty-input wait, belong to
[Tool Architecture](tools-architecture.md#74-shell-execution).

### 4.2 `SendMessage`

`SendMessage(target, message)` reaches any other open path in the root tree: `/root`, the parent,
an ancestor, a sibling, or a descendant. Every message can wake its recipient:

- a running native recipient receives it at the next sampling boundary;
- a running external recipient runs it after its active Turn;
- an idle or stopped recipient starts a Turn with it. A SubAgent resumes with its stored role,
  profile, runtime, model configuration, workspace, and path; `/root` receives it as queued input.

Pending mailbox messages for the recipient are delivered with it. A target whose spawn edge was
closed by a client, and an external SubAgent whose edge does not accept new tasks, are errors.

In a side chat the only target is `main`, its source thread
([Session Core](session-core.md), side chat forks).

### 4.3 `SpawnAgent`, `ListAgents`, `Workflow`, `Exec`

Their results name the task id and tell the model that a notification arrives when the task ends.

### 4.4 Waiting

The model waits for a task only through its notification. Its guidance treats the result as unknown
until then, rules out polling and duplicating the task's work, and has it end its turn when no
independent work remains, so the notification starts the next Turn (§5.3).

## 5. Notifications

### 5.1 When a notification is sent

A task that the model received in a still-running state is armed. When it ends, Session Core delivers
exactly one notification to its owner, unless the task is already `notified`:

- the model received the final status through a tool result (`Exec`, `WriteStdin`, `TaskStop`);
- a host shutdown ended it;
- a Workflow child with silent completion ended, because its run consumes the result.

A remote shell task notifies even when its outcome cannot be observed: when the route's execution
session is lost it ends as `lost`, and when its Thread's route is released (disconnect or switch) it
ends as `killed`, because the Host stops it. Agent Host teardown counts as a host shutdown.

A client stop (`terminal/stop`, `turn/interrupt` on a SubAgent child, `subagent/close`,
`workflow/run/stop`) still notifies and records the stop origin as `user`. A stop requested through
the `/stop all` or `/tasks stop` command goes through the task registry with stop origin `user`; like `TaskStop`, a task that settles within
the wait owes no notification, because the command's reply reports it. A shell stall (see [Tool Architecture](tools-architecture.md#74-shell-execution)) sends a
notification without settling the task; its completion notification still follows.

### 5.2 Envelope

The notification is a queued input. Clients show a one-line display text naming the task and how it
ended; the model receives only:

```text
<task_notification>
<task_id>term_3f9a1c2b7d10</task_id>
<status>completed</status>
<summary>Background command "npm run build" completed (exit code 0)</summary>
<output_file>.craft/terminals/.../term_3f9a1c2b7d10.log</output_file>
</task_notification>
```

- `status` is `completed`, `failed`, `stopped`, or `waitingForInput` for a stall; the summary names
  the kind-specific status (`timedOut`, `lost`, exit code) in words, and says when the user stopped
  the task.
- `output_file` is the terminal log for a shell and the run directory for a Workflow; Agents have
  none, and the model does not read child transcripts.
- `result` is the child's final agent message for an Agent, the run result or error for a failed or
  completed Workflow, and, for a shell stall only, at most 2,000 characters from the end of the unread
  output. A finished shell carries no `result`; its output is in `output_file`.
- A stall adds the instruction to answer through `WriteStdin` when stdin is open, and otherwise to
  stop the task and rerun it non-interactively.

Trigger fields: `triggerKind` is `terminal`, `subagent`, `workflow`, or `task:<kind>` for a
contributed custom kind (for example `task:job`). `triggerLabel` is the task label, `triggerRefId`
is the task id, and `triggerStatus` is the kind-specific final status or `waitingForInput` for a
stall. Clients do not present these inputs as user messages.

`BackgroundTaskEnding` accepts an optional `DisplayText` overriding the generated one-line display
text (which otherwise defaults to `<DisplayName> <label> <outcome>` for custom kinds) and an optional
`NotificationId` enabling once-only idempotent delivery across retries and reloads. Plugins deliver
endings through `IBackgroundTaskNotifications` (also exposed on `ISessionService`) and report running
state transitions through `ISessionService.PublishBackgroundWorkChanged`.

A client reports a thread in another workspace through `turn/notify` with `triggerKind = "thread"`.
Its envelope uses the reported thread's id as `task_id`, the client's `status`, `summary`, and `result`,
and a `project` element naming the thread's workspace; there is no `output_file`. Delivery and wake
follow §5.3, and `notificationId` gives it the same once-only identity as a Workflow completion.

### 5.3 Delivery

- While the owner Thread has an active Turn, the notification is queued as `guidancePending` and
  drained at the next sampling boundary as guidance. It does not preempt a model request or hand over
  a waiting foreground `Exec`, and skips `UserPromptSubmit` hooks. If the Turn ends first, it becomes
  queued input.
- While the owner Thread is Active and idle, the notification is queued and the next queued Turn
  is started when the wake policy allows.
- Every Turn admits all queued task notifications as guidance before its first sampling request,
  so tasks that end together reach the model with that Turn's input.
- When the owner Thread is not Active, the notification stays queued for the Thread's next Turn.
- A SubAgent's own tasks notify that SubAgent, not its parent. Its current Turn may finish while those
  tasks continue; the child remains open and a task notification can start another Turn.
- An Agent whose Turn was cancelled because its parent's Turn was cancelled notifies the parent as
  a user stop, but the notification does not start a Turn.
- A thread report sent with `wake = false` does not start a Turn either, because the person already
  saw that thread's outcome where it happened.

`Tools.BackgroundTasks.CompletionDelivery` selects `wake` (default) or `off`. With `wake`,
completion notifications start the next queued Turn when the owner Thread is Active and idle.
With `off`, notifications stay queued until the Thread's next Turn.

Workflow completion delivery is idempotent by owner Thread and run id. Session Core checks pending
inputs, active guidance, and consumed history in the same serialized transition that enqueues the
notification. A retry of an already queued notification still attempts any required wake; a consumed
notification never starts another Turn. This identity does not apply to repeated Agent invocations or
shell stall notifications.

The notified latch arbitrates whether an ending is owed, not whether delivery succeeded.
[Workflow parent continuation](../features/dynamic-workflows.md#86-parent-continuation) defines
persistent notification delivery and acknowledgement.

An Agent's ending reaches its parent only as a task notification; Agent messages travel through the
mailbox (§4.2).

### 5.4 Background work

A Thread has background work while an Agent it owns is running or has background work of its own,
while a Workflow run it owns is running, or while any contributed `IBackgroundTaskKind` reports the
Thread in `RunningOwnerThreadIds()`. Shell tasks do not count, so a long-running command such as a
development server never keeps a Thread working. Session Core reports this as the Thread runtime's
`hasBackgroundWork` ([AppServer Protocol](../protocols/appserver-protocol.md#threadstatuschanged))
and republishes the runtime of the owner Thread and each of its ancestors whenever it changes or when
`IBackgroundTaskKind` contributions change.

A Turn that completes while its Thread has background work has not finished the user's task: it does
not mark the Thread unread or request a Hub turn notification. The Turn that the last task
notification starts finishes it.

### 5.5 Waiting on a terminal

A Thread waits on a terminal while a shell task it owns runs in the background and its ending will
start the Thread's next Turn. Session Core reports this as the Thread runtime's `waitingOnTerminal`,
separately from `hasBackgroundWork`. It is true only while all of these hold:

- The shell task is armed (§5.1), and it went to the background less than 30 minutes ago.
- Its command does not look long-lived, such as a development server, a file watcher, or a followed
  log, because such a command is not expected to end by itself.
- Completion delivery is `wake`, the Thread is Active, its latest Turn was not cancelled, and it is
  not waiting for plan confirmation.

It covers the owner Thread only: a SubAgent's terminal wakes that SubAgent. When the terminal ends it
stays true until the notification is delivered, so it does not drop out before the next Turn starts.
It is a display signal. The Turn that left the terminal running finishes normally: it marks the Thread
unread and requests its notification.

## 6. Clients

Clients control built-in tasks through `terminal/*`, `subagent/*`, and `workflow/run/*`, and
contributed custom `IBackgroundTaskKind` tasks through `backgroundTask/list`, `backgroundTask/stop`,
and `backgroundTask/changed` ([AppServer Protocol §19A.5](../protocols/appserver-protocol.md#19a5-custom-background-tasks)).
Clients stop a SubAgent by interrupting the child thread's active turn with `turn/interrupt`, which
leaves it open as the model's `TaskStop` does. `subagent/close` closes the child. Stopping a custom
task through `backgroundTask/stop` uses user-stop semantics (`UserStopOrigin`). A Turn started by a
task notification (including `task:<kind>` notifications from plugins) is presented inline by its task
origin rather than as a user message, and identifies the tool call that started the task when known.
When no client plugin registers custom presentation for `<kind>`, clients fall back to generic
background-task presentation and `TaskStop` rendering. SubAgent activity presentation follows
[Desktop snapshot and realtime reconciliation](../clients/desktop-client.md#533-snapshot-and-realtime-reconciliation).

## 7. Constraints

- Role and profile Agent-control tool lists accept only tools that exist; an unknown name is rejected.
- An external SubAgent runtime's `supportsFollowupTask` capability governs whether `SendMessage` can
  continue it.
- CodeMode and direct calls obey the same `TaskStop` and `SendMessage` contracts.
- Tool results and notifications carry English text; clients own localized presentation.
