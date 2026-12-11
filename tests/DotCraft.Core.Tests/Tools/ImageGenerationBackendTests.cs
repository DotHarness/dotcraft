using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Contributions;
using DotCraft.Imaging;
using DotCraft.Security;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using ModelPreference = DotCraft.Configuration.ModelPreference;
using Xunit;

namespace DotCraft.Tests.Tools;

public sealed class ImageGenerationBackendTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "dotcraft-imagegen-backend-" + Guid.NewGuid().ToString("N"));

    public ImageGenerationBackendTests()
    {
        Directory.CreateDirectory(Path.Combine(_root, ".craft"));
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    private string DataPath => Path.Combine(_root, ".craft");

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task ConversationBackend_PublishesImagegenOnlyWhenItDeclaresImageGeneration(bool declared, bool expected)
    {
        var backend = new ImageBackend(declared);
        using var resolver = CreateResolver(backend);

        var registrations = await CreateSource(BackendChatConfig(), resolver).GetRegistrationsAsync(CreatePlanningContext());

        Assert.Equal(expected, registrations.Count == 1);
    }

    [Fact]
    public async Task ConversationBackend_KeepsImageGenerationWhenTheChatModelReplacesCapabilities()
    {
        var backend = new ImageBackend(true, maxReferences: 3) { ReplacesModelCapabilities = true };
        using var resolver = CreateResolver(backend);

        var registration = Assert.Single(
            await CreateSource(BackendChatConfig(), resolver).GetRegistrationsAsync(CreatePlanningContext()));
        var result = await registration.Binding.Runtime.InvokeAsync(CreateInvocationContext(),
            new JsonObject { ["prompt"] = "x", ["num_last_images_to_include"] = 4 });

        Assert.Contains("between 1 and 3", result.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ConfiguredBackendImageProvider_GeneratesWithoutAChatModelOrImageModel()
    {
        var backend = new ImageBackend(true);
        using var resolver = CreateResolver(backend);
        var config = OpenAIChatConfig();
        config.Providers["images"] = new AppConfig.ModelProviderConfig { BackendId = ImageBackend.Id };
        config.Tools.ImageGeneration.Provider = "images";

        var result = await InvokeAsync(config, resolver, new JsonObject { ["prompt"] = "a boat" });

        Assert.True(result.Success, result.Content);
        var (runtime, request) = Assert.Single(backend.Calls);
        Assert.Equal("images", runtime.ProviderId);
        Assert.Equal(string.Empty, request.Model);
        Assert.Equal("a boat", request.Prompt);
    }

    [Fact]
    public async Task BackendResult_IsSavedAndReturnedAsPng()
    {
        var backend = new ImageBackend(true) { Result = ImageFixture.Read("red-1.jpg") };
        using var resolver = CreateResolver(backend);

        var result = await InvokeAsync(BackendChatConfig(), resolver, new JsonObject { ["prompt"] = "red" });

        Assert.True(result.Success, result.Content);
        var saved = await File.ReadAllBytesAsync(Path.Combine(DataPath, "generated_images", "thread_1", "call_1.png"));
        Assert.True(ImageProcessor.TryIdentify(saved, out var info));
        Assert.Equal(ImageFormat.Png, info.Format);
        var output = Assert.IsType<DataContent>(result.ContentItems![0]);
        Assert.Equal("image/png", output.MediaType);
        Assert.Equal(saved, output.Data.ToArray());
    }

    [Fact]
    public async Task UnreadableBackendResult_FailsTheCall()
    {
        var backend = new ImageBackend(true) { Result = [1, 2, 3, 4] };
        using var resolver = CreateResolver(backend);

        var result = await InvokeAsync(BackendChatConfig(), resolver, new JsonObject { ["prompt"] = "x" });

        Assert.False(result.Success);
        Assert.Equal(ImageGenerationToolRuntime.FailedErrorCode, result.Error?.Code);
        Assert.False(Directory.Exists(Path.Combine(DataPath, "generated_images")));
    }

    [Fact]
    public async Task BackendReferenceLimit_BoundsReferenceImages()
    {
        var backend = new ImageBackend(true, maxReferences: 3);
        using var resolver = CreateResolver(backend);

        var result = await InvokeAsync(BackendChatConfig(), resolver,
            new JsonObject { ["prompt"] = "x", ["num_last_images_to_include"] = 4 });

        Assert.False(result.Success);
        Assert.Contains("between 1 and 3", result.Content, StringComparison.Ordinal);
        Assert.Empty(backend.Calls);
    }

    private async Task<ToolExecutionResult> InvokeAsync(AppConfig config, ModelBackendResolver resolver, JsonObject arguments)
    {
        var registration = Assert.Single(await CreateSource(config, resolver).GetRegistrationsAsync(CreatePlanningContext()));
        return await registration.Binding.Runtime.InvokeAsync(CreateInvocationContext(), arguments);
    }

    private ToolInvocationContext CreateInvocationContext() =>
        new("thread_1", "turn_1", "call_1", ToolInvocationAudience.Model,
            new ToolName("image_gen", "imagegen"),
            new ToolDefinitionId(ToolSourceKind.CoreNative, "image-generation", new SourceToolId("imagegen")),
            new RuntimeBindingId("native:image-generation:imagegen:1"), 1, DateTimeOffset.UtcNow,
            WorkspacePath: _root);

    private ModelBackendResolver CreateResolver(ImageBackend backend)
    {
        var contributions = new ContributionRegistry();
        contributions.Add<IModelBackendSource>(backend);
        return new ModelBackendResolver(new ModelProviderRegistry([]), contributions, Path.Combine(_root, "credentials"));
    }

    private static ImageGenerationToolSource CreateSource(AppConfig config, ModelBackendResolver resolver) =>
        new(config, new ChatClientRegistry(new ModelProviderRegistry([]), resolver),
            new AutoApproveApprovalService(), new PathBlacklist([]));

    private ToolPlanningContext CreatePlanningContext() =>
        new("thread_1", "turn_1", _root, DataPath, null, null, 1);

    private static AppConfig BackendChatConfig()
    {
        var config = new AppConfig
        {
            ProviderId = "images",
            ProviderPreferences = new() { ["images"] = new ModelPreference { Model = "chat-model" } }
        };
        config.Providers["images"] = new AppConfig.ModelProviderConfig { BackendId = ImageBackend.Id };
        return config;
    }

    private static AppConfig OpenAIChatConfig()
    {
        var config = new AppConfig
        {
            ProviderId = "openai",
            ProviderPreferences = new() { ["openai"] = new ModelPreference { Model = "gpt-5" } }
        };
        config.Providers["openai"] = new AppConfig.ModelProviderConfig
        {
            Protocol = ModelProviderProtocols.OpenAIResponses,
            ApiKey = "sk-test",
            SupportsImageGeneration = false
        };
        return config;
    }

    private sealed class ImageBackend(bool declared, int? maxReferences = null)
        : IModelBackendSource, IModelBackend, IModelProvider, IProviderImageGeneration, IProviderModelRuntimeResolver
    {
        public const string Id = "image-backend";

        public List<(EffectiveModelRuntime Runtime, ProviderImageRequest Request)> Calls { get; } = [];

        public byte[] Result { get; init; } = ImageFixture.Read("red-1.png");

        public bool ReplacesModelCapabilities { get; init; }

        public IModelBackend Backend => this;

        public ModelBackendDescriptor Descriptor => new(Id, "Image backend", "test", ["test"],
            [new ProviderAuthenticationMethod("cli", "CLI", "cli")],
            new ModelProviderCapabilities { ImageGeneration = declared, MaxImageGenerationReferences = maxReferences });

        public IReadOnlyCollection<string> Protocols => ["test"];

        public IModelProvider CreateProvider(ModelBackendContext context) => this;

        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) =>
            serviceType.IsInstanceOfType(this) ? this : null;

        public EffectiveModelRuntime ResolveRuntime(EffectiveModelRuntime runtime) =>
            ReplacesModelCapabilities ? runtime with { Capabilities = new ModelProviderCapabilities() } : runtime;

        public Task<ProviderImageResult> GenerateImageAsync(
            EffectiveModelRuntime runtime,
            ProviderImageRequest request,
            CancellationToken cancellationToken)
        {
            Calls.Add((runtime, request));
            return Task.FromResult(new ProviderImageResult(Result));
        }
    }
}
