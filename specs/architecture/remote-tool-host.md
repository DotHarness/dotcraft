# Remote Tool Host

| Field | Value |
|---|---|
| Version | 0.28.0 |
| Status | Draft |
| Date | 2027-01-02 |
| Parent | [Tool Architecture](tools-architecture.md) |

## 1. Purpose

This specification defines Remote Tool Host, a provider-free DotCraft process that executes an
explicit subset of native tools for an Agent Host on another machine of the same intranet. The
Agent Host remains the owner of the model loop, Session Core, Tool Call and Tool Result items,
common hooks, and user interaction. Remote Tool Host owns the remote machine's workspace runtime,
local policy, native tool execution, and execution audit.

Remote Tool Host never listens for inbound connections. It dials out to an authenticated intranet
broker, which relays each execution session to the Agent Host as an opaque byte stream. The broker
is a rendezvous point, not a runtime, a proxy that understands tool traffic, or a lease owner.
The DotCraft application uses the Hub on the Agent machine; an embedding application owns its
broker and application authentication without changing remote execution ownership.

Remote Tool Host is the execution and resource owner. Remote Tool Host Client is the component in
an Agent Host that connects to it. Hub records a paired Remote Tool Host as a **satellite peer**.
The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** are normative.

## 2. Boundaries and non-goals

Remote Tool Host MUST preserve the Tool Architecture definition/binding split:

- a remotely executed tool retains its existing `ToolDefinitionId`, canonical `ToolName`, schemas,
  source provenance, exposure, and Session projection; the Agent-side projection adds the static
  routing argument defined in §12 without changing the native execution contract;
- remote execution replaces only the live runtime route behind the stable registration;
- a remote route is not a `ToolSourceKind`, and the Agent MUST NOT import a second remote namespace;
- ordinary CLR calls remain local; only calls dispatched through the DotCraft tool pipeline are
  eligible for remote routing;
- a remote failure MUST NOT silently fall back to the local binding.

Remote Tool Host does not listen for inbound connections, so the remote machine needs no inbound
firewall rule, port forward, reverse proxy, or TLS identity. It dials out to exactly one broker per
pairing. The broker is a byte relay for those connections: it MUST NOT parse, rewrite, inspect, log,
or persist MCP traffic, and it MUST NOT hold a workspace lease. The same relay carries every session
kind (§8) without learning which it carries.

Remote Tool Host does not provide general .NET remoting, IL weaving, arbitrary method interception,
gRPC, NAT traversal, a cloud relay, LAN discovery, OAuth, enterprise SSO, multi-user roles, or a
LocalSystem/root service. Each pairing is one principal; there are no roles or permissions beyond
Host-local tool policy. It does not proxy MCP, Runtime Dynamic, Session,
Agent-control, planning, goal, or user-interaction tools. It provides no remote input, remote
control, or recording. A separate read-only screen data session may use the same broker transport
without acquiring execution authority.

### 2.1 Embedded execution surface

Core's `IRemoteToolHostClient` is the Agent integration boundary. The common execution layer
owns tool negotiation, snapshot preparation, invocation, file transfer, and resource lifecycle.
Product adapters own discovery, authentication, application authorization, Thread-to-session binding,
and state projection. Execution-session identities are opaque to the common layer; business
identities and permissions remain with the embedding application.

One process-owned client coordinates shared workspace leases across independent execution sessions.
Each session owns its transport and execution resources as defined in §5.2. Application and Host
authorization apply even when a connection or tool catalog is reused.

The common execution layer is explicitly enabled and does not start local-Hub discovery. DotCraft's
Hub integration and the connection-management tools in §6 belong to its product adapter.

`RemoteExecutionSession` lets embedding applications list and invoke Host-exported definitions
without local registrations. This API does not publish tools to the DotCraft Agent or expand
`IRemoteToolHostClient`'s mirrored tool surface.

## 3. RPC eligibility

`ToolRpcAttribute` is a parameterless method marker used alongside `ToolAttribute` or
`GeneratedToolAttribute` or `ToolDeclarationAttribute`. It means that a Core Native tool or an
accepted .NET extension tool MAY be exported by a Remote Tool Host and that an Agent Host MAY route the tool's runtime binding remotely. It grants no authority,
changes no approval policy, and has no effect on direct method calls.

The generated tool declaration and generated catalog descriptor MUST carry an `RpcEligible`
boolean derived from the attribute. A method carrying `ToolRpcAttribute` without a supported tool
attribute is invalid.

The Core RPC-eligible set is:

- `ReadFile`, `WriteFile`, `EditFile`, `GrepFiles`, and `FindFiles`;
- `LSP`;
- `Exec` and `WriteStdin`.

`TaskStop` is Agent-local: Session Core stops a remote shell task through the Remote Tool Host
client (§5.4).

`WebSearch`, `web.run`, and `WebFetch` remain Agent-local because connecting a workspace MUST NOT implicitly
change network egress, DNS, proxy, or search-provider configuration. Remote network access is a
separate capability and is not part of this profile.

## 4. Contract identity and catalog negotiation

Remote Tool Host profile version `1` defines a contract hash over canonical UTF-8 data containing:

1. `ToolDefinitionId`;
2. canonical tool name;
3. model-facing description;
4. canonical input and optional output JSON Schemas;
5. stable RPC annotations; and
6. the Remote Tool Host profile version.

The hash excludes runtime-binding identity, presentation metadata, workspace paths, local policy,
instance provenance, and connection state. Object properties are ordinally sorted recursively and
numbers use their canonical JSON representation before SHA-256 is calculated.

