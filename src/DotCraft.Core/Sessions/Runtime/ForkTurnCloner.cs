using System.Buffers;
using System.Text.Json;

namespace DotCraft.Sessions;

internal static class ForkTurnCloner
{
    internal static List<SessionTurn> Clone(IReadOnlyList<SessionTurn> turns)
    {
        var copies = new List<SessionTurn>(turns.Count);
        var buffer = new ArrayBufferWriter<byte>();
        using var writer = new Utf8JsonWriter(buffer);
        foreach (var turn in turns)
        {
            JsonSerializer.Serialize(writer, turn, SessionJsonOptions.Default);
            writer.Flush();
            copies.Add(JsonSerializer.Deserialize<SessionTurn>(buffer.WrittenSpan, SessionJsonOptions.Default)!);
            buffer.ResetWrittenCount();
            writer.Reset();
        }

        return copies;
    }
}
