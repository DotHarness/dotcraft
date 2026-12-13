using System.Reflection;
using System.Text.Json.Nodes;
using DotCraft.AppServer;
using DotCraft.Automations;
using DotCraft.Channels;
using DotCraft.Channels.Messaging;
using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Sessions;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging.Abstractions;
using Contract = DotCraft.Protocol.AppServer;
using SessionThread = DotCraft.Sessions.SessionThread;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed partial class ChannelDeliveryTests
{
    [Fact]
    public async Task ChannelToolSource_DispatchesWithQualifiedIdentityAndOriginalCallId()
    {
        var registry = new ChannelRuntimeRegistry();
        var host = CreateHost("telegram");
        const string preview = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        var transport = new StubTransport(new PluginFunctionInvocationResult
        {
            Success = true,
            ContentItems =
            [
                new PluginFunctionContentItem { Type = "text", Text = "Export preview." },
                new PluginFunctionContentItem { Type = "image", MediaType = "image/png", DataBase64 = preview }
            ]
        });
        AttachFakeAdapter(host, transport, CreateToolAdapterConnection(
            "telegram",
            [
                new PluginFunctionDescriptor
                {
                    PluginId = "channel:telegram", Namespace = "channel",
                    Name = "TelegramExportChatHistory",
                    Description = "Export the current Telegram chat history to a file.",
                    RequiresChatContext = true,
                    InputSchema = new JsonObject
                    {
                        ["type"] = "object",
                        ["properties"] = new JsonObject
                        {
                            ["fileName"] = new JsonObject { ["type"] = "string" }
                        },
                        ["required"] = new JsonArray("fileName")
                    }
                }
            ]));
        registry.Register(host);
        var thread = new SessionThread
        {
            Id = "thread_m1",
            WorkspacePath = _tempDir,
            OriginChannel = "telegram",
            ChannelContext = "chat_123",
            UserId = "user_42",
            Status = ThreadStatus.Active
        };
        var provider = new ChannelToolProvider(new ChatBindingResolver(registry));
        var source = Assert.Single(provider.CreateToolSourcesForThread(thread));
        var planning = new ToolPlanningContext(
            thread.Id,
            "turn_m1",
            _tempDir,
            Path.Combine(_tempDir, ".craft"),
            null,
            [],
            1);
        var snapshot = await new EffectiveToolSnapshotBuilder().BuildAsync([source], planning);
        var definition = Assert.Single(snapshot.ModelVisibleDefinitions);
        Assert.Equal(new ToolName("channel", "TelegramExportChatHistory"), definition.Name);
        Assert.Equal("channel:telegram", definition.Id.SourceId);

        var providerName = snapshot.ProviderFlatNames[definition.Name];
        var result = await new ToolDispatcher().DispatchProviderFlatCallAsync(
            snapshot,
            providerName,
            new JsonObject { ["fileName"] = "report.pdf" },
            new ToolInvocationRequest(
                thread.Id,
                "turn_m1",
                "provider-call-42",
                ToolInvocationAudience.Model));

        Assert.True(result.Success);
        Assert.Contains("Export preview.", result.Content);
        Assert.Collection(result.ContentItems!,
            item => Assert.Equal("Export preview.", Assert.IsType<TextContent>(item).Text),
            item => Assert.Equal(Convert.FromBase64String(preview), Assert.IsType<DataContent>(item).Data.ToArray()));
        var toolParams = Assert.IsType<Contract.ChannelToolCallParams>(transport.LastParams);
        Assert.Equal("provider-call-42", toolParams.CallId.Value);
        var toolContext = Assert.IsType<Contract.ChannelToolCallContext>(toolParams.Context.Value);
        Assert.Equal("chat_123", toolContext.ChannelContext.Value);
        Assert.Equal("user_42", toolContext.SenderId.Value);
    }

    [Fact]
    public async Task ChannelToolSource_ReconnectDoesNotRetargetFrozenSnapshot()
    {
        var sessionService = new FakeSessionService();
        var registry = new ChannelRuntimeRegistry();
        var host = CreateHost("feishu", sessionService);
        registry.Register(host);
        var descriptor = ReadResourceTool();
        var firstTransport = new StubTransport(new PluginFunctionInvocationResult
        {
            Success = true,
            ContentItems = [new PluginFunctionContentItem { Type = "text", Text = "first" }]
        });
        AttachFakeAdapter(host, firstTransport, CreateToolAdapterConnection("feishu", [descriptor]));

        var thread = new SessionThread
        {
            Id = "thread_reconnect",
            WorkspacePath = _tempDir,
            OriginChannel = "feishu",
            ChannelContext = "chat_1",
            Status = ThreadStatus.Active
        };
        var provider = new ChannelToolProvider(new ChatBindingResolver(registry));
        var firstSource = Assert.Single(provider.CreateToolSourcesForThread(thread));
        var firstSnapshot = await new EffectiveToolSnapshotBuilder().BuildAsync(
            [firstSource],
            new ToolPlanningContext(thread.Id, "turn_1", _tempDir, Path.Combine(_tempDir, ".craft"), null, [], 1));
        var toolName = Assert.Single(firstSnapshot.ModelVisibleDefinitions).Name;

        var secondTransport = new StubTransport(new PluginFunctionInvocationResult
        {
            Success = true,
            ContentItems = [new PluginFunctionContentItem { Type = "text", Text = "second" }]
        });
        AttachFakeAdapter(host, secondTransport, CreateToolAdapterConnection("feishu", [descriptor]));

        var staleResult = await new ToolDispatcher().DispatchAsync(
            firstSnapshot,
            toolName,
            [],
            new ToolInvocationRequest(
                thread.Id,
                "turn_1",
                "call_stale",
                ToolInvocationAudience.Model));
        Assert.False(staleResult.Success);
        Assert.Null(firstTransport.LastMethod);
        Assert.Null(secondTransport.LastMethod);

        var secondSource = Assert.Single(provider.CreateToolSourcesForThread(thread));
        var secondSnapshot = await new EffectiveToolSnapshotBuilder().BuildAsync(
            [secondSource],
            new ToolPlanningContext(thread.Id, "turn_2", _tempDir, Path.Combine(_tempDir, ".craft"), null, [], 2));
        var currentResult = await new ToolDispatcher().DispatchAsync(
            secondSnapshot,
            toolName,
            [],
            new ToolInvocationRequest(
                thread.Id,
                "turn_2",
                "call_current",
                ToolInvocationAudience.Model));

        Assert.True(currentResult.Success);
        Assert.Equal("second", currentResult.Content);
        Assert.Equal(Contract.AppServerRpc.ChannelToolCall.Name, secondTransport.LastMethod);
        Assert.Equal(2, sessionService.AgentInvalidationCount);
    }

    [Fact]
    public async Task ChannelToolSource_DisconnectKeepsTheDeclaredToolsAndFailsDispatch()
    {
        var registry = new ChannelRuntimeRegistry();
        var host = CreateHost("feishu");
        registry.Register(host);
        var transport = new StubTransport(new PluginFunctionInvocationResult { Success = true });
        var connection = CreateToolAdapterConnection("feishu", [ReadResourceTool()]);
        AttachFakeAdapter(host, transport, connection);
        var thread = new SessionThread
        {
            Id = "thread_disconnect",
            WorkspacePath = _tempDir,
            OriginChannel = "feishu",
            ChannelContext = "chat_1",
            Status = ThreadStatus.Active
        };
        var provider = new ChannelToolProvider(new ChatBindingResolver(registry));
        var connected = await SnapshotAsync(Assert.Single(provider.CreateToolSourcesForThread(thread)), thread.Id);

        DetachFakeAdapter(host, connection);
        var disconnected = await SnapshotAsync(Assert.Single(provider.CreateToolSourcesForThread(thread)), thread.Id);
        var definition = Assert.Single(disconnected.ModelVisibleDefinitions);
        var result = await new ToolDispatcher().DispatchAsync(
            disconnected,
            definition.Name,
            [],
            new ToolInvocationRequest(thread.Id, "turn_1", "call_offline", ToolInvocationAudience.Model));

        Assert.Equal(Assert.Single(connected.ModelVisibleDefinitions).Name, definition.Name);
        Assert.False(result.Success);
        Assert.Null(transport.LastMethod);
    }

    [Fact]
    public void ChannelToolSource_WhenPluginDisabled_ReturnsNoSources()
    {
        var registry = new ChannelRuntimeRegistry();
        var host = CreateHost("telegram");
        AttachFakeAdapter(host, new StubTransport(), CreateToolAdapterConnection(
            "telegram",
            [
                new PluginFunctionDescriptor
                {
                    PluginId = "channel:telegram", Namespace = "channel",
                    Name = "TelegramExportChatHistory",
                    Description = "Export the chat history.",
                    InputSchema = new JsonObject { ["type"] = "object" }
                }
            ]));
        registry.Register(host);
        var config = new AppConfig();
        config.Plugins.DisabledPlugins.Add("channel");
        var provider = new ChannelToolProvider(new ChatBindingResolver(registry), config);

        var sources = provider.CreateToolSourcesForThread(new SessionThread
        {
            Id = "thread_disabled",
            WorkspacePath = _tempDir,
            OriginChannel = "telegram",
            Status = ThreadStatus.Active
        });

        Assert.Empty(sources);
    }

    [Fact]
    public async Task IndependentRun_UsesOnlyChatScopedToolsAndDispatchesToTheOriginChat()
    {
        var service = new AutomationService(new(), WorkspacePaths, NullLogger<AutomationService>.Instance);
        var definition = await service.CreateAsync(new AutomationInput
        {
            Name = "Digest", Prompt = "Summarize the chat", ExecutionMode = "independent",
            Schedule = new() { Kind = "every", EveryMs = 60000 }
        }, new AutomationOrigin
        {
            Channel = "fixture", DeliveryTarget = "group:42", UserId = "sender", GroupId = "42"
        });
        var registry = new ChannelRuntimeRegistry();
        var host = CreateHost("fixture");
        var transport = new StubTransport(new { success = true });
        var history = new PluginFunctionDescriptor
        {
            PluginId = "channel:fixture", Namespace = "channel", Name = "ReadMessages",
            Description = "Read the current chat.", RequiresChatContext = true,
            InputSchema = new JsonObject { ["type"] = "object" }
        };
        AttachFakeAdapter(host, transport, CreateToolAdapterConnection("fixture",
            [history, history with { Name = "ListDocuments", RequiresChatContext = false }]));
        registry.Register(host);
        var thread = new SessionThread
        {
            Id = "run-thread", OriginChannel = AutomationService.RunChannel,
            ChannelContext = definition.Id, UserId = "run-id", WorkspacePath = _tempDir
        };
        var provider = new ChannelToolProvider(new ChatBindingResolver(registry, service));
        var snapshot = await SnapshotAsync(Assert.Single(provider.CreateToolSourcesForThread(thread)), thread.Id);
        var tool = Assert.Single(snapshot.ModelVisibleDefinitions);

        var result = await new ToolDispatcher().DispatchAsync(snapshot, tool.Name, [],
            new ToolInvocationRequest(thread.Id, "turn_1", "history", ToolInvocationAudience.Model));

        Assert.True(result.Success);
        var call = Assert.IsType<Contract.ChannelToolCallParams>(transport.LastParams);
        Assert.Equal("ReadMessages", call.Tool.Value);
        var context = Assert.IsType<Contract.ChannelToolCallContext>(call.Context.Value);
        Assert.Equal("fixture", context.ChannelName.Value);
        Assert.Equal("group:42", context.ChannelContext.Value);
        Assert.Equal("sender", context.SenderId.Value);
        Assert.Equal("42", context.GroupId.Value);
    }

    private static AppServerConnection CreateToolAdapterConnection(
        string channelName,
        IReadOnlyList<PluginFunctionDescriptor> tools)
    {
        var connection = new AppServerConnection();
        connection.TryMarkInitialized(
            new ClientConnectionInfo { Name = $"{channelName}-adapter", Version = "1.0.0" },
            new ClientConnectionCapabilities
            {
                ChannelAdapter = new ChannelAdapterRuntimeCapability
                {
                    ChannelName = channelName,
                    ChannelTools = tools
                }
            });
        connection.MarkClientReady();
        return connection;
    }

    private static PluginFunctionDescriptor ReadResourceTool() => new()
    {
        PluginId = "channel:feishu", Namespace = "channel",
        Name = "ExternalReadResource",
        Description = "Read an external resource.",
        InputSchema = new JsonObject { ["type"] = "object" }
    };

    private ValueTask<EffectiveToolSnapshot> SnapshotAsync(IToolSource source, string threadId) =>
        new EffectiveToolSnapshotBuilder().BuildAsync(
            [source],
            new ToolPlanningContext(threadId, "turn_1", _tempDir, Path.Combine(_tempDir, ".craft"), null, [], 1));

    private static void DetachFakeAdapter(ChannelHost host, AppServerConnection connection) =>
        typeof(ChannelHost)
            .GetMethod("ClearCurrentSession", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(host, [connection]);
}
