using System.Text.Json.Serialization;

namespace DotCraft.Protocol.AppServer;

public sealed class SourceControlReviewSummaryParams : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")] public required string ThreadId { get; init; }

    [JsonPropertyName("root")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Root { get; init; }

    [JsonPropertyName("source")] public required string Source { get; init; }
}

public sealed class SourceControlReviewSummaryResult : ExtensibleJsonObject
{
    [JsonPropertyName("status")] public required string Status { get; init; }

    [JsonPropertyName("repositoryRoot")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> RepositoryRoot { get; init; }

    [JsonPropertyName("source")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Source { get; init; }

    [JsonPropertyName("head")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<SourceControlReviewHead> Head { get; init; }

    [JsonPropertyName("base")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<SourceControlReviewBase?> Base { get; init; }

    [JsonPropertyName("files")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<IReadOnlyList<SourceControlReviewFile>> Files { get; init; }

    [JsonPropertyName("totals")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<SourceControlReviewTotals> Totals { get; init; }

    [JsonPropertyName("untrackedOmitted")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<int> UntrackedOmitted { get; init; }
}

public sealed class SourceControlReviewHead : ExtensibleJsonObject
{
    [JsonPropertyName("branch")]
    [JsonRequired]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? Branch { get; init; }

    [JsonPropertyName("sha")]
    [JsonRequired]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? Sha { get; init; }
}

public sealed class SourceControlReviewBase : ExtensibleJsonObject
{
    [JsonPropertyName("ref")] public required string Ref { get; init; }

    [JsonPropertyName("mergeBaseSha")] public required string MergeBaseSha { get; init; }
}

public sealed class SourceControlReviewFile : ExtensibleJsonObject
{
    [JsonPropertyName("path")] public required string Path { get; init; }

    [JsonPropertyName("previousPath")]
    [JsonRequired]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? PreviousPath { get; init; }

    [JsonPropertyName("kind")] public required string Kind { get; init; }

    [JsonPropertyName("additions")] public required int Additions { get; init; }

    [JsonPropertyName("deletions")] public required int Deletions { get; init; }

    [JsonPropertyName("binary")] public required bool Binary { get; init; }
}

public sealed class SourceControlReviewTotals : ExtensibleJsonObject
{
    [JsonPropertyName("files")] public required int Files { get; init; }

    [JsonPropertyName("additions")] public required int Additions { get; init; }

    [JsonPropertyName("deletions")] public required int Deletions { get; init; }
}

public sealed class SourceControlReviewDiffParams : ExtensibleJsonObject
{
    [JsonPropertyName("threadId")] public required string ThreadId { get; init; }

    [JsonPropertyName("root")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Root { get; init; }

    [JsonPropertyName("source")] public required string Source { get; init; }

    [JsonPropertyName("paths")] public required IReadOnlyList<string> Paths { get; init; }
}

public sealed class SourceControlReviewDiffResult : ExtensibleJsonObject
{
    [JsonPropertyName("status")] public required string Status { get; init; }

    [JsonPropertyName("files")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<IReadOnlyList<SourceControlReviewFileDiff>> Files { get; init; }
}

public sealed class SourceControlReviewFileDiff : ExtensibleJsonObject
{
    [JsonPropertyName("path")] public required string Path { get; init; }

    [JsonPropertyName("diff")] public required string Diff { get; init; }

    [JsonPropertyName("truncated")] public required bool Truncated { get; init; }
}

public sealed class SourceControlReviewWatchParams : ExtensibleJsonObject
{
    [JsonPropertyName("watchId")] public required string WatchId { get; init; }

    [JsonPropertyName("threadId")] public required string ThreadId { get; init; }

    [JsonPropertyName("root")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> Root { get; init; }
}

public sealed class SourceControlReviewWatchResult : ExtensibleJsonObject
{
    [JsonPropertyName("status")] public required string Status { get; init; }

    [JsonPropertyName("repositoryRoot")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Optional<string> RepositoryRoot { get; init; }
}

public sealed class SourceControlReviewUnwatchParams : ExtensibleJsonObject
{
    [JsonPropertyName("watchId")] public required string WatchId { get; init; }
}

public sealed class SourceControlReviewChangedNotification : ExtensibleJsonObject
{
    [JsonPropertyName("watchId")] public required string WatchId { get; init; }
}
