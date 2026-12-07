using System.Collections.Concurrent;
using System.Net;
using Google.Protobuf;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;

namespace DotCraft.Telemetry.Tests;

internal sealed class OtlpCollector(WebApplication app) : IAsyncDisposable
{
    internal record Request(string Path, string? ContentType, string ConfigHeader, string EnvironmentHeader, byte[] Body);

    internal ConcurrentQueue<Request> Requests { get; } = new();

    internal string Endpoint(string path) => app.Urls.Single() + path;

    internal static async Task<OtlpCollector> StartAsync(bool grpc = false, bool stall = false)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel =>
            kestrel.Listen(IPAddress.Loopback, 0, listener =>
                listener.Protocols = grpc ? HttpProtocols.Http2 : HttpProtocols.Http1));
        var app = builder.Build();
        var collector = new OtlpCollector(app);
        app.Run(async context =>
        {
            using var body = new MemoryStream();
            await context.Request.Body.CopyToAsync(body, context.RequestAborted);
            var payload = body.ToArray();
            collector.Requests.Enqueue(new Request(
                context.Request.Path, context.Request.ContentType,
                context.Request.Headers["x-collector-token"].ToString(),
                context.Request.Headers["x-environment-token"].ToString(),
                grpc ? payload[5..] : payload));

            if (stall)
            {
                await Task.Delay(Timeout.Infinite, context.RequestAborted);
                return;
            }

            if (grpc)
            {
                context.Response.ContentType = "application/grpc";
                context.Response.AppendTrailer("grpc-status", "0");
                await context.Response.Body.WriteAsync(new byte[5], context.RequestAborted);
            }
        });
        await app.StartAsync();
        return collector;
    }

    public async ValueTask DisposeAsync()
    {
        await app.StopAsync();
        await app.DisposeAsync();
    }
}

internal sealed class ProtobufMessage(byte[] bytes)
{
    internal static ProtobufMessage Parse(byte[] bytes) => new(bytes);

    internal IEnumerable<ProtobufMessage> Messages(int field) =>
        Read(field).OfType<byte[]>().Select(Parse);

    internal string String(int field) => System.Text.Encoding.UTF8.GetString(Assert.IsType<byte[]>(Read(field).Single()));

    internal ulong Varint(int field) => Assert.IsType<ulong>(Read(field).Single());

    internal Dictionary<string, ProtobufMessage> Attributes(int field) =>
        Messages(field).ToDictionary(x => x.String(1), x => x.Messages(2).Single(), StringComparer.Ordinal);

    private IEnumerable<object> Read(int field)
    {
        using var input = new CodedInputStream(bytes);
        uint tag;
        while ((tag = input.ReadTag()) != 0)
        {
            if (WireFormat.GetTagFieldNumber(tag) != field)
            {
                input.SkipLastField();
                continue;
            }

            switch (WireFormat.GetTagWireType(tag))
            {
                case WireFormat.WireType.LengthDelimited:
                    yield return input.ReadBytes().ToByteArray();
                    break;
                case WireFormat.WireType.Varint:
                    yield return input.ReadUInt64();
                    break;
                default:
                    input.SkipLastField();
                    break;
            }
        }
    }
}
