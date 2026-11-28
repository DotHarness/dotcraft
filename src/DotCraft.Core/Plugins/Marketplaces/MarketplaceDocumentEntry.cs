using System.Text.Json.Nodes;

namespace DotCraft.Plugins.Marketplaces;

internal sealed record MarketplaceDocumentEntry(
    string? Name,
    MarketplaceEntrySource? Source,
    string? Installation,
    JsonObject Fields)
{
    public static MarketplaceDocumentEntry Read(JsonNode? node)
    {
        if (node is not JsonObject entry)
            return new MarketplaceDocumentEntry(null, null, null, new JsonObject());

        var fields = (JsonObject)entry.DeepClone();
        fields.Remove("source");
        fields.Remove("policy");
        return new MarketplaceDocumentEntry(
            ReadString(entry, "name"),
            MarketplaceEntrySource.Read(entry["source"]),
            entry["policy"] is JsonObject policy ? ReadString(policy, "installation") : null,
            fields);
    }

    internal static string? ReadString(JsonObject obj, string name) =>
        obj[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}

internal sealed record MarketplaceEntrySource(string? Kind, string? Path, string? Url, string? Ref, string? Sha)
{
    public const string LocalKind = "local";
    public const string UrlKind = "url";
    public const string GitSubdirKind = "git-subdir";

    public static MarketplaceEntrySource? Read(JsonNode? node) => node switch
    {
        JsonValue value when value.TryGetValue<string>(out var path) => new MarketplaceEntrySource(LocalKind, path, null, null, null),
        JsonObject source => new MarketplaceEntrySource(
            MarketplaceDocumentEntry.ReadString(source, "source"),
            MarketplaceDocumentEntry.ReadString(source, "path"),
            MarketplaceDocumentEntry.ReadString(source, "url"),
            MarketplaceDocumentEntry.ReadString(source, "ref"),
            MarketplaceDocumentEntry.ReadString(source, "sha")),
        _ => null
    };
}
