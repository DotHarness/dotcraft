using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Configuration;
using Microsoft.Extensions.Logging;

namespace DotCraft.Harness;

public sealed class RemoteModelRuntimeConnection : IProviderConnectionLifecycle, IAsyncDisposable
{
    private static readonly TimeSpan StartupWait = TimeSpan.FromSeconds(3);
    private static readonly Dictionary<string, AppConfig.ModelProviderConfig> NoProviders = [];
    private readonly AppConfig _config;
    private readonly RemoteProviderTransport _transport;
    private readonly IAppConfigMonitor _monitor;
    private readonly ILogger<RemoteModelRuntimeConnection> _logger;
    private readonly CancellationTokenSource _stop = new();
    private readonly SemaphoreSlim _gate = new(1, 1);
    private Task? _refreshLoop;
    private string? _appliedCatalog;
    private volatile Applied? _applied;
    private int _disposed;

    public RemoteModelRuntimeConnection(
        AppConfig config,
        RemoteProviderTransport transport,
        IAppConfigMonitor monitor,
        ILogger<RemoteModelRuntimeConnection> logger)
    {
        _config = config;
        _transport = transport;
        _monitor = monitor;
        _logger = logger;
        transport.RefreshCredential = ReadChangedCredential;
    }

    public ProviderConnectionStatus? Status { get; private set; }

    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        if (_refreshLoop is not null)
            return;
        var connecting = ApplyAsync(_stop.Token);
        _refreshLoop = RefreshLoopAsync(connecting);
        // A service that does not answer must not hold up a runtime whose other providers work.
        await Task.WhenAny(connecting, Task.Delay(StartupWait, cancellationToken)).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        if (connecting.IsCompleted)
            await connecting.ConfigureAwait(false);
    }

    public async Task ApplyAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var previous = _applied;
            var next = Describe(_config.ModelService);
            if (next == previous && (next is null || Status == ProviderConnectionStatus.Connected))
                return;

            var sameService = next is not null && previous is not null && next.Connection.Endpoint == previous.Connection.Endpoint
                && next.Connection.Id == previous.Connection.Id;
            _transport.Connect(next?.Connection);
            _applied = next;
            if (!sameService && previous is not null)
            {
                _config.SetRemoteProviders(NoProviders);
                _appliedCatalog = null;
                Status = null;
            }

            var changed = !sameService || next!.DisplayName != previous!.DisplayName;
            if (next is null)
                NotifyProviders();
            else
                await RefreshCoreAsync(changed, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task RefreshAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_applied is not null)
                await RefreshCoreAsync(changed: false, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task RefreshCoreAsync(bool changed, CancellationToken cancellationToken)
    {
        var previousStatus = Status;
        var fetched = await RemoteModelConfiguration.FetchAsync(_transport, cancellationToken).ConfigureAwait(false);
        if (fetched.Catalog is { } catalog)
        {
            var snapshot = JsonSerializer.Serialize(catalog);
            if (snapshot != _appliedCatalog)
            {
                RemoteModelConfiguration.Apply(_config, catalog);
                _appliedCatalog = snapshot;
                changed = true;
            }
        }
        else
        {
            _logger.LogWarning("Model service catalog is unavailable: {Message}", fetched.Error);
        }
        Status = fetched.Status;

        if (changed)
            NotifyProviders();
        else if (Status != previousStatus)
            _monitor.NotifyChanged(ConfigChangeSources.ModelServiceStatus, [ConfigChangeRegions.ProviderRegistry]);
    }

    private void NotifyProviders() =>
        _monitor.NotifyChanged(ConfigChangeSources.ModelService, [ConfigChangeRegions.ProviderRegistry]);

    private ModelServiceConnection? ReadChangedCredential()
    {
        if (_config is not { ModelService: { IsHostSupplied: false } current, GlobalConfigPath: { Length: > 0 } path }
            || ModelServiceConfiguration.ReadStored(path) is not { } stored
            || string.IsNullOrWhiteSpace(stored.Token)
            || stored.Token == current.Token
            || stored.Endpoint != current.Endpoint
            || stored.Id != current.Id
            || Describe(stored) is not { } applied)
            return null;
        _config.ModelService = stored;
        _applied = applied;
        return applied.Connection;
    }

    private static Applied? Describe(AppConfig.ModelServiceConfig? service) =>
        service is not null && Uri.TryCreate(service.Endpoint?.Trim(), UriKind.Absolute, out var endpoint)
            && !string.IsNullOrWhiteSpace(service.Token)
            ? new Applied(
                new ModelServiceConnection(endpoint, service.Token.Trim(),
                    string.IsNullOrWhiteSpace(service.Id) ? null : service.Id.Trim()),
                service.DisplayName)
            : null;

    private async Task RefreshLoopAsync(Task connecting)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        try
        {
            await connecting.ConfigureAwait(false);
            while (await timer.WaitForNextTickAsync(_stop.Token).ConfigureAwait(false))
                await RefreshAsync(_stop.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (_stop.IsCancellationRequested) { }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
            return;
        await _stop.CancelAsync().ConfigureAwait(false);
        if (_refreshLoop is not null)
            await _refreshLoop.ConfigureAwait(false);
        _stop.Dispose();
    }

    private sealed record Applied(ModelServiceConnection Connection, string? DisplayName);
}
