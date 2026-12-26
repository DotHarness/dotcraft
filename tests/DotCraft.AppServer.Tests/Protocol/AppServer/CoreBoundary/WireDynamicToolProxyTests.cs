using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Tools;
using DotCraft.Plugins;
using Microsoft.Extensions.AI;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.AppServer;
using DotCraft.Sessions.Wire;
using Xunit;

namespace DotCraft.Core.Tests.Protocol.AppServer;

public sealed class WireDynamicToolProxyTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

    private static readonly IReadOnlyList<ThreadDynamicToolDeclaration> ReviewDeclarations =
        WireDynamicToolProxy.Describe([CreateReviewToolSpec()]);

    [Fact]
    public async Task FirstResultWins_AndErrorsDecline()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var phone = Connect(subscribers, "thread_test");
        var laptop = Connect(subscribers, "thread_test");
        var desktop = Connect(subscribers, "thread_test");
        var dispatch = DispatchAsync(proxy);

        await Task.WhenAll(phone.Requested, laptop.Requested, desktop.Requested).WaitAsync(Timeout);
        phone.Decline();
        Assert.False(dispatch.IsCompleted);
        desktop.Answer("desktop");
        var result = await dispatch.WaitAsync(Timeout);
        laptop.Answer("late");

        Assert.True(result.Success);
        Assert.Equal("desktop", result.Content);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(2)]
    public async Task CallFailsAsUnavailable_WhenNoClientCanTakeIt(int clients)
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        for (var index = 0; index < clients; index++)
            Connect(subscribers, "thread_test").Decline();
        Connect(subscribers, "another_thread");

        var result = await DispatchAsync(proxy).WaitAsync(Timeout);

        Assert.False(result.Success);
        Assert.Equal(ToolErrorCodes.DynamicDisconnected, result.Error?.Code);
    }

    [Fact]
    public async Task DisconnectKeepsTheCallPending_AndTheResumedClientReceivesItOnce()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var phone = Connect(subscribers, "thread_test");
        var desktop = Connect(subscribers, "thread_test");
        var dispatch = DispatchAsync(proxy);
        await Task.WhenAll(phone.Requested, desktop.Requested).WaitAsync(Timeout);

        phone.Decline();
        desktop.Disconnect();
        var resumed = Connect(subscribers, "thread_test");
        proxy.ReplayPendingCalls("another_thread", resumed.Connection, resumed);
        Assert.Empty(resumed.Calls);
        proxy.ReplayPendingCalls("thread_test", resumed.Connection, resumed);
        proxy.ReplayPendingCalls("thread_test", resumed.Connection, resumed);
        Assert.False(dispatch.IsCompleted);
        resumed.Answer("resumed");

        Assert.Equal("resumed", (await dispatch.WaitAsync(Timeout)).Content);
        Assert.Equal(Assert.Single(desktop.Calls).CallId, Assert.Single(resumed.Calls).CallId);
        proxy.ReplayPendingCalls("thread_test", phone.Connection, phone);
        Assert.Single(phone.Calls);
    }

    [Fact]
    public async Task ForkedThreadCalls_ReachTheClientsOfItsSourceThread()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var client = Connect(subscribers, "thread-parent");
        Assert.True(proxy.TryForkThreadBinding("thread-parent", "thread-child"));
        Assert.True(proxy.TryForkThreadBinding("thread-child", "thread-grandchild"));
        client.Answer("ok");

        var result = await DispatchAsync(proxy, "thread-grandchild").WaitAsync(Timeout);

        Assert.True(result.Success);
        Assert.Equal("thread-grandchild", Assert.Single(client.Calls).ThreadId);
    }

    [Fact]
    public async Task DeclaringClient_StillReceivesCallsAfterItUnsubscribes()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var client = Connect(subscribers, "thread_test");
        client.Connection.DeclareDynamicTools("thread_test");
        client.Connection.TryCancelSubscription("thread_test");
        client.Answer("ok");

        Assert.True((await DispatchAsync(proxy).WaitAsync(Timeout)).Success);
    }

    [Fact]
    public async Task CallWaitsWithoutTimeout_UntilItsTurnIsCancelled()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var client = Connect(subscribers, "thread_test");
        using var turn = new CancellationTokenSource();
        var snapshot = await BuildSnapshotAsync(proxy);
        var registration = Assert.Single(snapshot.Registrations).Value;
        var invocation = registration.Binding.Runtime.InvokeAsync(
            new ToolInvocationContext(
                "thread_test", "turn_001", "call_pending", ToolInvocationAudience.Model, registration.Definition.Name,
                registration.Definition.Id, registration.Binding.Id, 1, DateTimeOffset.UtcNow),
            new JsonObject { ["body"] = "test" },
            turn.Token).AsTask();
        await client.Requested.WaitAsync(Timeout);

        Assert.Equal(System.Threading.Timeout.InfiniteTimeSpan, client.RequestTimeout);
        Assert.False(invocation.IsCompleted);
        turn.Cancel();

        Assert.Equal(ToolErrorCodes.Cancelled, (await invocation.WaitAsync(Timeout)).Error?.Code);
    }

    [Fact]
    public async Task Dispatcher_SendsOnlyCallbackWithOriginalProviderCallId()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var transport = SuccessTransport("draft submitted", new JsonObject { ["reviewId"] = "r1" });
        Connect(subscribers, "thread_test", transport);
        var snapshot = await BuildSnapshotAsync(proxy);
        var definition = Assert.Single(snapshot.ModelVisibleDefinitions);

        var result = await new ToolDispatcher().DispatchProviderFlatCallAsync(
            snapshot,
            snapshot.ProviderFlatNames[definition.Name],
            new JsonObject { ["body"] = "Looks good." },
            new ToolInvocationRequest(
                "thread_test",
                "turn_001",
                "provider-call-42",
                ToolInvocationAudience.Model));

        Assert.True(result.Success);
        Assert.Equal("draft submitted", result.Content);
        Assert.Equal("r1", result.StructuredContent?.GetProperty("reviewId").GetString());
        Assert.Equal(DotCraft.Protocol.AppServer.AppServerMethodNames.DynamicToolCall, transport.Method);
        var request = Assert.IsType<Contract.DynamicToolCallParams>(transport.Params);
        Assert.Equal("provider-call-42", request.CallId);
        Assert.Equal("turn_001", request.TurnId);
        Assert.Equal("SubmitReviewDraft", request.Tool);
        Assert.Equal("Looks good.", request.Arguments.GetProperty("body").GetString());
    }

    [Fact]
    public async Task Dispatcher_PreservesDynamicImageForTheModel()
    {
        var imageBytes = "dynamic-image"u8.ToArray();
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var transport = new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems =
            [
                new RuntimeDynamicToolContentItem { Type = "text", Text = "captured" },
                new RuntimeDynamicToolContentItem
                {
                    Type = "image",
                    MediaType = "image/png",
                    DataBase64 = Convert.ToBase64String(imageBytes)
                }
            ]
        });
        Connect(subscribers, "thread_test", transport);
        var snapshot = await BuildSnapshotAsync(proxy);

        var result = await new ToolDispatcher().DispatchAsync(
            snapshot,
            new ToolName(null, "SubmitReviewDraft"),
            new JsonObject { ["body"] = "capture" },
            new ToolInvocationRequest("thread_test", "turn_001", "call_image", ToolInvocationAudience.Model));

        Assert.True(result.Success);
        var contentItems = Assert.IsAssignableFrom<IReadOnlyList<AIContent>>(result.ContentItems);
        Assert.Equal("captured", Assert.IsType<TextContent>(contentItems[0]).Text);
        var image = Assert.IsType<DataContent>(contentItems[1]);
        Assert.Equal("image/png", image.MediaType);
        Assert.Equal(imageBytes, image.Data.ToArray());
    }

    [Fact]
    public async Task HostCall_PreservesOriginalRichResultWhenModelTextIsBounded()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        const string summary = "The preview is ready.";
        var response = new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems =
            [
                new RuntimeDynamicToolContentItem { Type = "text", Text = summary },
                new RuntimeDynamicToolContentItem { Type = "image", MediaType = "image/png", DataBase64 = "AQID" }
            ],
            StructuredContent = new JsonArray(new JsonObject { ["previewId"] = 42 })
        };
        Connect(subscribers, "thread_test", new RecordingTransport(response));
        var dispatcher = new ToolDispatcher(resultNormalizer: new DefaultToolResultNormalizer(maxModelContentCharacters: 10));

        var result = await dispatcher.DispatchAsync(
            await BuildSnapshotAsync(proxy),
            new ToolName(null, "SubmitReviewDraft"),
            new JsonObject { ["body"] = "capture" },
            new ToolInvocationRequest("thread_test", "turn_001", "call_preview", ToolInvocationAudience.Host,
                new ToolInvocationOrigin(ToolInvocationOrigin.CodeModeKind)));

        Assert.True(result.Success);
        Assert.True(result.Content!.Length <= 10);
        Assert.Equal(summary, result.SourceContent);
        Assert.Equal(summary, Assert.IsType<TextContent>(result.SourceContentItems![0]).Text);
        Assert.Equal(new byte[] { 1, 2, 3 }, Assert.IsType<DataContent>(result.SourceContentItems[1]).Data.ToArray());
        Assert.Equal(42, result.StructuredContent!.Value[0].GetProperty("previewId").GetInt32());
        Assert.True(JsonElement.DeepEquals(
            JsonSerializer.SerializeToElement(response, JsonSerializerOptions.Web), result.RawSourceResult!.Value));
    }

    [Fact]
    public void ModelPreview_SharesTheDeferredDynamicEnvelopeWithTheOriginal()
    {
        var serializations = 0;
        var structured = JsonSerializer.SerializeToElement(new { draftId = 7 });
        var original = ToolExecutionResult.FromDynamic("draft", structured, null, null, [], () =>
        {
            serializations++;
            return JsonSerializer.SerializeToElement(new { success = true, structuredContent = structured });
        });

        var preview = original.WithModelContent("preview", null);

        Assert.Equal(0, serializations);
        Assert.Equal(7, preview.StructuredContent!.Value.GetProperty("draftId").GetInt32());
        Assert.Equal(0, serializations);
        Assert.True(original.RawSourceResult!.Value.GetProperty("success").GetBoolean());
        Assert.True(preview.RawSourceResult!.Value.GetProperty("success").GetBoolean());
        Assert.Equal(1, serializations);
    }

    [Fact]
    public async Task ApprovalHintIsHandledByCommonDispatcherBeforeCallback()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var transport = SuccessTransport("unexpected");
        var declarations = WireDynamicToolProxy.Describe([CreateReviewToolSpec(new PluginFunctionApprovalDescriptor
        {
            Kind = "remoteResource",
            TargetArgument = "body",
            Operation = "submitReviewDraft"
        })]);
        Connect(subscribers, "thread_test", transport);
        var snapshot = await BuildSnapshotAsync(proxy, declarations: declarations);

        var result = await new ToolDispatcher().DispatchAsync(
            snapshot,
            new ToolName(null, "SubmitReviewDraft"),
            new JsonObject { ["body"] = "Needs work." },
            new ToolInvocationRequest(
                "thread_test", "turn_001", "call_approval", ToolInvocationAudience.Model));

        Assert.False(result.Success);
        Assert.Equal(ToolErrorCodes.ApprovalRejected, result.Error?.Code);
        Assert.Null(transport.Method);
    }

    [Theory]
    [InlineData("InvalidArguments", ToolErrorCodes.InputInvalid)]
    [InlineData("ItemNotFound", ToolErrorCodes.ExecutionFailed)]
    public async Task CallbackErrorsKeepTheirClassificationAndSourceCode(string sourceCode, string expectedCode)
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var transport = new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = false,
            ErrorCode = sourceCode,
            ErrorMessage = "The request could not be read.",
            ContentItems = [new RuntimeDynamicToolContentItem { Type = "text", Text = "Review failed." }],
            StructuredContent = JsonValue.Create(42)
        });
        Connect(subscribers, "thread_test", transport);
        var snapshot = await BuildSnapshotAsync(proxy);
        var registration = Assert.Single(snapshot.Registrations).Value;

        var result = await new ToolDispatcher().DispatchAsync(
            snapshot, registration.Definition.Name, new JsonObject { ["body"] = "test" },
            new ToolInvocationRequest("thread_test", "turn_test", "call_error", ToolInvocationAudience.Model));
        Assert.False(result.Success);
        Assert.Equal(expectedCode, result.Error?.Code);
        Assert.Equal(sourceCode, result.Error?.Parameters["sourceErrorCode"].GetString());
        Assert.Equal("Review failed.", result.Content);
        Assert.Equal(42, result.StructuredContent!.Value.GetInt32());
        var raw = result.RawSourceResult!.Value;
        Assert.Equal(sourceCode, raw.GetProperty("errorCode").GetString());
        Assert.Equal("The request could not be read.", raw.GetProperty("errorMessage").GetString());
    }

    [Fact]
    public async Task InvalidCallbackResultMapsToStableProtocolError()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var transport = new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems = [new RuntimeDynamicToolContentItem { Type = "video", Text = "unsupported" }]
        });
        Connect(subscribers, "thread_test", transport);
        var snapshot = await BuildSnapshotAsync(proxy);

        var result = await new ToolDispatcher().DispatchAsync(
            snapshot,
            new ToolName(null, "SubmitReviewDraft"),
            new JsonObject { ["body"] = "test" },
            new ToolInvocationRequest(
                "thread_test", "turn_001", "call_invalid", ToolInvocationAudience.Model));

        Assert.False(result.Success);
        Assert.Equal(ToolErrorCodes.ResultInvalid, result.Error?.Code);
    }

    [Fact]
    public async Task AudioContentItems_ReachTheModelAsDataAndUriContent()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var audioBytes = new byte[] { 1, 2, 3, 4 };
        Connect(subscribers, "thread_test", new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems =
            [
                new RuntimeDynamicToolContentItem { Type = "text", Text = "Audio clip ready." },
                new RuntimeDynamicToolContentItem
                {
                    Type = "audio",
                    MediaType = "audio/wav",
                    DataBase64 = Convert.ToBase64String(audioBytes)
                },
                new RuntimeDynamicToolContentItem
                {
                    Type = "audio",
                    MediaType = "audio/mpeg",
                    Url = "https://example.com/clip.mp3"
                }
            ]
        }));

        var result = await DispatchAsync(proxy);

        Assert.True(result.Success);
        Assert.Equal("Audio clip ready.", result.Content);
        var items = Assert.IsAssignableFrom<IReadOnlyList<AIContent>>(result.ContentItems);
        Assert.Equal(3, items.Count);
        Assert.Equal("Audio clip ready.", Assert.IsType<TextContent>(items[0]).Text);
        var data = Assert.IsType<DataContent>(items[1]);
        Assert.Equal("audio/wav", data.MediaType);
        Assert.Equal(audioBytes, data.Data.ToArray());
        var uri = Assert.IsType<UriContent>(items[2]);
        Assert.Equal("audio/mpeg", uri.MediaType);
        Assert.Equal(new Uri("https://example.com/clip.mp3"), uri.Uri);
    }

    [Theory]
    [InlineData("image/png", null, "AQID", null)]
    [InlineData("audio/wav", "data:audio/wav;base64,AQID", null, null)]
    [InlineData("audio/wav", "https://example.com/clip.wav", "AQID", null)]
    [InlineData("audio/wav", null, null, null)]
    [InlineData("audio/wav", null, "not-base64!", null)]
    [InlineData("audio/wav", null, "AQID", "unexpected")]
    public async Task InvalidAudioContentItems_MapToResultInvalid(
        string? mediaType,
        string? url,
        string? dataBase64,
        string? text)
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        Connect(subscribers, "thread_test", new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems =
            [
                new RuntimeDynamicToolContentItem
                {
                    Type = "audio",
                    MediaType = mediaType,
                    Url = url,
                    DataBase64 = dataBase64,
                    Text = text
                }
            ]
        }));

        var result = await DispatchAsync(proxy);

        Assert.False(result.Success);
        Assert.Equal(ToolErrorCodes.ResultInvalid, result.Error?.Code);
    }

    [Fact]
    public async Task StructuredResultWithoutText_ReachesTheModelAsJson()
    {
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        Connect(subscribers, "thread_test", new RecordingTransport(new RuntimeDynamicToolCallResult
        {
            Success = true,
            StructuredContent = new JsonObject { ["draftId"] = 7 }
        }));

        var result = await DispatchAsync(proxy);

        Assert.True(result.Success);
        Assert.Equal("{\"draftId\":7}", result.Content);
        Assert.Equal(7, result.StructuredContent!.Value.GetProperty("draftId").GetInt32());
        var item = Assert.Single(result.RawSourceResult!.Value.GetProperty("contentItems").EnumerateArray());
        Assert.Equal(result.Content, item.GetProperty("text").GetString());
    }

    [Fact]
    public async Task OutputSchema_IsPartOfTheToolDefinition()
    {
        var tool = CreateReviewToolSpec();
        tool.OutputSchema = JsonNode.Parse("""{"type":"object","properties":{"draftId":{"type":"integer"}}}""")!.AsObject();
        var declarations = WireDynamicToolProxy.Describe([tool]);

        var snapshot = await BuildSnapshotAsync(new WireDynamicToolProxy(new AppServerThreadSubscribers()), declarations: declarations);

        var definition = snapshot.Registrations[new ToolName(null, "SubmitReviewDraft")].Definition;
        Assert.Equal(tool.OutputSchema.ToJsonString(), definition.OutputSchema!.Value.GetRawText());
        Assert.False(ThreadDynamicToolDeclaration.Match(declarations, ReviewDeclarations));
    }

    [Theory]
    [InlineData("{}", """{"type":"object","properties":{},"additionalProperties":true}""")]
    [InlineData("""{"type":"object","required":["id"]}""", """{"type":"object","required":["id"],"properties":{},"additionalProperties":true}""")]
    [InlineData(
        """{"properties":{"id":{"format":"uuid"},"tags":{"type":"array"},"any":true,"kind":{"const":"note"}}}""",
        """{"type":"object","properties":{"id":{"type":"string","format":"uuid"},"tags":{"type":"array","items":{}},"any":{},"kind":{"type":"string","enum":["note"]}}}""")]
    [InlineData(
        """{"type":"object","properties":{"target":{"anyOf":[{"minimum":1},{"enum":["all"]}]}}}""",
        """{"type":"object","properties":{"target":{"anyOf":[{"type":"number","minimum":1},{"type":"string","enum":["all"]}]}}}""")]
    public void InputSchemaOmissions_AreCompleted(string declared, string expected)
    {
        var tool = CreateReviewToolSpec();
        tool.InputSchema = JsonNode.Parse(declared)!.AsObject();

        Assert.True(WireDynamicToolProxy.TryValidateSpecs([tool], out var message), message);
        var described = Assert.Single(WireDynamicToolProxy.Describe([tool]));

        Assert.True(
            JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(described.InputSchema.GetRawText())),
            described.InputSchema.GetRawText());
    }

    [Theory]
    [InlineData("notes", "Save-Note")]
    [InlineData("notes", "mcp__Save")]
    [InlineData("mcp__notes", "Save")]
    [InlineData("functions", "Save")]
    [InlineData("notes", "SaveSaveSaveSaveSaveSaveSaveSaveSaveSaveSaveSaveSaveSaveSav")]
    public void ReservedOrOverlongNames_AreRejected(string toolNamespace, string name)
    {
        var tool = CreateReviewToolSpec();
        tool.Name = name;

        Assert.False(WireDynamicToolProxy.TryValidateSpecs(
            [new RuntimeDynamicToolNamespaceSpec { Name = toolNamespace, Description = "Notes.", Tools = [tool] }], out _));
    }

    [Fact]
    public async Task NamespacedDeclarationsAllowSameLocalNameAndDeferredDiscovery()
    {
        RuntimeDynamicToolNamespaceSpec CreateNamespace(string name, bool deferred) => new()
        {
            Name = name,
            Description = $"{name} tools.",
            Tools =
            [
                new RuntimeDynamicToolFunctionSpec
                {
                    Name = "RefreshBoard",
                    Description = "Refresh the board.",
                    InputSchema = new JsonObject { ["type"] = "object" },
                    DeferLoading = deferred
                }
            ]
        };
        var declarations = new RuntimeDynamicToolDeclarationSpec[]
        {
            CreateNamespace("desktop", false),
            CreateNamespace("sampleboard", true)
        };
        Assert.True(WireDynamicToolProxy.TryValidateSpecs(declarations, out var message), message);
        var subscribers = new AppServerThreadSubscribers();
        var proxy = new WireDynamicToolProxy(subscribers);
        var normalized = WireDynamicToolProxy.Describe(declarations);
        Connect(subscribers, "thread_test", SuccessTransport("ok"));

        var snapshot = await BuildSnapshotAsync(proxy, declarations: normalized);

        Assert.Equal(2, snapshot.Registrations.Count);
        var direct = snapshot.Registrations[new ToolName("desktop", "RefreshBoard")];
        Assert.Equal(ToolExposure.Direct, direct.Exposure);
        Assert.Equal(ToolPolicyScope.RuntimeManaged, direct.Definition.PolicyScope);
        var deferred = snapshot.Registrations[new ToolName("sampleboard", "RefreshBoard")];
        Assert.Equal(ToolExposure.Deferred, deferred.Exposure);
        Assert.Equal(ToolPolicyScope.RuntimeManaged, deferred.Definition.PolicyScope);
        Assert.Equal("sampleboard tools.", deferred.Definition.NamespaceDescription);
        Assert.Equal("sampleboard tools.", deferred.Deferred?.NamespaceDescription);
    }

    [Fact]
    public void ValidationRejectsDeferredTopLevelAndInvalidApprovalMetadata()
    {
        var deferred = CreateReviewToolSpec();
        deferred.DeferLoading = true;
        Assert.False(WireDynamicToolProxy.TryValidateSpecs([deferred], out var deferredMessage));
        Assert.Contains("cannot set deferLoading=true", deferredMessage, StringComparison.Ordinal);

        var invalidApproval = CreateReviewToolSpec(new PluginFunctionApprovalDescriptor
        {
            Kind = "remoteResource",
            TargetArgument = "missing",
            Operation = "submitReviewDraft"
        });
        Assert.False(WireDynamicToolProxy.TryValidateSpecs([invalidApproval], out var approvalMessage));
        Assert.Contains("approval references unknown property 'missing'", approvalMessage);
    }

    private static async Task<ToolExecutionResult> DispatchAsync(WireDynamicToolProxy proxy, string threadId = "thread_test") =>
        await new ToolDispatcher().DispatchAsync(
            await BuildSnapshotAsync(proxy, threadId: threadId),
            new ToolName(null, "SubmitReviewDraft"),
            new JsonObject { ["body"] = "test" },
            new ToolInvocationRequest(threadId, "turn_001", "call_test", ToolInvocationAudience.Model));

    private static ClientTransport Connect(AppServerThreadSubscribers subscribers, string threadId)
    {
        var client = new ClientTransport();
        client.Connection = Connect(subscribers, threadId, client);
        return client;
    }

    private static AppServerConnection Connect(
        AppServerThreadSubscribers subscribers, string threadId, IAppServerTransport transport)
    {
        var connection = new AppServerConnection();
        connection.TryMarkInitialized(
            new ClientConnectionInfo { Name = "test", Version = "1" }, new ClientConnectionCapabilities());
        connection.MarkClientReady();
        connection.TryAddSubscription(threadId, new CancellationTokenSource());
        subscribers.Register(transport, connection);
        return connection;
    }

    private static async Task<EffectiveToolSnapshot> BuildSnapshotAsync(
        WireDynamicToolProxy proxy,
        long revision = 1,
        string threadId = "thread_test",
        IReadOnlyList<ThreadDynamicToolDeclaration>? declarations = null) =>
        await new EffectiveToolSnapshotBuilder().BuildAsync(
            [proxy],
            new ToolPlanningContext(
                threadId,
                "turn_001",
                Environment.CurrentDirectory,
                Path.Combine(Environment.CurrentDirectory, ".craft"),
                null,
                [],
                revision,
                dynamicToolDeclarations: declarations ?? ReviewDeclarations));

    private static RuntimeDynamicToolFunctionSpec CreateReviewToolSpec(
        PluginFunctionApprovalDescriptor? approval = null) =>
        new()
        {
            Name = "SubmitReviewDraft",
            Description = "Submit a structured code review draft",
            InputSchema = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = new JsonObject
                {
                    ["body"] = new JsonObject { ["type"] = "string" }
                },
                ["required"] = new JsonArray("body")
            },
            Approval = approval
        };

    private static RecordingTransport SuccessTransport(
        string text,
        JsonNode? structuredContent = null) =>
        new(new RuntimeDynamicToolCallResult
        {
            Success = true,
            ContentItems = [new RuntimeDynamicToolContentItem { Type = "text", Text = text }],
            StructuredContent = structuredContent
        });

    private sealed class ClientTransport : IAppServerTransport
    {
        private readonly TaskCompletionSource _requested = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource<AppServerIncomingMessage> _response =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public AppServerConnection Connection { get; set; } = null!;
        public List<Contract.DynamicToolCallParams> Calls { get; } = [];
        public Task Requested => _requested.Task;
        public TimeSpan? RequestTimeout { get; private set; }

        public void Answer(string text) => _response.TrySetResult(new AppServerIncomingMessage
        {
            Id = JsonSerializer.SerializeToElement(1),
            Result = JsonSerializer.SerializeToElement(
                new { success = true, contentItems = new[] { new { type = "text", text } } })
        });

        public void Decline() => _response.TrySetResult(new AppServerIncomingMessage
        {
            Id = JsonSerializer.SerializeToElement(1),
            Error = JsonSerializer.SerializeToElement(new { code = -32601, message = "Method not handled" })
        });

        public void Disconnect()
        {
            Connection.MarkClosed();
            _response.TrySetCanceled();
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        public Task<AppServerIncomingMessage?> ReadMessageAsync(CancellationToken ct = default) =>
            Task.FromResult<AppServerIncomingMessage?>(null);

        public Task WriteMessageAsync(object message, CancellationToken ct = default) =>
            Task.CompletedTask;

        public Task<AppServerPendingClientRequest> StartClientRequestAsync(
            string method,
            object? @params,
            CancellationToken ct = default,
            TimeSpan? timeout = null)
        {
            RequestTimeout = timeout;
            Calls.Add(Assert.IsType<Contract.DynamicToolCallParams>(@params));
            _requested.TrySetResult();
            return Task.FromResult(new AppServerPendingClientRequest(1, _response.Task.WaitAsync(ct)));
        }
    }

    private sealed class RecordingTransport(object result) : IAppServerTransport
    {
        public string? Method { get; private set; }
        public object? Params { get; private set; }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        public Task<AppServerIncomingMessage?> ReadMessageAsync(CancellationToken ct = default) =>
            Task.FromResult<AppServerIncomingMessage?>(null);

        public Task WriteMessageAsync(object message, CancellationToken ct = default) =>
            Task.CompletedTask;

        public Task<AppServerPendingClientRequest> StartClientRequestAsync(
            string method,
            object? @params,
            CancellationToken ct = default,
            TimeSpan? timeout = null)
        {
            Method = method;
            Params = @params;
            return Task.FromResult(new AppServerPendingClientRequest(1, Task.FromResult(new AppServerIncomingMessage
            {
                Id = JsonSerializer.SerializeToElement(1),
                Result = JsonSerializer.SerializeToElement(result, SessionWireJsonOptions.Default)
            })));
        }
    }
}
