namespace DotCraft.Observatory.Queries;

public sealed record QueryFilter(DateTimeOffset From, DateTimeOffset To, string? User, string? Model)
{
    public static QueryFilter Parse(DateTimeOffset? from, DateTimeOffset? to, string? user, string? model)
    {
        var end = to ?? DateTimeOffset.UtcNow;
        return new QueryFilter(from ?? end.AddDays(-7), end, NullIfEmpty(user), NullIfEmpty(model));
    }

    public string LogConditions(string attributes = "LogAttributes") =>
        "Timestamp >= {from:DateTime64(9)} AND Timestamp < {to:DateTime64(9)}"
        + (User is null ? "" : " AND ResourceAttributes['user.name'] = {user:String}")
        + (Model is null ? "" : $" AND {attributes}['gen_ai.request.model'] = {{model:String}}");

    public Dictionary<string, object?> Parameters()
    {
        var parameters = new Dictionary<string, object?> { ["from"] = From, ["to"] = To };
        if (User is not null)
            parameters["user"] = User;
        if (Model is not null)
            parameters["model"] = Model;
        return parameters;
    }

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}

public sealed record TimeBucket(bool Hourly, string TimeZone)
{
    public static TimeBucket Parse(string? bucket, string? timeZone) =>
        new(bucket == "hour", string.IsNullOrEmpty(timeZone) ? "UTC" : timeZone);

    public string Expression =>
        $"formatDateTime(Timestamp, '{(Hourly ? "%Y-%m-%dT%H:00" : "%Y-%m-%d")}', {{timeZone:String}})";

    public Dictionary<string, object?> Parameters(QueryFilter filter) =>
        new(filter.Parameters()) { ["timeZone"] = TimeZone };
}
