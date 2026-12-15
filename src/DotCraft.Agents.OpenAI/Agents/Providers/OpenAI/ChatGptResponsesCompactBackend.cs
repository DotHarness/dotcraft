using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Configuration;
using DotCraft.Context.Compaction;
using Microsoft.Extensions.AI;

#pragma warning disable OPENAI001

namespace DotCraft.Agents;

internal static class ChatGptResponsesCompactEligibility
{
    public static bool IsEligible(
        Configuration.EffectiveModelRuntime runtime,
        string historyMode,
        int providerHistorySchemaVersion)
    {
        ArgumentNullException.ThrowIfNull(runtime);
        return runtime.IsChatGptOAuth
               && runtime.IsOpenAIResponses
               && string.Equals(historyMode, "server", StringComparison.OrdinalIgnoreCase)
               && providerHistorySchemaVersion == OpenAIProviderHistory.SchemaVersion;
    }
}

internal static class ChatGptResponsesCompactRequestBuilder
{
    public static ChatGptResponsesCompactRequest Build(
        string model,
        ProviderNativeCompactionInput input,
        IReadOnlyList<ChatMessage> neutralHistory,
        ChatOptions? options,
        bool useResponsesLite,
        IChatClient? rawRepresentationClient = null,
        string? installationId = null,
        bool supportsFreeformTools = true)
    {
        if (string.IsNullOrWhiteSpace(model))
            throw new ArgumentException("Model must be configured.", nameof(model));
        ArgumentNullException.ThrowIfNull(input);
        ArgumentNullException.ThrowIfNull(neutralHistory);

        var canonicalInput = JsonSerializer.SerializeToNode(
                                 input.Items.Select(static item => item.Payload),
                                 ChatGptResponsesCompactJson.Options) as JsonArray
                             ?? throw new InvalidDataException(
                                 "provider_compaction_invalid_request: Native history must serialize as a JSON array.");

        var request = ResponsesToolSearchMapper.MapResponseRequest(
            model.Trim(),
            neutralHistory,
            options,
            canonicalInput: canonicalInput,
            canonicalItemIdentity: OpenAIResponsesItemIdentityDiagnostics.FromInput(canonicalInput),
            rawRepresentationClient: rawRepresentationClient,
            supportsFreeformTools: supportsFreeformTools);
        var wireBody = useResponsesLite
            ? OpenAIResponsesLiteRequestMapper.BuildWireBody(request.SdkBody, installationId, options)
            : request.SdkBody;
        var compact = JsonSerializer.Deserialize<ChatGptResponsesCompactRequest>(
                          wireBody.ToMemory().Span,
                          ChatGptResponsesCompactJson.Options)
                      ?? throw new InvalidDataException(
                          "provider_compaction_invalid_request: Responses mapper produced an empty request body.");

        compact.Input.Add(JsonSerializer.SerializeToElement(new { type = "compaction_trigger" }));
        return compact with { Model = model.Trim(), Stream = true, Store = false };
    }
}

