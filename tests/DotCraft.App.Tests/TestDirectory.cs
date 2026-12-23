namespace DotCraft.Tests;

internal static class TestDirectory
{
    /// <summary>Deletes a directory, retrying because Windows can release a stopped process's handles after its exit.</summary>
    public static void Delete(string path)
    {
        var deadline = Environment.TickCount64 + 10_000;
        while (Directory.Exists(path))
        {
            try
            {
                Directory.Delete(path, recursive: true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       && Environment.TickCount64 < deadline)
            {
                Thread.Sleep(50);
            }
        }
    }
}
