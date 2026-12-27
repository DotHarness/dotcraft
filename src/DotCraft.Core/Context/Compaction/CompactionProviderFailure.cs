using System.Text.Json;
using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context.Compaction;

internal static class CompactionProviderFailure
{
    internal static ProviderFailure Classify(IChatClient client, Exception exception) =>
        (client.GetService<IProviderFailureClassifier>() ?? DefaultProviderFailureClassifier.Instance)
            .ClassifyCaptured(exception);

    internal static string Reason(IChatClient client, Exception exception) => Reason(Classify(client, exception));

    internal static string Reason(ProviderFailure failure) =>
        failure.Kind == ProviderFailureKind.Other
            ? "provider_error"
            : "provider_" + JsonNamingPolicy.SnakeCaseLower.ConvertName(failure.Kind.ToString());
}

internal sealed class CompactionSummaryException(string reason, Exception? inner = null) : Exception(reason, inner);
