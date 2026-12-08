using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Net;
using System.Text;
using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using OpenTelemetry;
using OpenTelemetry.Logs;

namespace DotCraft.Telemetry.Tests;

public sealed class OtlpExportTests
{
    [Fact]
    public void StandardExporterEnvironmentVariablesDoNotEnableExport()
    {
        using var env = new EnvironmentOverrides(("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1"));
        using var provider = Build(new TelemetryConfig());
        Assert.Null(provider.GetService<ITelemetryEventSink>());
    }

    [Theory]
    [InlineData(false, null, 1UL)]
    [InlineData(true, "cumulative", 2UL)]
    [InlineData(false, "lowmemory", 1UL)]
    public async Task DisposingFlushesOnlyDotCraftSignalsWithConfiguredResourceAndTransport(
        bool grpc, string? preference, ulong expectedTemporality)
    {
        await using var collector = await OtlpCollector.StartAsync(grpc);
        using var env = new EnvironmentOverrides(
            ("OTEL_RESOURCE_ATTRIBUTES", "user.name=from-env,host.name=from-env,team=platform%20ops"),
            ("OTEL_EXPORTER_OTLP_ENDPOINT", collector.Endpoint("/not-configured")),
            ("OTEL_EXPORTER_OTLP_HEADERS", "x-environment-token=ignored"),
            ("OTEL_EXPORTER_OTLP_LOGS_HEADERS", "x-environment-token=ignored-log"),
            ("OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE", preference),
            ("OTEL_DOTNET_EXPERIMENTAL_OTLP_RETRY", "disk"));

        var settings = new TelemetryConfig
        {
            Exporter = Exporter(collector, "logs", grpc, "x-collector-token=secret"),
            TraceExporter = Exporter(collector, "traces", grpc),
            MetricsExporter = Exporter(collector, "metrics", grpc),
            ResourceAttributes = new() { ["user.name"] = "from-config" },
            Environment = "test"
        };

        using var dotcraft = new ActivitySource("DotCraft");
        using var foreign = new ActivitySource("Other");
        using var meter = new Meter("DotCraft");
        using var foreignMeter = new Meter("Other");
        var counter = meter.CreateCounter<long>("dotcraft.test.count");
        var otherCounter = foreignMeter.CreateCounter<long>("other.test.count");
        using (var provider = Build(settings))
        {
            var sink = provider.GetRequiredService<ITelemetryEventSink>();
            Assert.True(sink.IsEnabled);
            using (dotcraft.StartActivity("kept-span"))
            {
                sink.Write("dotcraft.thread_started", [new("fork", true), new("test_count", 17L)]);
                counter.Add(4);
            }

            using var ignored = foreign.StartActivity("other-span");
            otherCounter.Add(3);
            provider.GetRequiredService<ILoggerFactory>().CreateLogger("Workspace").LogInformation("workspace-only");
        }

        Assert.Equal(3, collector.Requests.Count);
        foreach (var request in collector.Requests)
        {
            Assert.Equal(grpc ? "application/grpc" : "application/x-protobuf", request.ContentType);
            Assert.Equal(string.Empty, request.EnvironmentHeader);
            var resource = Signal(request).Messages(1).Single().Attributes(1);
            Assert.Equal("dotcraft", resource["service.name"].String(1));
            Assert.False(string.IsNullOrEmpty(resource["service.version"].String(1)));
            Assert.Equal("test", resource["deployment.environment.name"].String(1));
            Assert.Equal("from-config", resource["user.name"].String(1));
            Assert.Equal("from-env", resource["host.name"].String(1));
            Assert.Equal("platform ops", resource["team"].String(1));
            Assert.DoesNotContain("secret", Encoding.UTF8.GetString(request.Body), StringComparison.Ordinal);
        }

        var logRequest = Request(collector, "logs", grpc);
        Assert.Equal("secret", logRequest.ConfigHeader);
        var log = Records(logRequest).Single().Attributes(6);
        Assert.Equal("dotcraft.thread_started", log["event.name"].String(1));
        Assert.Equal(1UL, log["fork"].Varint(2));
        Assert.Equal(17UL, log["test_count"].Varint(3));

        var traceRequest = Request(collector, "traces", grpc);
        Assert.Equal(string.Empty, traceRequest.ConfigHeader);
        Assert.Equal("kept-span", Records(traceRequest).Single().String(5));

        var metricsRequest = Request(collector, "metrics", grpc);
        Assert.Equal(string.Empty, metricsRequest.ConfigHeader);
        var metric = Records(metricsRequest).Single();
        Assert.Equal("dotcraft.test.count", metric.String(1));
        Assert.Equal(expectedTemporality, metric.Messages(7).Single().Varint(2));
    }

