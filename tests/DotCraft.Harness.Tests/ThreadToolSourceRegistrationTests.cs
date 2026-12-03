using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Harness;
using DotCraft.Tools;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace DotCraft.Tests.Harness;

public sealed class ThreadToolSourceRegistrationTests
{
    [Fact]
    public async Task HostStartupRejectsDistinctSourcesWithDuplicateIds()
    {
        var workspace = Path.Combine(Path.GetTempPath(), $"dotcraft-thread-tools-{Guid.NewGuid():N}");
        try
        {
            var builder = Host.CreateApplicationBuilder();
            builder.Services.AddDotCraftHarness(new AppConfig
            {
                ProviderId = "test",
                ProviderPreferences = { ["test"] = new ModelPreference { Model = "test-model" } },
                Providers = { ["test"] = new AppConfig.ModelProviderConfig { Protocol = ModelProviderProtocols.OpenAI, ApiKey = "test-key" } }
            }, options =>
            {
                options.WorkspacePath = workspace;
                options.AddThreadToolSource<FirstSource>();
                options.AddThreadToolSource<SecondSource>();
            });

            using var host = builder.Build();
            var error = await Assert.ThrowsAsync<InvalidOperationException>(() => host.StartAsync());
            Assert.Contains("game.companion", error.Message, StringComparison.Ordinal);
        }
        finally
        {
            if (Directory.Exists(workspace))
                Directory.Delete(workspace, recursive: true);
        }
    }

    private sealed class FirstSource : CompanionSource;
    private sealed class SecondSource : CompanionSource;

    private abstract class CompanionSource : IToolSource
    {
        public string SourceId => "game.companion";

        public ValueTask<IReadOnlyList<ToolRegistration>> GetRegistrationsAsync(
            ToolPlanningContext context,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<IReadOnlyList<ToolRegistration>>([]);
    }
}
