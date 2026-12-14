using System.Collections.Concurrent;
using System.IO.Pipelines;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

internal sealed class InMemoryMcpServers : IAsyncDisposable
{
    private readonly ConcurrentBag<(Stream Input, Stream Output, Task Serving)> _connections = [];

    public Task<McpClient> ConnectAsync(string name, McpServerHandlers handlers, CancellationToken ct)
    {
        var requests = new Pipe();
        var responses = new Pipe();
        var input = requests.Writer.AsStream();
        var output = responses.Reader.AsStream();
        _connections.Add((input, output, ServeAsync()));
        return McpClient.CreateAsync(new StreamClientTransport(input, output, loggerFactory: null),
            cancellationToken: ct);

        async Task ServeAsync()
        {
            await using var transport = new StreamServerTransport(
                requests.Reader.AsStream(), responses.Writer.AsStream(), name, loggerFactory: null);
            await using var server = McpServer.Create(transport, new McpServerOptions { Handlers = handlers },
                loggerFactory: null, serviceProvider: null);
            await server.RunAsync();
        }
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var (input, output, serving) in _connections)
        {
            await input.DisposeAsync();
            await serving.WaitAsync(TimeSpan.FromSeconds(5));
            await output.DisposeAsync();
        }
    }
}