    [Fact]
    public async Task RedactionAndUtf8LimitsUseCurrentContentSettings()
    {
        await using var collector = await OtlpCollector.StartAsync();
        var settings = new TelemetryConfig { Exporter = Exporter(collector, "logs") };
        var response = new string('a', 65_535) + "😀";
        using (var provider = Build(settings))
        {
            var sink = provider.GetRequiredService<ITelemetryEventSink>();
            WriteEvents(sink, "redacted");
            settings.LogUserPrompts = true;
            WriteEvents(sink, "prompts");
            settings.LogUserPrompts = false;
            settings.LogToolDetails = true;
            settings.ToolResult.MaxBytes = 5;
            settings.Exporter.Endpoint = collector.Endpoint("/pending-restart");
            WriteEvents(sink, "tools");
            settings.LogToolDetails = false;
            settings.LogAgentResponses = true;
            WriteEvents(sink, "responses");
        }

        var records = collector.Requests.SelectMany(Records).Select(record => record.Attributes(6)).ToArray();
        Assert.Equal(12, records.Length);
        Assert.All(collector.Requests, request => Assert.Equal("/v1/logs", request.Path));
        Dictionary<string, ProtobufMessage> Find(string phase, string eventName) => records.Single(
            log => log["phase"].String(1) == phase && log["event.name"].String(1) == eventName);

        var prompt = Find("redacted", "dotcraft.user_prompt");
        Assert.Equal("[REDACTED]", prompt["prompt"].String(1));
        Assert.Equal(9UL, prompt["prompt_length"].Varint(3));
        var tool = Find("redacted", "dotcraft.tool_result");
        Assert.Equal("[REDACTED]", tool["tool_arguments"].String(1));
        Assert.Equal("[REDACTED]", tool["tool_output"].String(1));
        var redactedResponse = Find("redacted", "dotcraft.agent_response");
        Assert.Equal("[REDACTED]", redactedResponse["response"].String(1));

        Assert.Equal("user text", Find("prompts", "dotcraft.user_prompt")["prompt"].String(1));
        Assert.Equal("[REDACTED]", Find("prompts", "dotcraft.tool_result")["tool_output"].String(1));
        Assert.Equal("[REDACTED]", Find("prompts", "dotcraft.agent_response")["response"].String(1));

        Assert.Equal("[REDACTED]", Find("tools", "dotcraft.user_prompt")["prompt"].String(1));
        var admittedTool = Find("tools", "dotcraft.tool_result");
        Assert.Equal("tool arguments", admittedTool["tool_arguments"].String(1));
        Assert.Equal("é [TRUNCATED]", admittedTool["tool_output"].String(1));
        Assert.Equal(7UL, admittedTool["result_size_bytes"].Varint(3));
        Assert.Equal("[REDACTED]", Find("tools", "dotcraft.agent_response")["response"].String(1));

        Assert.Equal("[REDACTED]", Find("responses", "dotcraft.user_prompt")["prompt"].String(1));
        Assert.Equal("[REDACTED]", Find("responses", "dotcraft.tool_result")["tool_output"].String(1));
        var admittedResponse = Find("responses", "dotcraft.agent_response");
        Assert.Equal(response[..65_535], admittedResponse["response"].String(1));
        Assert.Equal((ulong)Encoding.UTF8.GetByteCount(response), admittedResponse["response_length"].Varint(3));
        Assert.Equal(1UL, admittedResponse["response_truncated"].Varint(2));

        void WriteEvents(ITelemetryEventSink sink, string phase)
        {
            sink.Write("dotcraft.user_prompt", [new("phase", phase), new("prompt", "user text"), new("prompt_length", 9)]);
            sink.Write("dotcraft.tool_result", [new("phase", phase), new("tool_arguments", "tool arguments"),
                new("tool_output", "é😀Z"), new("result_size_bytes", 7)]);
            sink.Write("dotcraft.agent_response", [new("phase", phase), new("response", response),
                new("response_length", Encoding.UTF8.GetByteCount(response))]);
        }
    }

