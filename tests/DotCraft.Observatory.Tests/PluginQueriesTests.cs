using DotCraft.Observatory.Queries;
using Xunit;

namespace DotCraft.Observatory.Tests;

public class PluginQueriesTests
{
    [Fact]
    public void RowsOfOnePluginCombineAcrossPeopleAndKinds()
    {
        PluginUseRow[] rows =
        [
            new("review", "tool", "list_tasks", "", "lin", 5, 1, 0, "2026-12-29T10:00:00.000000Z"),
            new("review", "tool", "list_tasks", "", "wei", 3, 1, 0, "2026-12-30T08:00:00.000000Z"),
            new("review", "skill", "review-guide", "", "lin", 2, 0, 1, "2026-12-28T10:00:00.000000Z"),
            new("", "hook", "Stop", "workspace", "lin", 4, 0, 0, "2026-12-30T09:00:00.000000Z"),
        ];

        var plugins = PluginQueries.Combine(rows);

        var review = Assert.Single(plugins, plugin => plugin.Plugin == "review");
        Assert.Equal(2, review.Users);
        Assert.Equal("2026-12-30T08:00:00.000000Z", review.LastUsedAt);
        Assert.Equal(new PluginPart("tool", "list_tasks", "", 8, 2, 0), review.Parts[0]);
        Assert.Equal(new PluginPart("skill", "review-guide", "", 2, null, 1), review.Parts[1]);
        Assert.Single(plugins, plugin => plugin.Plugin == "" && plugin.Parts is [{ Origin: "workspace" }]);
    }
}
