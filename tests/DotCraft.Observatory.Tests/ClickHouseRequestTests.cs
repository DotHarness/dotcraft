using DotCraft.Observatory.ClickHouse;
using DotCraft.Observatory.Queries;
using Microsoft.Extensions.Options;
using Xunit;

namespace DotCraft.Observatory.Tests;

public class ClickHouseRequestTests
{
    [Fact]
    public async Task FilterValuesTravelAsReadOnlyQueryParameters()
    {
        var filter = QueryFilter.Parse(
            new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.FromHours(8)), null, "x' OR '1'='1", null);
        var sql = $"SELECT 1 FROM otel_logs WHERE {filter.LogConditions()}";
        var client = new ClickHouseClient(new HttpClient(), Options.Create(new ClickHouseOptions()));

        using var request = client.BuildRequest(sql, filter.Parameters());

        var query = request.RequestUri!.OriginalString;
        Assert.Contains("readonly=2", query);
        Assert.Contains("param_from=2026-12-01%2000%3A00%3A00.0000000", query);
        Assert.Contains("param_user=" + Uri.EscapeDataString("x' OR '1'='1"), query);
        Assert.Equal(sql, await request.Content!.ReadAsStringAsync());
        Assert.DoesNotContain("'1'='1", sql);
    }
}
