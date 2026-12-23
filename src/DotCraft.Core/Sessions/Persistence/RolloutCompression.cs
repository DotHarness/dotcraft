using System.IO.Compression;
using System.Runtime.CompilerServices;
using System.Text;

namespace DotCraft.Sessions;

public static class RolloutCompression
{
    internal const string PlainExtension = ".jsonl";
    internal const string CompressedExtension = ".jsonl.gz";

    internal static readonly TimeSpan DefaultMinRolloutAge = TimeSpan.FromDays(7);

    internal static bool IsCompressedPath(string path) =>
        path.EndsWith(CompressedExtension, StringComparison.OrdinalIgnoreCase);

    internal static bool IsRolloutPath(string path) =>
        path.EndsWith(PlainExtension, StringComparison.OrdinalIgnoreCase)
        || IsCompressedPath(path);

    internal static string GetPlainPath(string path) =>
        IsCompressedPath(path) ? path[..^3] : path;

    internal static string GetCompressedPath(string path) =>
        IsCompressedPath(path) ? path : path + ".gz";

    public static string GetLogicalFileName(string path) =>
        Path.GetFileName(GetPlainPath(path));

    public static Stream OpenReadStream(string path, int bufferSize = 64 * 1024, bool useAsync = true)
    {
        var options = useAsync
            ? FileOptions.Asynchronous | FileOptions.SequentialScan
            : FileOptions.SequentialScan;
        var fileStream = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete,
            bufferSize,
            options);
        return IsCompressedPath(path)
            ? new GZipStream(fileStream, CompressionMode.Decompress, leaveOpen: false)
            : fileStream;
    }

    public static async IAsyncEnumerable<string> ReadLinesAsync(
        string path,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        await using var stream = OpenReadStream(path, bufferSize: 64 * 1024, useAsync: true);
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        while (await reader.ReadLineAsync(ct).ConfigureAwait(false) is { } line)
            yield return line;
    }

    internal static string MaterializeForWrite(string path)
    {
        if (!IsCompressedPath(path))
            return path;

        var plainPath = GetPlainPath(path);
        if (!File.Exists(path) && File.Exists(plainPath))
            return plainPath;

        var lastWriteUtc = File.GetLastWriteTimeUtc(path);
        var tempPath = plainPath + ".decompress." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var input = OpenReadStream(path, bufferSize: 64 * 1024, useAsync: false))
            using (var output = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 64 * 1024))
            {
                input.CopyTo(output);
                output.Flush(flushToDisk: true);
            }

            File.SetLastWriteTimeUtc(tempPath, lastWriteUtc);
            File.Move(tempPath, plainPath, overwrite: true);
            File.Delete(path);
            return plainPath;
        }
        catch
        {
            TryDeleteQuietly(tempPath);
            throw;
        }
    }

    internal static bool TryCompressFile(
        string plainPath,
        out string compressedPath,
        out long plainLength,
        out long compressedLength)
    {
        compressedPath = GetCompressedPath(plainPath);
        plainLength = 0;
        compressedLength = 0;

        if (!File.Exists(plainPath) || File.Exists(compressedPath))
            return false;

        var info = new FileInfo(plainPath);
        plainLength = info.Length;
        if (plainLength == 0)
            return false;

        var lastWriteUtc = info.LastWriteTimeUtc;
        var tempPath = compressedPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        var moved = false;
        try
        {
            using (var input = new FileStream(plainPath, FileMode.Open, FileAccess.Read, FileShare.Read, 64 * 1024, FileOptions.SequentialScan))
            using (var output = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 64 * 1024))
            {
                using (var gzip = new GZipStream(output, CompressionLevel.Optimal, leaveOpen: true))
                    input.CopyTo(gzip);
                output.Flush(flushToDisk: true);
            }

            if (CountDecompressedBytes(tempPath) != plainLength)
            {
                TryDeleteQuietly(tempPath);
                return false;
            }

            File.SetLastWriteTimeUtc(tempPath, lastWriteUtc);
            compressedLength = new FileInfo(tempPath).Length;
            File.Move(tempPath, compressedPath, overwrite: false);
            moved = true;
            File.Delete(plainPath);
            return true;
        }
        catch
        {
            TryDeleteQuietly(moved ? compressedPath : tempPath);
            return false;
        }
    }

    private static long CountDecompressedBytes(string gzipPath)
    {
        using var file = new FileStream(gzipPath, FileMode.Open, FileAccess.Read, FileShare.Read, 64 * 1024, FileOptions.SequentialScan);
        using var gzip = new GZipStream(file, CompressionMode.Decompress, leaveOpen: false);
        var buffer = new byte[64 * 1024];
        long total = 0;
        while (true)
        {
            var read = gzip.Read(buffer, 0, buffer.Length);
            if (read == 0)
                return total;
            total += read;
        }
    }

    private static void TryDeleteQuietly(string path)
    {
        try
        {
            if (File.Exists(path))
                File.Delete(path);
        }
        catch
        {
        }
    }
}
