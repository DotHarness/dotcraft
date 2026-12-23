using System.Text.Json;
using System.Text.Json.Nodes;

namespace DotCraft.Agents;

internal sealed class ResponsesRequestBody
{
    private readonly List<KeyValuePair<string, ReadOnlyMemory<byte>>> _fields = [];

    private ResponsesRequestBody(int length) => Length = length;

    public int Length { get; }

    public IReadOnlyList<KeyValuePair<string, ReadOnlyMemory<byte>>> Fields => _fields;

    public List<ReadOnlyMemory<byte>> Input { get; } = [];

    public ReadOnlyMemory<byte> InputJson { get; private set; }

    public bool IsStreaming { get; private set; }

    public static ResponsesRequestBody Parse(ReadOnlyMemory<byte> json)
    {
        var body = new ResponsesRequestBody(json.Length);
        var reader = new Utf8JsonReader(json.Span);
        reader.Read();
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            var name = reader.GetString()!;
            reader.Read();
            if (name == "input" && reader.TokenType == JsonTokenType.StartArray)
            {
                var start = (int)reader.TokenStartIndex;
                while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
                    body.Input.Add(ReadValue(ref reader, json));
                body.InputJson = json[start..(int)reader.BytesConsumed];
                continue;
            }

            if (name == "stream")
                body.IsStreaming = reader.TokenType == JsonTokenType.True;
            body._fields.Add(new(name, ReadValue(ref reader, json)));
        }
        return body;
    }

    public JsonNode? ParseField(string name)
    {
        foreach (var (field, value) in _fields)
        {
            if (field == name)
                return JsonNode.Parse(value.Span);
        }
        return null;
    }

    private static ReadOnlyMemory<byte> ReadValue(ref Utf8JsonReader reader, ReadOnlyMemory<byte> json)
    {
        var start = (int)reader.TokenStartIndex;
        reader.Skip();
        return json[start..(int)reader.BytesConsumed];
    }
}
