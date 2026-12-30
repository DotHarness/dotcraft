# DotCraft Code Mode Specification

| Field | Value |
|-------|-------|
| **Version** | 0.27.1 |
| **Status** | Draft |
| **Date** | 2026-12-30 |
| **Parent Specs** | [Tool Architecture](../architecture/tools-architecture.md), [Session Core](../architecture/session-core.md), [Prompt Cache](../architecture/prompt-cache.md) |
| **Related Specs** | [AppServer Protocol](../protocols/appserver-protocol.md), [Shell Command Safety](../architecture/shell-command-safety.md) |

Purpose: define the `CodeMode` tool, which lets the model write one JavaScript program that calls the
thread's other tools as functions, filters their results, and returns only what the model needs. It
also defines the shared script host that runs code mode programs and workflow scripts.

Code mode reduces model round trips and keeps intermediate tool results out of model context. It adds
no capability: every effect of a program happens through a nested tool call that passes the same
authority, approval, hook, and safety checks as a direct call.

## 1. Scope and Ownership

This specification owns:

- the `Tools.CodeMode` configuration and its Desktop setting;
- the model-facing `CodeMode` and `CodeModeWait` tools, their descriptions, and the nested tool surface;
- the program runtime contract, nested invocation, output, and per-thread store;
- the shared script host and its worker process, which workflow scripts also use;
- Session projection and Desktop presentation of code mode activity.

[Tool Architecture](../architecture/tools-architecture.md) owns registration, exposure, dispatch, and
item projection. Features that run their own scripts on the shared host keep their script API,
journal, replay, and child-agent contracts.

Out of scope: calling `tools.*` from the Desktop `NodeReplJs` runtime, per-model default modes, and
engines other than Jint.

## 2. Definitions

| Term | Meaning |
|------|---------|
| Program | The JavaScript source the model passes to one `CodeMode` call. |
| Cell | One execution of one program, from start to its terminal outcome. A cell can outlive the `CodeMode` call that started it (§4.4). |
| Nested call | A tool call a cell makes through `tools.<name>(...)`. |
| Nested surface | The set of registrations a cell can call. |
| Script host | The in-process service that owns script worker processes, frames, limits, and host calls. |
| Script worker | A hidden child process of the host executable (DotCraft, or an application embedding the Harness) that evaluates scripts with Jint. |

## 3. Configuration and Enablement

```json
{
  "Tools": {
    "CodeMode": {
      "Mode": "only"
    }
  }
}
```

`Mode` is `off`, `on`, or `only`; the default is `only`.

| Mode | Model tool list |
|------|-----------------|
| `off` | No `CodeMode`. |
| `on` | `CodeMode` is added. Every other tool stays directly visible. |
| `only` | `CodeMode` is added. Registrations on the nested surface are removed from the direct and deferred lists but stay in the snapshot, so nested calls still dispatch; tools that are not on the nested surface stay direct. |

The mode is the `Tools.CodeMode.Mode` configuration field, read when a thread's tool snapshot is built.
Values are case-insensitive. Changing it marks tool snapshots dirty; a running Turn keeps its snapshot.
Clients read and write it through the configuration methods, and the change notification lists the
`Tools.CodeMode.Mode` key path.

Desktop presents the setting as one Tools setting with three choices labelled by outcome rather than
mechanism (off, scripts alongside tools, scripts only), and refreshes it when a change notification
lists `Tools.CodeMode.Mode`.

