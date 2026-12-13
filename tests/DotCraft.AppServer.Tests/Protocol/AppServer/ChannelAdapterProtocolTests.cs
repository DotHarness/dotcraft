using DotCraft.AppServer;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class ChannelAdapterProtocolTests : IDisposable
{
    private readonly AppServerTestHarness _h = new();

    public void Dispose() => _h.Dispose();

    [Fact]
    public async Task Initialize_WithChannelAdapter_RegistersValidPluginToolsAndDeliveryCapabilities()
    {
        var initMsg = InMemoryTransport.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.Initialize, new
        {
            clientInfo = new { name = "telegram-adapter", version = "1.0.0" },
            capabilities = new
            {
                approvalSupport = true,
                streamingSupport = true,
                channelAdapter = new
                {
                    channelName = "telegram",
                    displayName = "Telegram",
                    deliveryCapabilities = new
                    {
                        text = new { format = "markdown" },
                        targets = new { group = true, direct = "knownOnly" },
                        media = new
                        {
                            file = new
                            {
                                supportsHostPath = true,
                                supportsUrl = false,
                                supportsBase64 = true,
                                supportsCaption = true
                            }
                        }
                    },
                    channelTools = new object[]
                    {
                        new
                        {
                            name = "InvalidRequired",
                            description = "Read messages.",
                            inputSchema = new { type = "object", required = new[] { true } }
                        },
                        new
                        {
                            name = "TelegramExportChatHistory",
                            description = "Export the current chat history to a file.",
                            requiresChatContext = true,
                            inputSchema = new
                            {
                                type = "object",
                                properties = new { fileName = new { type = "string" } },
                                required = new[] { "fileName" }
                            }
                        },
                        new
                        {
                            name = "InvalidTool",
                            description = "Read a file.",
                            inputSchema = new { type = "object" },
                            approval = new { kind = "file", operation = "read", targetArgument = "missing" }
                        }
                    }
                }
            }
        });

        await _h.ExecuteRequestAsync(initMsg);

        var response = await _h.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        Assert.True(_h.Connection.IsInitialized);
        Assert.True(_h.Connection.IsChannelAdapter);
        Assert.Equal("telegram", _h.Connection.ChannelAdapterName);
        Assert.Equal("Telegram", _h.Connection.ChannelDisplayName);
        var delivery = Assert.IsType<DotCraft.Channels.ChannelDeliveryCapabilitySnapshot>(_h.Connection.DeliveryCapabilities);
        Assert.Equal("markdown", delivery.Text.Format);
        Assert.True(delivery.Targets.Group);
        Assert.Equal("knownOnly", delivery.Targets.Direct);
        Assert.True(delivery.Media!.File!.SupportsHostPath);
        Assert.True(delivery.Media.File.SupportsBase64);
        var tool = Assert.Single(_h.Connection.RegisteredChannelTools);
        Assert.Equal("TelegramExportChatHistory", tool.Name);
        Assert.Equal("channel:telegram", tool.PluginId);
        Assert.True(tool.RequiresChatContext);
        Assert.Contains(_h.Connection.ChannelToolDiagnostics,
            diagnostic => diagnostic.ToolName == "InvalidRequired" && diagnostic.Code == "InvalidChannelToolSpec");
        Assert.Contains(_h.Connection.ChannelToolDiagnostics, diagnostic => diagnostic.ToolName == "InvalidTool");
    }

    [Fact]
    public async Task Initialize_WithChannelAdapterWithoutDeliveryCapabilities_IsRejected()
    {
        var initMsg = InMemoryTransport.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.Initialize, new
        {
            clientInfo = new { name = "simple-adapter", version = "1.0.0" },
            capabilities = new
            {
                channelAdapter = new
                {
                    channelName = "simple"
                }
            }
        });

        await _h.ExecuteRequestAsync(initMsg);

        var response = await _h.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsErrorResponse(response, AppServerErrors.InvalidParamsCode);
        Assert.False(_h.Connection.IsChannelAdapter);
    }
}
