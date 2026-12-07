# Public extension surfaces

Choose an extension surface by where the code runs and who owns its lifecycle.

| Surface | Contract source | Official documentation |
| --- | --- | --- |
| Channel adapter | AppServer channel-adapter protocol | `https://www.dotcraft.net/extend/sdks/channels` |
| Channel module | Plugin contribution and static module descriptor | `https://www.dotcraft.net/extend/channel-modules` |
| Desktop extension | Installed `@dotcraft/plugin` declarations | `https://www.dotcraft.net/extend/desktop-extensions` and `https://www.dotcraft.net/extend/desktop-extension-api` |
| Managed .NET extension | Installed `DotCraft.Core` declarations | `https://www.dotcraft.net/extend/dotnet-extensions` and `https://www.dotcraft.net/extend/dotnet-extension-api` |
| Runtime Dynamic Tools | Installed SDK declarations | `https://www.dotcraft.net/extend/sdks/tools` |
| MCP App | MCP tool and resource contracts | `https://www.dotcraft.net/extend/mcp-apps` |
| Marketplace listing | Marketplace document format | `https://www.dotcraft.net/extend/plugin-market` |

To observe runtime activity from a managed plugin, listen to the `DotCraft` activity source and meter with the standard .NET listeners; there is no trace contribution point. See the Observe runtime activity section of `https://www.dotcraft.net/extend/dotnet-extension-api`.

Plugin scaffolding is a separate workflow. When editing an existing extension, use only its published package declarations and the official documentation above.

Package an independent AppServer channel adapter with a static descriptor and a Node.js launcher. `@dotcraft/channel` is not published to npm. Runtime Dynamic Tools execute in a connected client process. Desktop and managed plugins execute inside DotCraft. MCP Apps render UI resources returned by an MCP server. Do not substitute one surface's manifest or callback model for another.