    [Fact]
    public async Task TracesAndMetricsStartEvenWhenEventLogsAreDisabled()
    {
        await using var collector = await OtlpCollector.StartAsync();
        var settings = new TelemetryConfig
        {
            TraceExporter = Exporter(collector, "traces"),
            MetricsExporter = Exporter(collector, "metrics")
        };
        using var source = new ActivitySource("DotCraft");
        using var meter = new Meter("DotCraft");
        var count = meter.CreateCounter<int>("dotcraft.test.no_logs");
        using (var provider = Build(settings))
        {
            var sink = provider.GetRequiredService<ITelemetryEventSink>();
            Assert.False(sink.IsEnabled);
            using var activity = source.StartActivity("without-logs");
            count.Add(1);
            sink.Write("dotcraft.thread_started", []);
        }

        Assert.Equal(2, collector.Requests.Count);
        Assert.Equal("without-logs", Records(Request(collector, "traces", grpc: false)).Single().String(5));
        Assert.Equal("dotcraft.test.no_logs", Records(Request(collector, "metrics", grpc: false)).Single().String(1));
    }

    [Fact]
    public async Task UnresponsiveCollectorDoesNotBlockEventWritesOrIndefinitelyDelayShutdown()
    {
        await using var collector = await OtlpCollector.StartAsync(stall: true);
        var settings = new TelemetryConfig { Exporter = Exporter(collector, "logs") };
        var provider = Build(settings);
        var sink = provider.GetRequiredService<ITelemetryEventSink>();

        var writeStarted = Stopwatch.GetTimestamp();
        sink.Write("dotcraft.thread_started", []);
        Assert.True(Stopwatch.GetElapsedTime(writeStarted) < TimeSpan.FromSeconds(1));
        await Task.Run(provider.Dispose).WaitAsync(TimeSpan.FromSeconds(6));
        Assert.NotEmpty(collector.Requests);
    }

    [Fact]
    public async Task CancelingLogRequestsDoesNotCancelAnInFlightTraceExport()
    {
        const string endpoint = "http://collector.test";
        var timeout = TimeSpan.FromSeconds(10);
        var logsClient = new TaskCompletionSource<HttpClient>(TaskCreationOptions.RunContinuationsAsynchronously);
        var traceStarted = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseTrace = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var traceCompleted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var source = new ActivitySource("DotCraft");
        var settings = new TelemetryConfig
        {
            Exporter = new() { Kind = "otlpHttp", Endpoint = endpoint + "/v1/logs" },
            TraceExporter = new() { Kind = "otlpHttp", Endpoint = endpoint + "/v1/traces" }
        };

        using var pipeline = new TelemetryPipeline(settings, () =>
        {
            var handler = new ExportCancellationHandler(traceStarted, releaseTrace.Task, traceCompleted);
            var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
            handler.LogExported = () => logsClient.TrySetResult(client);
            return client;
        });

        var logBatchSize = new BatchExportProcessorOptions<LogRecord>().MaxExportBatchSize;
        for (var i = 0; i < logBatchSize; i++)
        {
            pipeline.Events!.LogInformation("log for cancellation");
        }
        var logs = await logsClient.Task.WaitAsync(timeout);

        var traceBatchSize = new BatchExportProcessorOptions<Activity>().MaxExportBatchSize;
        for (var i = 0; i < traceBatchSize; i++)
        {
            using var activity = source.StartActivity("trace for cancellation");
        }
        var traceToken = await traceStarted.Task.WaitAsync(timeout);

        // The log exporter cancels pending requests on its client during shutdown.
        var logProbe = logs.GetAsync(endpoint + "/log-probe");
        logs.CancelPendingRequests();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => logProbe.WaitAsync(timeout));
        Assert.False(traceToken.IsCancellationRequested, "Canceling the log client's requests canceled the trace export.");

