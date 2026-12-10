# Memory & Dreams

DotCraft remembers what later chats will need: who you are, how you want it to work, project context the repository doesn't record, and where to find outside information. What it learns about you follows you into every workspace, and what it learns about a project stays with that project. Memory is plain Markdown, so you can read and edit it at any time. Turn on Dreams and DotCraft also tidies workspace memory in the background.

![How DotCraft saves and reuses memory](/memory-lifecycle-topology.svg)

## What DotCraft remembers

Tell DotCraft what to remember, correct, or forget, for example: “Remember that I prefer short answers.” It updates its memory in the same reply.

Without being asked, DotCraft also saves knowledge that later chats will need. Each memory has one of four types:

| Type | What it holds |
|---|---|
| `user` | Your role, expertise, and preferences |
| `feedback` | How you want DotCraft to work, both corrections and approaches you confirmed |
| `project` | Goals, decisions, and constraints the repository doesn't record, with exact dates |
| `reference` | Where to find information outside the workspace, such as a dashboard or an issue tracker |

DotCraft doesn't save on its own what the repository or `AGENTS.md` already records, such as code structure, past fixes, or history, or anything that only matters to the current task. When it isn't sure something will matter later, it doesn't save it. It updates an existing memory instead of adding a duplicate, and deletes memories that turned out to be wrong.

## Where memory lives

DotCraft keeps memory in two folders:

| Memory | Folder | What goes there |
|---|---|---|
| Personal | `~/.craft/memory/` | `user` and `feedback` memories, shared by every workspace on this computer |
| Workspace | `.craft/memory/` in the workspace | `project` and `reference` memories, and feedback that only makes sense in this project, such as a rule about its code or tools |

To share another memory with every workspace, tell DotCraft that it applies to all your projects. To keep everything in the workspace, turn off **Settings → Personalization → Personal memory**. The switch applies to chats you start afterwards.

Each memory is one Markdown file that starts with its name, a one-line description, and its type:

```markdown
---
name: prefers-short-answers
description: User wants brief answers without a closing recap
metadata:
  type: feedback
---

Keep answers short and skip the closing summary.

**Why:** The user reads replies between meetings.
**How to apply:** Lead with the answer and offer detail only when asked.
```

`MEMORY.md` in each folder is the index, with one line per memory, such as `- [Prefers short answers](prefers-short-answers.md) — brief replies, no recap`. Add, change, or delete memory files by hand whenever you like, and keep each file's line in `MEMORY.md` up to date.

## How chats use memory

Every chat starts with both `MEMORY.md` indexes, and DotCraft opens a memory file when it's relevant to the task. A memory reflects the moment it was saved, so your current instructions and what DotCraft sees in the workspace come first. Before acting on a file, function, or setting that a memory names, DotCraft checks that it still exists. When it reads an older memory, it's reminded that the memory may be out of date. Tell it to ignore memory and it won't use, cite, or mention it.

Changes to memory reach chats that are already open, whether you made them, another chat saved them, or Dreams tidied them.

In Desktop, memory shows up in the chat itself. "Recalled N memories" lists the memory files DotCraft read, and "Memory updated" lists the files it saved, with **Manage** to open the memory settings.

## Save missed memories

DotCraft usually saves memory while it replies. To catch what it missed, turn on **Settings → Personalization → Save missed memories**: every few replies, DotCraft checks the chat in the background for anything worth remembering that was not saved. These background saves don't appear in the chat. The switch applies to chats you start afterwards.

## Dreams

![A Dreams run](https://github.com/DotHarness/resources/raw/master/dotcraft/docs/dreams.webp)

Over time, memory collects duplicates and facts that no longer hold. Dreams tidies workspace memory in the background: it merges duplicates, fixes facts that no longer match the workspace, and keeps `MEMORY.md` short. It also checks memory against `AGENTS.md`, and when the two disagree, `AGENTS.md` wins. If a memory is clearly newer than `AGENTS.md`, Dreams keeps it and flags it in the run's summary for you to check. Dreams never edits `AGENTS.md`.

Turn it on in Desktop under **Settings → Personalization → Dreams**. Dreams then runs on its own while DotCraft is running, at most once a day by default, and only after several chats have used memory since the last run. While it is on, **Dreams frequency** appears below it. To tidy memory right away, choose **Run now** in the Dreams view of the Memory Studio plugin.

Each run updates memory as soon as it finishes. To see what a run changed, open it in the Dreams view of the Memory Studio plugin, or in [Dashboard](../self-hosting/observability), and compare each changed file before and after. If memory changed while a run was working, the run leaves memory as it is and the next run tries again.

## Give an agent its own memory

[Agent Profiles](./agent-profiles) share memory with your other chats in the workspace by default. To let an agent build up memory of its own, set **Memory** to **Agent only** when you edit it (`memory: own` in the profile file). What it learns on the job stays separate from your other chats, and Dreams tidies it separately. It still shares your personal memory.

An agent's own memory follows its name, so renaming the agent starts it with empty memory. Removing or exporting the agent leaves its memory untouched.

## Turn off or delete memory

To stop using memory, turn off **Settings → Personalization → Enable memories** in Desktop. New chats then neither use nor save memory, and chats already open keep the setting they started with. Save missed memories and Dreams pause too, and resume with their settings when you turn memory back on.

To forget one thing, ask DotCraft to forget it, or delete its file and its line in `MEMORY.md`. To clear the workspace's memory, open **Settings → Personalization → Delete memories**. This deletes every memory in the workspace, including the memories that agents and automations keep for themselves, and every Dreams run. Personal memory, chat history, settings, skills, and Agent Profiles stay. To clear personal memory, delete the files in `~/.craft/memory/`.

## Related docs

- [Skills](./skills) — memory keeps facts, skills keep methods: a workflow that worked gets reused next time
- [Observability](../self-hosting/observability) — see Dreams runs and session traces in Dashboard
