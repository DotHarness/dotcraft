using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class ModelCatalogPersistentReasoningTests
{
    [Fact]
    public void PersistentIsListedLastOnlyForModelsWhoseCatalogListsIt()
    {
        var items = ProviderContractMapper.BuildModelCatalogItems(
            new AppConfig(),
            providerId: null,
            ModelProviderProtocols.OpenAIResponses,
            endpoint: null,
            [
                new ModelCatalogEntry { Id = "gpt-6.3-astra" },
                new ModelCatalogEntry { Id = "gpt-6.2-sol" }
            ],
            includeUltra: true);

        var persistentModel = items[0].Reasoning.Value!;
        Assert.Equal(
            ["low", "medium", "high", "extraHigh", "max", "ultra", "persistent"],
            persistentModel.SupportedEfforts.Value!.Select(static option => option.Effort.Value));
        Assert.Equal("medium", persistentModel.DefaultEffort.Value);
        Assert.DoesNotContain(
            items[1].Reasoning.Value!.SupportedEfforts.Value!,
            static option => option.Effort.Value == "persistent");
    }

    [Fact]
    public void PersistentIsNotOfferedOnChatCompletions()
    {
        var items = ProviderContractMapper.BuildModelCatalogItems(
            new AppConfig(),
            providerId: null,
            ModelProviderProtocols.OpenAIChatCompletions,
            endpoint: null,
            [new ModelCatalogEntry { Id = "gpt-6.3-astra" }],
            includeUltra: false);

        Assert.DoesNotContain(
            items[0].Reasoning.Value!.SupportedEfforts.Value!,
            static option => option.Effort.Value == "persistent");
    }
}
