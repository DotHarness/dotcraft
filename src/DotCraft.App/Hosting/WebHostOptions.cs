using Microsoft.AspNetCore.Builder;

namespace DotCraft.Hosting;

internal static class WebHostOptions
{
    // The default content root is the current directory, so a host would load and recursively watch the user's workspace.
    public static WebApplicationOptions Create() => new()
    {
        ContentRootPath = AppContext.BaseDirectory,
        Args = ["--hostBuilder:reloadConfigOnChange=false"]
    };
}
