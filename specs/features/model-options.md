# DotCraft Model Options Specification

| Field | Value |
|-------|-------|
| **Version** | 0.27.1 |
| **Status** | Living |
| **Date** | 2026-12-30 |
| **Parent Specs** | [Session Core](../architecture/session-core.md) |

Purpose: define the provider-neutral, model-aware options that control how DotCraft runs a selected
model. Reasoning and inference speed are persisted selections; model capacity is resolved from
the merged model catalog for each operation.

## 1. Goals and Boundaries

DotCraft exposes model options as server-authored model metadata and thread configuration, not as
client-only state. The composite model picker lets users select a model and adjust its available
options without visiting Settings.

This specification covers:

- reasoning effort and reasoning-output visibility
- Standard, Fast, and Ultrafast inference speed
- model-catalog context capacity
- workspace presets, thread snapshots, model capability metadata, and Desktop behavior

It does not define arbitrary numeric context sizes, transcript rendering of reasoning, or raw provider
fields as client-facing configuration. AppServer wire DTO details remain authoritative in the
AppServer Protocol.

## 2. Common Lifecycle

### 2.1 Server-Authored Capability

`model/list` is the client-facing source of option availability. Each catalog item may contain
independent `reasoning`, `speed`, and `contextWindow` metadata. Clients do not hardcode provider or
model compatibility rules.

Missing metadata means that the server has no known support for that option. Manual model entry
remains available when upstream listing fails, but the client never invents unsupported choices.

