using System.Security.Cryptography;
using System.Text.Json.Serialization;
using DotCraft.Plugins;

namespace DotCraft.Sessions;

public sealed record ThreadImageReference(
    [property: JsonPropertyName("turnId")] string TurnId,
    [property: JsonPropertyName("itemId")] string ItemId,
    [property: JsonPropertyName("index")] int Index,
    [property: JsonPropertyName("mediaType")] string MediaType);

public sealed record ThreadImageContent(string DataBase64, string MediaType);

internal sealed class RolloutImageBlobStore(string botPath)
{
    public const string RefPrefix = "dotcraft-blob:sha256:";

    private readonly string _blobsRoot = Path.Combine(Path.GetFullPath(botPath), "attachments", "blobs");

    public static bool TryParseRef(string? value, out string sha256)
    {
        if (!string.IsNullOrEmpty(value)
            && value.StartsWith(RefPrefix, StringComparison.Ordinal)
            && value.Length == RefPrefix.Length + 64)
        {
            var hex = value.AsSpan(RefPrefix.Length);
            for (var i = 0; i < hex.Length; i++)
            {
                var c = hex[i];
                if (c is not ((>= '0' and <= '9') or (>= 'a' and <= 'f')))
                {
                    sha256 = string.Empty;
                    return false;
                }
            }
            sha256 = value[RefPrefix.Length..];
            return true;
        }

        sha256 = string.Empty;
        return false;
    }

    public static RolloutImageBlobStore? FromRolloutPath(string rolloutPath)
    {
        var statusDir = Path.GetDirectoryName(Path.GetFullPath(rolloutPath));
        var threadsDir = statusDir is null ? null : Path.GetDirectoryName(statusDir);
        var botPath = threadsDir is null ? null : Path.GetDirectoryName(threadsDir);
        return string.IsNullOrWhiteSpace(botPath) ? null : new RolloutImageBlobStore(botPath);
    }

    public string GetBlobPath(string sha256) =>
        Path.Combine(_blobsRoot, sha256[..2], sha256 + ".blob");

    public bool TryResolveBlobPath(string? value, out string path)
    {
        if (TryParseRef(value, out var sha256))
        {
            path = GetBlobPath(sha256);
            return true;
        }
        path = string.Empty;
        return false;
    }

    public string ExternalizeBase64(string base64)
    {
        if (string.IsNullOrWhiteSpace(base64) || TryParseRef(base64, out _))
            return base64;

        byte[] bytes;
        try
        {
            bytes = Convert.FromBase64String(base64);
        }
        catch (FormatException)
        {
            return base64;
        }

        return TryStore(bytes) ?? base64;
    }

    public string? TryStore(ReadOnlySpan<byte> bytes)
    {
        if (bytes.IsEmpty)
            return null;

        try
        {
            return Store(bytes);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private string Store(ReadOnlySpan<byte> bytes)
    {
        var sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes));
        var targetPath = GetBlobPath(sha256);
        if (!File.Exists(targetPath))
        {
            var dir = Path.GetDirectoryName(targetPath)!;
            Directory.CreateDirectory(dir);
            var tempPath = Path.Combine(dir, $".{sha256}.{Guid.NewGuid():N}.tmp");
            try
            {
                File.WriteAllBytes(tempPath, bytes);
                File.Move(tempPath, targetPath, overwrite: false);
            }
            catch (IOException) when (File.Exists(targetPath))
            {
            }
            finally
            {
                try
                {
                    if (File.Exists(tempPath))
                        File.Delete(tempPath);
                }
                catch
                {
                }
            }
        }

        return RefPrefix + sha256;
    }

    public byte[]? TryReadBytes(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        if (TryParseRef(value, out var sha256))
        {
            var path = GetBlobPath(sha256);
            if (!File.Exists(path))
                return null;
            try
            {
                return File.ReadAllBytes(path);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return null;
            }
        }

        try
        {
            return Convert.FromBase64String(value);
        }
        catch (FormatException)
        {
            return null;
        }
    }

    public string? TryReadBase64(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        if (!TryParseRef(value, out _))
            return value;

        var bytes = TryReadBytes(value);
        return bytes is { Length: > 0 } ? Convert.ToBase64String(bytes) : null;
    }

    public static IEnumerable<string> ExtractBlobPaths(RolloutImageBlobStore blobStore, SessionItem item)
    {
        switch (item.Payload)
        {
            case ImageGenerationPayload image when blobStore.TryResolveBlobPath(image.Result, out var path):
                yield return path;
                break;
            case ToolResultPayload tool when tool.ContentItems is { Count: > 0 }:
                foreach (var content in tool.ContentItems)
                {
                    if (string.Equals(content.Type, "image", StringComparison.OrdinalIgnoreCase)
                        && blobStore.TryResolveBlobPath(content.DataBase64, out var path))
                        yield return path;
                }
                break;
            case McpToolCallPayload mcp when mcp.ModelContentItems is { Count: > 0 }:
                foreach (var content in mcp.ModelContentItems)
                {
                    if (string.Equals(content.Type, "image", StringComparison.OrdinalIgnoreCase)
                        && blobStore.TryResolveBlobPath(content.DataBase64, out var path))
                        yield return path;
                }
                break;
            case DynamicToolCallPayload dynamic when dynamic.ContentItems is { Count: > 0 }:
                foreach (var content in dynamic.ContentItems)
                {
                    if (string.Equals(content.Type, "image", StringComparison.OrdinalIgnoreCase)
                        && blobStore.TryResolveBlobPath(content.DataBase64, out var path))
                        yield return path;
                }
                break;
        }
    }

    public static ThreadImageContent? TryExtractImage(
        RolloutImageBlobStore? blobStore,
        SessionItem item,
        int index)
    {
        if (index < 0)
            return null;

        switch (item.Payload)
        {
            case ImageGenerationPayload image:
                if (index != 0 || string.IsNullOrWhiteSpace(image.Result))
                    return null;
                var generated = blobStore is not null ? blobStore.TryReadBase64(image.Result) : image.Result;
                if (string.IsNullOrWhiteSpace(generated) || TryParseRef(generated, out _))
                    return null;
                return new ThreadImageContent(generated, string.IsNullOrWhiteSpace(image.MediaType) ? "image/png" : image.MediaType);

            case ToolResultPayload tool:
                return ExtractContentImage(blobStore, tool.ContentItems, index);

            case McpToolCallPayload mcp:
                return ExtractContentImage(blobStore, mcp.ModelContentItems, index);

            case DynamicToolCallPayload dynamic:
                return ExtractContentImage(blobStore, dynamic.ContentItems, index);

            default:
                return null;
        }
    }

    private static ThreadImageContent? ExtractContentImage(
        RolloutImageBlobStore? blobStore,
        IReadOnlyList<PluginFunctionContentItem>? contentItems,
        int index)
    {
        if (contentItems is null || index >= contentItems.Count)
            return null;
        var content = contentItems[index];
        if (!string.Equals(content.Type, "image", StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrWhiteSpace(content.DataBase64))
            return null;
        var base64 = blobStore is not null ? blobStore.TryReadBase64(content.DataBase64) : content.DataBase64;
        if (string.IsNullOrWhiteSpace(base64) || TryParseRef(base64, out _))
            return null;
        return new ThreadImageContent(base64, string.IsNullOrWhiteSpace(content.MediaType) ? "image/png" : content.MediaType);
    }
}