        releaseTrace.SetResult();
        await traceCompleted.Task.WaitAsync(timeout);
    }

    private sealed class ExportCancellationHandler(
        TaskCompletionSource<CancellationToken> traceStarted,
        Task releaseTrace,
        TaskCompletionSource traceCompleted) : HttpMessageHandler
    {
        internal Action LogExported { get; set; } = null!;

        protected override HttpResponseMessage Send(HttpRequestMessage request, CancellationToken cancellationToken) =>
            SendAsync(request, cancellationToken).GetAwaiter().GetResult();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/log-probe":
                    await Task.Delay(Timeout.Infinite, cancellationToken);
                    break;
                case "/v1/logs":
                    LogExported();
                    break;
                case "/v1/traces":
                    traceStarted.TrySetResult(cancellationToken);
                    await releaseTrace.WaitAsync(cancellationToken);
                    cancellationToken.ThrowIfCancellationRequested();
                    traceCompleted.TrySetResult();
                    break;
            }

            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }

    private static ServiceProvider Build(TelemetryConfig settings)
    {
        var config = new AppConfig();
        config.Tracing.Enabled = false;
        config.SetSection(TelemetryConfig.SectionKey, settings);
        return new ServiceCollection().AddLogging().AddDotCraftTelemetry(config).BuildServiceProvider();
    }

    private static TelemetryExporterConfig Exporter(OtlpCollector collector, string signal, bool grpc = false, string? headers = null) =>
        new() { Kind = grpc ? "otlpGrpc" : "otlpHttp", Endpoint = collector.Endpoint(grpc ? "" : $"/v1/{signal}"), Headers = headers };

    private static OtlpCollector.Request Request(OtlpCollector collector, string signal, bool grpc)
    {
        var grpcSignal = signal == "traces" ? "trace" : signal;
        var service = char.ToUpperInvariant(grpcSignal[0]) + grpcSignal[1..];
        var path = grpc ? $"/opentelemetry.proto.collector.{grpcSignal}.v1.{service}Service/Export" : $"/v1/{signal}";
        return Assert.Single(collector.Requests, request => request.Path == path);
    }

    private static ProtobufMessage Signal(OtlpCollector.Request request) =>
        ProtobufMessage.Parse(request.Body).Messages(1).Single();

    private static IEnumerable<ProtobufMessage> Records(OtlpCollector.Request request) =>
        Signal(request).Messages(2).SelectMany(scope => scope.Messages(2));

    private sealed class EnvironmentOverrides : IDisposable
    {
        private readonly (string Name, string? Value)[] _prior;

        internal EnvironmentOverrides(params (string Name, string? Value)[] variables)
        {
            _prior = variables.Select(pair => (pair.Name, Environment.GetEnvironmentVariable(pair.Name))).ToArray();
            foreach (var (name, value) in variables)
                Environment.SetEnvironmentVariable(name, value);
        }

        public void Dispose()
        {
            foreach (var (name, value) in _prior)
                Environment.SetEnvironmentVariable(name, value);
        }
    }
}