The server's built-in model metadata is stored in `models.json`. A full refresh synchronizes the
[models.dev](https://models.dev/) canonical entries that declare tool calling, text output, and a
context window of at least 1,000 tokens. It also includes direct API model IDs from the first-party
provider in `api.json` when they map to an eligible canonical ID. Both kinds of ID are normalized
using the final ID segment and the catalog's matching rules, then lowercased. Duplicate canonical
keys are rejected. Canonical entries own their keys. A new direct API key uses its first-party
context limit when available, otherwise it uses the canonical context. Conflicting direct API
entries for the same key are rejected. A full refresh drops keys absent from both sources and
preserves Fast declarations on retained keys. The catalog's `providers` section holds exact
provider-specific records for model IDs, protocols, limits, reasoning options and prices.

Generic entries may carry `pricing` and `pricingProvider` for first-party base rates in USD per
million input, output, cache-read and cache-write tokens. `pricingSource` and `pricingCapturedAt`
identify their source and freshness. These estimates describe standard service at the base context
tier. Unknown prices remain unspecified. Per-request service-tier adjustments are provider-owned and
shared by runtime usage and the model service; they do not add model-catalog price fields.

An entry may also declare `maxInputTokens` when the model accepts less input than its context window
because output tokens are reserved inside it. The built-in value comes from the model's first-party
provider entry on models.dev; input caps that only a gateway applies are not synchronized.

Optional global and workspace `.craft/models.json` files override the built-in catalog in that order.
Model entries may independently declare `contextWindow`, `maxInputTokens`, `pricing`, and Fast routing selectors, and matching uses
the most specific model prefix or namespaced suffix that declares the requested capability. More
specific model keys therefore override family prefixes without changing the matching schema. Fast
selectors constrain normalized protocols; `fast: null` explicitly disables an inherited Fast
declaration. A declared `pricing` object replaces the inherited price as a whole. Invalid declarations
are ignored. Provider request adapters, `model/list`, and usage cost estimates resolve capabilities
through the same merged catalog.

Catalog freshness is server-owned. AppServer serves `model/list` from a provider-identity cache and
keeps returning the last catalog fetched with the same credentials when a refresh fails, so a client
may request a catalog whenever it needs one without re-querying the upstream endpoint.

Desktop caches successful model catalogs by provider for the current connection and workspace, and
option changes reuse them. Manual refresh reloads the selected provider. Provider registry or
authentication changes invalidate catalogs; connection and workspace changes discard them, and
responses from a previous connection or workspace never repopulate the cache.

Each surface subscribes to the catalog for its own effective provider. Loading the workspace-default
catalog or another provider never changes that selection, including when the default load starts last.
Provider/model labels, option capabilities and usage use the same effective provider; usage does not
infer a thread's provider from the last catalog loaded. Catalog requests wait for a connected capable
server, and reconnecting reloads the selected catalog even when the provider/model values are unchanged.

A thread composer resolves its options from thread configuration values. Receiving an unchanged thread
snapshot does not reload the catalog or re-read workspace configuration.

### 2.2 Provider Preferences

The public provider-neutral preset is `ModelPreference`:

```json
{
  "model": "gpt-5.6",
  "reasoning": {
    "enabled": true,
    "effort": "high",
    "output": "full"
  },
  "speed": "fast"
}
```

MainAgent preferences are stored under `ProviderPreferences[providerId]`. SubAgent preferences
are stored under `SubAgent.ProviderPreferences[providerId]`. Provider keys are case-insensitive and
normalized when written. A workspace preference replaces the personal preference for the same provider
as one atomic record; fields within a preference are never merged across scopes. Preferences for other
providers remain inherited.

Missing SubAgent preferences inherit the parent thread's complete MainAgent preference.
Consumer-specific role and invocation precedence normalize the resulting complete preference
against the final model.

### 2.3 Defaults and Normalization

Creating a preference uses model-catalog capability defaults:

- models that can disable reasoning start at Off
- models that cannot disable reasoning use the catalog default effort and output
- speed uses the catalog default, normally Standard
- manual models use Off / Full / Standard

Changing models replaces unsupported reasoning selections with the model defaults. Speed remains stored as a user preference, but a model that does not advertise it executes as Standard.

### 2.4 Presets and Thread Snapshots

Model options follow this lifecycle:

1. The effective `ProviderPreferences` record supplies the preset used by the Welcome composer and
   future threads.
2. `thread/start` captures effective provider, model, reasoning and speed into
   `ThreadConfiguration` unless the request supplies explicit values. A configured Provider without a
   saved preference remains usable when the request supplies an explicit model; missing model options
   use capability-safe defaults and explicit options win.
3. A Welcome picker change atomically updates the complete workspace provider preference; an
   active-thread picker change updates only that thread's complete provider/model snapshot.
4. The reasoning slider shows each step at once and writes only the settled selection, 320 ms after
   the last step. A model, provider or speed change, or capturing settings for a turn, first commits
   or supersedes the pending reasoning write.
5. A change affects future and queued turns; it never changes a running provider request.
6. Forks copy the source thread configuration unless the fork request supplies an override.
7. Existing threads keep their captured values when workspace defaults change.

`thread/config/update` replaces the full `ThreadConfiguration`; clients preserve unrelated fields.

### 2.5 Agent Profile Model Policy

Profile consumers materialize a complete `ModelPreference` before starting a thread. Profile authoring, inheritance and refresh policy belong to the profile owner; they cannot bypass catalog normalization or mutate a running request.

### 2.6 Reconnect and External Changes

Clients recompute effective model options when:

- `thread/read` or `thread/resume` returns a configuration
- `config/changed` lists a `ProviderId` or `ProviderPreferences` key path, or the `providers` domain tag
- model catalog data reloads for another provider

## 3. Reasoning

### 3.1 User Model and Configuration

| UI value | Runtime meaning |
|----------|-----------------|
| `Default` | Remove the local override and inherit the next lower scope. |
| `Off` | Do not request provider reasoning when the model can disable it. |
| `Low` | Request low reasoning effort. |
| `Medium` | Request medium reasoning effort. |
| `High` | Request high reasoning effort. |
| `Extra High` | Request xhigh reasoning effort. |
| `Max` | Request max reasoning effort. |
| `Ultra` | Request Max provider reasoning and enable proactive Dynamic Workflow orchestration for substantive tasks. |
| `Persistent` | Request the provider's persistent reasoning: the model keeps working on long-running tasks within a time budget (§3.4). |

The provider-neutral object is:

```json
{
  "enabled": true,
  "effort": "high",
  "output": "full"
}
```

- `enabled=false` represents Off; Off is never encoded as `effort=none`.
- `effort` supports `low`, `medium`, `high`, `extraHigh`, `max`, `ultra`, and `persistent` on the
  wire. `ultra` is a DotCraft-owned thread tier; provider adapters map it to the same effective
  provider effort as `max`. `persistent` is a provider effort (§3.4).
- `output` supports `none`, `summary`, and `full`. The quick picker changes effort only.
- Preference persistence uses `ModelPreference.reasoning`.
- A new thread always captures the effective preference reasoning.

### 3.2 Capability Metadata

`model/list.reasoning` supplies `supportsDisable`, ordered `supportedEfforts`, `defaultEffort`,
`supportedOutputs`, and `defaultOutput`. `defaultEffort` must be one of `supportedEfforts`.

The server adds `ultra` to `supportedEfforts` only when the model supports `max` and the Dynamic
Workflow runtime is available. Clients derive availability from this metadata and do not infer it from
the model id. `ultra` is persisted in the thread reasoning configuration and does not create an
agent mode.

`persistent` is listed only when the merged reasoning catalog lists it for the model and protocol.
It is never a `defaultEffort` and comes last, after `ultra`.

When `supportsDisable=false`, clients do not offer Off as an enabled action. If an explicit effort is
unsupported for a known model, normalization repairs it to the model's default effort.

The server derives reasoning capability and request shaping from protocol, endpoint, model id, and
`model-thinking-adapters.json`. Matching supports model prefixes and namespaced suffixes.

Ultra remains the persisted value. Provider validation and request construction use its effective
provider value `max` without overwriting the thread snapshot, which would remove orchestration
behavior from later turns.

### 3.3 Provider Semantics

For OpenAI Chat Completions and Responses:

- disabled reasoning omits `ChatOptions.Reasoning` and provider-specific thinking patches
- ordinary enabled efforts and output use `ChatOptions.Reasoning`
- Max is mapped to native `max` by the provider adapter; Ultra resolves to Max before request construction
- Persistent is sent only on OpenAI Responses (§3.4)
- internal reasoning metadata is consumed before sending the native request
- non-standard compatible models use catalog-driven deep-thinking adapters

For Anthropic:

- disabled reasoning omits `thinking` when the model supports disabling it
- enabled reasoning uses the most-specific Anthropic thinking adapter
- adaptive models map to `thinking.type="adaptive"`, output display, and `output_config.effort`
- adaptive-thinking requests with binding support send
  `thinking.block_binding.prefix_mismatch_behavior="drop_block"` with the
  `thinking-binding-controls-2026-08-01` beta. The provider can discard thinking blocks whose
  conversation prefix no longer matches without rewriting persisted history or requiring a retry.
  Existing beta headers are preserved. Binding support does not enable or change the thinking mode
- binding support defaults on for recognized Claude 5.1 and later model IDs on Anthropic Messages,
  including compatible endpoints. Claude Opus 5 also defaults on at the official Anthropic HTTPS
  endpoint. Other older and unrecognized IDs default off
- a matching `thinking.supportsBlockBinding` boolean in the global `model-thinking-adapters.json`
  overrides the default for direct Anthropic Messages and OpenRouter's Anthropic route. An override
  can specify `models`, `endpoints`, or both. If both are specified, both must match. The last
  matching explicit value wins. A binding-only entry does not change the thinking adapter's type,
  display, or effort. For a Model Service provider, the service resolves the value from its own
  configuration and includes it in request adaptation
- `extraHigh` maps to `xhigh`; `max` and the effective Ultra effort map to `max`
- models that always reason advertise `supportsDisable=false`

Anthropic-compatible reasoning-history adapters may map historical assistant reasoning to supported
`thinking` block shapes; they are not generic unsupported-block filters.

### 3.4 Persistent

Persistent is offered for models whose reasoning catalog entry lists `persistent`; the bundled
catalog lists it for GPT-6.3 Astra on OpenAI Responses. A SubAgent child inherits it like any other
effort, or selects it explicitly. The client-managed Turn budget belongs to root threads only. A side
chat taken from a Persistent thread starts at the model's default effort.

The request shape depends on authentication:

| Authentication | Request | Deadline |
|----------------|---------|----------|
| ChatGPT subscription | `reasoning.effort = "disabled"` | Client-managed: the `persistent_turn_budget` section below. |
| API key | `reasoning.experimental.persistent.deadline = "24h"` without `effort`, plus the hosted `{"type":"clock"}` tool; `truncation` is never sent | Server-managed. The provider returns `reasoning_deadline`, `current_time_reminder`, `clock_call`, and `clock_call_output` items, which stay in [canonical provider history](../architecture/responses-provider-history.md) and are replayed in order. |

While the thread's effective effort is `persistent`, [World State](../architecture/world-state.md)
carries these developer sections:

- `persistent_mode`: DotCraft's single unified persistent-mode instructions across all models and
  protocols (rather than switching prompts per model catalog entry), on both request shapes. The
  instructions guide persistent follow-through, verification, commentary while work remains, and
  waiting through background-task notifications and automations. Its snapshot fingerprints the rendered
  text, with an empty value when the mode is off. Turning the mode on states the instructions inside
  `<persistent_mode>`; a later change states them inside `<persistent_mode>` behind a replacement
  notice, and turning it off states only the removal notice inside `<persistent_mode>`.
- `persistent_turn_budget`: root threads on subscription requests only. A SubAgent child neither
  states nor retires a budget its forked history shows. Each root Turn gets a 24-hour budget anchored
  at its start, referencing the turn's actual exposed current-time tool name (default
  `clock__CurrentTime`). The first statement in a Turn, and every statement after compaction, gives
  the budget instructions and the deadline as `yyyy-MM-dd HH:mm:ss UTC`. Once 12 hours have passed
  since the anchor, the next request moves the anchor to the current time and states only the new
  deadline, noting that it replaces the previous one. Leaving Persistent states that the previous
  budget and deadline no longer apply. A Turn started later begins its own budget.

