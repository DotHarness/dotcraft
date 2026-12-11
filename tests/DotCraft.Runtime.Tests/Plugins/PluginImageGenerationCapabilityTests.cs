using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Runtime;
using Xunit;

namespace DotCraft.Tests.Runtime.Plugins;

public sealed class PluginImageGenerationCapabilityTests
{
    [Fact]
    public async Task GeneratedImageOfRealisticSize_CrossesThePluginBoundary()
    {
        var image = new byte[2 * 1024 * 1024];
        Random.Shared.NextBytes(image);
        var service = Adapt(new FakeImages { Result = new ProviderImageResult(image, "req_1", "gen_1") });

        var result = await service.GenerateImageAsync(Runtime, Request, CancellationToken.None);

        Assert.Equal(image, result.Image);
        Assert.Equal("req_1", result.ImagegenRequestId);
        Assert.Equal("gen_1", result.GenerationId);
    }

    [Fact]
    public async Task ProviderImageFailure_KeepsItsMessageAndRequestId()
    {
        var service = Adapt(new FakeImages
        {
            Error = new ProviderImageException("quota reached", "req_2", new InvalidOperationException("inner"))
        });

        var error = await Assert.ThrowsAsync<ProviderImageException>(() =>
            service.GenerateImageAsync(Runtime, Request, CancellationToken.None));

        Assert.Equal("quota reached", error.Message);
        Assert.Equal("req_2", error.ImagegenRequestId);
        Assert.Null(error.InnerException);
    }

    private static readonly EffectiveModelRuntime Runtime = new(
        "images", string.Empty, "test", "Images", string.Empty, string.Empty, 60, null, new ModelProviderCapabilities())
    {
        BackendId = "image-backend"
    };

    private static readonly ProviderImageRequest Request = new(string.Empty, "a boat", false, [], "turn_1");

    private static IProviderImageGeneration Adapt(FakeImages images)
    {
        Assert.True(PluginProviderCapabilities.Supports(typeof(IProviderImageGeneration)));
        var invocation = new PluginInvocation("test.plugin", "generation-1", new PluginCallGate());
        return (IProviderImageGeneration)PluginProviderCapabilities.Adapt(
            images, typeof(IProviderImageGeneration), invocation, "image-backend");
    }

    private sealed class FakeImages : IProviderImageGeneration
    {
        public ProviderImageResult? Result { get; init; }

        public Exception? Error { get; init; }

        public Task<ProviderImageResult> GenerateImageAsync(
            EffectiveModelRuntime runtime,
            ProviderImageRequest request,
            CancellationToken cancellationToken) =>
            Error is null ? Task.FromResult(Result!) : Task.FromException<ProviderImageResult>(Error);
    }
}
