using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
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

    internal static long? ReadMemory(int pid)
    {
        if (OperatingSystem.IsWindows())
            return ReadWindowsPrivateBytes(pid);

        try
        {
            using var process = Process.GetProcessById(pid);
            return process.WorkingSet64;
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or Win32Exception)
        {
            return null;
        }
    }

    // Avoids Process.GetProcessById, which snapshots every Windows process/thread on each poll and defeats idle GC reclaim.
    private static long? ReadWindowsPrivateBytes(int pid)
    {
        const uint ProcessQueryLimitedInformation = 0x1000;
        var isCurrent = pid == Environment.ProcessId;
        var handle = isCurrent
            ? GetCurrentProcess()
            : OpenProcess(ProcessQueryLimitedInformation, bInheritHandle: false, pid);
        if (handle == IntPtr.Zero)
            return null;

        try
        {
            var counters = new ProcessMemoryCountersEx
            {
                Cb = (uint)Marshal.SizeOf<ProcessMemoryCountersEx>()
            };
            return K32GetProcessMemoryInfo(handle, out counters, counters.Cb)
                ? checked((long)counters.PrivateUsage)
                : null;
        }
        finally
        {
            if (!isCurrent)
                CloseHandle(handle);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessMemoryCountersEx
    {
        public uint Cb;
        public uint PageFaultCount;
        public nuint PeakWorkingSetSize;
        public nuint WorkingSetSize;
        public nuint QuotaPeakPagedPoolUsage;
        public nuint QuotaPagedPoolUsage;
        public nuint QuotaPeakNonPagedPoolUsage;
        public nuint QuotaNonPagedPoolUsage;
        public nuint PagefileUsage;
        public nuint PeakPagefileUsage;
        public nuint PrivateUsage;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool K32GetProcessMemoryInfo(
        IntPtr process,
        out ProcessMemoryCountersEx ppsmemCounters,
        uint cb);
}