On the subscription shape, DotCraft also emits a `<current_time_reminder>It is yyyy-MM-dd HH:mm:ss UTC.</current_time_reminder>`
thread context item, in root and child threads, at Turn start, after compaction, and at every later
mid-turn tool or input boundary at least one second after the previous reminder. Mid-turn World State
draining runs on tool/input boundaries regardless of whether the thread has a message board. Because
replacing the system prompt suppresses World State, subscription Persistent is rejected before
sampling on threads whose system prompt is replaced via [Thread Composition](../architecture/thread-composition.md).

On the API-key shape, once less than 12 hours remain before the latest returned deadline, the next
request appends `{"type":"configuration_update","reasoning":{"experimental":{"persistent":{"deadline":"24h"}}}}`
to its input. A response that ends `incomplete` with `reasoning_deadline_exceeded` fails the Turn
as a provider failure classified `other` whose message names the expired deadline. Because the
API-key shape relies on server-managed canonical provider history to replay deadline and clock items
and requires the hosted `clock` tool, API-key Persistent is rejected before sampling on threads
without server-managed provider history (such as `historyMode = "client"`) or with explicit exact
tool selection ([Thread Composition](../architecture/thread-composition.md)).

Persistent adds no `sleep` or waiting tool. The model waits for background work the same way in
every Turn: it ends the Turn, and a task notification, agent message, goal continuation, or
thread-level automation starts the next one ([Session Core](../architecture/session-core.md)). The
automation Turn timeout does not apply to a Turn that wakes a Persistent thread
([Automations](automations-lifecycle.md)).

