using DotCraft.Configuration;

namespace DotCraft.Dreams;

public sealed partial class DreamsService
{
    private const string StoreChangedMessage = "The memory store changed after the run started. Run Dreams again.";

    private readonly object _runsSync = new();

    public DreamsRunState? LoadLatestState() => _states.Load();

    public DreamsRunState? LoadRun(string runId) => _states.Load(runId);

    public IReadOnlyList<DreamsRunState> ListRuns(bool includeArchived = false) => _states.List(includeArchived);

    /// <summary>A run with each file that differs between its baseline and candidate, or null when the run is unknown.</summary>
    public DreamsRunDetail? GetRunDetail(string runId)
    {
        var state = _states.Load(runId);
        return state == null
            ? null
            : new DreamsRunDetail(
                state,
                DreamsStoreFiles.FileChanges(
                    DreamsStoreFiles.Read(_artifacts.BaselineDirectory(state.Id)),
                    DreamsStoreFiles.Read(_artifacts.CandidateDirectory(state.Id))));
    }

    public DreamsRunState? ArchiveRun(string runId)
    {
        ThrowIfDisposed();
        lock (_runsSync)
        {
            var state = _states.Load(runId);
            if (state == null)
                return null;
            if (state.IsRunning)
                throw new InvalidOperationException("A running Dream run cannot be archived.");

            state.Archived = true;
            _states.SaveRun(state);
            return state;
        }
    }

    /// <summary>Cancels a running run, best-effort.</summary>
    public async Task<DreamsRunState?> CancelRunAsync(string runId, CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        var state = _states.Load(runId);
        if (state == null)
            return null;

        if (state.IsRunning && string.Equals(_activeRunId, state.Id, StringComparison.Ordinal) && _activeRunCts is { } cts)
        {
            try
            {
                await cts.CancelAsync().ConfigureAwait(false);
            }
            catch (ObjectDisposedException)
            {
            }
        }

        return _states.Load(runId) ?? state;
    }

    /// <summary>Permanently deletes a run's record and artifacts; never touches a store.</summary>
    /// <exception cref="InvalidOperationException">The run is running.</exception>
    public DreamsRunState? DeleteRun(string runId)
    {
        ThrowIfDisposed();
        lock (_runsSync)
        {
            var state = _states.Load(runId);
            if (state == null)
                return null;
            if (state.IsRunning && IsRunning)
                throw new InvalidOperationException("A running Dream run cannot be deleted.");

            _states.DeleteRun(state.Id);
            return state;
        }
    }

    /// <summary>Permanently deletes every run, archived ones included; never touches a store.</summary>
    /// <exception cref="InvalidOperationException">A run is running, so nothing was deleted.</exception>
    public async Task<IReadOnlyList<DreamsRunState>> DeleteAllRunsAsync(CancellationToken cancellationToken = default)
    {
        ThrowIfDisposed();
        if (!await _runGate.WaitAsync(0, cancellationToken).ConfigureAwait(false))
            throw new InvalidOperationException("Dream runs cannot be deleted while a run is active.");

        try
        {
            lock (_runsSync)
            {
                var states = _states.List(includeArchived: true);
                _states.DeleteAllRuns();
                return states;
            }
        }
        finally
        {
            _runGate.Release();
        }
    }

    private void NotifyStoreChanged() =>
        _appConfigMonitor?.NotifyChanged("dreams", [ConfigChangeRegions.Memory]);
}
