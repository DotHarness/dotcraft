using System.Diagnostics;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace DotCraft.Persistence;

/// <summary>
/// Manages the shared SQLite state database for a DotCraft workspace.
/// </summary>
public sealed class WorkspaceStateDatabase : IDisposable
{
    private const double DefaultCompactFreelistRatio = 0.25;
    private const int DefaultCompactMinFreelistPages = 32;
    private const int IncrementalVacuumBatchPages = 64;
    private const int IncrementalVacuumMaxDurationMs = 100;
    private const long MinIncrementalFreelistBytes = 16L * 1024 * 1024;
    private const int SqliteBusy = 5;
    private const int SqliteLocked = 6;

    private readonly string _connectionString;
    private readonly bool _readOnly;
    private readonly ILogger<WorkspaceStateDatabase> _logger;
    private readonly object _initLock = new();
    private bool _initialized;

    public WorkspaceStateDatabase(string botPath)
        : this(botPath, readOnly: false)
    {
    }

    /// <summary>
    /// Creates a workspace state database.
    /// </summary>
    /// <param name="botPath">Path to the workspace <c>.craft</c> directory.</param>
    /// <param name="readOnly">
    /// When true, opens the existing state database without creating directories,
    /// creating schema or issuing write-oriented pragmas.
    /// </param>
    public WorkspaceStateDatabase(string botPath, bool readOnly, ILogger<WorkspaceStateDatabase>? logger = null)
    {
        _readOnly = readOnly;
        _logger = logger ?? NullLogger<WorkspaceStateDatabase>.Instance;
        if (!readOnly)
            Directory.CreateDirectory(botPath);

        DbPath = Path.GetFullPath(Path.Combine(botPath, "state.db"));
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = DbPath,
            Mode = readOnly ? SqliteOpenMode.ReadOnly : SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private
        }.ToString();

