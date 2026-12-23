using System.ClientModel.Primitives;

namespace DotCraft.Agents;

internal sealed class ChatGptResponsesPipelineTransport(HttpClient client) : HttpClientPipelineTransport(client)
{
    internal static readonly HttpRequestOptionsKey<ReadOnlyMemory<byte>> BodyKey = new("dotcraft.responses.body");

    protected override void OnSendingRequest(PipelineMessage message, HttpRequestMessage httpRequest)
    {
        base.OnSendingRequest(message, httpRequest);
        if (message.Request.Content is ResponsesRequestContent content)
            httpRequest.Options.Set(BodyKey, content.Body);
    }
}
