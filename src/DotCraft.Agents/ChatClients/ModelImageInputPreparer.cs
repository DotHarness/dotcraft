using Microsoft.Extensions.AI;
using DotCraft.Imaging;

namespace DotCraft.Agents;

public static class ModelImageInputPreparer
{
    internal const string CouldNotProcessPlaceholder = "image content omitted because it could not be processed";
    internal const string TooLargePlaceholder = "image content omitted because it exceeded the supported size limit";
    public const string ToolResultImagesMarker = "[Image content from tool results — attached for vision analysis.]";
    private const int MaxInputBytes = 64 * 1024 * 1024;

    private static readonly PreparedImageCache Cache = new(maxEntries: 1024, maxBytes: 64 * 1024 * 1024);

    public static bool IsImageMediaType(string? mediaType) =>
        mediaType?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true;

    public static bool IsSupportedRemoteImageMediaType(string? mediaType) =>
        NormalizeMediaType(mediaType) is "image/png" or "image/jpeg" or "image/webp" or "image/gif";

    public static PreparedModelImageInput Prepare(DataContent source)
    {
        if (!IsImageMediaType(source.MediaType))
            return PreparedModelImageInput.Placeholder(CouldNotProcessPlaceholder);
        if (source.Data.Length == 0 || source.Data.Length > MaxInputBytes)
            return PreparedModelImageInput.Placeholder(TooLargePlaceholder);

        var entry = Cache.GetOrAdd(source.Data.Span, PrepareImage);
        return entry.MediaType is null
            ? PreparedModelImageInput.Placeholder(entry.Placeholder!)
            : PreparedModelImageInput.Image(
                CopyMetadata(source, new DataContent(entry.Reencoded ?? source.Data, entry.MediaType)));
    }

    private static PreparedImageCache.Entry PrepareImage(ReadOnlySpan<byte> source)
    {
        if (!ImageProcessor.TryIdentify(source, out var info))
            return new(null, null, CouldNotProcessPlaceholder);

        var (width, height) = ModelImageSizing.Fit(info.Size.Width, info.Size.Height);
        var target = new ImageSize(width, height);
        var format = info.Format is ImageFormat.Png or ImageFormat.Jpeg or ImageFormat.Webp ? info.Format : ImageFormat.Png;
        var result = ImageProcessor.Process(source, new(format) { TargetSize = target });
        if (!result.IsSuccess)
            return new(null, null, result.Error == ImageError.LimitExceeded ? TooLargePlaceholder : CouldNotProcessPlaceholder);
        var preserved = format == info.Format && target == info.Size;
        return new(result.Image.MediaType, preserved ? null : (ReadOnlyMemory<byte>?)result.Image.Data, null);
    }

    private static DataContent CopyMetadata(DataContent source, DataContent prepared)
    {
        if (source.AdditionalProperties is not { Count: > 0 } additionalProperties)
            return prepared;
        prepared.AdditionalProperties ??= new AdditionalPropertiesDictionary();
        foreach (var (key, value) in additionalProperties)
            prepared.AdditionalProperties[key] = value;
        return prepared;
    }

    private static string NormalizeMediaType(string? mediaType) =>
        string.IsNullOrWhiteSpace(mediaType) ? "application/octet-stream" : mediaType.Trim().ToLowerInvariant();

    public sealed record PreparedModelImageInput(DataContent? Content, string? PlaceholderText)
    {
        public bool HasImage => Content != null;
        public static PreparedModelImageInput Image(DataContent content) => new(content, null);
        public static PreparedModelImageInput Placeholder(string text) => new(null, text);
    }
}
