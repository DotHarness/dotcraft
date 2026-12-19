# Pull Request Auto-fix

Auto-fix watches an open pull request on GitHub or merge request on GitLab and wakes the chat that owns its branch whenever checks fail, a merge conflict appears, or a reviewer comments. Waiting uses no model tokens, because Desktop polls the host itself and wakes the agent only when there is something to deal with.

Auto-fix runs in Desktop and uses your signed-in `gh` (GitHub CLI) or `glab` (GitLab CLI) credentials. You can watch open or draft requests you created in the `origin` repository of any attached project folder. The source branch must belong to that repository and you must be able to push to it. Pull requests from forks and pull requests opened by someone else cannot be watched.

## Turn Auto-fix on and off

Auto-fix stays off until you enable it.

- **After opening a pull request:** When the agent opens a pull request, it asks once in the next-step box whether to turn on Auto-fix.
- **In the chat:** Ask the agent to watch the pull request, stop watching it, or change how far it goes (for example, "watch this PR" or "fix locally without pushing").
- **From the Summary:** Open **Summary › Pull requests**, hover over a request, and click its wrench to turn Auto-fix on or off for that request. Hover over the wrench to see the current state, or why Auto-fix is unavailable.
- **Defaults for new pull requests:** Open **Settings › Pull requests** to choose whether new pull requests ask, turn Auto-fix on automatically, or do nothing, and to set the default reach for future watches.

A chat can watch several requests and handles them one at a time. If two repositories have the same request number, use the full URL in chat. Turning Auto-fix on here for a request watched elsewhere moves only that watch to this chat.

If a request does not belong in a chat, right-click it in the Summary and choose **Remove from chat**. This also turns off its Auto-fix in that chat. To bring it back, send its link in the chat.

## Choose how far Auto-fix goes

Every watch has a reach that sets how far the agent acts on its own:

| Reach | What the agent does |
|---|---|
| **Fix only** | Edits files and runs local checks, leaves changes uncommitted, and asks before committing or pushing. |
| **Fix and push** (default) | Also commits, pushes to the pull request's branch, and may rerun a failed check unrelated to the change. Writes nothing else on the host. |
| **Fix, push, and reply** | Also replies in each review thread it fixed with the commit and resolves that thread under your account. |

Reach is an upper limit. Project instructions, skills, and anything you say in the chat can narrow it, and the chat's approval policy still applies to every command. Auto-fix never rebases, force-pushes, pushes to another branch, or merges, closes, or approves a pull request.

## How the loop works

1. Desktop checks watched pull requests on GitHub or GitLab (including self-hosted GitLab). When a check fails while sibling checks in the same workflow or stage are still running (and no conflict or comment is waiting), Desktop waits briefly so one wake covers them together.
2. When the chat is free and not in Plan mode, Desktop wakes it with the new findings. While the chat is busy, findings are collected into one up-to-date wake and superseded commits are dropped.
3. The agent verifies the branch and working tree, judges each finding against the code, fixes real defects, declines comments it disagrees with (stating why), and runs local checks.
4. Once the turn finishes, Desktop reads the pull request again on the host. A push alone does not settle checks or conflicts: Desktop waits for the new commit's checks and mergeability, and wakes the chat again if anything still fails.

Comments from people without a repository role on public repositories are not sent to the agent. They are counted and reported so you can bring any of them into the chat yourself.

## When Auto-fix waits or pauses

Auto-fix stops waking the chat and marks it as waiting in the sidebar (and notifies you under your question notification setting) when:

- The agent asks a blocking question, including at the end of a **Fix only** turn.
- A fix turn ends without a new commit while a check is still failing or a conflict remains.
- A fix turn fails or is stopped.
- Your `gh` or `glab` sign-in expires or you lose push access to the branch.
- The watched checkout is missing or points to a different repository. Restore the original checkout to resume.

Send a message in the chat (or push a new commit) to continue. Signing back in to the CLI or restoring push access resumes an access-paused watch automatically.

Auto-fix ends when the pull request is merged or closed, when you turn it off, or when the chat is archived or deleted. Desktop must be running (in a window or in the tray) to keep watching. For a stopped local project, Desktop starts the project when a finding needs delivery. For a remote project, findings wait until you reconnect it.

## Related docs

- [Worktrees](./worktrees) — Give each pull request its own isolated branch and checkout so Auto-fix never clashes with local work.
- [Automations & Goals](./automations) — Run scheduled checks or long-running tasks beyond a single pull request.
