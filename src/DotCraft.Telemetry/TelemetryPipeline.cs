using System.Diagnostics;
using System.Reflection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using OpenTelemetry;
using OpenTelemetry.Exporter;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace DotCraft.Telemetry;

internal sealed class TelemetryPipeline : IDisposable
{
    private const string RuntimeSignalName = "DotCraft";
    private const int ExportTimeoutMs = 2_000;
    private const int ShutdownTimeoutMs = 2_500;
    private static readonly string Version = typeof(TelemetryPipeline).Assembly
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;

    private readonly HttpClient? _traceHttp;
    private readonly HttpClient? _metricsHttp;
    private readonly HttpClient? _logsHttp;
    private readonly TracerProvider? _traces;
    private readonly MeterProvider? _metrics;
    private readonly ServiceProvider? _loggingServices;
    private readonly LoggerProvider? _logs;

    public ILogger? Events { get; }

    public TelemetryPipeline(TelemetryConfig config, Func<HttpClient>? createHttpClient = null)
    {
        createHttpClient ??= CreateHttpClient;

        // Do not let the SDK source transport, retry, or disk queue settings from the environment.
        IConfiguration sdkConfig = new ConfigurationBuilder().Build();
        try
        {
            if (config.TraceExporter is { } traces)
            {
                _traceHttp = createHttpClient();
                _traces = Sdk.CreateTracerProviderBuilder()
                    .ConfigureServices(services => services.AddSingleton(sdkConfig))
                    .SetResourceBuilder(CreateResource(config))
                    .AddSource(RuntimeSignalName)
                    .AddOtlpExporter(ConfigureExporter(traces, _traceHttp))
                    .Build();
            }

            if (config.MetricsExporter is { } metrics)
            {
                _metricsHttp = createHttpClient();
                var configureExporter = ConfigureExporter(metrics, _metricsHttp);
                var temporality = MetricsTemporality();
                _metrics = Sdk.CreateMeterProviderBuilder()
                    .ConfigureServices(services => services.AddSingleton(sdkConfig))
                    .SetResourceBuilder(CreateResource(config))
                    .AddMeter(RuntimeSignalName)
                    .AddOtlpExporter((exporter, reader) =>
                    {
                        configureExporter(exporter);
                        reader.TemporalityPreference = temporality;
                        reader.PeriodicExportingMetricReaderOptions.ExportTimeoutMilliseconds = ExportTimeoutMs;
                    })
                    .Build();
            }

            if (config.Exporter is { } logs)
            {
                _logsHttp = createHttpClient();
                var configureExporter = ConfigureExporter(logs, _logsHttp);
                var resource = CreateResource(config);
                _loggingServices = new ServiceCollection()
                    .AddSingleton(sdkConfig)
                    .AddLogging(logging => logging.AddOpenTelemetry(options =>
                    {
                        options.SetResourceBuilder(resource);
                        options.AddOtlpExporter(configureExporter);
                    }))
                    .BuildServiceProvider();
                _logs = _loggingServices.GetRequiredService<LoggerProvider>();
                Events = _loggingServices.GetRequiredService<ILoggerFactory>().CreateLogger(RuntimeSignalName);
            }
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    // Exporter shutdown cancels all pending requests on its client.
    private static HttpClient CreateHttpClient() => new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
    {
        Timeout = TimeSpan.FromMilliseconds(ExportTimeoutMs)
    };

    private static Action<OtlpExporterOptions> ConfigureExporter(TelemetryExporterConfig config, HttpClient httpClient)
    {
        var protocol = string.Equals(config.Kind, "otlpHttp", StringComparison.OrdinalIgnoreCase)
            ? OtlpExportProtocol.HttpProtobuf
            : OtlpExportProtocol.Grpc;
        var endpoint = new Uri(config.Endpoint);
        var headers = config.Headers;
        return options =>
        {
            options.Protocol = protocol;
            options.Endpoint = endpoint;
            options.Headers = headers;
            options.TimeoutMilliseconds = ExportTimeoutMs;
            options.HttpClientFactory = () => httpClient;
        };
    }

    private static MetricReaderTemporalityPreference MetricsTemporality() =>
        Environment.GetEnvironmentVariable("OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE")?.Trim().ToLowerInvariant() switch
        {
            "cumulative" => MetricReaderTemporalityPreference.Cumulative,
            "lowmemory" => MetricReaderTemporalityPreference.LowMemory,
            _ => MetricReaderTemporalityPreference.Delta
        };

    private static ResourceBuilder CreateResource(TelemetryConfig config) =>
        ResourceBuilder.CreateEmpty()
            .AddTelemetrySdk()
            .AddService("dotcraft", serviceVersion: Version, autoGenerateServiceInstanceId: false)
            .AddAttributes([
                new("deployment.environment.name", config.Environment),
                new("user.name", Environment.UserName),
                new("host.name", Environment.MachineName)
            ])
            .AddEnvironmentVariableDetector()
            .AddAttributes(config.ResourceAttributes.Select(entry => new KeyValuePair<string, object>(entry.Key, entry.Value)));

    public void Dispose()
    {
        var started = Stopwatch.GetTimestamp();
        int Remaining() => Math.Max(0, ShutdownTimeoutMs - (int)Stopwatch.GetElapsedTime(started).TotalMilliseconds);

        _logs?.Shutdown(Remaining());
        _traces?.Shutdown(Remaining());
        _metrics?.Shutdown(Remaining());

        _loggingServices?.Dispose();
        _traces?.Dispose();
        _metrics?.Dispose();
        _logsHttp?.Dispose();
        _traceHttp?.Dispose();
        _metricsHttp?.Dispose();
    }
}
