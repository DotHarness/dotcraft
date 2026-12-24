using System.Buffers;
using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal sealed class MessageFingerprintHasher : IBufferWriter<byte>, IDisposable
{
    private enum Part : byte
    {
        Null, Message, Text, Reasoning, Data, Uri, ToolCall, ToolResult, Items, Json, Other
    }

    private readonly IncrementalHash _hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
    private readonly Utf8JsonWriter _json;
    private byte[] _buffer = ArrayPool<byte>.Shared.Rent(16 * 1024);

    public MessageFingerprintHasher() => _json = new Utf8JsonWriter(this);

    public void AppendMessage(ChatMessage message)
    {
        Append(Part.Message);
        Append(message.Role.Value);
        Append(message.AuthorName);
        Append(message.MessageId);
        Append(message.Contents.Count);
        foreach (var content in message.Contents)
            AppendContent(content);
    }

    public string Finish() => Convert.ToHexStringLower(_hash.GetHashAndReset());

    private void AppendContent(AIContent content)
    {
        switch (content)
        {
            case TextContent text:
                Append(Part.Text);
                Append(text.Text);
                break;
            case TextReasoningContent reasoning:
                Append(Part.Reasoning);
                Append(reasoning.Text);
                Append(reasoning.ProtectedData);
                AppendJson(reasoning.AdditionalProperties);
                break;
            case DataContent data:
                Append(Part.Data);
                Append(data.MediaType);
                Append(data.Data.Span);
                break;
            case UriContent uri:
                Append(Part.Uri);
                Append(uri.MediaType);
                Append(uri.Uri?.ToString());
                break;
            case FunctionCallContent call:
                Append(Part.ToolCall);
                Append(call.CallId);
                Append(call.Name);
                AppendJson(call.Arguments);
                break;
            case FunctionResultContent result:
                Append(Part.ToolResult);
                Append(result.CallId);
                AppendResult(result.Result);
                break;
            default:
                Append(Part.Other);
                Append(content.GetType().FullName);
                AppendJson(content);
                break;
        }
    }

    private void AppendResult(object? result)
    {
        if (result is string text)
        {
            Append(Part.Text);
            Append(text);
        }
        else if (MessageTokenEstimator.TryGetResultContentItems(result, out var items))
        {
            Append(Part.Items);
            Append(items.Count);
            foreach (var item in items)
                AppendContent(item);
        }
        else
        {
            AppendJson(result);
        }
    }

    private void AppendJson<T>(T value)
    {
        if (value is null)
        {
            Append(Part.Null);
            return;
        }

        Append(Part.Json);
        try
        {
            JsonSerializer.Serialize(_json, value);
            _json.Flush();
        }
        catch
        {
            Append(value.ToString());
        }
        finally
        {
            _json.Reset();
        }
        Append(Part.Null);
    }

    private void Append(Part part) => _hash.AppendData([(byte)part]);

    private void Append(int value)
    {
        Span<byte> bytes = stackalloc byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(bytes, value);
        _hash.AppendData(bytes);
    }

    private void Append(string? text)
    {
        Append(text?.Length ?? -1);
        _hash.AppendData(MemoryMarshal.AsBytes(text.AsSpan()));
    }

    private void Append(ReadOnlySpan<byte> bytes)
    {
        Append(bytes.Length);
        _hash.AppendData(bytes);
    }

    void IBufferWriter<byte>.Advance(int count) => _hash.AppendData(_buffer, 0, count);

    Memory<byte> IBufferWriter<byte>.GetMemory(int sizeHint) => EnsureCapacity(sizeHint);

    Span<byte> IBufferWriter<byte>.GetSpan(int sizeHint) => EnsureCapacity(sizeHint);

    private byte[] EnsureCapacity(int sizeHint)
    {
        if (sizeHint > _buffer.Length)
        {
            ArrayPool<byte>.Shared.Return(_buffer);
            _buffer = ArrayPool<byte>.Shared.Rent(sizeHint);
        }
        return _buffer;
    }

    public void Dispose()
    {
        _json.Dispose();
        _hash.Dispose();
        ArrayPool<byte>.Shared.Return(_buffer);
    }
}
