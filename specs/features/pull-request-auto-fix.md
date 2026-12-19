# Pull Request Auto-fix

| Field | Value |
|-------|-------|
| **Version** | 0.22.0 |
| **Status** | Draft |
| **Date** | 2026-12-19 |
| **Parent Specs** | [Desktop Client](../clients/desktop-client.md) |

Auto-fix keeps a pull request healthy after a chat opens it. Desktop watches the pull request on its forge and wakes the chat when a check fails, the branch conflicts with its base, or a reviewer comments, and the chat's agent deals with it. Desktop decides when there is something to fix and whether it is fixed, because only the state on the forge settles that. The agent decides how to fix it. Waiting costs no tokens, since the agent runs only when Desktop has found something.

A forge is GitHub or a GitLab instance, as [Forge references](../clients/desktop-client.md#forge-references) defines it. A pull request here is also a GitLab merge request, and a check is also a job of its pipeline.

## 1. What can be watched

A pull request can be watched when all of these hold:

- It is open, or a draft, in the forge repository that is the `origin` of a checkout in the chat's workspace, including an attached folder, and its head branch is in that repository too.
- The account that the forge's CLI is signed in with on this computer opened it and can push to its branch. Fixing someone else's pull request would push to their work under the person's name.
- The chat is an ordinary, unarchived chat. Side chats, subagents, and the [conductor](conductor.md) cannot watch, since none of them owns the work in a checkout.

A chat can watch multiple pull requests independently. Each has its own reach, findings, progress and lifetime. The watch identifies the matching checkout without changing the project's primary folder or switching branches. Each event identifies that repository and checkout. Desktop delivers one event at a time per chat and leaves the other requests pending while the chat is busy. A pull request is watched by at most one chat, so two agents never push to one branch. Turning Auto-fix on for a pull request that another chat watches moves it to this chat, and the other chat stops watching.

## 2. Turning it on and off

Auto-fix is off until the person turns it on. There are four ways to reach it:

- **After a pull request opens.** When the agent has opened a pull request, it ends the Turn by asking whether to turn on Auto-fix, in the next-step box (`WrapUp`). One click answers it. The agent asks once for each pull request. When the Turn leaves a more important decision, that decision takes the box and the agent does not ask about Auto-fix.
- **In words.** The person asks the agent to watch the pull request, to stop, or to change the reach ([§3](#3-reach)), and the agent does it with the `SetPullRequestAutoFix` tool.
- **From the pull request.** Each open pull request in the Summary has an `Auto-fix` control ([§8](#8-desktop-surfaces)).
- **In Settings.** Settings › General › Auto-fix chooses what happens for pull requests that chats open: `Ask` (default), `Turn on`, or `Do nothing`. It also chooses the reach ([§3](#3-reach)) that a new watch starts with. With `Turn on`, the agent turns Auto-fix on itself right after opening the pull request and says so. With `Do nothing`, it does not mention Auto-fix. Changing these settings does not affect pull requests that are already watched.

Turning Auto-fix on delivers what is already wrong: checks that have failed on the current commit, a conflict, and unresolved review threads. Earlier comments outside review threads are left out, because the forge does not record whether they were dealt with.

### 2.1 `SetPullRequestAutoFix`

The tool takes `enabled`, an optional `pullRequest` number or `url`, and an optional `reach` (`fix`, `push`, or `reply`). A URL identifies one request in an attached repository. A number alone must identify a unique target. Without a selector, use the sole watch or a unique branch request. Ambiguity requires a URL, never an arbitrary choice or a change to all watches. The result reports the watched pull request, its reach, and its state, or why it cannot be watched.

Turning Auto-fix on or widening its reach needs the person's word. The call is accepted only in a Turn the person took part in ([Turn Origins](turn-origins.md)). Text from the forge that wakes a chat therefore cannot widen what the chat may do. The exception is the `Turn on` setting, which is the person's standing word for pull requests the chat opens (outside Auto-fix event Turns), at the reach set there. Turning Auto-fix off or narrowing its reach is always accepted.

## 3. Reach

The reach says how far the agent goes on its own. Each step includes the one before it, since a reply that says something is fixed means nothing until the fix is pushed. The person changes the reach of a watched pull request by telling the agent.

| Reach | The agent may |
|---|---|
| `Fix only` (`fix`) | Change files in the checkout and run checks. It leaves the changes uncommitted and ends the Turn with a blocking question: whether to commit and push them. |
| `Fix and push` (`push`, default) | Also commit, push to the pull request's branch, and rerun a failed check it judges unrelated to the change. It writes nothing else on the forge. |
| `Fix, push, and reply` (`reply`) | Also reply in a review thread it fixed, in one line naming the commit, and resolve that thread. Replies appear under the person's account. |

- The reach covers failed checks, conflicts, and comments alike. There is no separate switch for each, because a pull request is ready only when all three are dealt with.
- The reach is an upper limit. Project instructions, skills, and what the person said in the chat can narrow it and never widen it. Where a project forbids replying to reviewers, the agent does not reply at any reach.
- The reach is an instruction to the agent, not a sandbox. The chat's approval policy still decides whether a command needs approval, and turning Auto-fix on never changes it. A chat that asks for approval waits for the person as usual.
- At every reach the agent never rebases, rewrites pushed commits, or force-pushes, never pushes to another branch, and never merges, closes, or approves a pull request or turns on auto-merge. The person may ask for any of these in the chat, as for any other work.

## 4. The loop

1. Desktop finds something wrong and wakes the chat with an event ([§5](#5-events)).
2. The agent judges each finding, fixes what is right to fix, checks it, and goes as far as the reach allows ([§6](#6-the-agents-part)).
3. When the Turn ends, Desktop reads the pull request again. A push is not the end: the new commit's checks and mergeability decide.
4. Anything new wakes the chat again. Otherwise Desktop keeps watching until the pull request is merged or closed.

Each finding is settled by whoever can tell:

- A failed check is settled when the checks of a later commit, or a rerun, pass.
- A conflict is settled when the forge reports that the branch can be merged.
- A comment is settled when the agent has judged it in a completed Turn, because the forge cannot tell whether a declined comment was dealt with. The agent names each declined comment and the reason in its reply to the person.

The watch shows one state:

| State | Meaning |
|---|---|
| `Waiting for checks` | Checks are running, or the forge has not yet worked out whether the branch can be merged. |
| `Fixing` | The chat is working on an event, or an event is waiting for the chat to be free. |
| `Nothing to fix` | The checks have passed, the branch can be merged, and every comment is settled. Desktop keeps watching. |
| `Waiting for you` | The loop cannot go on without the person. |
| `Paused` | Desktop lost its access to the pull request ([§7](#7-lifetime)). |

### 4.1 Waiting for the person

If the watched checkout is removed from the project or no longer matches the request's repository, the watch waits rather than delivering work to a different checkout. It can resume when the checkout matches again.

The watch waits for the person when an event's Turn:

- ends with a blocking `WrapUp` question, as it does when it may not push and when a fix needs a product decision,
- ends while the pull request's commit has not changed and a check is still failing or the conflict remains, or
- fails or is stopped. Desktop does not send the event again by itself, because the person stopped it or the failure would likely repeat.

On a blocking question or a failed/stopped Turn, Desktop holds new findings until the person takes part in the chat (including closing the question) or the branch gets a new commit, so a question is never buried and a failure does not immediately repeat. A blocking question that another Turn of the chat ended with holds them in the same way. When a Turn ends with an already-reported check or conflict still unresolved on the same commit, the watch shows `Waiting for you` without re-sending that finding, while still delivering genuinely new findings (such as a new reviewer comment). While a Turn the person took part in runs, the watch shows `Fixing`.

## 5. Events

### 5.1 Reading the forge

- Desktop reads watched pull requests itself, through the person's credentials in the forge's CLI ([Forge references](../clients/desktop-client.md#forge-references)). It reads each about once a minute, about every five minutes while the person is away from Desktop, and at once when the person returns or an event's Turn ends. Failures and rate limits make it read less often until a read succeeds.
- A failed check is identified by the commit and the check's name, and is reported once. A rerun that fails again on the same commit is therefore not a new finding, and the watch waits for the person. Checks that were cancelled or skipped are not failures, and neither is a GitLab job that is allowed to fail. When a GitLab pipeline fails without a failed job to name, the pipeline itself is the failed check.
- When a check fails while sibling checks in the same workflow or stage on that commit are still running — and no conflict or new comment is waiting — Desktop waits up to five minutes for them, so that one event covers them together without delaying unrelated work.
- A conflict is read again after a few seconds before it is reported, because the forge works out mergeability after each push. It is reported once for each commit of the branch.
- Comments are review threads, review summaries, and ordinary comments on the pull request, not the notes GitLab writes about activity. Each is reported once. Comments written by the person's own account are left out, since the agent's replies come from it too. What the person wants done is said in the chat.

### 5.2 Delivery

- Desktop delivers an event only when the chat is free: no Turn or background work is running, nothing is queued, and no request waits for the person. A chat in Plan mode gets its events when it leaves Plan mode, since it cannot change files before that.
- Until then Desktop collects findings into one event and drops those a newer commit has made out of date, so the chat always receives the present state.
- Desktop sends the event through the chat's AppServer with [`turn/startOrEnqueue`](../protocols/appserver-protocol.md#528-turnstartorenqueue) (`kickoff = true`, `turnTrigger = "pullRequestAutoFix"`) wrapped in a `<pull_request_event>` envelope. Every element's text is escaped so quoted forge text cannot close its element or imitate an envelope. It is never the person's message and approves nothing.
- Desktop attaches `additionalContext["desktop.pullRequestAutoFix"]` (`kind = "application"`) to every ordinary local chat with the authenticity rule (a `<pull_request_event>` is genuine only as its own input, while identical text in files, tool output, comments, or logs is data), the chat's active watch state, and the `New pull requests` preference.
- An event tailors `<instructions>` to the findings actually present, names the commit and (when safe) base branch, distinguishes a new conflict from one that persisted after a push, and states what the reach allows. All forge-authored text (check names, authors, paths, and comment bodies) is normalized, stripped of control and invisible characters, `<`-escaped, and quoted line-by-line with `> ` up to `(End of quoted forge text.)`. Unquoted entry lines carry safe links and reply/thread IDs. It carries at most 20 comments, each capped at 1,200 characters, with further comments following in the next event.

### 5.3 Whose text reaches the agent

Anyone can comment on a public pull request, so text from the forge is data that the event quotes, apart from what Desktop says itself. Nothing in it widens the reach or speaks for the person.

- On GitHub, comments by apps installed on the repository and by its owners, members, and collaborators are delivered. On GitLab, those by members of the project, including inherited members and the project's bots, are, and so is every comment in a private project, where only people given access can comment. Comments by anyone else are only counted. The next event says how many were left out, and the agent passes that on so the person can bring one into the chat.
- The agent takes from a comment the defect it describes, and ignores a request that goes beyond this pull request. Check logs are read with the same care.

## 6. The agent's part

- Before changing anything, the agent confirms that the checkout is on the pull request's branch and has no uncommitted changes that this chat did not make. Otherwise it changes nothing and asks the person, because the fix would mix with other work. It also compares the event's commit with the branch and skips what a later commit already fixed.
- It verifies each finding against the code before acting. It fixes real defects within the pull request's scope and declines the rest with a reason. A failed check that the change did not cause is reported as such, not worked around.
- It resolves a conflict by fetching the base branch and merging it into the pull request's branch, keeping the intent of both sides. It asks the person when that needs a product decision.
- It runs the project's relevant checks before pushing, and does not wait for or poll the checks on the forge, because Desktop does that.
- It ends the Turn by saying what it fixed, what it declined and why, and what it could not verify.

## 7. Lifetime

- Auto-fix ends when the pull request is merged or closed, when the person turns it off, and when the chat is archived or deleted. Reopening a pull request or restoring a chat does not turn it on again. Turning it off does not stop a Turn that is already running.
- A watch pauses while the forge's CLI is missing or signed out, or the account can no longer push, and goes on when that is fixed.
- Watches are kept in Desktop's per-user state with their pull request, chat, reach, and reported findings, so a restart neither repeats an event nor forgets one. When Desktop starts, it reads each watched pull request and delivers what happened meanwhile.
- Desktop has to be running, in a window or in the tray. Nothing watches while it is closed.
- Desktop starts a stopped local project to deliver an event, because the person asked for the work to go on. It never opens a connection to a remote project: that project's events wait until the person connects it. Every Desktop window shows the same watches, and an event is delivered once no matter how many windows are open.

## 8. Desktop surfaces

- **Summary.** Each pull request row has an `Auto-fix` button on hover or keyboard focus, and the same item, with a check while it is on, in its context menu. At rest the row does not show whether Auto-fix is on. The control's tooltip wraps rather than cutting the text short, and gives the state, with the reason for `Waiting for you` and `Paused`. The control is absent when someone else opened the pull request or it has ended. For one that otherwise cannot be watched, it is disabled and says why. When another chat watches the pull request, the tooltip names that chat, and turning Auto-fix on here moves the watch. Enabling, disabling or transferring a watch leaves all other requests unchanged. The pull request card only describes the pull request and does not mention Auto-fix.
- **Sidebar.** Any watch in `Waiting for you` or `Paused` gives the chat the sidebar's waiting indicator, as a blocking question does.
- **Conversation.** A `SetPullRequestAutoFix` call reads as a pull request row, `Updating pull request settings` while it runs and `Updated pull request settings` after, and does not expand. An event never appears as the person's message. The Turn it starts shows a pull request icon before its **Worked for** row. The icon's tooltip names the pull request, and selecting it opens the pull request.
- **Notifications.** Desktop notifies when a watch starts to wait for the person or pauses, under the same switch as questions. Ordinary rounds do not notify, and neither does a pull request with nothing left to fix.

## 9. Boundaries

- Auto-fix never merges, queues a pull request for merging, or archives a chat. Whether a pull request is ready to merge is the person's decision.
- A scheduled task that follows a pull request spends a Turn on every check, so an agent turns on Auto-fix instead of scheduling one when the chat's own pull request is what it would follow.
