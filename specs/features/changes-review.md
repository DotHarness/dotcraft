# DotCraft Changes Review Specification

| Field | Value |
|-------|-------|
| **Version** | 0.18.0 |
| **Status** | Draft |
| **Date** | 2026-12-09 |
| **Parent Specs** | [AppServer Protocol](../protocols/appserver-protocol.md) |

Purpose: define what a thread's Changes review compares, which comparison a client shows by default, what the Changes entry counts, and how the review stays current. The AppServer computes every Git comparison in the thread's workspace, so every client, against a local or remote workspace, sees the same files and counts. Clients render the review and never run Git themselves.

## 1. Sources

A source is one comparison the review can show.

| Source | Compares | Offered |
|--------|----------|---------|
| Last turn | The most recent turn that changed files, from its turn diff | Always |
| Branch | The merge base of `HEAD` and the base ref with the working tree, so commits on the branch and uncommitted work show together | Git, when a base ref resolves |
| Uncommitted | `HEAD` with the working tree, including staged and untracked files | Git |
| Unstaged | The index with the working tree, including untracked files | Git |
| Staged | `HEAD` with the index | Git |

Git sources are offered when the workspace's source control provider is `git`, the folder is inside a Git work tree, and Git runs on the AppServer host. A Perforce workspace, a folder outside a repository, or a host without Git offers Last turn only, because no other comparison is trustworthy there.

Last turn composes per-call diffs as Desktop's Changes panel does for one turn. A response's summary card opens a review of that response's turns. That view is not a source: it does not change which source the thread uses, and choosing a source from it leaves the response view.

## 2. Base Ref

Branch compares against the thread's base ref:

1. A thread bound to a managed worktree uses the base recorded when the worktree was created.
2. Otherwise the repository's default branch: the branch `origin/HEAD` points to, else a local `main`, else a local `master`.

When none resolves, Branch is not offered. Choosing a different base is not offered: the recorded worktree base and the default branch cover the comparisons a review needs, and arbitrary commit ranges belong to Git tools.

## 3. Current Source and the Changes Entry

Each thread has a current source. Until the user chooses one, it is the default:

1. Unstaged, when it has changed files.
2. Otherwise Branch, when it has changed files.
3. Otherwise Last turn.

The default is evaluated again whenever the review is read and the user has not chosen. Unstaged leads because it is the work still in progress, whether the agent or the user made it: staged changes have already been looked at, and Branch adds commits that are already settled. A user's choice holds for that thread until the client closes the thread's view or restarts, and is not synchronized between clients.

The source picker lists the available sources in the order of the table above, grouped as Last turn, then the Git sources, and shows each source's line totals beside its name, so the user sees where the changes are before switching. A source whose totals are still loading shows none.

The Changes entry (Desktop's Summary environment row) shows the current source's file and line totals and opens the review on that source, so the number a user sees is the number the review shows. While a Git source is still loading, the entry shows no totals rather than another source's. A source with no changed files leaves the entry without totals.

A project with several folders reviews each folder that is a Git work tree separately, and folders in the same repository share one review. Totals split by folder as the entry already does for turn changes.

## 4. Files and Counts

The review lists each changed file with its path, kind, and line counts, using the fields and limits of [Git Review](../protocols/appserver-protocol.md#25a10-git-review). An untracked text file counts every line as added, so the totals match what committing would add. Binary and oversized files list without line counts.

Untracked files beyond the server's limit are left out and the review says how many, because an unignored build or dependency folder would otherwise dominate the review and the time to compute it.

Diffs load per file when the user expands it. A file too large or binary to render says so instead of showing a diff.

## 5. Staying Current

While a Git source is shown or its totals are visible in an entry, the client watches the folder's review and reads the summary again when the AppServer reports a change. Reports are coalesced, and a report means the review may have changed, not that it did. A turn's completion also reads the summary again. Watching stops when neither the review nor an entry shows the folder.

A Git command that fails or times out shows an error with Retry in the review and no totals in the entry. It does not fall back to Last turn, because silently switching comparisons is what this design removes.

## 6. Not Included

The review stages, unstages, discards, and commits nothing: those changes belong to the commit and Undo flows. Comparing arbitrary commits or choosing a different base is left to Git tools. Perforce workspaces review Last turn only.
