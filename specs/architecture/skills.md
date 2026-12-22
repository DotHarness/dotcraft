# DotCraft Skills Architecture Specification

| Field | Value |
|-------|-------|
| **Version** | 0.22.2 |
| **Status** | Living |
| **Date** | 2026-12-22 |

Purpose: define the durable architecture for DotCraft Skills, including discovery, prompt loading,
authoring, installation, client access, and remote use.

## 1. Architecture overview

A Skill is a named instruction bundle rooted at `SKILL.md`. It may include supporting files such as
scripts, references, assets, and interface metadata. Skills are procedural memory consumed by the
Agent through prompt context and model-callable tools; they are not executable plugins or an
alternative Agent runtime.

The Skill system has four responsibilities:

1. Discover one Skill for each name from configured roots.
2. Describe enabled Skills in Agent context.
3. Load Skill instructions through the `SkillView` tool.
4. Project Skill discovery and management through AppServer and Desktop.

A Skill is an ordinary directory that the Agent changes with general file and shell tools (§5).

Any `SKILL.md` bundle is loadable; verification and installation apply the stricter validation
rules below.

## 2. Skill bundles and metadata

A Skill directory contains `SKILL.md` at its root. Managed Skills use YAML frontmatter followed by
a non-empty instruction body:

```markdown
---
name: code-review
description: Review code changes for correctness and maintainability.
---

Follow the repository review workflow.
```

Names accepted by verification and installation:

- contain at most 64 characters;
- start with an ASCII letter or digit;
- contain only ASCII letters, digits, hyphens, dots, and underscores.

The frontmatter requires `name` and `description`. Descriptions contain at most 1,024 characters,
and `SKILL.md` contains at most 100,000 characters. Supporting files are limited as described in §7.

Optional metadata includes:

- `always: true`, which loads the instructions into active Skill context;
- requirements for executables, environment variables, and Agent tools;
- `agents/openai.yaml` interface metadata for display name, short description, default prompt,
  and icons.

Requirements are declarative metadata for consumers and do not affect discovery or Agent context.
A disabled Skill remains installed but is omitted from Agent context.

## 3. Sources and discovery

DotCraft resolves duplicate Skill names by source priority:

1. workspace Skills under `.craft/skills/` without the `.builtin` marker;
2. shared workspace Skills under `.agents/skills/`, nearest directory first;
3. Skills contributed by enabled plugins, ordered by plugin id;
4. deployed built-in Skills under `.craft/skills/` with the `.builtin` marker;
5. user Skills under the configured user Skill root;
6. shared user Skills under `~/.agents/skills`.

The first source for a case-insensitive name wins. Discovery scans direct child directories for a
`SKILL.md` file and returns descriptors sorted by name. Skills owned by disabled plugins and
suppressed built-ins do not enter the effective catalog.

`.agents/skills` is a cross-tool convention that other Agent products also read, at both workspace
and user level. Shared workspace roots are the `.agents/skills` directories in the workspace and in
each parent directory up to the nearest one containing `.git`; without a `.git` ancestor only the
workspace itself is searched, and `~/.agents/skills` is never a workspace root. Shared workspace
Skills report the `workspace` source and shared user Skills report the `user` source; each differs
from the DotCraft root of the same source only by path.

`Skills.IncludeSharedSkills` turns every shared root on or off together, defaults to true, and takes
effect on process start. DotCraft does not own shared roots, so a Skill resolved from one can be
disabled but not uninstalled. Setup import reports a Skill that a shared root at the same level
already provides as current while shared roots are on, and offers it for copying while they are off.

Workspace configuration stores disabled Skill names in `Skills.DisabledSkills`. Thread and Agent
Profile policy can further restrict Skill names with `allow` and `deny`. When `allow` is absent,
every enabled Skill is available; deny wins over allow; names match case-insensitively. Runtime policy enforces these restrictions: an
excluded Skill is left out of active Skill context and the catalog, and `SkillView` refuses it.
Prompt text is not the enforcement boundary.

## 4. Prompt loading and references

[Prompt Composition](prompt-composition.md) owns placement and caching, and
[World State](world-state.md) owns how a change reaches the model. The Skill subsystem provides:

- active instructions for enabled, permitted Skills marked `always: true`, in base instructions;
- routing guidance in base instructions, telling the Agent to call `SkillView` when a task matches
  a Skill. `ReadFile` is a fallback when `SkillView` is unavailable and remains valid for an
  explicitly referenced supporting file or diagnostics;
- the catalog of enabled, permitted Skills, formatted as a single-line list (`- name: description`)
  in the `skills` world-state section. Descriptions prefer `short_description` when present, are
  capped at 250 characters per entry, and target a soft budget of 1% of the model context window
  (8,000-character fallback) by evenly truncating descriptions or falling back to names only when
  per-entry space drops below 20 characters. All skill entries remain listed in the names-only
  fallback so discoverability is preserved even when names and fallback paths alone exceed the
  budget. File locations are omitted when `SkillView` is available and included only as a
  `ReadFile` fallback when `SkillView` is unavailable.

Base instructions do not direct the Agent to create or revise Skills. Authoring guidance lives in the
built-in `skill-creator` Skill, which the Agent selects like any other Skill (§5).

### 4.1 Catalog freshness

A thread reads the catalog before its first sampling request and again only after the Skill loader
reports a change: an install, uninstall, or enablement change made through this host's Skill
service, a plugin change, or the `/reload-skills` command ([Session Core](session-core.md) §13.3).
Other changes on disk are not reported, including Agent edits and a `dotcraft skill install` run in
another process; they reach the catalog after the next reported change. `SkillView` always reads
the current files. When the catalog differs from what the model was last shown, the complete current
catalog is appended to history and replaces the earlier one. Base instructions and earlier history
are never rewritten, so the cached prompt prefix survives a Skill change, and a thread sees a
reported change on its next sampling request.