The Host exports RPC-eligible Core Native registrations, explicitly enabled Host-installed .NET
extension registrations (§13.1), and prepared .NET extension registrations. A `PluginNative` label
alone does not qualify a source: plugin registrations must retain an accepted executable source and
live generation. Every exported MCP tool carries this metadata:

```json
{
  "_meta": {
    "dotcraft/remoteTool": {
      "profileVersion": "1",
      "definitionId": "CoreNative:core-native:ReadFile",
      "contractHash": "sha256-base64url",
      "catalogRevision": "opaque-revision"
    }
  }
}
```

`tools/list` is scoped to the admitted execution session and its active lease. The Host MUST NOT
fall back to an arbitrary registered workspace or another session's prepared catalog; a request
without an admitted session or lease metadata fails with `ProtocolMismatch`. The workspace list
result additionally carries the Host build version, a catalog digest over the sorted
`definitionId:contractHash` pairs, and a per-tool contract summary, so the Agent can explain a
mismatch before any call is made.

The embedded execution API returns tool names, descriptions, schemas, definition IDs, contract hashes,
and prepared binding/snapshot metadata. A returned definition is callable only in its captured
execution session and thread. The default Agent integration matches local registrations and ignores
Host-only tools.

For the default Agent integration, a missing or mismatched remote descriptor makes that local tool unavailable while the
thread is remotely routed; it does not cause local execution. Other matching RPC-eligible tools
remain usable. The connect result names each unavailable tool with a stable reason code
(`RemoteToolUnavailable` when the Host does not export it, `ToolContractMismatch` when the hash
differs) and a short human-readable detail that includes both build versions when they differ.

The Host MUST revalidate definition identity and contract hash for every call. Catalog revisions
are cache invalidation hints rather than authority.

## 5. Host, workspace, peer, and lease model

Each installed Host has one durable, opaque `hostId` and zero or more Host-local workspace records:

```text
(hostId, workspaceId) -> canonical absolute directory
```

`workspaceId` is unique within one Host. Only a local Host administrator may create, remove, or
retarget a workspace. The Agent cannot submit a new root or reinterpret a workspace identifier.
Accepting another invitation for the same canonical directory reuses its workspace identity.
Pairings and their owner-granted authorization remain independent of that shared identity.

A Host also has zero or more **pairings**. A pairing binds the Host to one broker and is recorded on
the Host as a peer record containing the broker endpoint, a broker-assigned opaque `peerId`, a
credential reference, and the `workspaceId` the pairing was created for. That workspace reference
is enforced per authenticated peer at discovery, acquisition, catalog and invocation boundaries.
Peer records require the endpoint scheme, workspace, and owner-granted authorization mode, and
store `authorizationRevision` so changing authorization invalidates outstanding approvals.
The broker records the same pairing as a satellite peer under the same `peerId` together with the
Host display name, machine information, build version, last reported workspaces, and last-seen
time. Agent Hosts address the Remote Tool Host by that `peerId`; it is the `hostId` value they see
in every catalog, route, and client surface. The Host-local `hostId` never leaves the Host machine.

Each thread has at most one runtime-only `RemoteToolRoute` containing `hostId`, `workspaceId`, a
required `executionSessionId`, and live lease references. The route is omitted from persisted Session
configuration and cold resume starts disconnected.

A workspace lease is exclusive between Agent Host processes. Threads within one Agent Host process
MAY share the same lease, including SubAgents that inherit the parent's route at child
creation. Parent and child routes are independent after creation. A second Agent Host receives
`WorkspaceBusy` immediately; there is no queue and no force option. Workspace descriptors report a
lease as `self` when the requesting Agent Host owns it and `other` otherwise, together with the
lease expiry; the owner identity itself is never disclosed.

An Agent Host may open several independent execution sessions to one Remote Tool Host. Each has
one stateful MCP session carried by one brokered data connection (§8). They share the Agent Host's
owner identity and may attach references to the same workspace lease. A screen view is a data
connection of another kind (§8): it takes no lease or execution-session resource and counts toward
the Host's `connected` status.

The client sends a heartbeat at least every 15 seconds and the Host expires a lease after 60 seconds
without a heartbeat. Final release or expiry drains the workspace runtime before another Agent Host
can acquire it. Session cleanup follows §5.2. Neither leases nor execution sessions survive a Host
restart; startup clears stale private artifacts.

Switching routes acquires the new lease before publishing the new route and releasing the old one.
Failure to acquire leaves the old route unchanged. Connecting to the current route is idempotent.

### 5.1 Route changes

The client raises one **route-change event** per observed thread transition. It is the single source
of truth for route state: the AppServer notification, the persisted timeline notice, and any other
route-aware surface subscribe to it rather than reporting their own writes, so all three surfaces
agree no matter which entry caused the change.

Each event carries the thread id, a reason, an initiator, the route the change is about, and the
Host and workspace display names when the client knows them.

| Reason | Raised when | Route carried |
|--------|-------------|---------------|
| `Connected` | A route is published for the thread. An idempotent reconnect to the current route publishes nothing and raises nothing. | The published route. |
| `Disconnected` | The thread's route is removed. | The removed route. |
| `LeaseLost` | The workspace lease heartbeat fails. Raised once per thread holding the lost lease. | The retained route. |

| Initiator | Entry |
|-----------|-------|
| `Client` | A `remoteToolHost/*` request from an out-of-process client. |
| `Agent` | A `RemoteToolHost.*` model tool. |
| `System` | The Agent Host itself: thread release and process teardown. |

Lease or execution-session loss keeps the thread route and marks it unavailable. A session failure
MUST NOT be reported as loss of a sibling's healthy lease. There is no automatic fallback to local
execution; only an explicit disconnect clears the route.