        if (!readOnly)
            EnsureInitialized();
    }

    public string DbPath { get; }

    public string WorkspacePath => Path.GetDirectoryName(Path.GetDirectoryName(DbPath)!)!;

    public SqliteConnection OpenConnection()
    {
        if (!_readOnly)
            EnsureInitialized();

        // SQLite creates long-lived pruning timers when the factory or pool is first used.
        using var flow = ExecutionContext.SuppressFlow();
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var pragma = connection.CreateCommand();
        pragma.CommandText = _readOnly
            ? """
              PRAGMA query_only=ON;
              PRAGMA foreign_keys=ON;
              """
            : """
              PRAGMA journal_mode=WAL;
              PRAGMA synchronous=NORMAL;
              PRAGMA foreign_keys=ON;
              PRAGMA secure_delete=ON;
              """;
        pragma.ExecuteNonQuery();
        return connection;
    }

    /// <summary>
    /// Releases pooled connections associated with this workspace database.
    /// </summary>
    public void Dispose()
    {
        using var flow = ExecutionContext.SuppressFlow();
        using var connection = new SqliteConnection(_connectionString);
        SqliteConnection.ClearPool(connection);
    }

    /// <summary>
    /// Truncates the SQLite write-ahead log for this workspace state database.
    /// </summary>
    public void CheckpointWalTruncate()
    {
        EnsureWritable();
        using var connection = OpenConnection();
        CheckpointWalTruncate(connection);
    }

    /// <summary>
    /// Reclaims free SQLite pages when the database has enough reusable space to justify compaction.
    /// </summary>
    /// <returns><c>true</c> when VACUUM was executed; otherwise <c>false</c>.</returns>
    public bool CompactIfWorthwhile(
        bool force = false,
        double minFreelistRatio = DefaultCompactFreelistRatio,
        int minFreelistPages = DefaultCompactMinFreelistPages)
    {
        EnsureWritable();
        using var connection = OpenConnection();
        var pageCount = ReadPragmaLong(connection, "page_count");
        var freelistCount = ReadPragmaLong(connection, "freelist_count");
        var ratio = pageCount <= 0 ? 0 : (double)freelistCount / pageCount;
        var shouldCompact = force
            || (freelistCount >= minFreelistPages && ratio >= minFreelistRatio);

        if (!shouldCompact)
        {
            CheckpointWalTruncate(connection);
            return false;
        }

        using (var vacuum = connection.CreateCommand())
        {
            vacuum.CommandText = ReadPragmaLong(connection, "auto_vacuum") == 2
                ? "VACUUM"
                : "PRAGMA auto_vacuum=INCREMENTAL; VACUUM";
            vacuum.ExecuteNonQuery();
        }

        CheckpointWalTruncate(connection);
        return true;
    }

    public int ReclaimFreePagesIncremental(bool force = false, int maxPagesPerPass = 1024)
    {
        EnsureWritable();

        using var connection = OpenConnection();
        if (ReadPragmaLong(connection, "auto_vacuum") != 2)
            return 0;

        var pageSize = ReadPragmaLong(connection, "page_size");
        var pageCount = ReadPragmaLong(connection, "page_count");
        var freelistBefore = ReadPragmaLong(connection, "freelist_count");
        if (freelistBefore <= 0 || pageCount <= 0)
            return 0;

        if (!force
            && (freelistBefore * pageSize < MinIncrementalFreelistBytes
                || (double)freelistBefore / pageCount < DefaultCompactFreelistRatio))
        {
            return 0;
        }

        var started = Stopwatch.GetTimestamp();
        var remainingBudget = (int)Math.Min(maxPagesPerPass, freelistBefore);
        var currentFreelist = freelistBefore;

        while (remainingBudget > 0 && currentFreelist > 0)
        {
            var step = (int)Math.Min(IncrementalVacuumBatchPages, Math.Min(remainingBudget, currentFreelist));
            try
            {
                using var command = connection.CreateCommand();
                command.CommandText = $"PRAGMA incremental_vacuum({step})";
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                }
            }
            catch (SqliteException ex) when (ex.SqliteErrorCode is SqliteBusy or SqliteLocked)
            {
                break;
            }

            remainingBudget -= step;
            var afterStep = ReadPragmaLong(connection, "freelist_count");
            if (afterStep >= currentFreelist)
                break;
            currentFreelist = afterStep;

            if (Stopwatch.GetElapsedTime(started).TotalMilliseconds >= IncrementalVacuumMaxDurationMs)
                break;
        }

        var reclaimed = (int)(freelistBefore - currentFreelist);
        if (reclaimed > 0)
        {
            try
            {
                using var checkpoint = connection.CreateCommand();
                checkpoint.CommandText = "PRAGMA wal_checkpoint(PASSIVE)";
                using var reader = checkpoint.ExecuteReader();
                while (reader.Read())
                {
                }
            }
            catch (SqliteException ex) when (ex.SqliteErrorCode is SqliteBusy or SqliteLocked)
            {
            }
        }

        return reclaimed;
    }

    private void EnsureWritable()
    {
        if (_readOnly)
            throw new InvalidOperationException("This state runtime is read-only.");
    }

    private void EnsureInitialized()
    {
        if (_readOnly || _initialized)
            return;

        lock (_initLock)
        {
            if (_initialized)
                return;

            using var flow = ExecutionContext.SuppressFlow();
            using var connection = new SqliteConnection(_connectionString);
            InitializeStage(_logger, "workspace-state-open", connection.Open);
            WorkspaceStateSchema.EnsureInitialized(connection, _logger);
            _initialized = true;
        }
    }

    internal static void InitializeStage(ILogger logger, string stage, Action initialize)
    {
        var started = Stopwatch.GetTimestamp();
        try
        {
            initialize();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Startup stage {Stage} failed after {ElapsedMs}ms",
                stage, Stopwatch.GetElapsedTime(started).TotalMilliseconds);
            throw;
        }
        logger.LogInformation("Startup stage {Stage} completed in {ElapsedMs}ms",
            stage, Stopwatch.GetElapsedTime(started).TotalMilliseconds);
    }

    private static long ReadPragmaLong(SqliteConnection connection, string pragmaName)
    {
        using var command = connection.CreateCommand();
        command.CommandText = $"PRAGMA {pragmaName}";
        var value = command.ExecuteScalar();
        return value == null || value == DBNull.Value ? 0 : Convert.ToInt64(value);
    }

    private static void CheckpointWalTruncate(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA wal_checkpoint(TRUNCATE)";
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            // Drain the pragma result set.
        }
    }
}