internal sealed class OpenAIResponsesCompactor(
    string model,
    bool useResponsesLite,
    IChatGptResponsesCompactTransport transport,
    IChatClient? rawRepresentationClient = null,
    string? installationId = null,
    bool supportsFreeformTools = true,
    int streamMaxRetries = ModelProviderDefaults.DefaultStreamMaxRetries) : IProviderNativeCompactor
{
    private const int MaxOverflowRetries = 3;
    private const int MaxPostTurnRetries = 2;
    private static readonly OpenAIProviderFailureClassifier FailureClassifier = new(isSubscriptionBackend: true);

    public async Task<ProviderNativeCompactionReplacement> CompactAsync(
        ProviderNativeCompactionInput input,
        IReadOnlyList<ChatMessage> neutralHistory,
        ChatOptions? options,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(input);
        ArgumentNullException.ThrowIfNull(neutralHistory);
        if (input.Items.Count == 0)
            throw new InvalidOperationException("provider_compaction_empty_input");

        var payloads = input.Items.Select(static item => item.Payload).ToArray();
        var limit = input.RequestTokenLimit;
        var requestItems = ResponsesCompactRequestFitter.Fit(payloads, options, limit);

        ChatGptResponsesCompactRequest BuildRequest()
        {
            var requestInput = ReferenceEquals(requestItems, payloads)
                ? input
                : input with
                {
                    Items = requestItems.Select(static (item, index) => new ProviderHistoryItem($"compact-input:{index}", item)).ToArray()
                };
            return ChatGptResponsesCompactRequestBuilder.Build(
                model,
                requestInput,
                neutralHistory,
                options,
                useResponsesLite,
                rawRepresentationClient,
                installationId,
                supportsFreeformTools);
        }

        var retryLimit = input.Phase == ProviderCompactionPhase.PostTurn
            ? Math.Min(streamMaxRetries, MaxPostTurnRetries)
            : streamMaxRetries;
        var streamRetries = 0;
        var overflowRetries = 0;
        var body = BuildRequest();
        ChatGptResponsesCompactResponse response;
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            using var serviceTierScope = ProviderRequestServiceTierScope.Push(body.ServiceTier);
            try
            {
                response = await transport.CompactAsync(body, cancellationToken).ConfigureAwait(false);
                break;
            }
            catch (Exception ex) when (overflowRetries < MaxOverflowRetries && CompactionErrors.IsPromptTooLong(ex))
            {
                limit = ResponsesCompactRequestFitter.NextLimitAfterOverflow(requestItems, options, limit, ex);
                var refitted = ResponsesCompactRequestFitter.Fit(payloads, options, limit);
                if (SameItems(requestItems, refitted))
                    throw;
                requestItems = refitted;
                overflowRetries++;
                body = BuildRequest();
            }
            catch (Exception ex) when (streamRetries < retryLimit && !cancellationToken.IsCancellationRequested)
            {
                var failure = FailureClassifier.ClassifyCaptured(ex);
                if (!failure.AllowsTransportReplay)
                    throw;
                streamRetries++;
                await ProviderFailureCapture.WaitForRetryAsync(failure, streamRetries, cancellationToken).ConfigureAwait(false);
            }
        }

        var output = ResponsesCompactionHistory.Build(input.Items, ValidateOutput(response).Single());
        var estimatedTokensAfter = OpenAIResponsesNativeTokenEstimator.Estimate(output, [], options);
        var items = output
            .Select((item, index) => new ProviderHistoryItem($"compact-output:{index}", item))
            .ToArray();
        return new ProviderNativeCompactionReplacement(
            ModelProviderProtocols.OpenAIResponses,
            items,
            input.CoveredMessageCount,
            input.CoveredThroughTurnId,
            estimatedTokensAfter)
        {
            ResponseId = response.ResponseId,
            ResponseModel = response.ResponseModel,
            Usage = response.InputTokens is null && response.OutputTokens is null
                ? null
                : new UsageDetails
                {
                    InputTokenCount = response.InputTokens,
                    OutputTokenCount = response.OutputTokens,
                    CachedInputTokenCount = response.CachedInputTokens,
                    ReasoningTokenCount = response.ReasoningOutputTokens
                }
        };
    }

    internal static IReadOnlyList<JsonElement> ValidateOutput(ChatGptResponsesCompactResponse response)
    {
        ArgumentNullException.ThrowIfNull(response);
        if (response.Output is not { Count: > 0 } output)
        {
            throw new InvalidDataException(
                "provider_compaction_invalid_response: Compact response must contain a non-empty output array.");
        }

        var items = new List<JsonElement>(output.Count);
        foreach (var item in output)
        {
            if (item.ValueKind != JsonValueKind.Object)
            {
                throw new InvalidDataException(
                    "provider_compaction_invalid_response: Compact output items must be JSON objects.");
            }
            if (item.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
                && type.GetString() == "compaction")
                items.Add(item.Clone());
        }
        if (items.Count != 1)
            throw new InvalidDataException(
                "provider_compaction_invalid_response: Expected exactly one compaction output item.");
        return items;
    }

    private static bool SameItems(IReadOnlyList<JsonElement> previous, IReadOnlyList<JsonElement> next)
    {
        if (previous.Count != next.Count)
            return false;
        for (var i = 0; i < previous.Count; i++)
        {
            if (!string.Equals(previous[i].GetRawText(), next[i].GetRawText(), StringComparison.Ordinal))
                return false;
        }
        return true;
    }
}