One observer's failure never fails the connect, disconnect, or heartbeat that produced the event, nor
the observers behind it.

### 5.2 Execution-session ownership

The Host binds each execution session to its authenticated connection, not to model-supplied tool
arguments. The session holds a reference to its process owner's workspace lease.

Calls, pending owner decisions, transfer staging, private result artifacts, prepared Thread state,
and background terminal and language-server resources belong to an execution session. Resource
operations MUST validate session ownership as well as the lease. Sharing a lease does not grant
access to another session's private resources. Shared plugin generations remain governed by §13.

A root Thread and its native descendants may share an execution session independently of when they
connect. Unrelated roots cannot inherit that binding. Releasing a child cleans only its Thread-owned
state; closing the session drains all of its descendants.

Closing or losing a session's connection stops its dispatch, invalidates pending decisions, and
drains its calls, background resources, and temporary artifacts. Other sessions continue executing
and renewing the lease; the final reference releases it. Cancelling one invocation does not close
the session, and cleanup does not roll back completed file writes or transfers.

Lease renewal, cancellation, and session closure remain independent of another session's operations.

### 5.3 Turn reports

An Agent Host tells the Host where each routed Thread's Turn stands, so the machine lending its
workspace can show that an Agent is still working between tool calls, is waiting on a person, or has
finished. A report names the session's lease, the Thread, the Turn id, and one status: `running`,
`waitingApproval`, `waitingInput`, `completed`, `failed`, or `cancelled`.

The client reports every status change of a routed Thread's Turn, native descendants sharing the
session included, in the order they occur, and drops a report identical to the Thread's previous
one. It remembers each Thread's active Turn whether or not the Thread is routed, and a newly
published route reports that Turn first, so a route connected mid-Turn starts from where the Turn
stands; a finished Turn is never replayed. Reporting never waits on the network and never fails the
Turn; a lost report leaves the Host behind until the next one.

The Host keeps the latest Turn of each session-scoped Thread together with the number of tool calls
that Turn has run there, a call counting when its invocation names that Turn, even if it arrives
before the Turn's report. Releasing the Thread or closing its session removes it, and a released
Thread's later reports are refused. The Host exposes these Turns as runtime-only state beside the current
tool activity; nothing is persisted and Agent-side Thread ids stay inside the session scope. A report
grants nothing: policy, approvals, and leases ignore it.

### 5.4 Background terminals

A terminal that an `Exec` call hands to the model while it still runs is a background task of the
calling Agent Thread ([Background Tasks](background-tasks.md)), wherever it runs. The Host arms it for
its completion notice as a local Agent Host does, so the `Exec` result says that a notification follows.

The `tools/call` result of an `Exec` lists every terminal the call started under
`_meta.dotcraft.terminals`, as snapshots without output; a snapshot with `completionNoticeArmed` is a
background task. Over the same MCP session the Host sends the notification
`dotcraft/remoteToolHost/terminals/event` with `leaseId`, `workspaceId`, `eventType`, and the terminal
snapshot:

- `completed` when any terminal of the session ends, whether or not the model is owed a notification;
- `completionNotice` or `stallNotice` when the terminal owes the model a completion or stall
  notification, under the rules for a local terminal ([Tool Architecture](tools-architecture.md#74-shell-execution)).

A completion notice owed when the terminal ends is sent before its `completed` event, so a client that
has the ending also has its notice.

The log path that an `Exec` result or a completion notice names lies in the session's data directory
`workspaces/<workspaceId>/sessions/<sessionId>/` (§9). Like the artifact root (§7), that directory is a
trusted read path of its owning execution runtime, so remote `ReadFile` can read the complete output. It
is unavailable to other sessions and is never writable by tools.

Snapshots carry the Host's session-scoped Thread id; the execution session correlates events by
terminal session id with the Thread, Turn, and call that started the terminal. An event can arrive before
the result of the `Exec` that started its terminal, so the execution session holds it until that result
lists the terminal.

Each execution session keeps its background terminals with their latest snapshot. Its public surface
raises their completion and stall notices with the endings it synthesizes, lists a Thread's terminals,
and stops a terminal for the Thread that started it. An Agent-side client built on execution sessions,
DotCraft's or an integrator's, publishes them through the client boundary (`TerminalEvent`,
`ListTerminals`, `StopTerminalAsync`) without tracking terminals itself, and Session Core lists, stops,
and notifies them with the Thread's local terminals. A stop is the request
`dotcraft/remoteToolHost/terminals/stop` with `leaseId`, `workspaceId`, `threadId`, and `sessionId`; it
returns the settled snapshot and applies the lease and Thread ownership checks of §12.

The Host stops a session's terminals when the session closes and a Thread's terminals when the Thread
is released (§5.2), and it cannot report either. The execution session therefore ends a background
terminal that is still running as `lost` when the session is lost, and as `killed` when its Thread is
released, and publishes that ending as the terminal's completion notice. A release canceled before it is
sent to the Host leaves the Thread's terminals as they are. A terminal whose `Exec` result
arrives after its Thread's release began is ended the same way and is not kept. Disposing a session
publishes nothing, and DotCraft's client publishes nothing during Agent Host teardown.

## 6. Model control surface

When DotCraft's Remote Tool Host product integration is enabled, its Agent Host exposes four
ordinary, profile-managed, directly loaded Core tools with these canonical names:

```text
RemoteToolHost.List()
RemoteToolHost.Connect(hostId, workspaceId)
RemoteToolHost.Disconnect()
RemoteToolHost.Transfer(direction, localPath, remotePath, overwrite = false)
```

Provider-flat projections MAY translate the dot but the canonical identity remains namespaced.
These tools never accept or return an endpoint, token, certificate, credential reference, or raw
Host configuration.

The namespace, tool descriptions, schemas, ordering, and exposure are static. The `Connect`
description tells the model that RPC plugin tools are prepared automatically and that Skill files
remain local, to be read with `target="local"` and transferred as needed. Peer registrations,
online catalogs, thread routes, and lease state MUST NOT change any declaration or deferred-search
metadata. An empty peer catalog still exposes all four tools: `List` returns an empty catalog,
`Connect` returns `HostNotRegistered`, `Disconnect` reports no route, and `Transfer` requires a route.
Profile policy MAY continue to filter the tools as it filters other Core tools.

`List` returns the safe peer catalog from the Hub, online state, available workspaces with their
lease state, and the current thread route. It does not open a data connection. `Connect` acquires
the workspace over a Hub-brokered data connection, negotiates the remote tool catalog, and
publishes the route for later calls in the same Turn. Its result includes a non-secret
execution summary: hostname, OS, user, canonical workspace path, Host instance id, matched tool
names, and unavailable tool names with their reasons. `Disconnect` removes only the current thread
route and returns it to local execution. `List` is the authoritative discovery surface and reads
the current Hub catalog when it is called, so out-of-band pairing changes do not require a
tool-snapshot rebuild.

The model control surface and the client control surface defined by the AppServer Protocol
(`remoteToolHost/*`) are two entries to the same client. A client-driven route change is not a Turn
and is not tool use; it is subject to the same lease, catalog, and safety rules as the model tools.

All four tools carry the `core.remote-tool-host` presentation with `options.operation` set to
`list`, `connect`, `disconnect`, or `transfer`.

Screen view is not part of the model control surface: no tool opens, lists, or reads it.

Session Core records a persistent `systemNotice` item with `kind = "remoteRoute"` for every connect
and disconnect a person or the model caused, and for every lease loss, so a thread's history shows
where its tools ran; disconnects the Agent Host performs on teardown are not recorded. The notice
is appended to the running Turn when one is in flight and otherwise to the latest completed Turn; a
thread with no Turn records nothing. A notice on a
running Turn is placed at the point in that Turn where the route changed, so the Items before it are
the work that ran in the previous location and the Items after it are the work that ran in the new
one. Its payload is defined in [Session Core](session-core.md) §4.2.

At the start of each Turn, the Agent Host appends a Remote Tool Host section to the latest user
message runtime context when the thread has a connected or lost route. The section contains
`Status`, `HostId`, `WorkspaceId`, `HostName`, `OperatingSystem`, `UserName`, and
`RemoteWorkingDirectory` and remote supporting-file paths for always-loaded Skills.
Values are bounded and encoded as single-line scalars. The section MUST omit lease and Host instance identifiers, endpoints, tokens, certificates, and credential
references. A disconnected thread has no Remote Tool Host runtime-context section. A successful
`Connect` or `Disconnect` result is authoritative for the remainder of its current Turn; the next
Turn's runtime context reflects the new state.

## 7. Invocation flow and policy

The Agent Host performs the common source-neutral Tool Dispatcher pipeline through authority,
argument validation, thread policy, pre-use hooks, and Agent-side approval before entering the
route-aware runtime binding. On a remote route it then sends an MCP `tools/call` carrying:

```json
{
  "_meta": {
    "dotcraft/remoteToolCall": {
      "leaseId": "opaque",
      "workspaceId": "workspace-id",
      "invocationId": "globally-unique",
      "definitionId": "source-qualified-id",
      "contractHash": "sha256-base64url",
      "maxResultChars": 50000,
      "spillPreviewLines": 40,
      "originKind": "codeMode"
    }
  }
}
```

`originKind` is present only for a call nested in a script tool call (`codeMode`), and the Host
dispatches with that origin kind so the native runtime shapes its result as it does locally; any other
call runs with the Host's own origin.

The Host validates the admitted execution session, lease attachment, workspace, RPC eligibility,
definition, contract hash, and arguments. It then applies Host-local policy against the real remote
environment and invokes the native runtime. The workspace runtime is composed with the Host's
effective configuration (§10) and the configured path blacklist; a Host MUST NOT execute with a
weaker file boundary than a local Agent applies to the same directory.

Before encoding a text result, the Host materializes oversized text as a session-owned artifact
under the Host's private state root. The session's artifact root MUST be a trusted read path of its owning execution runtime so remote
`ReadFile` can reach it. It lies outside the leased workspace, is unavailable to other sessions,
and MUST resolve inside the Host state directory after symlink and reparse-point resolution.
Tool writes into Host-private execution state are denied. A Host whose artifact root is
blacklisted MUST fail at startup rather than at call time. Artifact access follows §5.2. The requested limit is clamped to the profile hard ceiling of 100,000 characters; zero cannot
disable this transport ceiling. The Host returns only a bounded preview and the artifact path.
A materialization failure fails the call and MUST NOT fall back to transmitting the complete result.

The result `_meta.dotcraft.remoteArtifact` object contains `path` and `characterCount` when a text
result was materialized. The Agent Host preserves this safe provenance and does not spill that
preview into its local workspace. The Host does not create Session items or run the Agent Host's
common hooks. The Agent Host performs final result validation and normalization, terminalizes the
original Session projection, and runs terminal hooks exactly once.

Remote `WriteFile` and `EditFile` results carry the `fileChange` `structuredContent` defined in
[Session Core](session-core.md#toolresult) unchanged, with paths relative to the remote workspace
root. The Agent Host never receives the file text, so a remote edit invalidates its aggregated Turn
diff for that Turn: `turn/diff/updated` carries an empty diff and clients rely on the per-call
diffs.

Host deny policy is authoritative. Owner authorization uses the Host's local owner-consent
presenter, never remote MCP elicitation. Workspace-preferred permits
ordinary workspace files; external files, every new command, nonempty terminal input and language
server execution require owner approval. Full access skips owner prompts but not explicit Host
policy. Requests bind peer, authorization revision, execution session, invocation and arguments.
They expire after two minutes; disconnect, cancellation, pause and revoke invalidate them. No
presenter means deny. Agent-side approval runs in the Agent's tool pipeline before remote dispatch.
Tool definitions and model-facing schemas stay unchanged.

Workspace configuration cannot relax Host authority or replace process executables. Language servers
start only inside an approved invocation; file-only calls cannot start them. Shell approval permits
execution with the signed-in user's authority, not filesystem isolation. A Host `Exec` first passes
the shell execution gate from [Shell Command Safety](shell-command-safety.md); the owner request
carries the command as its operation and the working directory as its target, like the Agent-side
approval. Terminals remain bound to their execution session within the lease.
File path checks cover ancestor junctions and symlinks, including nonexistent destination files.

## 8. Transport profile and failure semantics

The data plane is a stateful MCP session over a newline-delimited JSON byte stream. The DotCraft
deployment carries that stream on a WebSocket pair brokered by the Hub on the Agent machine: the Agent Host
opens a loopback WebSocket to its Hub, the Remote Tool Host opens an outbound WebSocket to the same
Hub, and the Hub relays frames between them without interpretation. The Host is the MCP server and
the Agent Host is the MCP client even though the Host initiated the connection. Profile v1 uses
bearer authentication over WebSocket. The scheme follows the invitation URL: an `http` invitation
pairs and connects over `ws://`, an `https` invitation over `wss://`, and the Host persists the
scheme with the Hub host and port in the peer record so every later control and data connection
uses the same one. The Hub's own satellite listener speaks plain HTTP on a trusted intranet; an
`https` invitation only arises when a TLS reverse proxy fronts that listener, and the Host never
downgrades such an invitation to plain WebSocket.

An embedding application's intranet broker uses the same control and data-session contract with
its own Agent-side authentication and session admission. It does not expose the DotCraft local Hub
API or require the Agent Host and broker to share a machine. The Hub-specific discovery and local
state rules below describe the DotCraft application deployment.

Every data connection has a kind. `tools` carries the MCP session below; `screen` carries an
independent read-only media protocol. The broker relays both identically without inspecting payloads.

The MCP session uses standard initialization, `tools/list`, `tools/call`, cancellation, progress,
and content/result contracts. Catalog and execution requests require an explicit Thread identity
within their execution session. The DotCraft profile adds these JSON-RPC methods over the
established MCP session:

```text
dotcraft/remoteToolHost/workspaces/list
dotcraft/remoteToolHost/workspaces/acquire
dotcraft/remoteToolHost/workspaces/release
dotcraft/remoteToolHost/workspaces/heartbeat
dotcraft/remoteToolHost/executionThreads/release
dotcraft/remoteToolHost/executionThreads/turn
dotcraft/remoteToolHost/terminals/stop
```

The Host also sends the notification `dotcraft/remoteToolHost/terminals/event` (§5.4).

The list result includes `hostId`, `hostInstanceId`, `catalogRevision`, `buildVersion`,
`catalogDigest`, per-tool contract summaries, and safe workspace descriptors with lease state.
Each authorized workspace also reports its Active Host-installed plugins by id, version, and original
installation root. Discovery awaits that workspace's plugin initialization without acquiring an
execution lease. Plugin roots remain subject to existing file policies; listing a root grants no
additional read or write authority.
Acquire accepts `workspaceId` and returns `leaseId`, expiry, and environment summary. Release
accepts the connection's `leaseId`. Heartbeat renews that lease using its process owner identity.
Execution Thread release cancels and drains the named Thread before releasing its resources; clearing
a plugin snapshot alone does not release native background work. Execution Thread turn records one
Turn report (§5.3) and returns an empty result. Terminal stop stops one background terminal (§5.4). Unknown fields follow MCP extension behavior; missing
required profile fields fail closed.

The client requires the Host's explicit `execution-sessions-v1` capability before acquiring a lease.
Successful pairing alone does not establish this capability. Lease acquisition and release follow
the session lifecycle in §5.2. The client sends Turn reports only to a Host that lists
`execution-turns-v1`.

### 8.1 Control channel

For every pairing the Host keeps one outbound control WebSocket to the Hub. On connect it presents
either a one-time invite id (first connection, §9) or its peer credential, then sends `hello` with
its display name, machine name, operating system, user, build version, current workspace
descriptors, and the session kinds it can serve as `capabilities` (`screen-v1` when the build can
capture the desktop). Afterwards it sends `heartbeat` every 15 seconds carrying the current workspace
descriptors including lease state; the Hub marks a peer offline after 45 seconds without a
heartbeat. The Hub sends `openSession` with a session id and a session kind when a local client
wants a data connection, never a kind the Host did not declare, and `revoked` when the pairing is
removed. The Host answers `openSession` by opening a data connection or by sending `sessionFailed`
with a stable code, and sends `unpaired`, the mirror of `revoked`, when it removes the pairing itself.

A lost control connection is retried with bounded exponential backoff starting at one second and
capped at 120 seconds, with jitter, and the backoff resets after a successful `hello`. Reconnecting
never requires user action on either machine. A handshake the Hub refuses with `401` or `403` means
the pairing is gone: the Host treats it as `revoked` instead of retrying, so a pairing removed while
the Host was offline is cleaned up on the first reconnect.

### 8.2 Data sessions

A local client asks its Hub for a session to a peer. The Hub sends `openSession` over the control
channel and waits up to 15 seconds for the Host to open a data connection carrying that session id
and the peer credential. The Hub then relays the two WebSockets frame for frame, preserving message
type and fragment boundaries, until either side closes. One data connection of kind `tools` is one
MCP session; a `screen` connection carries the screen view protocol.
Independent execution sessions within one Agent Host use separate data connections while retaining
that process's shared lease ownership. Multiple Agent Host processes use distinct owner identities;
lease exclusivity between them is unchanged. A replaced data connection gets a new session identity;
old results and resource handles cannot be rebound to it.

Calls are never automatically retried after transmission. If the client cannot establish whether a
call executed, it returns `RemoteOutcomeUnknown` with the invocation id. Client cancellation is
forwarded through MCP and remains best effort at the transport boundary, but the Host MUST drain
owned foreground resources before reporting terminal cancellation.

### 8.3 Error codes

Stable Remote Tool Host error codes are:

```text
HostNotRegistered       HostOffline              AuthenticationFailed
ProtocolMismatch        WorkspaceNotFound        WorkspaceBusy
LeaseLost               ToolContractMismatch     RemoteToolUnavailable
RemotePolicyDenied      ApprovalDeclined         RemoteOutcomeUnknown
RemoteResultMaterializationFailed
SatelliteOffline        SatelliteSessionFailed   InviteInvalid
HubUnavailable
```

Errors include a stable code, safe English fallback, retryability, and structured safe details.
`HubUnavailable` means the Agent Host could not reach its own Hub; `SatelliteOffline` means the Hub
has no live control connection for the peer; `SatelliteSessionFailed` means the peer declined or
failed to open the requested data connection.

A Host that declines `openSession` answers `sessionFailed` with a stable code, and the Hub hands
that code to the local client as the bridge's close description.

File transfer errors distinguish `FileNotFound`, `FileAccessDenied`, `FileInUse`,
`TransferSourceChanged`, and `FileIoError`, with the operation and safe reason in the fallback.
Host diagnostics retain the original exception and request identity. Connection, lease, cancellation
and unknown-commit classifications take precedence over filesystem errors.
Malformed or incompatible responses are `ProtocolMismatch`, not evidence that the Host is offline.
A commit without a trustworthy acknowledgement remains `RemoteOutcomeUnknown` and is not retried.
Host logs retain exception stacks and inner exceptions, not just their outer messages.

## 9. Pairing, authentication, and local state

Pairing is initiated by the Agent side. `invite` asks the Hub to mint an invite: an opaque,
single-use invite id with a default validity of 24 hours, an optional display label, and the
invite URL served by the Hub's satellite listener. An invitation never names
a folder: which folder is shared is the invited machine owner's decision, made on that machine. The
invite id is a bearer secret while it is valid; the Hub stores only its hash, so invites survive a
Hub restart without a plaintext copy on disk, and the Hub MUST NOT write invite ids to request logs.
The label is stored beside that hash and is what the invited machine is shown before it decides.

The invite URL is content-negotiated by the Hub, so the same link serves a person opening it in a
browser, a client asking for the invitation's details, and the CLI. A client MUST be able to read
the label and expiry with a single `GET` of the invite URL that neither consumes the
invitation nor writes any state on either machine; only the control-channel handshake below
consumes it.

`join` accepts the invite URL, connects the control channel with the invite id, and receives the
durable pairing: a `peerId` and a 256-bit random peer credential. The Host stores the raw credential
in its own file under `credentials/` beside `host.json`, which only the current user can open;
`host.json` never holds a credential. The Hub stores only the credential hash. Every later control
or data connection presents the peer credential as a bearer credential. There is exactly one shared
secret per pairing, and deleting the Host state directory deletes every credential it held.

The Host saves the pairing before it closes the joining control connection. If saving fails, the
Host sends `unpaired` and waits for the closing handshake with a bounded timeout. The Hub removes
the new peer before replying to the close. Even if the connection fails or the wait times out,
the Host reports `remote_pairing_not_saved` and the invitation stays consumed.

Bearer credentials appear only in the WebSocket handshake `Authorization` header and MUST NOT enter
URLs, command arguments, model context, Session persistence, trace output, or logs. Agent Hosts on
the Hub machine authenticate to the Hub with the existing loopback Hub token and hold no Remote
Tool Host credential.

`revoke` on either side ends a pairing. On the Agent side it deletes the Hub's peer record and
closes live connections; the Host receives `revoked`, deletes its peer record and credential, and
stops reconnecting. On the Host side it sends `unpaired` when the control connection is live, so the
Hub removes its own peer record, then deletes the local peer record and credential and closes that
connection; a Host that was already offline leaves the Hub's record until the Agent side revokes it.

Host state lives under `~/.craft/remote-tool-host/`: `host.json` (identity, display name,
workspaces, tool policies, peer records, catalog revision), `credentials/`, `serve.lock`,
`artifacts/`, `workspaces/<workspaceId>/`, and `audit/<date>.jsonl`. Nothing about screen views is
stored. The broker owns its pairing registry independently of this Host state.

Host-state reads and complete read-modify-write operations MUST be serialized across runtime
instances and CLI processes sharing the state root. Pairing mutations include their credential
writes or deletion in the same critical section so concurrent updates do not lose or restore peers.
The embedded runtime notifies consumers when its peer snapshot changes, including revocation
that leaves its connection status unchanged.

The v1 deployment profile assumes direct intranet reachability of the Hub's satellite listener from
the Host machine. Peer credential possession has the permissions of the signed-in Host user and MUST
be treated accordingly.

## 10. Host lifecycle and CLI

The official application exposes:

```text
dotcraft tool-host setup [--name <display-name>]
dotcraft tool-host workspace add <workspace-id> <absolute-path>
dotcraft tool-host workspace list [--json]
dotcraft tool-host workspace remove <workspace-id>
dotcraft tool-host policy list [--json]
dotcraft tool-host policy set <tool-name> <allow|deny|needs-approval>
dotcraft tool-host autostart install|remove
dotcraft tool-host status [--json]
dotcraft tool-host serve
dotcraft tool-host join <invite-url> [--workspace <absolute-path>]
dotcraft tool-host revoke <id>
dotcraft tool-host invite [--name <label>] [--host <address>] [--expires <hours>] [--json]
dotcraft tool-host list [--json]
dotcraft tool-host test <id>
```

The CLI is non-interactive. `setup` creates only the Host identity and display name and takes no
endpoint. `join` accepts the invite URL, or the equivalent `dotcraft://satellite/join` link, and
performs the pairing; it registers the folder given by `--workspace`, which is required whenever the CLI pairs on its
own, because the invitation never names a folder, and is ignored when a running Satellite takes the
invitation instead.
When a Satellite client is running on the machine, `join` forwards the invite to it instead of
pairing directly, so the machine owner sees the consent window. `revoke` accepts a `peerId` and
resolves from local state whether it acts as the Host or as the Agent side. `invite` and `list` run
on the Agent machine against its Hub.

`serve` takes no flags; stored pairings decide behavior. It holds `serve.lock` so a second `serve`
on the same state root exits without starting, loads `~/.craft/config.json` for Host-level settings,
merges each leased workspace's `.craft/config.json` over it for that workspace's runtime, and
composes a provider-free workspace execution runtime with one control channel per pairing. It does
not compose a model provider, Session Core, AppServer, memory, or Agent orchestration. A Host with
no pairing refuses to start and points at `join`.

The Host lifecycle is user-level login autostart. A state root serves at most one Remote Tool Host process: when the Satellite client owns
autostart, `autostart install` MUST refuse, and installing Satellite autostart MUST remove the CLI
autostart entry. The same public runtime hosting entry point serves both the CLI verbs and the
Satellite client so their lifecycle semantics cannot diverge.

## 11. Observability

The original Tool Call and Tool Result remain authoritative. Safe invocation provenance records
`executionTarget=remote`, `hostId`, `workspaceId`, `hostInstanceId`, `remoteInvocationId`, and remote
latency. Credentials and authorization headers are always redacted. The Host audit records MCP
session, workspace, tool, result code, duration, and cancellation without recording credentials.

When no Remote Tool Host is paired, default calls retain local execution. Routing arguments and
control tools remain statically exposed regardless of pairing state.

## 12. Execution locations and file transfer

RPC-eligible Agent tools expose optional `target: "local" | "remote"`. Omission follows the
thread route. Explicit local execution never changes that route. Explicit remote execution
requires a live route; remote failure never causes local execution. This Agent-side projection
strips `target` before native execution and hashes the original native contract.

The routing parameter is added to a copy of the native definition before snapshot construction,
independently of tool source and provider schema sanitization, preserving business parameters,
required fields, constraints, and metadata without expanding references or composition keywords. A
native top-level `target` declaration is a registration error that prevents snapshot construction;
nested fields with that name remain business data. Catalog negotiation and runtime invocation use the
original native definition.

The RPC runtime accepts only an omitted `target`, `"local"`, or `"remote"`. Other values fail with
`InputInvalid` before execution, including strings outside the schema enum. Only the top-level
routing argument is removed from the copied execution arguments.

The dispatcher captures the execution location after input validation and before policy, hooks,
and approval. Runtime execution validates the captured route and never resolves a different one.
Approvals interpret paths on the selected machine. Results identify their execution location;
local spill paths require local reads. WriteStdin on a terminal session ID uses the same target as the
originating Exec, and the Host accepts only terminals that an Exec created in the same lease. Terminal
stop (§5.4) also requires the terminal to belong to the calling thread.

`RemoteToolHost.Transfer(direction, localPath, remotePath, overwrite = false)` copies a file or
directory between the Agent and current remote workspace. Direction is `upload` or `download`.
Paths name exact destinations and resolve relative to their respective workspaces. Directories
merge without removing extra files; existing files require explicit overwrite. Transfer content
never enters model history. Results report completed files and bytes, including partial failure.
Explicit Transfer is unavailable in Plan mode because either direction writes destination files.

The Agent reports Transfer presentation progress from the same copy loop. `preparing` begins after
the route is captured and may not have totals. Once the manifest is known, `transferring` reports
total and transferred bytes, total and completed files, and the current file. Transferred bytes
advance only after a chunk succeeds; completed files and bytes advance only after that file is
verified, flushed, and committed. Commit work remains part of `transferring`: the only terminal
states are `completed` and `failed`. Failure retains the last known byte progress and confirmed
destination bytes. Results without totals expose only their known statistics and never
infer a percentage. A zero-byte file completes normally.

The private `files/*` extension uses bounded chunks, 64-bit sizes and offsets, SHA-256 validation,
and per-file atomic commits. The Host's transfer limit defaults to 10 GiB, independently of text
read limits. Both source reads and destination writes enforce local policy and path guards.
Directory-internal links, path traversal, and unsupported target names fail explicitly. Transfers
are bound to peer, authorization revision, execution session, and lease. Cancellation and expiry discard incomplete
files. Commit outcomes lost in transit are unknown and never automatically retried. No resumable
transfer protocol or additional Hub connection is introduced. Progress is computed by the Agent
from manifests, chunks, and commit acknowledgements already visible to it; it adds no `files-v1`
method or wire traffic between the Agent and Remote Tool Host.

Connect acquires a candidate lease, negotiates tools and the `files-v1` capability, then publishes
the route. Failure preserves the previous route. Repeating Connect returns the current connection
without emitting a duplicate route transition. A Host without `files-v1` cannot be connected.

Skills remain on the Agent machine. SkillView reads local instructions and names the Skill's local
directory. Supporting files are read with `target: "local"`; the Agent uses Transfer
for files needed by remote execution, preserving relative dependencies. The Connect description
provides this guidance before same-Turn remote calls. SkillView does not prepare executable plugins.

Transferred files survive disconnect. The Agent chooses destinations and explicit overwrites;
Transfer does not provide automatic version isolation or cleanup. Copying a plugin package does not
activate it or install CLI dependencies. Local binary/env availability is not evidence of remote
availability. Neither arbitrary shell commands nor Skill prose are rewritten.

## 13. Prepared .NET extension execution

The Agent's accepted plugin bundles and effective tool snapshot are authoritative. Before publishing
a connection, and before sampling a new Turn on an existing connection, the Agent prepares every
RPC-eligible .NET source in that thread's effective snapshot, including deferred tools and the tools
only a Code Mode script calls. Tool search and ordinary snapshot reads do not deploy code. MCP and
Runtime Dynamic sources remain local.

Preparation transfers complete immutable bundles, their actual dependency closure, and plugin-only
effective settings through the existing leased chunked file-transfer machinery. Source files remain
pinned until preparation finishes. The Host chooses its installation paths and substitutes its own
workspace and data roots. It reuses identical verified files across connections; it does not require
preinstallation, copy machine trust or Agent configuration, or create a model-facing install tool.

The `plugins-v1` capability and internal prepare messages travel over the existing Hub data session.
A Host without that capability cannot execute plugin RPC. Product versions do not select a fallback.
Full-access authorization permits automatic preparation. Workspace-preferred authorization requires
the Host owner's approval of the exact bundle fingerprints before any plugin code loads. Approval is
execution-session-scoped and is not persisted as local plugin trust.

The runtime layer owns a provider-free plugin execution host that uses the ordinary bundle preflight,
dependency planning, generation gates, and teardown; Remote Tool Host consumes it without the runtime
depending on Remote Tool Host. The execution host supports tool sources, dependency exports, plugin lifetime,
and its explicitly provided host services, not Agent, Session, or provider contributions.

Catalogs are execution-session-, thread-, and snapshot-scoped. A leased workspace has one active generation per plugin.
Threads may share that generation, but one thread cannot replace a newer source with an older
snapshot or remove another thread's sources. Each invocation binds its prepared remote generation
as well as the original contract hash. Identical schemas never authorize retargeting an old call to
new code. Revocation blocks dispatch immediately; the current Turn retains its schema and the next
Turn adopts and prepares new sources through the existing snapshot invalidation lifecycle.

Routing captures the selected target before checking executor availability, while source authority
is checked for either target. The Host validates schema, generation lease, canonical identity,
contract, and local policy before execution. Originating thread context remains explicit, while the Agent dispatcher enforces operational mode
locally and the executor receives no operational mode. The Agent alone owns Session recording and hooks. Failed preparation never publishes a candidate
route or silently uses stale code, local execution, or automatic replay.

Release, expiry, pause, revocation, and shutdown revoke and drain plugin calls and resources before
another owner acquires the workspace. Thread release invokes thread-scoped cleanup; execution-session
closure cleans all of its prepared Threads without invalidating sibling sessions' references to the
shared generation. Final lease release disposes the complete execution runtime. Verified package
files may remain on disk.

### 13.1 Host-installed .NET extensions

`RemoteToolHostRuntimeOptions.HostPluginsDirectory` is unset by default. When configured, the
execution-only loader admits fingerprint-qualified content from that directory only, using ordinary
preflight and dependency planning without mutating global trust. Failed plugins and their dependants
are excluded with public diagnostics; independent plugins remain available.

Host-installed and prepared sources use separate workspace-owned runtimes and accepted storage.
Installed registrations are projected per session-scoped thread and follow the execution resource
lifecycle in §5.2. Final workspace drain or Host shutdown disposes the runtime. Initialization and
drain share workspace ownership; installed content remains fixed until the next initialization.

The catalog combines RPC-eligible native, Host-installed, and current-thread prepared registrations,
leaving out every tool whose canonical name more than one of them declares. Prepared calls retain exact
binding/snapshot/generation checks; unbound calls resolve only native or Host-installed tools. Both
use the invocation policy in §7, never silently switching sources.

## 14. Generated image artifacts

Image generation is Agent-owned. The image's route is captured when the `image_gen.imagegen`
call starts. The Agent persists image content in Session history and, when routed remotely, writes the
artifact through `dotcraft/remoteToolHost/images/write` to the captured workspace's
`.craft/generated_images/<threadId>/<callId>.png`. The Host computes this path, validates the
execution session, lease and peer, applies WriteFile authorization and configured file size limits, and writes
atomically without replacing an existing destination. These files survive lease release.
A lost or changed route must not redirect output or fall back to local file storage. The
write is not automatically retried after transmission. Generation success and storage failure
are distinct: the image remains displayable while storage status reports the error. Saved
locations include host/workspace provenance. Local generation retains the Agent data root.

When the image tool runs on a remote route, `referenced_image_paths` are read through
`dotcraft/remoteToolHost/images/read`. The Host validates the execution session, lease and peer,
applies the same `ReadFile` authorization and path policy as a mirrored `ReadFile` call, enforces
the configured file size limit, and returns the file bytes.
