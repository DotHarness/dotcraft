# External AppServer Hosts and Plugin Registration

| Field | Value |
|-------|-------|
| **Version** | 0.21.0 |
| **Status** | Draft |
| **Date** | 2026-12-18 |
| **Parent Specs** | [AppServer Protocol](appserver-protocol.md) |
| **Related Specs** | [Runtime Module Boundaries](../architecture/runtime-module-boundaries.md), [Desktop Client](../clients/desktop-client.md), [Desktop Extensions](../architecture/desktop-plugins.md) |

Purpose: define how DotCraft Desktop connects directly to external WebSocket AppServer implementations, how Desktop Extensions register external AppServer projects, and how external .NET hosts reuse `DotCraft.AppServer` without adding server-specific or multi-user fields to the core AppServer wire protocol.

## 1. Scope and Non-Goals

The core AppServer wire contract in [AppServer Protocol](appserver-protocol.md) remains unchanged. Server-specific workflows (organizations, user attribution, roles, folder-sharing control planes, task delegation, and custom badges) stay outside the core wire DTOs and belong to external servers and their own plugins.

This specification owns three minimal capabilities:

1. Direct external WebSocket AppServer connections negotiated solely by `protocolVersion == "1"` and declared `capabilities`.
2. A Desktop Extension Host API allowing plugins to register, update, and remove external AppServer projects that open through Desktop's native AppServer client.
3. Reusable `DotCraft.AppServer` host abstractions (`AppServerConnectionPrincipal`, `IAppServerConnectionAuthenticator`, `AppServerConnectionRunner`, and WebSocket connection hosting) so external .NET hosts can serve standard AppServer WebSocket connections without duplicating framing, handshake, dispatch, or serialization code.

## 2. External WebSocket AppServer Connections

### 2.1 Endpoint and Security Rules

Clients connecting directly to an external AppServer endpoint without a local Hub or SSH tunnel must enforce:

- Non-loopback endpoints must use `wss://`. Plain `ws://` is permitted only when the host is loopback (`127.0.0.1`, `localhost`, or `::1`).
- When an authentication token is supplied separately from the endpoint URL, the client attaches it as the `token` query parameter per [AppServer Protocol Section 15.4](appserver-protocol.md#154-authentication) and must strip or omit the token from display paths, persisted UI metadata, and logs.
- Handshake compatibility must check only `serverInfo.protocolVersion == "1"` (when present) and advertised `capabilities`. Clients must not reject a server because `serverInfo.version` differs from the client application version or because `serverInfo.name` is not the first-party local binary.

### 2.2 Multi-Connection Compatibility

External hosts serving multiple concurrent clients over WebSocket follow [AppServer Protocol Section 15.5](appserver-protocol.md#155-multi-connection-behavior). Any host-specific identity or authorization policy is enforced server-side from the authenticated connection principal rather than by extending core wire item schemas.

## 3. Plugin Registration of External Projects

A [Desktop Extension](../architecture/desktop-plugins.md) may register external AppServer projects with Desktop through `host.workspaces.registerExternalProject(registration)`:

### 3.1 Registration Contract

Each registration carries:

- `id` (`string`, required): stable identifier within the owning plugin.
- `name` (`string`, required): display name shown in the Desktop project list.
- `endpoint` (`string`, required): validated `wss://` (or loopback `ws://`) WebSocket URL.
- `token` (`string?`, optional): bearer token used on connect. It is never surfaced in rendered project summaries.
- `displayPath` (`string?`, optional): safe display label shown instead of the raw URL.
- `identityWorkspacePath` (`string?`, optional): stable workspace identity key for thread/panel association. Defaults to a deterministic plugin-scoped URI when omitted.

### 3.2 Lifecycle Rules

- Calling `registerExternalProject` with an already-registered `(pluginId, id)` updates the registration in place. If the endpoint or token changes while connected, Desktop reconnects using the updated target.
- `registerExternalProject` returns a dispose callback that unregisters the project and closes any live connection owned by that registration.
- Disabling, reloading, or unloading a plugin automatically disposes all external project registrations owned by that plugin without leaving persisted local workspace entries behind.
- Registered external projects appear in Desktop's native project list with remote source `"plugin"` and connect through the standard WebSocket AppServer client, preserving native conversation, diff, approval, and panel surfaces.
- Removing a plugin project from the sidebar disconnects it in the current window and hides its plugin-scoped project ID on this device. Registration updates do not restore it. Opening it through the plugin restores visibility. Disconnecting alone leaves it listed.

## 4. Reusable `DotCraft.AppServer` Host Seams

`DotCraft.AppServer` exposes reusable public host primitives so external .NET servers can project their own sessions over standard AppServer WebSocket connections while respecting [Runtime Module Boundaries](../architecture/runtime-module-boundaries.md).

### 4.1 Connection Principal and Authenticator

- `AppServerConnectionPrincipal` carries server-side authenticated connection metadata (`IsAuthenticated`, optional `SubjectId`, optional `DisplayName`, and an immutable string property bag) strictly inside the host process, and is never serialized onto core wire item payloads.
- `IAppServerConnectionAuthenticator` accepts an `HttpContext` (or connection metadata) during WebSocket upgrade and returns an `AppServerAuthenticationResult` that either authorizes the connection with an `AppServerConnectionPrincipal` or rejects it with an HTTP status code (such as `401` or `403`).
- A built-in bearer-token authenticator preserves constant-time query-token verification per [AppServer Protocol Section 15.4](appserver-protocol.md#154-authentication). An anonymous authenticator is available for loopback single-user use.
- `AppServerConnection.Principal` and `AppServerExtensionContext.Principal` expose the authenticated principal to server handlers and installed `IAppServerProtocolExtension` modules.

### 4.2 Connection Runner and WebSocket Endpoint

- `AppServerConnectionRunner` owns the transport read loop, notification forwarding, concurrent request dispatch, overload handling, and error translation for any `IAppServerTransport` and `AppServerConnection`.
- The reusable WebSocket host helper handles HTTP-to-WebSocket validation, runs `IAppServerConnectionAuthenticator`, accepts the WebSocket, resolves per-connection session dependencies through a host factory receiving `AppServerConnectionPrincipal`, binds `WebSocketTransport` and `AppServerConnection`, runs `AppServerConnectionRunner`, and guarantees cleanup on disconnect.
- External .NET hosts and plugins may additionally register optional `IAppServerProtocolExtension` handlers at runtime without hardcoding vendor extensions in DotCraft core.

### 4.3 Non-Breaking Local Defaults

Local `DotCraft.App` stdio, WebSocket, Hub, and SSH workflows continue to operate identically, reusing `AppServerConnectionRunner` and the bearer-token authenticator internally.

## 5. Verification Expectations

1. **Zero core wire regressions**: existing AppServer protocol contract tests and `tools/DotCraft.ProtocolGen -- check` pass with no schema drift.
2. **Reusable WebSocket host**: an external ASP.NET Core test server using the `DotCraft.AppServer` WebSocket host with a custom `IAppServerConnectionAuthenticator` rejects unauthorized upgrades with `401`, accepts authorized clients, propagates `AppServerConnectionPrincipal` to `AppServerConnection` and `IAppServerProtocolExtension`, and completes standard `initialize` / thread / turn RPCs.
3. **External URL validation and token redaction**: Desktop rejects non-loopback `ws://` external project endpoints, accepts `wss://` and loopback `ws://`, attaches optional tokens only to the live transport URL, and never exposes tokens in project summaries.
4. **Plugin external project lifecycle**: registering, updating, connecting, and disposing an external project through `host.workspaces.registerExternalProject` updates Desktop's project list, connects through the native WebSocket client regardless of `serverInfo.version`, and cleans up cleanly on plugin teardown.