## 4. Inference Speed

### 4.1 Model and Persistence

Inference speed is `standard`, `fast`, or `ultrafast`:

- `standard` is the default for configurations and threads without a speed value
- the Welcome composer writes the workspace preset without creating a thread
- new threads capture that preset; active threads store their own speed snapshot
- a stored accelerated preference is preserved on a model that does not advertise it, but request
  shaping behaves as Standard until a model that advertises it becomes active again

### 4.2 Capability and Provider Mapping

`model/list.speed` contains ordered `supportedModes` and `defaultMode`, and is present only when
the model advertises an accelerated speed. Availability depends on the provider:

- ChatGPT subscription providers take it from the account's model catalog: a model advertises
  `fast` when its `service_tiers` include `priority` and `ultrafast` when they include
  `ultrafast`. The upstream service decides tiers per account and plan, and DotCraft does not
  infer plans. The bundled ChatGPT catalog used before the first successful fetch declares the same tiers,
  and merged-catalog Fast selectors do not apply to these providers.
- Other providers use merged-catalog Fast selectors and never advertise Ultrafast.

| Protocol | Standard | Fast | Ultrafast |
|----------|----------|------|-----------|
| `openai-responses` | Omit `service_tier` | Send `service_tier: "priority"` | Send `service_tier: "ultrafast"` |
| `anthropic-messages` | Omit Fast fields | Send `speed: "fast"` and beta `fast-mode-2026-02-01` | Unsupported |
| `openai-chat-completions` | No change | Unsupported; never send Fast fields | Unsupported |