In `only` mode the top-level deferred-search registration disappears once every deferred registration is
on the nested surface, because those tools are reached inside `CodeMode` and could not be called
directly. When deferred registrations remain outside the nested surface (for example in
`codeModeExcludedNamespaces`), top-level `SearchTools` remains for those direct tools only and its
description states that deferred tools inside `CodeMode` are discovered through `ALL_TOOLS` or
`tools.SearchTools`. Deferred registrations on the nested surface stay advertised through the
`deferred_tools` world-state section ([Prompt Composition §4b](../architecture/prompt-composition.md#4b-thread-context-items))
so the model knows their namespaces, descriptions, and callable names upfront.
System prompt sections that depend on tool availability still treat nested tools as available
([Prompt Composition](../architecture/prompt-composition.md#2-base-instruction-pipeline)).

Code mode requires the script worker (§9), which starts lazily. A `CodeMode` call whose worker cannot start
fails with `code_mode_unavailable`. A later snapshot build retries the start before applying the mode;
when it still fails, `on` falls back to direct tools for that snapshot and records one warning for the
thread, and `only` fails the Turn with a stable `code_mode_unavailable` error rather than silently
removing tools.

An application that embeds DotCraft opts into code mode by calling `AddDotCraftCodeMode` with the name
of its own executable or assembly, which must serve `script-worker code-mode` by running
`CodeModeWorkerRunner.RunAsync` over its standard streams. Without that registration the host has no
code mode, whatever `Mode` says. Embedding hosts may
supply cell and worker limits other than §9.3.

## 4. Model-Facing Surface

### 4.1 The `CodeMode` tool

`CodeMode` is registered by the code mode module with canonical identity `ToolName(null, "CodeMode")`, the
standard `ToolCall`/`ToolResult` projection, and exposure `DirectModelOnly`, so a program can never call
`CodeMode` itself. It is runtime-managed: Agent Profile tool lists do not remove it. Threads that use only
their profile's tools do not get it.

Projection depends on the provider protocol and on the provider's `SupportsFreeformTools` capability:

- **OpenAI Responses, when the provider supports freeform tools**: a freeform (`custom`) tool
  constrained by this grammar, so the model writes raw source without JSON escaping:

  ```lark
  start: pragma_source | plain_source
  pragma_source: PRAGMA_LINE NEWLINE SOURCE
  plain_source: SOURCE

  PRAGMA_LINE: /[ \t]*\/\/ @exec:[^\r\n]*/
  NEWLINE: /\r?\n/
  SOURCE: /[\s\S]+/
  ```

  The grammar text is sent byte for byte, including a leading and a trailing newline, and no schema
  sanitization applies to it.
- **Every other provider**, including a Responses provider without freeform tool support: a function
  tool with one required string parameter `code`.

Either way the call reaches the dispatcher as the arguments `{ "code": <source> }`. The freeform input
mechanism is generic; [Tool Architecture](../architecture/tools-architecture.md#61-freeform-input)
defines its projection and replay.

The optional first line `// @exec: {"yield_time_ms": 10000, "max_output_tokens": 10000}`
sets per-call limits. Only those two keys are accepted. `yield_time_ms`, default 10,000 and at most
3,600,000, is how long the call waits before yielding a still-running cell (§4.4). `max_output_tokens`
is at most 100,000, counted at 4 characters per token. Unknown keys, invalid JSON, or values outside
these limits fail the call before execution. The pragma line is replaced by an empty line so stack
trace line numbers match the submitted source.

A cell has no per-call deadline: it runs until its program ends, the model terminates it (§4.4), its
Turn ends (§11), or it reaches the engine's 6-hour limit (§9.3).

### 4.2 Description

The `CodeMode` description states, in this order:

1. what `CodeMode` is for: batching independent calls, chaining dependent calls, and reducing large
   results before they reach the model;
2. the runtime: raw JavaScript source rather than JSON, a quoted string, or a Markdown code fence, run
   as an async program body with top-level `await` and `return`, and no Node.js, network, timers,
   modules, or `console`, with files reached only through tools such as `ReadFile`;
3. the calling convention: `await tools.<name>(args)` resolves to the result shape in that tool's
   declaration and rejects with an `Error` on failure, and calls still pending when the program ends
   are cancelled;
4. the globals in §5.1, each pragma field with its default, and that a still-running cell yields with
   an id to pass to `CodeModeWait`;
5. that unlisted deferred tools exist and are found through `ALL_TOOLS` or `await tools.SearchTools({ query, max_results })`, when there are any;
6. the shared MCP preamble, when any nested tool is an MCP tool;
7. in `only` mode, the declarations of §4.3 for every non-deferred nested registration, grouped by
   namespace with the namespace description, explicitly identified as functions called inside
   `CodeMode`, not direct tool calls; in `on` mode, a pointer to the line attached to each direct tool.

The description is built from the snapshot and is identical for every request that uses the same
snapshot. It never contains volatile values such as call ids or timestamps.

### 4.3 Nested surface and declarations

The nested surface is computed from the Turn's `EffectiveToolSnapshot`: every `Direct` or `Deferred`
registration except `DirectModelOnly`, `Hidden`, `CodeMode`, the deferred-search registration, and
registrations in a namespace listed in the thread's `codeModeExcludedNamespaces`
([AppServer Protocol §4.1.1](../protocols/appserver-protocol.md#411-threadconfiguration-wire-shape)).
Tools that talk to the user or wait on the conversation stay off the nested surface, so a program never
blocks on them and they stay direct model tools in `only` mode. Built-in ones are `DirectModelOnly`:
`RequestUserInput`, `RequestUserInputAsync`, and `TodoWrite`, whose arguments Desktop renders while they
stream. A client's own tools of that kind cannot declare an
exposure, so the client lists their namespace in `codeModeExcludedNamespaces`. An excluded registration
keeps its own exposure in every mode: a direct tool stays listed and a deferred one stays reachable through
deferred search.

Each nested registration has a JavaScript name: `namespace__name` when the canonical name has a
namespace (MCP tools become `mcp__<server>__<tool>`), otherwise the bare name, with every character
outside `[A-Za-z0-9_$]` replaced by `_`. When two registrations map to the same name, the first in
snapshot order, the ordinal order of (namespace, name), keeps it and the other is omitted with a
warning. `tools[<provider flat name>]` also resolves.

A declaration is the tool's description followed by a signature of the form
`declare const tools: { name(args: T): Promise<R>; };`. `T` is generated from the input JSON Schema:
object properties in ordinal order with `?` for optional members and their descriptions as `//`
comments, `additionalProperties` as an index signature, enums and `const` as literal unions,
`anyOf`/`oneOf` as unions, `allOf` as intersections, arrays and tuples, and local `$ref` expanded with a
recursion guard that renders a repeated reference as `unknown`. An input or output type larger than
16,000 characters renders as `unknown`, and an MCP result type of that size as `CallToolResult`. `R`
follows §6: `CallToolResult<T>` for MCP tools, with `T` from the output schema; the output type for
other tools with an output schema;
`{ sessionId: string; status: "running" | "completed" | "failed"; output: string; exitCode: number | null; truncated: boolean; outputPath?: string }` for command
execution; `string | CallToolResult` for a tool whose results are content items; otherwise `string`.
One shared preamble defines `ContentBlock`, `TextContent`, `ImageContent`, and `CallToolResult` once
when any nested tool is an MCP tool or returns content items.

Deferred registrations are callable but not listed. `ALL_TOOLS` lists `{ name, description }` for the
entire nested surface, where `description` is the tool's declaration, so a program finds a deferred or
MCP tool by filtering it. When the nested surface contains any deferred registrations, `CodeMode` also
exposes a listed `tools.SearchTools({ query, max_results? })` helper that ranks unlisted nested tools
using the shared deferred-search matcher (`select:`, exact name, namespace prefix, `+term`, and BM25)
and returns `{ tools: { name: string; namespace?: string; namespaceDescription?: string; description: string }[] }`
with full TypeScript declarations.

In `on` mode, each direct tool that is on the nested surface gains one line at the end of its
description naming its call form and result shape, for example
``Code mode: `tools.ReadFile(args)` resolves to a string.``

Declarations and these lines are derived only from the snapshot, like the `CodeMode` description.

### 4.4 Yielding and `CodeModeWait`

A `CodeMode` call returns as soon as its cell ends, after `yield_time_ms`, or when a steer preempts it,
whichever comes first. A cell still running at that point keeps running, and the call returns
`Script running with cell ID <id>` with the output produced so far (§7). The yield timer does not
fire while a nested call waits on an approval; a steer still preempts the call.

A steer preempts a waiting call only when `InstantInterruptEnabled` is on: the pending guidance that
would preempt a streaming model request (see [Session Core](../architecture/session-core.md)) also
yields the waiting `CodeMode` or `CodeModeWait` call, so the reissued request sees the steer and can
wait again, terminate the cell, or move on.

`CodeModeWait` is registered next to `CodeMode` with canonical identity `ToolName(null, "CodeModeWait")`,
the same projection, presentation, and `DirectModelOnly` exposure. Its arguments are:

| Argument | Meaning |
|----------|---------|
| `cell_id` | Required. The id from `Script running with cell ID <id>`. |
| `yield_time_ms` | How long to wait before yielding again. Default 10,000, at most 3,600,000. |
| `max_tokens` | Output budget for this call's result. Default 10,000, at most 100,000. |
| `terminate` | When true, stops the cell and returns its final result. |

A wait returns only the output produced since the previous yield, or the cell's final result once it
has ended; the final result is delivered once and then the cell is closed. A cell id that is unknown,
already closed, or belongs to another thread fails the call with `not_found`.

Cells belong to the Turn that started them. When that Turn ends, whatever its outcome, its cells that
are still open are terminated and closed, so nested calls never run outside a Turn. A steer does not
end the Turn, so cells survive it.

## 5. Program Runtime Contract

### 5.1 Globals

| Global | Behavior |
|--------|----------|
| `tools` | Frozen object of nested-call functions. Reading an unknown member throws a `TypeError` that names close matches and points to `ALL_TOOLS`. |
| `ALL_TOOLS` | Frozen array of `{ name, description }` for the nested surface. |
| `text(value)` | Appends a text output item; non-strings are JSON-stringified. |
| `image(value)` | Appends an image output item from a base64 `data:` URL or an image content block, such as one from a nested `CallToolResult`. Remote URLs are rejected. |
| `exit()` | Ends the cell successfully, keeping output and store writes. |
| `store(key, value)` / `load(key)` | Per-thread JSON store (§8). |

`console` is not defined. The program's `return` value is ignored; output comes only from `text` and
`image`.

### 5.2 Boundaries

A program has no ambient capability. The engine runs without CLR interop, modules, `require`,
`import`, timers, `fetch`, or `WebAssembly`. `Date`, `Math.random`, `eval`, and `Function` remain
available because cells, unlike workflows, are never replayed. Code compiled from a string runs under
the same boundaries and limits as the program.

Arguments and results cross the boundary as JSON. A nested call whose argument is not JSON-serializable
rejects without being dispatched. Freeform tools take a string argument; function tools take an object.

### 5.3 Concurrency and completion

Each `tools.<name>(...)` call returns a Promise immediately and is dispatched as soon as the host
receives it, so `Promise.all` and `Promise.allSettled` run calls concurrently. A registration that the
snapshot marks as sequential is still serialized by the dispatcher.

A cell ends when its top-level program settles, when `exit()` runs, on `CodeModeWait`
termination, when its Turn ends, or on a limit violation. Nested calls still pending at that point are cancelled and recorded as cancelled; an approval they still wait for counts as denied, so approving it later runs nothing.

## 6. Nested Invocation

Every nested call goes through the common tool dispatcher with the Turn's snapshot as it was before
code mode finalization (so tools hidden from the model in `only` mode stay dispatchable), a call id of
the form `exec-<uuid>`, audience `Model`, and origin `ToolInvocationOrigin("codeMode", <CodeMode call id>)`.
Authority, argument validation, mode guards, `PreToolUse` and post hooks, approval, file access checks,
the shell command safety kernel, and remote tool routing all apply unchanged. A nested call routed to a
remote workspace carries the `codeMode` origin kind to the Host, so command execution there returns
the same result object as it does locally.

An approval requested by a nested call pauses only that call, and the call does not yield while an
approval is pending. A rejected approval rejects the nested Promise with the rejection message.

The value a nested Promise resolves to is:

| Tool | Value |
|------|-------|
| Tool with an output schema | Its structured result. |
| MCP tool | The complete `CallToolResult`, including `isError`. |
| Command execution (`Exec`, `WriteStdin`) | `{ sessionId, status, output, exitCode, truncated, outputPath? }`; `sessionId` lets a program pass a still-running command to `WriteStdin`. The shell tools produce this object only for calls with the `codeMode` origin; direct calls and their items are unchanged. |
| Any other tool whose result holds images | `{ content: ContentBlock[] }`, the result's text and image items in order, so `image()` can show an image block. |
| Any other tool | Its text result. |

A nested tool's images reach the model only through `image()`; nothing is forwarded on the program's
behalf. A tool whose results are content items, such as `ReadFile`, which returns an image file as an
image, carries the `dotcraft/returnsContent` annotation, and its declaration says
`string | CallToolResult`. A generated tool gains the annotation from its declared return type. The `CodeMode` description shows
viewing an image file as `image()` over the image block of a `ReadFile` result.

A failed dispatch rejects the Promise with an `Error` whose message is the stable error code and
message. Programs consume original invocation content, independently of model-facing truncation or
spill previews; source-owned read and transport limits still apply. A nested result entering the
engine is at most 1 MiB of encoded JSON, excluding inline image data. Oversized results reject with
`code_mode_result_too_large` instead of modifying the value or its type. The error states that the
tool has already run and asks for less data, without automatically repeating calls with side effects.
Emitted output retains the independent budget in §7.

## 7. Output

The `CodeMode` and `CodeModeWait` result is a header followed by the output items:

```text
Script completed
Wall time 1.2 seconds
Output:
...
```

The first line is `Script running with cell ID <id>` for a yielded cell, otherwise `Script completed`,
`Script failed`, or `Script terminated`. Wall time is how long this call waited. A
yielded result holds the output since the previous yield; a final result holds the rest. A failed cell appends
`Script error:` with the stack trace, then lists the nested calls that ran before the failure with
their status under `Tool calls made before the failure:`, because their effects are not undone.

Every cell outcome is a successful call, as a nonzero exit code is for a command. Only an invalid
pragma or argument, an unknown cell, or an unavailable worker fails the call itself. The result's
structured content says how the cell stands: `{ status: "running" | "completed" | "failed" | "terminated", cellId?, wallTimeMs, nestedCalls, error? }`,
with `cellId` only while running.

Text output is limited to `max_output_tokens`, default 10,000, using the common truncation policy:
the beginning and end are kept around an elision marker, and the full text is written to the thread's
output directory with its path included. Images are kept.

## 8. Store

`store` and `load` use a per-thread map of JSON values with case-sensitive string keys.
Each cell starts with a snapshot of the map. The host merges the cell's writes by key when its program
ends, including when it throws or exceeds an engine limit, so work stored before a failure is not lost.
A cell that is cancelled or terminated saves nothing.
`load` returns a copy. Storing `undefined` deletes a key. A value is at most 256 KiB of JSON and the
map at most 1 MiB; larger writes throw inside the program. The merge re-checks the 1 MiB cap against
the current map, because concurrent cells start from separate snapshots; a merge that would exceed it
saves none of the cell's writes, and the `CodeMode` result says so. The map lives in AppServer runtime state
for the thread and is not persisted across AppServer restarts.

## 9. Script Host and Worker

### 9.1 Shared host

The script host is shared by code mode and workflow scripts:

- launching the host executable as `<host> script-worker <kind>`, where `host` is `dotcraft` unless the
  embedding application names its own and `kind` is `workflow` or `code-mode`, and supervising it. The
  host is found as the current process, the entry assembly, or a loaded assembly of that name;
- JSONL framing on redirected standard input and output, each frame carrying a version, sequence
  number, scope, type, and payload, with stderr bounded for diagnostics;
- the Jint engine factory and its constraints (§9.3);
- host calls: a worker request with an id, answered by exactly one host result or cancellation;
- RSS monitoring, wall-clock deadlines, cancellation, and process-tree termination.

JSON object keys in payloads are case-sensitive in both directions. Both script hosts enforce the
frame limit in UTF-8 bytes, excluding the line ending. Reject oversized input without first reading an
unbounded line. Buffer large frames in segments and validate the entire frame before sending it.
A caller can cancel a pending write. Once transmission starts, finish and flush the frame before
letting another writer use the connection.

Each feature supplies its own globals and host-call handlers; workflow scripts keep a worker per
execution attempt. Code mode uses one long-lived worker per AppServer process.

### 9.2 Code mode worker

The worker starts on the first `CodeMode` call and serves cells from every thread in that AppServer. Each
cell runs in its own Jint `Engine` on its own thread, so cells share no JavaScript state.
The host's worker I/O loops, memory monitor and idle timer must not retain the execution context of
the turn that started or last used the worker. Nested calls still run in the requesting cell's turn.

| Direction | Messages |
|-----------|----------|
| Host to worker | `cell.start` (cell id, source, `{ name, description }` entries for the nested surface, provider-flat-name aliases, store snapshot, limits), `call.result`, `cell.cancel` |
| Worker to host | `ready`, `call.request` (cell id, request id, JavaScript name, arguments), `cell.output`, `cell.done` (outcome, error, store writes) |

The host is authoritative for cell state. If the worker exits, exceeds its memory limit, or violates
the protocol, the host terminates it, fails every running cell with a `Script failed` result that
names the cause, and starts a new worker on the next `CodeMode`. It never retries a failed cell.

### 9.3 Engine constraints

Every engine runs in strict mode with string compilation disabled, a statement limit, a recursion
limit, a memory ceiling, a 300-second regex timeout, and a 6-hour engine and Promise timeout. The
host's cap on the worker's resident memory is the memory guarantee; the engine ceiling only stops a
single runaway segment early.

Default cell limits are 256 MiB per cell, 50,000,000 statements, recursion
depth 256, 2,048 nested calls, 1 MiB per nested result entering the engine, and 8 MiB of total output.
At most 64 nested calls run at once; further calls wait for a slot, and only exceeding the 2,048 total
is a limit violation. The worker as a whole is capped at 1 GiB resident memory.

## 10. Session Projection and Presentation

`CodeMode` and `CodeModeWait` are recorded as standard `ToolCall` and `ToolResult` items, so model history replays them exactly.
Each nested call is recorded through its own registration's projection (`ToolCall`/`ToolResult`,
`McpToolCall`, `CommandExecution`, and so on) with its `exec-` call id. Every item of a nested call
persists the invocation origin kind `codeMode` and, as `invocationSourceId`, the call id of the
`CodeMode` call that started the cell, even when it runs after that call yielded, so the calls of concurrent cells stay apart; the wire item gains no
field. The `CodeMode` call carries the trusted presentation `core.code-mode`.

When model history is rebuilt from items, nested call items are skipped, because the model saw only the
`CodeMode` result. Compaction works on model history, so nested calls never reach it as model-visible tool
calls.

Desktop does not render `CodeMode` or `CodeModeWait` calls or their results. Nested calls appear as ordinary items in time
order, including approval cards and command output. Channels present no tool items and are unaffected.

## 11. Cancellation and Limits

Interrupting the Turn cancels a waiting `CodeMode` or `CodeModeWait` call, and the Turn's end terminates
its cells; each cell cancels its pending nested calls through the dispatcher's cancellation path. Thread deletion cancels the thread's cells
and clears its store. AppServer shutdown terminates the worker.

Limit violations return `Script failed` with the limit that was hit.
