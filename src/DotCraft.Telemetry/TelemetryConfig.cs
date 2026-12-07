using System.Text.Json;
using System.Text.Json.Serialization;
using DotCraft.Configuration;

namespace DotCraft.Telemetry;

[ConfigSection(SectionKey, UserLayerOnly = true)]
public sealed class TelemetryConfig
{
    public const string SectionKey = "Telemetry";

    [ConfigField(FieldType = "json")]
    public TelemetryExporterConfig? Exporter { get; set; }

    [ConfigField(FieldType = "json")]
    public TelemetryExporterConfig? TraceExporter { get; set; }

    [ConfigField(FieldType = "json")]
    public TelemetryExporterConfig? MetricsExporter { get; set; }

    public string Environment
    {
        get => field;
        set => field = value ?? throw new JsonException("Telemetry.Environment must be a string.");
    } = "dev";

    public Dictionary<string, string> ResourceAttributes
    {
        get => field;
        set => field = value != null && value.Values.All(text => text != null)
            ? value
            : throw new JsonException("Telemetry.ResourceAttributes must be an object of strings.");
    } = [];

    [ConfigField(HasReload = true, Reload = ReloadBehavior.Hot)]
    public bool LogUserPrompts { get; set; }

    [ConfigField(HasReload = true, Reload = ReloadBehavior.Hot)]
    public bool LogToolDetails { get; set; }

    [ConfigField(HasReload = true, Reload = ReloadBehavior.Hot)]
    public bool LogAgentResponses { get; set; }

    public TelemetryToolResultConfig ToolResult
    {
        get => field;
        set => field = value ?? throw new JsonException("Telemetry.ToolResult must be an object.");
    } = new();

    public string? Validate() =>
        ValidateExporter(nameof(Exporter), Exporter)
        ?? ValidateExporter(nameof(TraceExporter), TraceExporter)
        ?? ValidateExporter(nameof(MetricsExporter), MetricsExporter)
        ?? (ToolResult.MaxBytes < 1 ? "Telemetry.ToolResult.MaxBytes must be at least 1." : null);

    private static string? ValidateExporter(string name, TelemetryExporterConfig? exporter) =>
        exporter?.Validate() is { } error ? $"{SectionKey}.{name}: {error}" : null;
}

[ConfigSection(TelemetryConfig.SectionKey + ".ToolResult")]
public sealed class TelemetryToolResultConfig
{
    [ConfigField(Min = 1, HasReload = true, Reload = ReloadBehavior.Hot)]
    public int MaxBytes { get; set; } = 2048;
}

[JsonConverter(typeof(TelemetryExporterConfigConverter))]
public sealed class TelemetryExporterConfig : IConfigValueValidator
{
    public string Kind { get; set; } = string.Empty;
    public string Endpoint { get; set; } = string.Empty;

    [ConfigField(Sensitive = true)]
    public string? Headers { get; set; }

    public string? Validate()
    {
        if (!string.Equals(Kind, "otlpHttp", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(Kind, "otlpGrpc", StringComparison.OrdinalIgnoreCase))
            return "Kind must be otlpHttp or otlpGrpc.";
        if (!Uri.TryCreate(Endpoint, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https"))
            return "Endpoint must be an absolute HTTP or HTTPS URL.";
        if (string.IsNullOrEmpty(Headers))
            return null;

        // The OTLP SDK adds decoded names and its own User-Agent to a case-sensitive dictionary.
        var names = new HashSet<string>(StringComparer.Ordinal) { "User-Agent" };
        foreach (var part in Headers.Split(','))
        {
            var entry = part.Trim();
            var split = entry.IndexOf('=');
            if (split <= 0
                || !entry[..split].All(c => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+-.^`_|~".Contains(c))
                || entry.Any(char.IsControl))
                return "Headers must be a comma-separated list of name=value entries.";
            if (!names.Add(Uri.UnescapeDataString(entry[..split])))
                return "Header names must be unique and must not override User-Agent.";
        }

        return null;
    }
}

internal sealed class TelemetryExporterConfigConverter : JsonConverter<TelemetryExporterConfig>
{
    public override TelemetryExporterConfig? Read(
        ref Utf8JsonReader reader,
        Type typeToConvert,
        JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.String
            && string.Equals(reader.GetString(), "none", StringComparison.OrdinalIgnoreCase))
            return null;
        if (reader.TokenType != JsonTokenType.StartObject)
            throw new JsonException("A telemetry exporter must be 'none' or an object.");

        var fields = JsonSerializer.Deserialize<ExporterFields>(ref reader, options)!;
        return new TelemetryExporterConfig
        {
            Kind = fields.Kind ?? string.Empty,
            Endpoint = fields.Endpoint ?? string.Empty,
            Headers = fields.Headers
        };
    }

    public override void Write(
        Utf8JsonWriter writer,
        TelemetryExporterConfig value,
        JsonSerializerOptions options) =>
        JsonSerializer.Serialize(writer, new ExporterFields(value.Kind, value.Endpoint, value.Headers), options);

    private sealed record ExporterFields(string? Kind, string? Endpoint, string? Headers);
}
