using System.ComponentModel;
using System.Diagnostics;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace DotCraft.Hub;

internal static class HubProcessesApi
{
    public static void Map(
        IEndpointRouteBuilder app,
        ManagedAppServerRegistry appServers,
        Func<HttpRequest, IResult?> unauthorized,
        Func<Func<Task<IResult>>, Task<IResult>> protectedAsync)
    {
        app.MapGet("/v1/processes", async (HttpRequest request) =>
            unauthorized(request)
            ?? await protectedAsync(() => Task.FromResult(Results.Json(
                new HubProcessListResponse([.. Read(appServers)]),
                HubJson.Options))));
    }

    private static IEnumerable<HubProcessResponse> Read(ManagedAppServerRegistry appServers)
    {
        if (ReadMemory(Environment.ProcessId) is { } hubMemory)
            yield return new HubProcessResponse("hub", Environment.ProcessId, hubMemory);

        foreach (var appServer in appServers.List())
        {
            if (appServer is { State: HubAppServerStates.Running, Pid: { } pid } && ReadMemory(pid) is { } memory)
                yield return new HubProcessResponse("appServer", pid, memory);
        }
    }

    private static long? ReadMemory(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            return OperatingSystem.IsWindows() ? process.PrivateMemorySize64 : process.WorkingSet64;
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or Win32Exception)
        {
            return null;
        }
    }
}
