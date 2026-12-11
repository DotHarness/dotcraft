using System.Net;

namespace DotCraft.Agents;

public sealed class GoogleInteractionsApiException : Exception
{
    public GoogleInteractionsApiException(
        string message,
        HttpStatusCode? statusCode = null,
        string? providerErrorCode = null,
        string? responseBody = null,
        TimeSpan? retryAfter = null,
        Exception? innerException = null)
        : base(message, innerException)
    {
        StatusCode = statusCode;
        ProviderErrorCode = providerErrorCode;
        ResponseBody = responseBody;
        RetryAfter = retryAfter;
    }

    public HttpStatusCode? StatusCode { get; }
    public string? ProviderErrorCode { get; }
    public string? ResponseBody { get; }
    public TimeSpan? RetryAfter { get; }
}
