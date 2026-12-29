using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceForkTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ForkThreadAsync_OwnsToolImagesEvenWithoutDisplayItems(bool checkpoint)
    {
        await using var factory = CreateAgentFactory();
        var service = CreateService(factory);
        var source = await service.CreateThreadAsync(MakeIdentity());
        AddCompletedTurn(source, "turn_001", "inspect", "ok");
        await _store.SaveThreadAsync(source);
        byte[] bytes = [137, 80, 78, 71, 13, 10, 26, 10, 99];
        var image = new DataContent(bytes, "image/png") { Name = "viewport.png" };
        var output = new ChatMessage(ChatRole.Tool,
            [new FunctionResultContent("capture", new List<AIContent> { image })]);
        if (checkpoint)
            await _store.AppendCompactionCheckpointAsync(source.Id, "turn_001", [output], "manual", "partial", 100, 10);
        else
            await _store.PersistModelHistoryAsync([output], source.Id, "turn_001", 0);

        var blob = Assert.Single(Directory.GetFiles(_tempDir, "*.blob", SearchOption.AllDirectories));
        var fork = await service.ForkThreadAsync(source.Id);
        await _store.FlushAndCloseAsync();
        _store.DeleteThread(source.Id);
        Assert.True(File.Exists(blob));

        await using var cold = new ThreadStore(_tempDir);
        var messages = await cold.LoadModelHistoryAsync(fork);
        var result = Assert.Single(messages.SelectMany(m => m.Contents).OfType<FunctionResultContent>());
        var restored = Assert.IsType<DataContent>(Assert.Single(Assert.IsAssignableFrom<IEnumerable<AIContent>>(result.Result)));
        Assert.Equal(bytes, restored.Data.ToArray());
        Assert.Equal("viewport.png", restored.Name);
        Assert.Equal("image/png", restored.MediaType);
        cold.DeleteThread(fork.Id);
        Assert.False(File.Exists(blob));
    }
}
