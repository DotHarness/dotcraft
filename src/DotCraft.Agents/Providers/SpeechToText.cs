using System.Diagnostics.CodeAnalysis;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

/// <summary>
/// Creates speech clients. Streaming audio is mono little-endian PCM16 at <see cref="SpeechToTextOptions.SpeechSampleRate"/>,
/// and each streaming update carries the whole text of the utterance named by its response id.
/// </summary>
[Experimental("MEAI001")]
public interface IProviderSpeechToText
{
    /// <summary>Creates a client that sends audio only while the provider is signed in to <paramref name="accountId"/>, when given.</summary>
    ISpeechToTextClient CreateSpeechToTextClient(EffectiveModelRuntime runtime, string? accountId);
}

[Experimental("MEAI001")]
public static class ProviderSpeechToText
{
    public const string MediaTypeProperty = "mediaType";

    public static SpeechToTextResponseUpdateKind StopRequested { get; } = new("stoprequested");
}

public enum SpeechToTextFailure
{
    AuthRequired,
    UsageLimit,
    Network,
    Failed
}

public sealed class SpeechToTextException(SpeechToTextFailure failure, Exception? innerException = null)
    : Exception($"Speech transcription failed: {failure}.", innerException)
{
    public SpeechToTextFailure Failure { get; } = failure;
}
