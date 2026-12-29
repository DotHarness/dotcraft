# DotCraft.Observatory

The query service and UI of the [Team Observatory](../../docs/self-hosting/observatory.md). The
design contract is [specs/features/team-observatory.md](../../specs/features/team-observatory.md).

| Path | What it is |
| --- | --- |
| `Endpoints/` | The read-only HTTP API; the only reader of ClickHouse |
| `Queries/` | One class per view, each a parameterized ClickHouse query |
| `ClickHouse/` | ClickHouse HTTP client |
| `web/` | React + Vite UI; imports the Desktop renderer's components and styles from `desktop/` |
| `../../docker/observatory/` | Compose stack, Collector configuration, Dockerfile |
| `../../tools/ObservatorySeed/Seed.cs` | Sends sample DotCraft telemetry |
| `../../tests/DotCraft.Observatory.Tests/` | Tests |

## Develop

From the repository root:

```bash
# ClickHouse and the Collector
docker compose -f docker/observatory/docker-compose.yml up -d clickhouse collector

# Sample data: 4 people, 14 days, about 12 Turns a day each
dotnet run tools/ObservatorySeed/Seed.cs -- http://localhost:4318 14 12

# Query service. ClickHouse's HTTP port is not published by the stack:
# use the container's address, or publish 8123 in a local override.
ClickHouse__Endpoint=http://<clickhouse-address>:8123 ASPNETCORE_URLS=http://127.0.0.1:5180 \
  dotnet run --project src/DotCraft.Observatory

# UI with hot reload; /api is proxied to the query service above
cd src/DotCraft.Observatory/web && npm install && npm run dev

# Tests
dotnet test tests/DotCraft.Observatory.Tests/DotCraft.Observatory.Tests.csproj
```

`npm run build` writes the UI into `wwwroot/`, which the query service serves.
