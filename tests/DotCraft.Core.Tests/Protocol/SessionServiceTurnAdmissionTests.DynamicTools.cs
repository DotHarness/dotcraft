using System.Text.Json;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceTurnAdmissionTests
{
    [Fact]
    public async Task DynamicToolRebind_DoesNotBlockTurnInterruptWhileResourcesPrepare()
    {
        var timeout = TimeSpan.FromSeconds(10);
        var preparation = new AdmissionRefresher();
        await using var h = new AdmissionHarness(refresher: preparation);
        var thread = await h.CreateThreadAsync();
        preparation.Block = true;
        var drain = DrainAsync(h.Service.SubmitInputAsync(thread.Id, [new TextContent("first")]));
        var turn = Assert.Single(thread.Turns);

        var declaration = new ThreadDynamicToolDeclaration(
            null, null, "SaveNote", "Save a note.", JsonSerializer.SerializeToElement(new { type = "object" }), false, null);
        Task? rebind = null;
        try
        {
            await preparation.Entered.Task.WaitAsync(timeout);
            rebind = h.Service.UpdateThreadDynamicToolsAsync(thread.Id, [declaration]);

            await h.Service.CancelTurnAsync(thread.Id, turn.Id).WaitAsync(timeout);
            Assert.Contains(await drain.WaitAsync(timeout), item => item.EventType == SessionEventType.TurnCancelled);
        }
        finally
        {
            preparation.Release.TrySetResult();
            if (rebind is not null)
                await rebind.WaitAsync(timeout);
            await drain.WaitAsync(timeout);
        }

        Assert.Equal("SaveNote", Assert.Single(thread.DynamicToolDeclarations).Name);
    }
}
