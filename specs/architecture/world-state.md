# DotCraft World State

| Field | Value |
|-------|-------|
| **Version** | 0.18.4 |
| **Status** | Draft |
| **Date** | 2026-12-12 |
| **Parent Specs** | [Prompt Composition](prompt-composition.md) |

Purpose: define the model-visible state DotCraft re-sends only when it changes — what counts as a
section, what a section may compare on, how a change reaches the model, how the baseline survives
resume and compaction, and what a diagnosis of it must show.

## 1. Model

World state is the part of the model-visible context that persists across turns. It is delivered as
[thread context items](prompt-composition.md#4b-thread-context-items) and follows that layer's
rules: carrier by protocol, placement before the turn's user message, append on change, identity in
message metadata.

A **section** owns one coherent piece of that state. A section has:

- a **stable id**, persisted in rollouts, which must not change once shipped;
- a **snapshot**, the comparison data that decides whether the model must be told again;
- a **render**, which given what the model was last shown returns the text it is owed now, or
  nothing. It is called only when the snapshot differs from what the model was last shown.

### 1.1 What is a section

State qualifies as a section when it persists across turns and the model must be told when it moves:
the environment the agent runs in, the active mode and the actions that mode allows, an active goal's
identity and status, the availability of a capability such as a remote tool host, the client surface the latest request
came from, the chat a channel conversation is connected to, the model-visible state saved by a visualization, the memory index,
the Skills the agent may use, Persistent reasoning's instructions and Turn deadline ([Model Options §3.4](../features/model-options.md#34-persistent)), the thread's role and developer instructions, the context a client bound to the thread, and
equivalent state contributed by a plugin.

The following are not sections and stay in the turn's own reminder:

- **Per-message facts.** Who sent this message, which conversation it arrived in, and the context the
  sending client bound to it belong to the message, not to the thread.
- **Counters that move on their own.** Consumed tokens, remaining budget, and elapsed time change
  without anything happening, so a snapshot of them would report a change every turn. They are
  rendered fresh each turn instead.

The built-in `environment` section owns where the agent works: the current date and time zone, the
working directory, and the complete list of workspace roots whenever one of them differs from the
working directory. When the thread is in a managed worktree it also states the branch and that
commands run in the worktree, not in the local checkout. The first render states every fact; a later render states only the facts that changed. Its
snapshot follows the running Turn's tool location, so a worktree move a tool makes reaches the model
before the next sampling request.

### 1.2 Snapshot contents

A snapshot carries identity and status, never moving values. Long text normally uses fingerprints.
The built-in `agents_md` section stores the rendered instruction content, including an explicit
empty string after removal, so instruction replacement and retraction have a recoverable baseline.

AGENTS fragments use the plain-user `agents_md.instructions` carrier on every protocol (Prompt
Composition §4a); other sections keep their protocol-specific carrier. Marked items without a
snapshot count as `Unknown`, including when the entire baseline is missing.

The `role_instructions` and `developer_instructions` sections read the thread's configuration, and
`client_context` reads the context providers bound to the thread. A SubAgent has no binding of its own,
so its `client_context` takes no snapshot. Compaction carries the latest such item into a
SubAgent's restored context, because nothing else can restate it.

The `session_start_hook` section carries only the once-per-thread SessionStart output. An absent
hook result is unavailable state, not removal. Compaction carries forward the delivered item and
its comparison snapshot from history without executing the hook again. UserPromptSubmit and
PrePrompt output belongs to the current input, not this section or an earlier Turn's checkpoint.

A snapshot never serializes to null, because null marks removal in a merge patch. Null members of
a snapshot object are stripped before comparison, so a snapshot compares equal to the value restored
from a patch. Normalization is the runtime's job, not a section's.

A section whose facts are unavailable takes no snapshot. The step skips it: nothing is rendered and
its baseline entry stays at what the model was last shown, so a source that drops out and returns
unchanged is not restated. A section that is switched off or has nothing to show takes an explicit
snapshot of that state, such as an empty object, and renders against it like any other change.

## 2. Previous state

A section renders against one of three answers about what the model was last shown:

| State | Meaning |
|-------|---------|
| `Absent` | No baseline entry, and retained history holds no item for this section. |
| `Unknown` | Retained history holds an item for this section, but its snapshot is unavailable. |
| `Known` | The exact previous snapshot is available. |

`Unknown` is what keeps resume and inheritance correct. A thread whose history visibly carries a
section, but whose baseline cannot say with what value, must neither stay silent nor speak as if for
the first time.

### 2.1 Capability sections

A section describing a capability that can be switched off has three cases:

- never on: say nothing;
- on: render the current state;
- on, then off: render one notice retiring what was said, then say nothing.

A section that carries instructions marks a re-render as replacing what it said before, so two
copies in history cannot be read as cumulative.

## 3. Baseline

### 3.1 Record

After the turn's fragments are in persisted model history, the runtime records the snapshot the
model was brought to. The first record after a reset is a full snapshot; later records are RFC 7386
merge patches against the previous record. No change records nothing.

The record carries the turn it belongs to. Rollback is append-only, so the turn id is the only way
replay can tell that a record describes context a rolled-back turn removed.

### 3.2 Replay

Replay applies records oldest first: a full snapshot resets the baseline, a patch advances it, and a
patch with no full snapshot to stand on is ignored. A record missing its state or its identifiers is
rejected and replay continues; a malformed record never makes a thread unloadable. Replay stops at the newest surviving compaction
checkpoint, so records from the previous window cannot override the replacement's baseline.

A record is skipped when its turn did not survive rollback, and when its turn was rebuilt from its
projected items rather than its exact history — such a turn no longer carries the context items the
record claims.

### 3.3 Reset

Compaction rebuilds the current context before installing replacement history and installs the
matching world-state baseline. A full baseline record follows the committed checkpoint and belongs
to its covered Turn, so continuation and cold resume send only subsequent changes. If that record
is missing, replay safely falls back to restating the context.

Other history replacements, including reconciliation from disk and checkpoints without restored
context, drop the baseline. The next step then restates every section.

Rollback is not a reset. The surviving history still carries what its Turns delivered, so rollback
restores the baseline those Turns recorded, as replay does, and the next step restates only what
changed since.

Each client-managed turn replaces history with the supplied transcript and resets both the live and
persisted comparison baselines. This reset supersedes any baseline restored from an earlier turn.
The turn's first context update establishes a new baseline, which later sampling steps reuse without
repeating unchanged instructions.

Both neutral and native compaction restore the current world-state context before the last retained
user input, or before the summary or compaction item when no user input remains. Neutral compaction
replaces historical instruction items in its checkpoint; native compaction maps restored context into
the provider-owned replacement without decoding opaque content. Native restoration also records the
context as neutral local input without replacing the neutral transcript.

### 3.4 Inheritance

A fork inherits only the part of its parent's baseline that its own inherited history carries. A
fork that does not carry a section's item restates that section.

## 4. Cadence

World state is evaluated before every sampling request, not once per turn, so state a tool changed
reaches the model within the same turn.

A section whose state is costly to read may read it once per turn and reuse it for the turn's later
steps until its source reports a change. The Skill catalog goes further: it is read at the
thread's first step and again only after the Skill loader reports a change, so edits to Skill files
do not alter the catalog until a reload ([Skills](skills.md) §4.1).

## 5. Failure behaviour

| Condition | Behaviour |
|-----------|-----------|
| A section fails to snapshot | It is treated as taking no snapshot (§1.2), the turn continues, and the diagnosis names it. |
| A section fails to render | It contributes no text, the baseline keeps what the model was last told so the next step retries, the turn continues, and the diagnosis names it. |
| A section reports an unusable or duplicate id | It is skipped and the turn continues. |
| Recording the baseline fails | The turn continues; the next record is computed from the last one that succeeded. |

No world-state failure may fail a turn.

## 6. Diagnosis

Every sampling step records one diagnostic, including a step that sent nothing — otherwise "the
model was told nothing" and "the section never ran" cannot be told apart afterwards. The diagnostic
reports which sections were sent, which were unchanged, which were suppressed and why, and where the
baseline came from, and it carries the text that was sent so what the model was told can be read
back. A step that sent nothing carries no text.