Always-loaded instructions stay in base instructions and are pinned until compaction.

### 4.2 References

A native `skillRef` input identifies a Skill by name. Input materialization resolves the Skill's
current path but does not inline the instructions into the user message. Always-loaded Skills are
already present in context and do not need a `SkillView` call.

A native `mentionRef` input selects a plugin by its key. When that plugin is installed and enabled,
materialization adds a `<skill>` block with the name and path of each of its enabled Skills, in the
same form as a `skillRef`, after a statement that the user selected the plugin. A mention of a
missing or disabled plugin keeps only the statement.

### 4.3 After compaction

Compaction drops the instructions `SkillView` returned, so the restored context includes the Skills it
loaded successfully that are still enabled and permitted by the thread's Skill policy, most recent first,
in the form §6 defines. The model is told to keep following their guidelines without repeating one-time setup. Each Skill is cut to 5,000
tokens, with a pointer to its `SKILL.md`, and together they take at most 25,000 tokens; a Skill that does
not fit is left out and can be loaded again.

## 5. Authoring and changing Skills

The Agent creates and changes Skills with the general file and shell tools, under those tools' path
and approval policies. DotCraft does not validate, approve, or record these edits separately.

The built-in `skill-creator` Skill describes bundle structure, where a new Skill belongs, how to
reference supporting files, how to capture a workflow from the conversation, and how to check the
result with `dotcraft skill verify` (§7) and a realistic request. It is listed and loaded like any
other Skill. A Skill the Agent creates or renames enters the catalog after
the next reported change (§4.1), while `SkillView` can load it at once.

Where a Skill lives decides who owns an edit:

- A workspace Skill belongs to the workspace, and edits persist.
- Built-in deployment rewrites a directory carrying the `.builtin` marker whenever the product
  version changes, so an edit there lasts only until the next deployment. Removing the marker turns
  the directory into a workspace Skill that deployment leaves alone and no longer updates.
- A plugin-contained Skill is replaced by its plugin's lifecycle.
- A user or shared Skill is visible to every workspace, and the shared root to other Agent
  products.

To adapt a plugin, user, or shared Skill for one workspace only, the Agent copies it into
`.craft/skills/` under the same name, where it takes precedence by source priority (§3).

### 5.1 Presentation

A file tool call whose target lies inside a Skill directory is a Skill operation. A Skill directory
is a direct child directory of a configured Skill root (§3): the workspace root, an enabled plugin's
Skill directory, the user root, or the shared root. When recording the Item, Core marks the call in
its trusted presentation options with `skill`, `skillName` (the directory's name), and `skillFile`
(the absolute path of the directory's `SKILL.md`, which may not exist yet):

- `skill: "read"` for a read or search;
- `skill: "create"` for a write to the directory's `SKILL.md` when none exists as the call starts;
- `skill: "update"` for any other write or edit.

A failed or rejected call keeps its mark together with its failure. Only Core resolves Skill roots,
so clients rely on this mark rather than on paths. Shell commands are not classified.

Clients show a read as reading the Skill, and a create or update as creating or updating the Skill,
whose changes can be reviewed like a file edit. The Skill name opens that Skill.

## 6. Agent tool

`SkillView(name)` is always part of the Core Skill surface. It returns the instruction body of the
resolved `SKILL.md` without frontmatter, preceded by the line
`Base directory for this skill: <absolute directory>`, so the model can resolve the relative paths the
body uses. Always-loaded Skills carry the same line in the prompt. It does not expose supporting-file
listings. A disabled or policy-excluded Skill is refused.

## 7. Installation and removal

`dotcraft skill verify` validates a candidate directory without installing it. `dotcraft skill
install` verifies and publishes a candidate into `.craft/skills/{name}/`. The built-in
`skill-installer` Skill coordinates these commands for Agent-assisted installation, including the
Desktop Skill Market flow.

A candidate must contain `SKILL.md` at its root. Verification rejects escaped or invalid paths,
hidden control paths other than the DotCraft install marker, more than 1,000 files, supporting files
over 1 MiB, and bundles over 100 MiB. Installation stages the validated bundle, writes provenance
and source fingerprint metadata, and atomically replaces an existing workspace source only when
overwrite is explicit. Built-in Skills cannot be overwritten. The source fingerprint is a SHA-256
digest over the relative path and contents of every ordinary file in the bundle, sorted by relative
path; dot-prefixed files, including deployment and install markers, are excluded.

`--name` supplies the canonical local install name. It accepts ASCII letters, digits, hyphens,
dots, and underscores. When present, the candidate frontmatter name does not need to match it.
Installation preserves ordinary relative supporting files instead of rewriting the candidate.

`skills/uninstall` removes the resolved workspace or user Skill. Plugin and built-in Skill
lifecycle remains owned by their plugin or built-in deployment mechanism.

## 8. Management boundary

Hosts expose discovery, reads, enablement, and eligible removal through the same Skill service. A
descriptor reports source identity and enabled state.

## 9. Execution locality

Skill discovery and loading remain local to the Agent. Selecting a remote execution location does
not synchronize or activate bundles or plugins. Supporting files needed elsewhere must be explicitly
transferred while preserving relative dependencies.

## 10. Security and invariants

- DotCraft itself changes Skill files only through installation, uninstallation, and built-in
  deployment.
- Agent edits to Skill files remain subject to the general file and shell tool path and approval
  policies.
- Installation and overwrite retain their validation boundaries.
- Supporting files become executable only when invoked through an ordinary tool with its own policy.
- Plugin-contained Skill identity and lifecycle remain subordinate to the owning plugin.
