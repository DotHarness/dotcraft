using DotCraft.Persistence;
using DotCraft.Tracing;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DotCraft.Tests.Persistence;

public sealed class WorkspaceStateInitializationTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "WorkspaceStateInit_" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void WritableInitialization_ReportsEachStageOnce_AndReadOnlyOpensDoNotInitialize()
    {
        var logger = new StartupLogger();
        using var database = new WorkspaceStateDatabase(_root, readOnly: false, logger);
        using (database.OpenConnection()) { }
        using (database.OpenConnection()) { }

        Assert.Equal(
            ["workspace-state-open", "workspace-state-schema", "workspace-state-columns", "workspace-state-indexes"],
            logger.Entries.Select(entry => entry.Stage));
        Assert.All(logger.Entries, entry => Assert.Equal(LogLevel.Information, entry.Level));

        logger.Entries.Clear();
        using var readOnly = new WorkspaceStateDatabase(_root, readOnly: true, logger);
        using (readOnly.OpenConnection()) { }
        Assert.Empty(logger.Entries);
    }

    [Fact]
    public void FailedIndexInitialization_ReportsTheFailedStageAndPreservesTheException()
    {
        using (var database = new WorkspaceStateDatabase(_root))
        using (var connection = database.OpenConnection())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = """
                DROP INDEX idx_thread_items_summary;
                CREATE VIEW idx_thread_items_summary AS SELECT 1;
                """;
            command.ExecuteNonQuery();
        }

        var logger = new StartupLogger();
        var error = Assert.Throws<SqliteException>(() => new WorkspaceStateDatabase(_root, readOnly: false, logger));

        var failed = Assert.Single(logger.Entries, entry => entry.Level == LogLevel.Error);
        Assert.Equal("workspace-state-indexes", failed.Stage);
        Assert.Same(error, failed.Exception);
    }

    [Fact]
    public void NewDatabase_EnablesIncrementalAutoVacuum_AndReclaimsFreedPages()
    {
        using var database = new WorkspaceStateDatabase(_root);
        using (var connection = database.OpenConnection())
        using (var cmd = connection.CreateCommand())
        {
            cmd.CommandText = "PRAGMA auto_vacuum";
            Assert.Equal(2L, Convert.ToInt64(cmd.ExecuteScalar()));

            cmd.CommandText = """
                CREATE TABLE temp_reclaim_fixture (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
                WITH RECURSIVE cnt(x) AS (
                    SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 400
                )
                INSERT INTO temp_reclaim_fixture(payload)
                SELECT hex(randomblob(2048)) FROM cnt;
                DELETE FROM temp_reclaim_fixture;
                DROP TABLE temp_reclaim_fixture;
                """;
            cmd.ExecuteNonQuery();
        }

        var reclaimed = database.ReclaimFreePagesIncremental(force: true, maxPagesPerPass: 512);
        Assert.True(reclaimed > 0, $"Expected incremental vacuum to reclaim pages, got {reclaimed}.");
    }

    [Fact]
    public void TraceStore_PruneExpiredEvents_DeletesExpiredRowsAndPreservesRecentAndSessionSummary()
    {
        using var database = new WorkspaceStateDatabase(_root);
        var store = new TraceStore(database, maxEventsPerSession: 100, synchronousPersist: true);
        var now = new DateTimeOffset(2026, 12, 23, 12, 0, 0, TimeSpan.Zero);

        store.Record(new TraceEvent
        {
            Id = "evt_old",
            SessionKey = "session_prune",
            Timestamp = now.AddDays(-20),
            Type = TraceEventType.Request
        });
        store.Record(new TraceEvent
        {
            Id = "evt_new",
            SessionKey = "session_prune",
            Timestamp = now.AddDays(-2),
            Type = TraceEventType.Response
        });

        var pruned = store.PruneExpiredEvents(maxAge: TimeSpan.FromDays(14), maxBatchRows: 100, now: now);

        Assert.Equal(1, pruned);
        store.RefreshFromDisk();
        var events = store.GetEvents("session_prune");
        var remaining = Assert.Single(events);
        Assert.Equal("evt_new", remaining.Id);
        var summary = store.GetSession("session_prune");
        Assert.NotNull(summary);
        Assert.Equal(1, summary.RequestCount);
        Assert.Equal(1, summary.ResponseCount);
    }

    public void Dispose()
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(_root, "state.db"),
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private
        }.ToString());
        SqliteConnection.ClearPool(connection);
        Directory.Delete(_root, recursive: true);
    }

    private sealed class StartupLogger : ILogger<WorkspaceStateDatabase>
    {
        public List<StageLog> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            var fields = ((IEnumerable<KeyValuePair<string, object?>>)state!).ToDictionary(entry => entry.Key, entry => entry.Value);
            Entries.Add(new StageLog(logLevel, (string)fields["Stage"]!, (double)fields["ElapsedMs"]!, exception));
        }
    }

    private sealed record StageLog(LogLevel Level, string Stage, double ElapsedMs, Exception? Exception);
}
