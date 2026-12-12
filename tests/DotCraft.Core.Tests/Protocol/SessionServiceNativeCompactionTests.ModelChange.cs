using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed partial class SessionServiceNativeCompactionTests
{
    [Fact]
    public async Task ModelChangeOnTheSameProvider_KeepsTheCompactedGeneration()
    {
        await using var factory = CreateFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("before-switch")]));
        await CompactAsync(service, thread.Id);
        var replacements = (await ReadRecordsAsync(thread.Id)).Count(record => record.ProviderHistoryReplaced != null);

        await SwitchModelAsync(service, thread.Id, "gpt-next");
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-switch")]));

        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        AssertContainsOnce(_provider.Requests[^1], "after-switch");
        var records = await ReadRecordsAsync(thread.Id);
        Assert.Equal(replacements, records.Count(record => record.ProviderHistoryReplaced != null));
        Assert.Equal("gpt-next", records.Last(record => record.ProviderHistoryItemsAppended != null)
            .ProviderHistoryItemsAppended!.Origin?.Model);
    }

    [Fact]
    public async Task DownshiftOverTheNewThreshold_CompactsWithThePreviousModel()
    {
        await using var factory = CreateDownshiftFactory();
        var service = CreateService(factory);
        var threadId = await RunLargeTurnAsync(service);

        await SwitchModelAsync(service, threadId, "gpt-small");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-downshift")]));

        Assert.Equal(["gpt-test"], _provider.Compactions.Select(request => request.Model));
        Assert.Contains("encrypted-test", _provider.Requests[^1]);
        Assert.Contains(await ReadRecordsAsync(threadId), record => record.ProviderHistoryReplaced?.Reason == "remote_compaction");
    }

    [Fact]
    public async Task DownshiftCompaction_FallsBackToTheNewModelWhenThePreviousOneFails()
    {
        await using var factory = CreateDownshiftFactory();
        var service = CreateService(factory);
        var threadId = await RunLargeTurnAsync(service);
        _provider.FailCompactionForModel = "gpt-test";

        await SwitchModelAsync(service, threadId, "gpt-small");
        await DrainAsync(service.SubmitInputAsync(threadId, [new TextContent("after-downshift")]));

        Assert.Equal(["gpt-test", "gpt-small"], _provider.Compactions.Select(request => request.Model));
        AssertContainsOnce(_provider.Requests[^1], "after-downshift");
        Assert.Contains(await ReadRecordsAsync(threadId), record => record.ProviderHistoryReplaced?.Reason == "remote_compaction");
    }

    [Fact]
    public async Task UpshiftOverTheNewThreshold_CompactsOnlyWithTheNewModel()
    {
        await using var factory = CreateDownshiftFactory();
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await SwitchModelAsync(service, thread.Id, "gpt-small");
        _provider.InputTokensNextResponse = 390_000;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("large-small-turn")]));
        Assert.Empty(_provider.Compactions);

        await SwitchModelAsync(service, thread.Id, "gpt-test");
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-upshift")]));

        Assert.Equal(["gpt-test"], _provider.Compactions.Select(request => request.Model));
    }

    [Fact]
    public async Task LocalSummaryDownshiftOverTheNewThreshold_CompactsWithThePreviousModel()
    {
        var craftPath = Path.Combine(_workspace, ".craft");
        Directory.CreateDirectory(craftPath);
        File.WriteAllText(Path.Combine(craftPath, "models.json"), """
            { "models": {
              "claude-large": { "contextWindow": 400000 },
              "claude-small": { "contextWindow": 120000 } } }
            """);
        await using var factory = CreateFactory(
            smallTail: true,
            configure: config =>
            {
                config.Providers["other"] = new AppConfig.ModelProviderConfig
                {
                    Protocol = ModelProviderProtocols.AnthropicMessages, ApiKey = "sk-ant-test", EndPoint = "https://127.0.0.1:9"
                };
                config.ProviderId = "other";
                config.ProviderPreferences["other"] = new ModelPreference { Model = "claude-large" };
                ModelCatalog.ApplyToConfig(config, globalConfigPath: null,
                    workspaceConfigPath: Path.Combine(craftPath, "config.json"));
            },
            otherProvider: _neutral);
        var service = CreateService(factory);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-1 " + new string('a', 360_000))]));
        _neutral.InputTokensNextResponse = 100_000;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("turn-2")]));
        var requestsBeforeSwitch = _neutral.RequestModels.Count;

        await SwitchModelAsync(service, thread.Id, "claude-small");
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("after-downshift")]));

        Assert.Equal(["claude-large", "claude-small"], _neutral.RequestModels.Skip(requestsBeforeSwitch));
        Assert.Contains(await ReadRecordsAsync(thread.Id), record => record.ContextCompacted != null);
    }

    private AgentFactory CreateDownshiftFactory()
    {
        var craftPath = Path.Combine(_workspace, ".craft");
        Directory.CreateDirectory(craftPath);
        File.WriteAllText(Path.Combine(craftPath, "models.json"), """
            { "models": {
              "gpt-test": { "contextWindow": 400000 },
              "gpt-small": { "contextWindow": 120000 } } }
            """);
        return CreateFactory(configure: config => ModelCatalog.ApplyToConfig(config, globalConfigPath: null,
            workspaceConfigPath: Path.Combine(craftPath, "config.json")));
    }

    private async Task<string> RunLargeTurnAsync(SessionService service)
    {
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            WorkspacePath = _workspace, ChannelName = "test", UserId = "user"
        });
        _provider.InputTokensNextResponse = 150_000;
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("large-turn")]));
        Assert.Empty(_provider.Compactions);
        return thread.Id;
    }

    private static async Task SwitchModelAsync(SessionService service, string threadId, string model)
    {
        var thread = await service.GetThreadAsync(threadId);
        var configuration = ThreadConfigurationCloner.Clone(thread.Configuration ?? new ThreadConfiguration());
        configuration.Model = model;
        await service.UpdateThreadConfigurationAsync(threadId, configuration);
    }
}
