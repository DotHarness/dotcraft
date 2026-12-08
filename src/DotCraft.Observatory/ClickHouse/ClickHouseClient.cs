using System.Globalization;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace DotCraft.Observatory.ClickHouse;

public sealed class ClickHouseClient(HttpClient http, IOptions<ClickHouseOptions> options)
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    public async Task<IReadOnlyList<T>> QueryAsync<T>(string sql, IReadOnlyDictionary<string, object?> parameters, CancellationToken cancellationToken)
    {
        using var request = BuildRequest(sql + "\nFORMAT JSONEachRow", parameters);
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var error = await response.Content.ReadAsStringAsync(cancellationToken);
            throw new ClickHouseException((int)response.StatusCode, error);
        }

        var rows = new List<T>();
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        while (await reader.ReadLineAsync(cancellationToken) is { } line)
            rows.Add(JsonSerializer.Deserialize<T>(line, JsonOptions)!);
        return rows;
    }

    internal HttpRequestMessage BuildRequest(string sql, IReadOnlyDictionary<string, object?> parameters)
    {
        var settings = options.Value;
        var query = new StringBuilder("/?database=").Append(Uri.EscapeDataString(settings.Database))
            .Append("&readonly=2&output_format_json_quote_64bit_integers=0");
        foreach (var (name, value) in parameters)
            query.Append("&param_").Append(Uri.EscapeDataString(name)).Append('=').Append(Uri.EscapeDataString(FormatParameter(value)));

        var request = new HttpRequestMessage(HttpMethod.Post, query.ToString())
        {
            Content = new StringContent(sql, Encoding.UTF8, "text/plain"),
        };
        if (!string.IsNullOrEmpty(settings.User))
        {
            var token = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{settings.User}:{settings.Password}"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Basic", token);
        }
        return request;
    }

    private static string FormatParameter(object? value) => value is DateTimeOffset time
        ? time.UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss.fffffff", CultureInfo.InvariantCulture)
        : Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
}

public sealed class ClickHouseOptions
{
    public const string SectionKey = "ClickHouse";

    public string Endpoint { get; set; } = "http://localhost:8123";

    public string Database { get; set; } = "otel";

    public string? User { get; set; }

    public string? Password { get; set; }
}

public sealed class ClickHouseException(int statusCode, string message)
    : Exception($"ClickHouse returned {statusCode}: {message.Trim()}");