ChatGPT requests send a tier only while the account catalog advertises it for the requested model,
and run as Standard otherwise.

Catalog-matched Anthropic-protocol models use the Anthropic Fast request shape regardless of endpoint.
Capacity, access, and rate-limit failures remain Fast through retries and fail normally;
DotCraft does not silently retry as Standard.

### 4.3 Cost estimation

OpenAI Responses estimates use the response `service_tier`, falling back to the actual request tier.
`priority` and `fast` multiply all token costs by 2, or 2.5 for the exact model ID `gpt-5.5`;
`flex` multiplies them by 0.5. `ultrafast` multiplies them by 6 for `gpt-6.2-astra`,
`gpt-6.2-sol`, `gpt-6-astra`, and `gpt-6.1-sol`; other or missing tiers use 1. ChatGPT OAuth/Codex
preserves a requested `priority`, `flex`, or `ultrafast` when the response echoes `default`; its
`fast` response tier uses 1.
The provider resolves this adjustment for both runtime and model-service requests. Reported amounts,
including zero, always take precedence and are never multiplied. Other protocols, including
Anthropic Fast, retain base-price estimation without inferred multipliers.

## 5. Context Window

The effective model's merged `models.json` catalog supplies the base context capacity.
Built-in entries are overridden by global and then workspace catalogs using the model matching
rules of §2.1. Unknown models use the catalog default, falling back to 256,000 tokens.

`Compaction.MaxContextWindow` sets a client-side token budget in global or workspace config.
Its default is `-1`: omitted or `-1` uses the catalog window; a positive value limits the runtime
window to the smaller of that value and the catalog window. Workspace values override global values,
including an explicit `-1` that restores the catalog window. This setting is independent of reasoning.

Compaction limits the resulting window to the model's `maxInputTokens` when declared. For ChatGPT
OAuth, it also applies any [subscription window ceiling](../architecture/openai-subscription-auth.md).
Usable-window and automatic-compaction limits are calculated independently from that bounded
window. Where both a subscription limit and a local reserve or buffer rule apply, the tighter
result wins without subtracting both margins. Model and catalog changes apply to subsequent
requests and maintenance work, not to a request already running.

`Compaction.AutoCompactWindow` (at least 100,000) is the default auto-compact size in global or
workspace config. It is an effective window, as a thread's size is, and only lowers Auto: when the
resolved effective window is larger, Auto becomes exactly that value while keeping any earlier
subscription compaction trigger as a ceiling. Unset is Auto. Workspace values override global values.

A thread's `autoCompactWindow` overrides this result for that thread, so a gateway whose real
window differs from the catalog can be matched. The effective window becomes exactly that value,
above or below the resolved one, and the client budget, `maxInputTokens`, and subscription ceiling
no longer apply. Reserve and buffer rules still derive the compaction thresholds from it. Unset is
Auto, the resolved window. Changing the thread's provider or model resets it to Auto.

`model/list.contextWindow` is the resolved numeric capacity. The context usage snapshot's
`contextWindow` is the effective denominator after the client budget, reserve, and buffer rules. Model catalog
metadata always reports raw capacity independently of this budget.

## 6. Desktop UX

The composer Model picker is one shared panel. Its trigger names the model and its reasoning level,
with a speed indicator when the model uses an accelerated speed it advertises. The panel reads as one decision:

