using System.Text.Json;

namespace DotCraft.Agents;

public sealed record ProviderHttpUsage(
    long InputTokens = 0,
    long OutputTokens = 0,
    long CachedInputTokens = 0,
    long CacheWriteTokens = 0,
    long ReasoningTokens = 0);

public interface IProviderHttpUsageObserver
{
    ProviderHttpUsage? Usage { get; }
    decimal? ReportedCostUsd { get; }
    bool RequiresReportedCost { get; }
    string? ServiceTier { get; }
    void Append(ReadOnlySpan<byte> bytes);
    void Complete();
}

public sealed class JsonHttpUsageObserver : IProviderHttpUsageObserver
{
    private readonly Func<ProviderHttpUsage, string, long, ProviderHttpUsage?> _update;
    private readonly Func<JsonElement, (ProviderHttpUsage? Usage, bool RequiresReportedCost)>? _readIterations;
    private ProviderHttpUsage? _iterationUsage;
    private ProviderHttpUsage? _usage;
    private bool? _eventStream;
    private byte[] _buffer = new byte[4096];
    private int _length;
    private int _formatProbeLength;
    private JsonReaderState _state;
    private readonly List<string> _path = [];
    private string _property = "";
    private string? _eventType;
    private string? _eventServiceTier;
    private bool _failed;

    public JsonHttpUsageObserver(bool? eventStream, Func<ProviderHttpUsage, string, long, ProviderHttpUsage?> update,
        Func<JsonElement, (ProviderHttpUsage? Usage, bool RequiresReportedCost)>? readIterations = null)
    {
        _readIterations = readIterations;
        _eventStream = eventStream;
        _update = update;
    }

    public static JsonHttpUsageObserver CreateAuto(Func<ProviderHttpUsage, string, long, ProviderHttpUsage?> update) =>
        new(null, update);

    public ProviderHttpUsage? Usage => _iterationUsage ?? _usage;
    public decimal? ReportedCostUsd { get; private set; }
    public bool RequiresReportedCost { get; private set; }
    public string? ServiceTier { get; private set; }

    public void Append(ReadOnlySpan<byte> bytes)
    {
        if (_failed)
            return;
        if (_length + bytes.Length > _buffer.Length)
            Array.Resize(ref _buffer, Math.Max(_buffer.Length * 2, _length + bytes.Length));
        bytes.CopyTo(_buffer.AsSpan(_length));
        _length += bytes.Length;
        try
        {
            ReadBuffered(false);
        }
        catch (JsonException)
        {
            _failed = true;
        }
    }

    public void Complete()
    {
        if (_failed)
            return;
        try
        {
            ReadBuffered(true);
        }
        catch (JsonException) { _failed = true; }
    }

    private void ReadBuffered(bool complete)
    {
        if (_eventStream is null)
        {
            for (; _formatProbeLength < _length; _formatProbeLength++)
            {
                var value = _buffer[_formatProbeLength];
                if (value is (byte)' ' or (byte)'\t' or (byte)'\r' or (byte)'\n')
                    continue;
                _eventStream = value != (byte)'{' && value != (byte)'[';
                break;
            }
        }
        if (_eventStream is true)
            ReadEvents(complete);
        else if (_eventStream is false)
            ReadJson(_buffer.AsSpan(0, _length), complete, reset: false);
    }

    private void ReadEvents(bool complete)
    {
        var consumed = 0;
        while (consumed < _length)
        {
            var remaining = _buffer.AsSpan(consumed, _length - consumed);
            var newline = remaining.IndexOf((byte)'\n');
            if (newline < 0 && !complete)
                break;
            var line = (newline < 0 ? remaining : remaining[..newline]).TrimEnd((byte)'\r');
            if (line.StartsWith("data:"u8))
            {
                var data = line[5..].TrimStart((byte)' ');
                if (!data.SequenceEqual("[DONE]"u8))
                    ReadJson(data, true, reset: true);
            }
            consumed += newline < 0 ? remaining.Length : newline + 1;
        }
        _buffer.AsSpan(consumed, _length - consumed).CopyTo(_buffer);
        _length -= consumed;
    }

    private void ReadJson(ReadOnlySpan<byte> bytes, bool complete, bool reset)
    {
        if (reset)
        {
            _state = default;
            _path.Clear();
            _property = "";
            _eventType = null;
            _eventServiceTier = null;
        }
        var reader = new Utf8JsonReader(bytes, complete, _state);
        while (true)
        {
            if (_readIterations is not null && _property == "iterations" && IsUsagePath())
            {
                var probe = reader;
                if (!probe.Read() || !JsonElement.TryParseValue(ref probe, out var items))
                    break;
                (_iterationUsage, RequiresReportedCost) = _readIterations(items.Value);
                reader = probe;
                _property = "";
                continue;
            }
            if (!reader.Read())
                break;
            switch (reader.TokenType)
            {
                case JsonTokenType.PropertyName:
                    _property = reader.GetString()!;
                    break;
                case JsonTokenType.StartObject:
                case JsonTokenType.StartArray:
                    _path.Add(_property);
                    _property = "";
                    break;
                case JsonTokenType.EndObject:
                case JsonTokenType.EndArray:
                    _path.RemoveAt(_path.Count - 1);
                    break;
                case JsonTokenType.Number:
                    if (_property == "cost" && IsReportedCostPath())
                    {
                        if (reader.TryGetDecimal(out var amount) && amount >= 0)
                            ReportedCostUsd = amount;
                    }
                    else if (IsUsagePath() && reader.TryGetInt64(out var value))
                        _usage = _update(_usage ?? new ProviderHttpUsage(), _property, value) ?? _usage;
                    break;
                case JsonTokenType.String:
                    if (_property == "type" && _path.Count == 1)
                        _eventType = reader.GetString();
                    else if (_property == "service_tier" && (_path.Count == 1
                        || (_path.Count == 2 && _path[1] == "response")))
                    {
                        if (reset)
                            _eventServiceTier = reader.GetString();
                        else
                            ServiceTier = reader.GetString();
                    }
                    break;
            }
        }
        if (reset && (_eventType is "response.completed" or "response.incomplete"))
            ServiceTier = _eventServiceTier;
        if (!reset)
        {
            _state = reader.CurrentState;
            var consumed = (int)reader.BytesConsumed;
            _buffer.AsSpan(consumed, _length - consumed).CopyTo(_buffer);
            _length -= consumed;
        }
    }

    private bool IsReportedCostPath() =>
        (_path.Count == 2 && _path[1] == "usage")
        || (_path.Count == 3 && _path[1] is "response" or "openrouter_metadata" && _path[2] == "usage")
        || (_path.Count == 4 && _path[1] == "response" && _path[2] == "openrouter_metadata" && _path[3] == "usage");

    private bool IsUsagePath()
    {
        var usageDepth = _path.Count >= 2 && _path[1] == "usage" ? 2
            : _path.Count >= 3 && _path[1] is "message" or "response" or "interaction" && _path[2] == "usage" ? 3
            : 0;
        return usageDepth > 0 && (_path.Count == usageDepth
            || (_path.Count == usageDepth + 1 && _path[^1] is "input_tokens_details"
                or "prompt_tokens_details" or "output_tokens_details" or "completion_tokens_details"));
    }
}
