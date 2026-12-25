# Turn Origins

| Field | Value |
|-------|-------|
| **Version** | 0.24.3 |
| **Status** | Draft |
| **Date** | 2026-12-25 |
| **Parent Specs** | [Session Core](../architecture/session-core.md), [AppServer Protocol](../protocols/appserver-protocol.md) |

Every Turn records why it started: its trigger, which names the mechanism or client action that started it, and its lineage, which names the Turn in another thread that it does work for, when there is one. Clients use the two to tell a person's own work from work an agent handed out, to attribute usage to the request that caused it, and to show statistics by source. The trigger is an attribution label: it never changes what the model sees or how a client presents the input, which the input's own trigger fields (`triggerKind`) decide.

## 1. Trigger

A Turn's `turnTrigger` is a short identifier, such as `user` or `task:review`, fixed when the Turn starts:

1. the trigger the client supplied with the input that started the Turn, when it supplied one,
2. otherwise the `triggerKind` of that input, for input a server or client mechanism synthesized (`automation`, `goal`, `kickoff`, `subagentFollowupTask`, a task notification kind such as `terminal` or `thread`, and the others [Session Core](../architecture/session-core.md#41-entities) lists),
3. otherwise, in a thread where DotCraft writes the prompt itself, that thread's feature: `promptSuggestion`, `dreams`, or `commitMessage` ([AppServer Protocol §27A](../protocols/appserver-protocol.md#27a-usage-telemetry-methods)),
4. otherwise `user`, since input with no trigger of any of these kinds is a person's message from some client.

Clients supply a trigger only to name an action the other rules cannot tell apart, so a person typing in any client is `user` without the client doing anything. Input that joins a running Turn as guidance never changes that Turn's trigger. A queued input keeps the trigger it was submitted with until it starts its Turn.

The vocabulary is open: a server records any well-formed identifier it receives, and a client shows an identifier it does not know by its raw name. The identifiers clients in this repository send:

| Trigger | Sent by | When |
|---|---|---|
| `agentCreateThread` | Desktop | A thread tool starts a chat with an agent's brief (`CreateThread`) |
| `agentSendMessage` | Desktop | A thread tool sends an agent's follow-up to a chat (`SendMessageToThread`) |
| `conductorCheckIn` | Desktop | The [conductor](conductor.md) runs a proactive check-in |
| `nextStep` | Desktop, Mobile | The person answers a next-step box with one of its buttons |
| `pullRequestAutoFix` | Desktop | [Pull Request Auto-fix](pull-request-auto-fix.md) wakes a chat with new findings |

## 2. Lineage

A Turn started on behalf of a Turn in another thread records that Turn as its parent: `parentThreadId` and `parentTurnId`. It also records the root of the chain, `rootThreadId` and `rootTurnId`: the first Turn of the work that led to it, which is the parent's root when the parent has one and the parent itself otherwise. A Turn with no parent is its own root. Turn ids are unique only within their thread, so lineage always names a thread with each Turn.

The client that submits the input supplies the lineage, because the parent may live in another workspace that the child's server cannot read. A client that gives a parent without a root makes the parent the root. Desktop's thread tools supply the calling Turn as parent and its root as root. Lineage follows the trigger's rules for queued input and guidance: a queued input keeps its lineage until it starts its Turn, and guidance never changes a running Turn's lineage. A server records lineage as given and does not check that the parent exists.

SubAgent Turns carry no lineage, since a SubAgent is already tied to its parent through its thread ([SubAgents](subagents.md)) and its usage rolls up into its root thread.

## 3. The person's own work

A person took part in a Turn when the Turn has no parent and its trigger is one a person's action produces (`user` or `nextStep`), or when a person's message joined it as guidance: a guidance input with no `triggerKind`. A Turn an agent started through a thread tool therefore counts as the person's only if the person also wrote into it while it ran.

Desktop uses this to decide whether a report from a chat the calling thread started wakes it ([Desktop Runtime Thread Tools](../clients/desktop-client.md#514-desktop-runtime-thread-tools)): a Turn the person took part in is reported without waking it, since the person already saw that Turn in the chat. Reports from a followed chat always wake.

## 4. Usage attribution

Each usage fact records the Turn's trigger and its lineage root ([AppServer Protocol §27A](../protocols/appserver-protocol.md#27a-usage-telemetry-methods)). Usage history can be broken down by trigger, so a client shows how much work each source caused: the person's own messages, agents' briefs and follow-ups, automations, goals, check-ins, and background task reports. Facts without a trigger count as `unknown`.

The lineage root identifies the request that caused a Turn, not the creator of the chat. No query totals the Turns of a single request.

With `startedByThreadId`, `usage/threads` and `usage/history` select only existing root chats whose own id or `source.spawnedFromThreadId` matches the supplied id. This includes archived chats and only direct creations, regardless of the first Turn's lineage. A fork does not count as a direct creation of the original chat's creator. Each selected chat includes its SubAgents' usage. Deleting a chat removes its contribution from both filtered results, but `usage/history` without `startedByThreadId` retains its usage.

## 5. Desktop

- Desktop's thread tools send `agentCreateThread` or `agentSendMessage` with the calling Turn as parent and its root as root. They read the root from the calling Turn as the server reports it. A proposed chat that starts later takes the Turn that proposed it as parent, whoever starts it.
- The conductor's check-in sends `conductorCheckIn`, a next-step button sends `nextStep`, and [Pull Request Auto-fix](pull-request-auto-fix.md) sends `pullRequestAutoFix`. Every other Desktop submission sends no trigger and no lineage.
- Settings › Usage offers `Feature` and `Turn start` beside `Surface`, `Model`, and `Token type` in its usage history. `Turn start` groups by trigger and `Feature` by the thread's feature ([AppServer Protocol §27A](../protocols/appserver-protocol.md#27a-usage-telemetry-methods)). Each trigger or feature Desktop knows shows with a localized name, and any other shows by its identifier.
