using System.Collections.ObjectModel;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;

namespace DotCraft.AppServer;

public sealed class AppServerConnectionPrincipal
{
    private static readonly IReadOnlyDictionary<string, string> EmptyProperties =
        new ReadOnlyDictionary<string, string>(new Dictionary<string, string>(StringComparer.Ordinal));

    public static AppServerConnectionPrincipal Anonymous { get; } = new(false, null, null, EmptyProperties);

    public AppServerConnectionPrincipal(
        bool isAuthenticated,
        string? subjectId = null,
        string? displayName = null,
        IReadOnlyDictionary<string, string>? properties = null)
    {
        IsAuthenticated = isAuthenticated;
        SubjectId = string.IsNullOrWhiteSpace(subjectId) ? null : subjectId;
        DisplayName = string.IsNullOrWhiteSpace(displayName) ? null : displayName;
        Properties = properties is null || properties.Count == 0
            ? EmptyProperties
            : new ReadOnlyDictionary<string, string>(new Dictionary<string, string>(properties, StringComparer.Ordinal));
    }

    public bool IsAuthenticated { get; }

    public string? SubjectId { get; }

    public string? DisplayName { get; }

    public IReadOnlyDictionary<string, string> Properties { get; }

    public static AppServerConnectionPrincipal Authenticated(
        string? subjectId = null,
        string? displayName = null,
        IReadOnlyDictionary<string, string>? properties = null) =>
        new(true, subjectId, displayName, properties);
}

public sealed record AppServerAuthenticationResult(
    bool Succeeded,
    AppServerConnectionPrincipal Principal,
    int FailureStatusCode = StatusCodes.Status401Unauthorized,
    string? FailureMessage = null)
{
    public static AppServerAuthenticationResult Success(AppServerConnectionPrincipal principal) =>
        new(true, principal, StatusCodes.Status200OK, null);

    public static AppServerAuthenticationResult Fail(
        int statusCode = StatusCodes.Status401Unauthorized,
        string? message = "Unauthorized") =>
        new(false, AppServerConnectionPrincipal.Anonymous, statusCode, message);
}

public interface IAppServerConnectionAuthenticator
{
    ValueTask<AppServerAuthenticationResult> AuthenticateAsync(
        HttpContext httpContext,
        CancellationToken cancellationToken);
}

public sealed class AnonymousAppServerConnectionAuthenticator : IAppServerConnectionAuthenticator
{
    public static AnonymousAppServerConnectionAuthenticator Instance { get; } = new();

    public ValueTask<AppServerAuthenticationResult> AuthenticateAsync(
        HttpContext httpContext,
        CancellationToken cancellationToken) =>
        ValueTask.FromResult(AppServerAuthenticationResult.Success(AppServerConnectionPrincipal.Anonymous));
}

public sealed class BearerTokenAppServerConnectionAuthenticator : IAppServerConnectionAuthenticator
{
    private readonly byte[] _expectedTokenBytes;

    public BearerTokenAppServerConnectionAuthenticator(string expectedToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(expectedToken);
        _expectedTokenBytes = Encoding.UTF8.GetBytes(expectedToken);
    }

    public ValueTask<AppServerAuthenticationResult> AuthenticateAsync(
        HttpContext httpContext,
        CancellationToken cancellationToken)
    {
        var supplied = ExtractToken(httpContext.Request);
        if (string.IsNullOrEmpty(supplied))
            return ValueTask.FromResult(AppServerAuthenticationResult.Fail());

        var suppliedBytes = Encoding.UTF8.GetBytes(supplied);
        if (!CryptographicOperations.FixedTimeEquals(suppliedBytes, _expectedTokenBytes))
            return ValueTask.FromResult(AppServerAuthenticationResult.Fail());

        return ValueTask.FromResult(
            AppServerAuthenticationResult.Success(AppServerConnectionPrincipal.Authenticated()));
    }

    internal static string? ExtractToken(HttpRequest request)
    {
        var queryToken = request.Query["token"].FirstOrDefault();
        if (!string.IsNullOrEmpty(queryToken))
            return queryToken;

        var authorization = request.Headers.Authorization.FirstOrDefault();
        if (!string.IsNullOrEmpty(authorization) &&
            authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            var bearer = authorization["Bearer ".Length..].Trim();
            if (!string.IsNullOrEmpty(bearer))
                return bearer;
        }

        return null;
    }
}
