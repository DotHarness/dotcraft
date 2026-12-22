using System.Diagnostics;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace DotCraft.AppServer;

internal sealed class PluginInstallationPeers : IAsyncDisposable
{
    private const string Ready = "ready";
    private const string Release = "release";
    private const string Released = "released";
    private const string Rejected = "rejected";
    private const int ConnectProbeMilliseconds = 250;
    private static readonly TimeSpan RegistrationWait = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan ReleaseWait = TimeSpan.FromSeconds(5);

    private readonly string _directory;
    private readonly Guid _id;
    private readonly FileStream _registration;
    private readonly Func<string, string, CancellationToken, Task<IAsyncDisposable?>> _prepare;
    private readonly ILogger _logger;
    private readonly CancellationTokenSource _stopping = new();
    private readonly Task _listening;
    private int _disposed;

    private PluginInstallationPeers(
        string directory,
        Guid id,
        FileStream registration,
        NamedPipeServerStream listener,
        Func<string, string, CancellationToken, Task<IAsyncDisposable?>> prepare,
        ILogger logger)
    {
        _directory = directory;
        _id = id;
        _registration = registration;
        _prepare = prepare;
        _logger = logger;
        _listening = ListenAsync(listener);
    }

    public static async Task<PluginInstallationPeers> StartAsync(
        string userDataPath,
        Func<string, string, CancellationToken, Task<IAsyncDisposable?>> prepare,
        ILogger logger,
        CancellationToken cancellationToken)
    {
        var directory = Path.Combine(Path.GetFullPath(userDataPath), "tmp", "plugin-removal");
        Directory.CreateDirectory(directory);

        var waitStarted = Stopwatch.GetTimestamp();
        FileStream gate;
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                gate = OpenRegistrationAndChangeGate(directory);
                break;
            }
            catch (IOException) when (Stopwatch.GetElapsedTime(waitStarted) < RegistrationWait)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(50), cancellationToken).ConfigureAwait(false);
            }
        }

        using (gate)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var id = Guid.NewGuid();
            var listener = CreateListener(id);
            try
            {
                var registration = new FileStream(
                    Path.Combine(directory, $"{id:N}.peer"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
                return new PluginInstallationPeers(directory, id, registration, listener, prepare, logger);
            }
            catch
            {
                listener.Dispose();
                throw;
            }
        }
    }

    public async Task<IAsyncDisposable> QuiesceAsync(
        string pluginId,
        string pluginRoot,
        CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
        cancellationToken.ThrowIfCancellationRequested();
        FileStream gate;
        try
        {
            gate = OpenRegistrationAndChangeGate(_directory);
        }
        catch (IOException exception)
        {
            throw new IOException("The shared plugin change lock is unavailable.", exception);
        }

        var lease = new ChangeLease(gate, _logger);
        try
        {
            foreach (var path in Directory.EnumerateFiles(_directory, "*.peer"))
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (Guid.TryParseExact(Path.GetFileNameWithoutExtension(path), "N", out var id) && id != _id
                    && IsLiveRegistration(path))
                {
                    lease.Peers.Add(new PeerConnection(id, () => IsLiveRegistration(path)));
                }
            }

            using var prepareLifetime = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            var request = JsonSerializer.Serialize(new PrepareRequest(pluginId, Path.GetFullPath(pluginRoot)));
            await Task.WhenAll(lease.Peers.Select(PrepareAsync)).ConfigureAwait(false);
            cancellationToken.ThrowIfCancellationRequested();
            return lease;

            async Task PrepareAsync(PeerConnection peer)
            {
                try
                {
                    await peer.PrepareAsync(request, prepareLifetime.Token).ConfigureAwait(false);
                }
                catch
                {
                    await prepareLifetime.CancelAsync().ConfigureAwait(false);
                    throw;
                }
            }
        }
        catch
        {
            await lease.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
            return;

        try
        {
            await _stopping.CancelAsync().ConfigureAwait(false);
            await _listening.ConfigureAwait(false);
        }
        finally
        {
            _registration.Dispose();
            DeleteRegistration(_registration.Name);
            _stopping.Dispose();
        }
    }

    private async Task ListenAsync(NamedPipeServerStream first)
    {
        var active = new List<Task>();
        NamedPipeServerStream? listener = first;
        try
        {
            while (true)
            {
                await listener.WaitForConnectionAsync(_stopping.Token).ConfigureAwait(false);
                active.RemoveAll(task => task.IsCompleted);
                active.Add(ServeAsync(listener, _stopping.Token));
                listener = null;
                listener = CreateListener(_id);
            }
        }
        catch (OperationCanceledException) when (_stopping.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            _logger.LogError(exception, "The shared plugin change peer listener stopped.");
            await _stopping.CancelAsync().ConfigureAwait(false);
        }
        finally
        {
            listener?.Dispose();
            await Task.WhenAll(active).ConfigureAwait(false);
        }
    }

    private async Task ServeAsync(NamedPipeServerStream pipe, CancellationToken cancellationToken)
    {
        using (pipe)
        using (var reader = new StreamReader(pipe, Encoding.UTF8, leaveOpen: true))
        using (var preparation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
        {
            try
            {
                var line = await reader.ReadLineAsync(cancellationToken).ConfigureAwait(false);
                if (line is null)
                    return;

                var request = JsonSerializer.Deserialize<PrepareRequest>(line);
                if (request is null || string.IsNullOrWhiteSpace(request.PluginId) || !Path.IsPathFullyQualified(request.PluginRoot))
                    throw new IOException("Invalid shared plugin change request.");

                var release = ReadReleaseAsync(reader, preparation);
                IAsyncDisposable? prepared = null;
                try
                {
                    prepared = await _prepare(request.PluginId, request.PluginRoot, preparation.Token).ConfigureAwait(false);
                    preparation.Token.ThrowIfCancellationRequested();
                    await WriteLineAsync(pipe, Ready, cancellationToken).ConfigureAwait(false);
                    if (!await release.ConfigureAwait(false))
                        return;
                }
                finally
                {
                    try
                    {
                        await preparation.CancelAsync().ConfigureAwait(false);
                        await release.ConfigureAwait(false);
                    }
                    finally
                    {
                        if (prepared is not null)
                            await prepared.DisposeAsync().ConfigureAwait(false);
                    }
                }

                await WriteLineAsync(pipe, Released, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (preparation.IsCancellationRequested)
            {
            }
            catch (Exception exception)
            {
                _logger.LogWarning(exception, "A shared plugin change peer request failed.");
                try
                {
                    await WriteLineAsync(pipe, Rejected, cancellationToken).ConfigureAwait(false);
                }
                catch (Exception writeError) when (writeError is IOException or OperationCanceledException or InvalidOperationException)
                {
                }
            }
        }
    }

    private static async Task<bool> ReadReleaseAsync(StreamReader reader, CancellationTokenSource preparation)
    {
        try
        {
            return await reader.ReadLineAsync(preparation.Token).ConfigureAwait(false) == Release;
        }
        catch (IOException)
        {
            return false;
        }
        catch (OperationCanceledException) when (preparation.IsCancellationRequested)
        {
            return false;
        }
        finally
        {
            await preparation.CancelAsync().ConfigureAwait(false);
        }
    }

    private bool IsLiveRegistration(string path)
    {
        try
        {
            using var probe = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        }
        catch (FileNotFoundException)
        {
            return false;
        }
        catch (IOException)
        {
            return true;
        }

        DeleteRegistration(path);
        return false;
    }

    private void DeleteRegistration(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            _logger.LogDebug(exception, "Could not clean up a shared plugin change peer registration.");
        }
    }

    private static FileStream OpenRegistrationAndChangeGate(string directory) =>
        new(Path.Combine(directory, "gate"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);

    internal static string PipeName(Guid id) => OperatingSystem.IsWindows()
        ? $"dotcraft-plugin-removal-{id:N}"
        : $"/tmp/dotcraft-plugin-removal-{id:N}";

    private static NamedPipeServerStream CreateListener(Guid id) => new(
        PipeName(id), PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances, PipeTransmissionMode.Byte,
        PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);

    private static ValueTask WriteLineAsync(PipeStream pipe, string line, CancellationToken cancellationToken) =>
        pipe.WriteAsync(Encoding.UTF8.GetBytes(line + "\n").AsMemory(), cancellationToken);

    private sealed record PrepareRequest(string PluginId, string PluginRoot);

    private sealed class PeerConnection(Guid id, Func<bool> isLiveRegistration) : IDisposable
    {
        private readonly NamedPipeClientStream _pipe = new(
            ".", PipeName(id), PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);

        private StreamReader? _reader;
        private bool _ready;

        public async Task PrepareAsync(string request, CancellationToken cancellationToken)
        {
            try
            {
                while (true)
                {
                    try
                    {
                        await _pipe.ConnectAsync(ConnectProbeMilliseconds, cancellationToken).ConfigureAwait(false);
                        break;
                    }
                    catch (TimeoutException)
                    {
                        if (!isLiveRegistration())
                            return;
                    }
                }

                _reader = new StreamReader(_pipe, Encoding.UTF8, leaveOpen: true);
                await WriteLineAsync(_pipe, request, cancellationToken).ConfigureAwait(false);
                if (await _reader.ReadLineAsync(cancellationToken).ConfigureAwait(false) != Ready)
                    throw new IOException("The workspace did not confirm releasing the plugin.");

                _ready = true;
            }
            catch (IOException) when (!isLiveRegistration())
            {
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                throw new IOException($"Shared plugin change peer '{id:N}' could not stop the plugin.", exception);
            }
        }

        public async Task ReleaseAsync(ILogger logger, CancellationToken cancellationToken)
        {
            try
            {
                if (!_ready)
                    return;

                await WriteLineAsync(_pipe, Release, cancellationToken).ConfigureAwait(false);
                if (await _reader!.ReadLineAsync(cancellationToken).ConfigureAwait(false) != Released)
                    throw new IOException("The workspace did not confirm reconciling the plugin.");
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Shared plugin change peer {PeerId} did not confirm reconciliation.", id);
            }
            finally
            {
                Dispose();
            }
        }

        public void Dispose()
        {
            _pipe.Dispose();
            _reader?.Dispose();
        }
    }

    private sealed class ChangeLease(FileStream gate, ILogger logger) : IAsyncDisposable
    {
        private int _disposed;

        public List<PeerConnection> Peers { get; } = [];

        public async ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0)
                return;

            try
            {
                using var timeout = new CancellationTokenSource(ReleaseWait);
                await Task.WhenAll(Peers.Select(peer => peer.ReleaseAsync(logger, timeout.Token))).ConfigureAwait(false);
            }
            finally
            {
                gate.Dispose();
            }
        }
    }
}
