# DotCraft Lifecycle Hooks Specification

| Field | Value |
|-------|-------|
| **Version** | 0.16.0 |
| **Status** | Living |
| **Date** | 2026-12-15 |
| **Parent Specs** | [Session Core](../architecture/session-core.md), [Plugin Architecture](../architecture/plugin-architecture.md) |

Purpose: define DotCraft lifecycle hooks as a durable runtime contract. Hooks let
user config, workspace config, and enabled plugins run trusted local commands at
well-defined points in a thread, turn, tool call, compaction, or subagent
lifecycle.

## 1. Sources And Trust

Hooks can come from:

1. User config: `~/.craft/hooks.json`.
2. Workspace config: `.craft/hooks.json`.
3. Enabled plugin hook files declared by the plugin manifest.
4. Reserved managed hooks owned by DotCraft runtime features.

Command-bearing hook files are the source of truth. Clients must not edit hook
commands through hook-management APIs. Clients may only write user-local state:

```json
{
  "Hooks": {
    "Enabled": true,
    "State": {
      "<hook-key>": {
        "Enabled": true,
        "TrustedHash": "sha256:..."
      }
    }
  }
}
```

Config and plugin hooks are unmanaged and do not run until trusted, with one
exception: `mcp_tool` hooks declared by verified host-bundled plugins
(`dotcraft-bundled`, matched by content fingerprint against the host's bundled
plugin roots) are trusted as `managed` hooks because they invoke host-managed
MCP tools rather than arbitrary local shell commands. Installing or enabling a
third-party or workspace plugin does not trust its hooks. Any behavior-changing
edit changes the hook hash and returns the hook to `modified` until the user
trusts the new hash. For command hooks, this includes changes to explicitly
declared environment variable names or values. User-global config stores personal
trust and disable choices. Plugin hooks share one plugin-level trust decision,
stored per hook in `Hooks.State`.

Runtime execution order is:

1. User config hooks.
2. Workspace config hooks.
3. Enabled plugin hooks.
4. Managed hooks.

Within one source, hooks run in file order, then event group order, then handler
order. A blocking result stops later hooks for that event.

## 2. Events

DotCraft recognizes these event names:

| Event | Trigger | Blocking | Context output |
|-------|---------|----------|----------------|
| `SessionStart` | First usable turn for a thread/session. | No | Yes |
| `UserPromptSubmit` | A user prompt is submitted, before prompt assembly and model execution; also each user steering input before it is admitted into the running turn (SubAgent follow-up tasks are not user prompts and skip it). Blocking a steering input drops only that input. | Yes | Yes |
| `PrePrompt` | Before the assembled user prompt is sent. | Yes | Yes |
| `PreToolUse` | Before a tool executes. | Yes | Yes |
| `PermissionRequest` | Before a permission prompt is shown. | Yes | No |
| `PostToolUse` | After a tool succeeds. | No | Yes |
| `PostToolUseFailure` | After a tool fails. | No | Yes |
| `PreCompact` | Before context compaction. | Yes | Yes |
| `PostCompact` | After context compaction. | No | Yes |
| `SubagentStart` | Before a subagent thread starts. | No | Yes |
| `SubagentStop` | After a subagent thread stops. | No | Yes |
| `Stop` | After the assistant response for a turn, before queued follow-up work starts. | No | Continuation |
| `StopFailure` | After Stop hook execution fails or a Stop-triggered continuation fails. | No | No |
| `Interrupt` | After a running turn is cancelled or interrupted. | No | No |
| `SessionEnd` | When a thread/session is archived or permanently deleted (including subagent subtree cleanup). | No | No |

`UserPromptSubmit` runs before baseline capture, tool use, and prompt assembly;
`PrePrompt` runs after assembly. UserPromptSubmit and PrePrompt context is recorded with the current
input after PreTurn compaction, so rolling back that Turn removes it. SessionStart output is retained
across compaction without running SessionStart again.

## 3. Hook File Shape

