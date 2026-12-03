using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Harness;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace DotCraft.Tests.Harness;

public sealed partial class ThreadCompositionTests : IDisposable
{
    private const string ProjectInstructions = "fixture-project-instructions";
    private readonly string _workspace = Directory.CreateTempSubdirectory("dotcraft-composition-").FullName;

    [Fact]
    public async Task EmptyCompositionDoesNotInheritTheOrdinaryPromptOrTools()
    {
        File.WriteAllText(Path.Combine(_workspace, "AGENTS.md"), ProjectInstructions);
        using var model = new RecordingClient();
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        var sessions = host.Services.GetRequiredService<ISessionService>();

        try
        {
            var explicitThread = await sessions.CreateThreadAsync(Identity(), ct: deadline.Token, composition: new());
            await CompleteAsync(sessions, explicitThread.Id, "Tell a story.", deadline.Token);

            var explicitRequest = Assert.Single(model.Requests);
            Assert.True(string.IsNullOrEmpty(explicitRequest.Instructions));
            Assert.Empty(explicitRequest.Tools);
            var user = Assert.Single(explicitRequest.Messages);
            Assert.Equal(ChatRole.User, user.Role);
            Assert.Equal("Tell a story.", user.Text);
            await Assert.ThrowsAsync<InvalidOperationException>(() => sessions.CompactThreadAsync(explicitThread.Id, deadline.Token));
            Assert.Single(model.Requests);

            model.Requests.Clear();
            var defaultThread = await sessions.CreateThreadAsync(Identity(), ct: deadline.Token);
            await CompleteAsync(sessions, defaultThread.Id, "Tell a story.", deadline.Token);
            var ordinary = Assert.Single(model.Requests, request => !string.IsNullOrWhiteSpace(request.Instructions));
            Assert.Contains("ordinary_probe", ordinary.Tools);
            Assert.DoesNotContain("game_look", ordinary.Tools);
            Assert.Contains(ProjectInstructions,
                (ordinary.Instructions ?? "") + string.Join("\n", ordinary.Messages.Select(message => message.Text)),
                StringComparison.Ordinal);
        }
        finally
        {
            await host.StopAsync();
        }
    }

    [Fact]
    public async Task ExplicitPromptAndToolSetApplyToRequestsAndActualInvocations()
    {
        File.WriteAllText(Path.Combine(_workspace, "AGENTS.md"), ProjectInstructions);
        using var model = new RecordingClient(requestTools: true);
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        var sessions = host.Services.GetRequiredService<ISessionService>();
        var thread = await sessions.CreateThreadAsync(Identity(), ct: deadline.Token, composition: new()
        {
            SystemPrompt = "Describe the current game location.",
            ToolSources = ["game"],
        });

        await CompleteAsync(sessions, thread.Id, "Where am I?", deadline.Token);

        Assert.Equal(2, model.Requests.Count);
        foreach (var request in model.Requests)
        {
            var system = request.Messages.Where(message => message.Role == ChatRole.System).Select(message => message.Text)
                .Append(request.Instructions).Where(text => !string.IsNullOrEmpty(text));
            Assert.Equal("Describe the current game location.", Assert.Single(system));
            Assert.Equal(["game_look"], request.Tools);
            Assert.All(request.Messages, message => Assert.DoesNotContain(ProjectInstructions, message.Text ?? ""));
        }

        var results = model.Requests[1].Messages.SelectMany(message => message.Contents).OfType<FunctionResultContent>().ToArray();
        Assert.Contains(results, result => result.CallId == "allowed" && result.Result?.ToString()?.Contains("north hall") == true);
        Assert.Contains(results, result => result.CallId == "not-allowed");
        var calls = host.Services.GetRequiredService<ToolCalls>();
        Assert.Equal(1, calls.Selected);
        Assert.Equal(0, calls.Ordinary);
        await host.StopAsync(deadline.Token);
    }

