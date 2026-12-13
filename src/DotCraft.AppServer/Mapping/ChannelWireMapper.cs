using System.Text.Json;
using System.Text.Json.Nodes;
using Contract = DotCraft.Protocol.AppServer;
using DotCraft.Sessions.Wire;
using DotCraft.Plugins;

namespace DotCraft.AppServer;

public static class ChannelWireMapper
{
    public static Contract.ChannelToolCallParams ToContract(PluginToolInvocationContext value) => new()
    {
        ThreadId = value.Invocation.ThreadId,
        TurnId = value.Invocation.TurnId ?? string.Empty,
        CallId = value.Invocation.CallId,
        Tool = value.Descriptor.Name,
        Arguments = JsonSerializer.SerializeToElement(value.Arguments, SessionWireJsonOptions.Default),
        Context = new Contract.ChannelToolCallContext
        {
            ChannelName = value.OriginChannel!,
            ChannelContext = OmitIfNull(value.ChannelContext),
            SenderId = OmitIfNull(value.SenderId),
            GroupId = OmitIfNull(value.GroupId)
        }
    };

    public static PluginFunctionInvocationResult FromContract(Contract.ChannelToolCallResult value)
    {
        var success = Read(value.Success);
        var code = Read(value.ErrorCode);
        var message = Read(value.ErrorMessage);
        return new PluginFunctionInvocationResult
        {
            Success = success,
            ContentItems = Read(value.ContentItems)?.Select(static item => new PluginFunctionContentItem
            {
                Type = Read(item.Type) ?? "text",
                Text = Read(item.Text),
                DataBase64 = Read(item.DataBase64),
                MediaType = Read(item.MediaType)
            }).ToArray(),
            StructuredResult = Read(value.StructuredResult) is { } structured
                ? JsonNode.Parse(structured.GetRawText())
                : null,
            ErrorCode = !success && string.IsNullOrWhiteSpace(code) ? "AdapterToolCallFailed" : code,
            ErrorMessage = !success && string.IsNullOrWhiteSpace(message) ? "Adapter reported a failed tool call." : message
        };
    }

    public static Contract.ChannelSendParams ToContract(ChannelDeliveryRequest value) => new()
    {
        Target = value.Target,
        DeliveryId = value.DeliveryId,
        Message = new Contract.ChannelOutboundMessage
        {
            Kind = value.Message.Kind,
            Text = OmitIfNull(value.Message.Text),
            Caption = OmitIfNull(value.Message.Caption),
            FileName = OmitIfNull(value.Message.FileName),
            MediaType = OmitIfNull(value.Message.MediaType),
            Source = value.Message.Source is null
                ? default
                : Protocol.Optional<Contract.ChannelMediaSource?>.FromValue(
                    new Contract.ChannelMediaSource
                    {
                        Kind = value.Message.Source.Kind,
                        HostPath = OmitIfNull(value.Message.Source.HostPath),
                        Url = OmitIfNull(value.Message.Source.Url),
                        DataBase64 = OmitIfNull(value.Message.Source.DataBase64),
                        ArtifactId = OmitIfNull(value.Message.Source.ArtifactId)
                    })
        },
        Metadata = value.Metadata is null
            ? default
            : Protocol.Optional<JsonElement?>.FromValue(
                JsonSerializer.SerializeToElement(value.Metadata, value.Metadata.GetType(), SessionWireJsonOptions.Default))
    };

    public static ChannelDeliveryResult FromContract(Contract.ChannelSendResult value) => new()
    {
        Delivered = Read(value.Delivered),
        RemoteMessageId = Read(value.RemoteMessageId),
        RemoteMediaId = Read(value.RemoteMediaId),
        ErrorCode = Read(value.ErrorCode),
        ErrorMessage = Read(value.ErrorMessage)
    };

    private static T? Read<T>(Protocol.Optional<T> value) =>
        value.IsSet ? value.Value : default;

    private static Protocol.Optional<T?> OmitIfNull<T>(T? value) =>
        value is null ? default : Protocol.Optional<T?>.FromValue(value);

}