Hook files use this shape:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Bash|Write|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${PLUGIN_ROOT}/hooks/check.js\"",
            "timeout": 30,
            "if": "Bash(git commit:*)",
            "statusMessage": "Running security review",
            "asyncRewake": true,
            "rewakeMessage": "Review feedback:",
            "rewakeSummary": "Review found issues"
          }
        ]
      }
    ]
  }
}
```

Supported handler fields:

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | `command` or `mcp_tool`. Other values are reserved and reported as unsupported diagnostics. |
| `command` | string | Shell command to execute from the workspace root (required for `command`, must be omitted for `mcp_tool`). |
| `server` | string | Target MCP server name (required for `mcp_tool`). |
| `tool` | string | Target MCP tool name (required for `mcp_tool`). |
| `input` | object | Optional static JSON object arguments passed to the MCP tool (`mcp_tool` only). |
| `skipIfDormant` | boolean | When `true` (`mcp_tool` only), skip execution if the target MCP server is not ready or has not been invoked in the thread/runtime. |
| `timeout` | integer | Timeout in seconds. Defaults to 30 and is clamped to at least 1. |
| `onFailure` | string | `continue` (default) or `block` for a synchronous `PreToolUse` check. Changing the policy changes the trust hash. |
| `matcher` | string | Group-level tool/event matcher. Empty or `*` matches all. |
| `if` | string | Optional command condition such as `Bash(git commit:*)`. |
| `shell` | string | Optional shell override (`command` only). |
| `statusMessage` | string | Optional user-visible execution label. |
| `environmentVariables` | object | Extra environment variables for the hook process (`command` only). |
| `async` | boolean | Run without blocking the current action. |
| `asyncRewake` | boolean | If output requests continuation, enqueue a hook-origin follow-up turn (`command` only). |
| `rewakeMessage` | string | Prefix for model-visible continuation feedback. |
| `rewakeSummary` | string | Short user-visible continuation summary. |

`mcp_tool` handlers invoke the named tool on the thread's effective MCP runtime
with standard `_meta` call context plus `"dotcraft/hookEvent"`. They may invoke
app-only / model-hidden tools on enabled, ready MCP servers, while strictly
respecting server enablement and plugin gating. `mcp_tool` handlers are not
supported on `SessionEnd` (skipped with a warning), and `SessionEnd` hooks
always run synchronously. Within a single event dispatch, identical
`(server, tool, input)` `mcp_tool` hooks are deduplicated. A required check uses the
shared result even if an earlier matching hook started the call asynchronously.
The required check applies its own timeout while waiting. A timeout blocks the
tool call and leaves the shared invocation running.
A dormant skip does not satisfy a required check that needs to start the server.

Handler types `prompt`, `agent`, and `http` are reserved: they are listed with
diagnostics and not executed.

## 4. Matching

For tool events, `matcher` is evaluated against the DotCraft tool name and its
standard aliases. An empty or `*` matcher matches all tool events. Invalid matcher syntax
does not match.

`if` supports a portable subset:

```text
ToolAlias(pattern)
```

`ToolAlias` is matched against the canonical tool alias set. `pattern` is a
case-insensitive wildcard expression matched against the best-known string
payload for that tool. For shell tools, the payload is the command string. For
file tools, it is the path and relevant edit/write text. If the condition cannot
be evaluated, the hook does not run.

Stable aliases for common tools:

| DotCraft capability | Required aliases |
|---------------------|------------------|
| Shell execution | `Bash`, `Shell`, `Exec` |
| Full file write | `Write`, `WriteFile` |
| Search/replace edit | `Edit`, `EditFile` |
| Multi-edit adapters | `MultiEdit` |
| Notebook edit adapters | `NotebookEdit` |

## 5. Hook Input

Command hooks receive one JSON object on stdin. Every field is emitted in both
camelCase and snake_case. Hooks ignore unknown fields.

Common fields:

| Field | Description |
|-------|-------------|
| `sessionId` / `session_id` | Thread/session id. |
| `turnId` / `turn_id` | Current turn id when available. |
| `cwd` | Workspace root. |
| `hookEventName` / `hook_event_name` | Event name. |
| `source` | Source kind: `user`, `workspace`, `plugin`, or `managed`. |
| `pluginId` / `plugin_id` | Owning plugin id when available. |
| `transcriptPath` / `transcript_path` | Transcript path when available. |
| `model` | Current model id when available. |
| `permissionMode` / `permission_mode` | Current approval/permission mode when available. |

Prompt fields:

| Field | Description |
|-------|-------------|
| `prompt` | User prompt text. |
| `runtimeContext` / `runtime_context` | Runtime context already known at the event point. |

Tool fields:

| Field | Description |
|-------|-------------|
| `toolName` / `tool_name` | Canonical hook-facing tool alias. |
| `toolArgs` / `tool_args` | DotCraft-native tool arguments. |
| `toolInput` / `tool_input` | Portable tool input shape. |
| `toolResult` / `tool_result` | Tool result summary for successful tool events. |
| `toolResponse` / `tool_response` | Alias for tool result. |
| `error` | Failure message for failed tool events. |

Stop fields:

| Field | Description |
|-------|-------------|
| `response` | Assistant response text. |
| `lastAssistantMessage` / `last_assistant_message` | Alias for assistant response text. |
| `stopHookActive` / `stop_hook_active` | True for hook-origin continuation turns that must not recursively rewake. |

## 6. Hook Output

Hook stdout can be plain text or JSON.

Plain text output is treated as additional context for context-capable events.
For `Stop`, plain text becomes continuation feedback only when the hook is marked
for rewake.

JSON output supports:

| Field | Description |
|-------|-------------|
| `continue` | `false` suppresses continuation. |
| `decision` | `block` requests blocking or continuation, depending on event. |
| `reason` | Human-readable block or continuation reason. |
| `stopReason` | Fallback block/stop reason. |
| `suppressOutput` | Hint that clients should not surface raw output. |
| `systemMessage` | User-visible system message. |
| `rewakeSummary` | Per-run summary override for rewake notifications. |
| `hookSpecificOutput.additionalContext` | Model-visible additional context. |

Exit code semantics:

| Exit code | Meaning |
|-----------|---------|
| `0` | Continue. Parse stdout for optional context or continuation. |
| `2` | Block a blocking event, or request continuation for rewake-capable Stop/PostToolUse hooks. |
| Other | Record the failure and apply `onFailure`. |

For an enabled, trusted synchronous `PreToolUse` hook, `onFailure: "block"` prevents
the tool call if the command cannot start, exits unsuccessfully, times out, or the
MCP check fails. Report the failure category without forwarding raw diagnostics.
Explicit denials keep their reason. Skipped checks do not block. Caller cancellation
propagates. An invalid `onFailure` value (including a non-string) or an unsupported
blocking configuration skips only that handler with a warning. Other events continue
on execution failure.

An explicit PowerShell `exit` sets the hook exit code directly. Otherwise,
a successful final command exits with `0`. A failed final command exits with
the latest native exit code if it is nonzero, or `1` otherwise.

Blocking events return an error to the current action. Non-blocking events fail
open. `asyncRewake` hooks may enqueue a new hook-origin turn instead of blocking
the current turn. Hook-origin continuations must not recursively enqueue another rewake.

## 7. Plugin Variables And Environment

Plugin hook commands may use:

| Variable | Description |
|----------|-------------|
| `${PLUGIN_ROOT}` | Absolute plugin root. |
| `${PLUGIN_DATA}` | Canonical host-side plugin data directory. |

Expansion is case-sensitive and single-pass; inserted paths are not expanded again and unknown
placeholders remain literal. DotCraft injects `PLUGIN_ROOT` and `PLUGIN_DATA` as environment
variables. Host-provided plugin paths take precedence over declared
environment values, including case variants on Windows. The data directory is resolved as defined in
[Plugin Architecture](../architecture/plugin-architecture.md) and is never
committed into workspace config.

## 8. AppServer And Desktop Projection

AppServer exposes `capabilities.hooksManagement` and the methods:

- `hooks/list`
- `hooks/setState`
- `hooks/trustPlugin`

`hooks/list` returns metadata, warnings, and errors for all discovered hooks.
`hooks/setState` writes per-user enable/trust state, refreshes the runtime
snapshot, and emits `config/changed` with region `hooks`.
`hooks/trustPlugin` writes the current hash for every discovered hook from one
enabled plugin into the same per-hook state map, refreshes the runtime snapshot,
and emits `config/changed` with region `hooks`.

Clients display hooks grouped by source and event with trust state and
condition/execution metadata. User and workspace hooks expose per-hook
enable/disable and trust actions; plugin hooks expose one plugin-level trust
action and read-only per-hook inspection. Clients never edit commands.

Hook run notifications are best-effort and transient. They include run id, hook
key, event, thread id, turn id, status, duration, exit code, output entries, and
whether a continuation was queued.
