using System.Net.Http.Headers;
using System.Reflection;
using DotCraft.Configuration;

namespace DotCraft.Agents;

internal interface IGoogleInteractionsAuthStrategy
{
    internal const string ApiRevisionHeader = "Api-Revision";
    internal const string DefaultApiRevision = "2026-05-20";

    string InteractionsOperation { get; }
    string? ApiRevision { get; }
    bool StripSamplingParameters { get; }
    ValueTask ApplyAsync(HttpRequestMessage request, CancellationToken cancellationToken);
}

internal sealed class ApiKeyGoogleInteractionsAuthStrategy(string apiKey, bool isRemote)
    : IGoogleInteractionsAuthStrategy
{
    private static readonly string UserAgentValue = BuildUserAgent();

    public string InteractionsOperation => "interactions";

    public string? ApiRevision => IGoogleInteractionsAuthStrategy.DefaultApiRevision;

    public bool StripSamplingParameters => false;

    public ValueTask ApplyAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        request.Headers.TryAddWithoutValidation("User-Agent", UserAgentValue);
        if (!isRemote && !string.IsNullOrWhiteSpace(apiKey))
            request.Headers.TryAddWithoutValidation("x-goog-api-key", apiKey);
        return ValueTask.CompletedTask;
    }

    private static string BuildUserAgent()
    {
        var version = typeof(ApiKeyGoogleInteractionsAuthStrategy).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(version))
        {
            var plus = version.IndexOf('+');
            if (plus > 0)
                version = version[..plus];
            return $"dotcraft/{version}";
        }
        return "dotcraft/0.0.0";
    }
}
