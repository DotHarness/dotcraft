using DotCraft.Plugins;

namespace DotCraft.Hooks;

public sealed partial class HookRunner
{
    private readonly object _pluginHookGate = new();
    private readonly Dictionary<string, PluginHookActivity> _pluginHookActivity = new(PluginInstallationPath.Comparer);

    public async Task<IAsyncDisposable> SuspendPluginHooksAsync(string pluginRoot, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        var root = PluginInstallationPath.Normalize(pluginRoot);
        Task drain;
        lock (_pluginHookGate)
        {
            var activity = GetPluginHookActivity(root);
            if (activity.Suspended)
                throw new InvalidOperationException("The plugin's hooks are already suspended.");

            activity.Suspended = true;
            if (activity.Running != 0)
                activity.Drain = new(TaskCreationOptions.RunContinuationsAsynchronously);
            drain = activity.Drain?.Task ?? Task.CompletedTask;
        }

        try
        {
            await drain.WaitAsync(ct).ConfigureAwait(false);
            ct.ThrowIfCancellationRequested();
            return new PluginHookSuspension(this, root);
        }
        catch (OperationCanceledException)
        {
            ResumePluginHooks(root);
            throw;
        }
    }

    private bool TryBeginHook(HookEntry hook, out IDisposable? invocation)
    {
        invocation = null;
        if (hook.PluginRoot is not { } root)
            return true;

        lock (_pluginHookGate)
        {
            if ((_pluginHookActivity.TryGetValue(root, out var activity) && activity.Suspended) || !Directory.Exists(root))
                return false;

            activity ??= GetPluginHookActivity(root);
            activity.Running++;
            invocation = new RunningPluginHook(this, root);
            return true;
        }
    }

    private PluginHookActivity GetPluginHookActivity(string root)
    {
        if (!_pluginHookActivity.TryGetValue(root, out var activity))
            _pluginHookActivity.Add(root, activity = new PluginHookActivity());
        return activity;
    }

    private void CompletePluginHook(string root)
    {
        lock (_pluginHookGate)
        {
            var activity = _pluginHookActivity[root];
            if (--activity.Running != 0)
                return;

            activity.Drain?.SetResult();
            if (!activity.Suspended)
                _pluginHookActivity.Remove(root);
        }
    }

    private void ResumePluginHooks(string root)
    {
        lock (_pluginHookGate)
        {
            var activity = _pluginHookActivity[root];
            activity.Suspended = false;
            activity.Drain = null;
            if (activity.Running == 0)
                _pluginHookActivity.Remove(root);
        }
    }

    private sealed class PluginHookActivity
    {
        public int Running;
        public bool Suspended;
        public TaskCompletionSource? Drain;
    }

    private sealed class RunningPluginHook(HookRunner runner, string root) : IDisposable
    {
        public void Dispose() => runner.CompletePluginHook(root);
    }

    private sealed class PluginHookSuspension(HookRunner runner, string root) : IAsyncDisposable
    {
        private HookRunner? _runner = runner;

        public ValueTask DisposeAsync()
        {
            Interlocked.Exchange(ref _runner, null)?.ResumePluginHooks(root);
            return ValueTask.CompletedTask;
        }
    }
}