- The headline is the active model's reasoning level with the model name beneath it as one combined
  clickable block (hovering highlights both lines together and clicking leads one level in). The
  side speed and reset controls align with the top edge of this header block. A model without
  reasoning metadata has no level: its name takes the headline's place and the panel has no scale.
- The scale is a slider with one stop per visible effort the active model advertises, in catalog order, with
  an `Off` stop at the near end only when the model supports disabling reasoning. Moving the thumb
  applies the level at once and leaves the panel open. The top stop, Ultra, and accelerated speeds have distinct visual
  treatments; reduced-motion mode shows them still.
- When Persistent is visible and advertised, it is a single-stop segment after the scale,
  marked with an infinity sign. Selecting it connects the slider track continuously into the
  infinity thumb: the tick dots hide, the fill takes the Persistent palette (distinct from Ultra's
  highlight palette), and the level label uses the Persistent color across both header and trigger.
- A speed control appears only when the model advertises an accelerated speed. Without Ultrafast it is
  a Fast toggle pressed while Fast is active. With Ultrafast, resting the pointer on the control opens
  a flyout after a short delay so sweeping across the button does not cover the panel, while clicking
  or keyboard activation opens the flyout at once. The flyout sits beside the control listing Standard
  and each advertised speed with a short description, marking the active one. A selection closes the
  flyout and keeps the panel open. Ultrafast uses a double-bolt icon.
- Reset appears only while the level or speed differs from the active model's catalog defaults and
  returns each differing setting to its default.
- One level in, a menu offers Provider (configured providers; Welcome uses the workspace provider and
  its remembered `ProviderPreferences` entry, an existing thread its captured provider) and Model
  (the model submenu, with manual fallback), and returns to the panel. Escape closes an open
  submenu, then returns to the panel, then closes the picker.

Provider/model changes are one `thread/config/update`. If the target model invalidates reasoning,
Desktop selects its default effort; the speed preference is preserved and an unsupported speed runs
as Standard. Changes made in quick succession apply one after another, each on the configuration the
previous one wrote.

The picker remains available while a turn is running or waiting for approval or user input; changes
update the thread snapshot for queued and future turns without changing the active provider request.
The trigger is disabled only while model controls are unavailable or a configuration update is being
applied; an open panel stays open through that. The Welcome composer atomically updates `providerId`
and `providerPreferences` and passes the resulting preference to thread creation. Existing threads
never show Default, update only their own snapshot, load `model/list` for their captured provider,
and do not follow later workspace provider changes. Without a remembered model Desktop chooses the
first listed model; if no list is available, it leaves state unchanged and directs the user to the
model provider settings.

Visible efforts are a Desktop user setting. Settings › General › **Available reasoning levels**
selects among Low, Medium, High, Extra High, Max, and Ultra, with Low through Extra High on by
default. A separate **Persistent mode** toggle, shown only when a listed model advertises
Persistent and off by default, controls Persistent. The setting filters the picker scale, the
Persistent slash action, its replacement of `/goal` ([Goal §9](goal.md#9-client-ux-contract)), and
effort choices in Agent Builder and task options. It never changes metadata, validation, or a stored
selection: a thread whose current effort is hidden keeps it and shows it until the user picks another. Default-effort resolution never yields Ultra or Persistent.

Settings and Setup reuse the same panel and capability handling, without the Provider row because
those screens already establish the provider. In Settings, MainAgent and SubAgent each have a model
field; the SubAgent field offers `Inherit`, which removes the provider's SubAgent record, and
`Custom`, which clones the current MainAgent preference before editing. Setup configures MainAgent
only and leaves SubAgent inheritance untouched.

Each provider in the provider list shows its name, whether it can create images, any sign-in
problem such as a missing API key or a subscription that is not signed in, and its remembered
preferences: the Main model, reasoning effort, and speed, and a Subagent clause only when the provider
has a SubAgent record.

## 7. Errors

- Config-file enum values are read case-insensitively; wire values use camelCase strings.
- Invalid explicit AppServer values return protocol validation errors.
- Provider rejection of an advertised option fails through the normal turn error contract.
- Unknown models never receive accelerated-speed fields without a catalog match.
