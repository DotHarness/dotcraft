# Chats

Queueing and interrupts while a turn runs, composer suggestions, commit attribution, and context compaction.

## Queue and interrupts

| Field | Description | Default |
|-------|-------------|---------|
| `MaxSessionQueueSize` | Maximum queued requests per chat; `0` means unlimited | `3` |
| `InstantInterruptEnabled` | Interrupt the current model request, even while it is thinking or replying, and restart it with a mid-turn message; also cuts short a wait to retry | `true` |
| `AgentInterruptMessageEnabled` | Tell the model when a turn is intentionally interrupted, including an active-turn fork | `true` |

## Suggestions

| Field | Description | Default |
|-------|-------------|---------|
| `PromptSuggestions.Enabled` | Suggests one next message in an empty chat composer after a completed turn. Independent of workspace memory | `true` |

This setting can be changed in **Settings → Personalization**. A prompt suggestion remains editable and is sent only when the user submits it.

## Commit attribution

| Field | Description | Default |
|-------|-------------|---------|
| `CommitAttribution` | Text the agent ends its git commit messages with, including any trailers. An empty string removes the attribution instruction | `Co-authored-by: DotCraft <273930855+dotcraft-ai@users.noreply.github.com>` |

## Compaction

| Field | Description | Default |
|-------|-------------|---------|
| `Compaction.AutoCompactEnabled` | Enables threshold-based auto compaction | `true` |
| `Compaction.PrecomputeCompactionEnabled` | Prepares a compaction result in the background. Requires `Compaction.AutoCompactEnabled` to be `true` | `true` |
| `Compaction.IdleCompactionEnabled` | Prepares a summary for idle chats using Anthropic Messages with `1h` prompt caching. Requires both automatic compaction and background preparation | `true` |
| `Compaction.ReactiveCompactEnabled` | Enables reactive compaction for `prompt_too_long` errors | `true` |
| `Compaction.MaxContextWindow` | Client context budget in tokens. `-1` uses the model catalog window; a positive value caps it | `-1` |
| `Compaction.AutoCompactWindow` | Default auto-compact size in tokens, at least `100000`. It only lowers a model's window. Omit for Auto | not set |
| `Compaction.SummaryReserveTokens` | Tokens reserved for summary output | `20000` |
| `Compaction.SummaryMaxOutputTokens` | Maximum output tokens for a compaction summary request | `12000` |
| `Compaction.AutoCompactBufferTokens` | Token buffer below the hard limit that triggers auto compaction | `13000` |
| `Compaction.PostTurnCompactThresholdPercent` | Percentage of the effective context window that also triggers compaction at the end of a Turn; `0` disables it | `0` |
| `Compaction.WarningBufferTokens` | Token buffer before auto threshold that emits warning | `20000` |
| `Compaction.ErrorBufferTokens` | Token buffer before auto threshold that emits error | `10000` |
| `Compaction.ManualCompactBufferTokens` | Headroom below the effective context window used for the reported context-pressure limit | `3000` |
| `Compaction.KeepRecentMinTokens` | Minimum recent tail tokens after partial summary | `10000` |
| `Compaction.KeepRecentMinGroups` | Minimum recent API groups after partial summary | `3` |
| `Compaction.KeepRecentMaxTokens` | Maximum recent tail tokens after partial summary | `40000` |
| `Compaction.MicrocompactEnabled` | Enables micro-compaction | `true` |
| `Compaction.MicrocompactKeepRecent` | Recent tool results kept during micro-compaction | `8` |
| `Compaction.MicrocompactGapMinutes` | Also triggers after at least this many minutes since the last assistant message; on Anthropic routes with prompt cache markers the gap is never shorter than `PromptCaching.Ttl`. `0` disables it | `20` |
| `Compaction.MaxConsecutiveFailures` | Consecutive failures before circuit breaking compaction | `3` |

Set the context budget in global or workspace `config.json`. For example, limit the client to 256K tokens:

```json
{
  "Compaction": {
    "MaxContextWindow": 256000
  }
}
```

Omitting the setting uses the model catalog window. Workspace settings override global settings;
set `MaxContextWindow` to `-1` in the workspace to clear an inherited limit. The budget cannot increase
model capacity. Summary reserves and safety buffers are deducted afterward, so this value is not
the exact automatic-compaction trigger. Reasoning effort does not change the budget.

To lower the window for chats on **Auto**, pick a size under **Auto-compact at** in Desktop's **Settings › General**,
or set `Compaction.AutoCompactWindow`. Unlike `MaxContextWindow`, this sets the effective window,
and only when the model's Auto window is larger. A subscription provider can still trigger
compaction earlier.

To change the window for one chat in Desktop, pick a size under **Auto-compact at** in the **Context**
section of the **Summary**. **Auto** is the window described above. A picked size replaces it for that
chat and may be larger, for example when a gateway serves a model with a bigger window than the
catalog lists. Switching the chat's model returns it to **Auto**.

A model's context window comes from the [model capability catalog](./models#model-capability-catalog).

### Background preparation

At 85% of the effective context window, DotCraft can prepare a result in the background to reduce
the wait for compaction. If automatic compaction is already due, DotCraft skips preparation.
Changing `Compaction.WarningBufferTokens` does not change when preparation starts.
This applies only to interactive main chats with server-managed history. DotCraft uses native compaction
for OpenAI Responses with ChatGPT OAuth and its built-in summarizer for other eligible chats.

Idle compaction is on by default for Anthropic Messages with a one-hour prompt cache. The last successful
model request must report a cache read or write and at least 200K input tokens. If the chat remains idle, DotCraft can generate a summary
about 54 minutes after that request, even below 85%. It skips this step if a summary is already
available or in progress. Once DotCraft estimates that the cache has expired, it can use the
summary at the start of the next turn. To disable only idle compaction, set `Compaction.IdleCompactionEnabled` to `false`.

Both kinds of background requests count toward model usage even if DotCraft never uses the result.
To keep automatic compaction without these background requests, turn off **Background auto-compaction**
under **Settings › General › Agent** in Desktop, or set `Compaction.PrecomputeCompactionEnabled`
to `false` in your global or workspace `config.json`. Turning it back on restores your **Compact idle chats** preference.