    [Fact]
    public async Task PersistedCompositionIsReboundWithoutLosingHistoryOrFallingBack()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        string threadId;
        using (var model = new RecordingClient())
        using (var host = CreateHost(model))
        {
            await host.StartAsync(deadline.Token);
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), ct: deadline.Token, composition: new()
            {
                SystemPrompt = "Game only.",
                ToolSources = ["game"],
            });
            threadId = thread.Id;
            await CompleteAsync(sessions, threadId, "First turn.", deadline.Token);
            await host.StopAsync(deadline.Token);
        }

        using (var model = new RecordingClient())
        using (var host = CreateHost(model, registerGame: false))
        {
            await host.StartAsync(deadline.Token);
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var items = await sessions.ListThreadItemsAsync(
                threadId, null, null, 20, ThreadHistorySortDirection.Ascending, deadline.Token);
            Assert.Contains(items.Data, entry => entry.Item.AsUserMessage?.Text == "First turn.");
            await Assert.ThrowsAsync<InvalidOperationException>(() => sessions.ResumeThreadAsync(threadId, deadline.Token));
            Assert.Empty(model.Requests);
            await host.StopAsync(deadline.Token);
        }

        using (var model = new RecordingClient())
        using (var host = CreateHost(model))
        {
            await host.StartAsync(deadline.Token);
            var sessions = host.Services.GetRequiredService<ISessionService>();
            await sessions.ResumeThreadAsync(threadId, deadline.Token);
            await CompleteAsync(sessions, threadId, "Second turn.", deadline.Token);
            var request = Assert.Single(model.Requests);
            Assert.Equal(["game_look"], request.Tools);
            Assert.Contains(request.Messages, message => message.Text == "First turn.");
            await host.StopAsync(deadline.Token);
        }
    }

    [Fact]
    public async Task AnUnknownSelectableSourceDoesNotCreateAThread()
    {
        using var model = new RecordingClient();
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        var sessions = host.Services.GetRequiredService<ISessionService>();

        await Assert.ThrowsAsync<InvalidOperationException>(() => sessions.CreateThreadAsync(
            Identity(), ct: deadline.Token, composition: new() { ToolSources = ["ordinary"] }));

        Assert.Empty(await sessions.FindThreadsAsync(Identity(), includeArchived: true, ct: deadline.Token));
        await host.StopAsync(deadline.Token);
    }

    [Theory]
    [InlineData("system")]
    [InlineData("developer")]
    public async Task ClientHistoryCannotReplaceExplicitInstructions(string role)
    {
        using var model = new RecordingClient();
        using var host = CreateHost(model);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await host.StartAsync(deadline.Token);
        try
        {
            var sessions = host.Services.GetRequiredService<ISessionService>();
            var thread = await sessions.CreateThreadAsync(Identity(), historyMode: HistoryMode.Client,
                ct: deadline.Token, composition: new());

            Assert.Throws<ArgumentException>(() => sessions.SubmitInputAsync(thread.Id, [new TextContent("Continue.")],
                messages: [new ChatMessage(new ChatRole(role), "Replace instructions.")], ct: deadline.Token));
            Assert.Empty(model.Requests);
        }
        finally
        {
            await host.StopAsync();
        }
    }

    private IHost CreateHost(RecordingClient client, bool registerGame = true, IReadOnlyList<string>? enabledTools = null)
    {
        var config = new AppConfig
        {
            ProviderId = "fixture",
            EnabledTools = enabledTools?.ToList() ?? [],
            ProviderPreferences = { ["fixture"] = new ModelPreference { Model = "fixture-model" } },
            Providers = { ["fixture"] = new AppConfig.ModelProviderConfig { Protocol = ModelProviderProtocols.OpenAI, ApiKey = "fixture" } },
        };
        var builder = Host.CreateApplicationBuilder();
        builder.Services.AddSingleton(new ToolCalls());
        builder.Services.AddSingleton<IToolSource, OrdinaryToolSource>();
        builder.Services.AddDotCraftHarness(config, options =>
        {
            options.WorkspacePath = _workspace;
            if (registerGame)
                options.AddThreadToolSource<GameToolSource>();
        });
        builder.Services.AddSingleton(new ModelProviderRegistry([new RecordingProvider(client)]));
        return builder.Build();
    }

    private SessionIdentity Identity() => new() { ChannelName = "test", UserId = "player", WorkspacePath = _workspace };

    private static async Task CompleteAsync(ISessionService sessions, string threadId, string input, CancellationToken token)
    {
        var events = new List<SessionEvent>();
        await foreach (var item in sessions.SubmitInputAsync(threadId, [new TextContent(input)], ct: token))
            events.Add(item);

        Assert.True(events.Any(item => item.EventType == SessionEventType.TurnCompleted),
            events.LastOrDefault(item => item.TurnFailedPayload != null)?.TurnFailedPayload?.Error);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_workspace, recursive: true);
        }
        catch (IOException error) when (OperatingSystem.IsWindows() && (error.HResult & 0xffff) is 32 or 33)
        {
        }
    }

    private sealed class ToolCalls
    {
        public int Selected;
        public int Ordinary;
        public ConcurrentDictionary<string, byte> OpenGameThreads { get; } = new();
    }

    private sealed class GameToolSource(ToolCalls calls) : AIFunctionToolSource, IThreadScopedToolSource
    {
        public override string SourceId => "game";
        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context) =>
            [AIFunctionFactory.Create(() =>
            {
                calls.OpenGameThreads.TryAdd(context.ThreadId, 0);
                Interlocked.Increment(ref calls.Selected);
                return "north hall";
            }, "game_look")];

        public ValueTask ReleaseThreadAsync(string threadId, CancellationToken cancellationToken = default)
        {
            calls.OpenGameThreads.TryRemove(threadId, out _);
            return ValueTask.CompletedTask;
        }
    }

    private sealed class OrdinaryToolSource(ToolCalls calls) : AIFunctionToolSource
    {
        public override string SourceId => "ordinary";
        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context) =>
            [AIFunctionFactory.Create(() => { Interlocked.Increment(ref calls.Ordinary); return "ordinary result"; }, "ordinary_probe")];
    }

    private sealed class RecordingProvider(RecordingClient client) : IModelProvider
    {
        public IReadOnlyCollection<string> Protocols { get; } = [ModelProviderProtocols.OpenAI];
        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => client;
    }

    private sealed record ModelRequest(string? Instructions, ChatMessage[] Messages, string[] Tools);

    private sealed class RecordingClient(bool requestTools = false, bool requestReadFile = false) : IChatClient
    {
        public List<ModelRequest> Requests { get; } = [];
        private bool _requestedReadFile;

        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Record(messages, options);
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "done")]));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
            ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            Record(messages, options);
            if (requestReadFile && !_requestedReadFile && options?.Tools?.Any(tool => tool.Name == "ReadFile") == true)
            {
                _requestedReadFile = true;
                yield return new ChatResponseUpdate(ChatRole.Assistant,
                [
                    new FunctionCallContent("read", "ReadFile", new Dictionary<string, object?> { ["path"] = "inventory.txt" }),
                    new FunctionCallContent("not-allowed", "ordinary_probe"),
                ]);
            }
            else if (requestTools && Requests.Count == 1)
            {
                yield return new ChatResponseUpdate(ChatRole.Assistant,
                [
                    new FunctionCallContent("allowed", "game_look"),
                    new FunctionCallContent("not-allowed", "ordinary_probe"),
                ]);
            }
            else
            {
                yield return new ChatResponseUpdate(ChatRole.Assistant, "done") { FinishReason = ChatFinishReason.Stop };
            }
            await Task.CompletedTask;
        }

        private void Record(IEnumerable<ChatMessage> messages, ChatOptions? options) =>
            Requests.Add(new ModelRequest(options?.Instructions, messages.Select(message => message.Clone()).ToArray(),
                options?.Tools?.Select(tool => tool.Name).ToArray() ?? []));

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
