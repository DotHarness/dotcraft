using DotCraft.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace DotCraft.Telemetry.Tests;

public sealed class TelemetryConfigTests
{
    [Theory]
    [InlineData(" \t ")]
    [InlineData("x-team=private-one,x-team=private-two")]
    [InlineData("x-team=private-one, %78-team=private-two")]
    [InlineData("User-Agent=private-one")]
    [InlineData("User%2DAgent=private-one")]
    public void RejectsInvalidHeadersDuringRegistrationWithoutLeakingValues(string headers)
    {
        var config = new AppConfig();
        config.SetSection(TelemetryConfig.SectionKey, TraceSettings(headers));

        var error = Assert.Throws<ArgumentException>(() => new ServiceCollection().AddDotCraftTelemetry(config));

        Assert.StartsWith("Telemetry.TraceExporter: ", error.Message);
        Assert.DoesNotContain("private-", error.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("x-team=one,%58-team=two")]
    [InlineData("user-agent=collector/1.0")]
    public void AllowsAbsentHeadersAndOrdinallyDistinctNames(string? headers)
    {
        Assert.Null(TraceSettings(headers).Validate());
    }

    private static TelemetryConfig TraceSettings(string? headers) => new()
    {
        TraceExporter = new()
        {
            Kind = "otlpHttp",
            Endpoint = "http://localhost/v1/traces",
            Headers = headers
        }
    };
}
