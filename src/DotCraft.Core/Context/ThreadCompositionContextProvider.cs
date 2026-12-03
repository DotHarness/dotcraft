using DotCraft.Agents;
using Microsoft.Extensions.AI;

namespace DotCraft.Context;

internal sealed class ThreadCompositionContextProvider(string? appendSystemPrompt, IReadOnlyList<AITool>? exactTools)
    : AIContextProvider
{
    internal static string? JoinInstructions(string? prompt, string? append)
    {
        if (string.IsNullOrEmpty(prompt))
            return string.IsNullOrEmpty(append) ? null : append;
        return string.IsNullOrEmpty(append) ? prompt : prompt + "\n\n" + append;
    }

    protected override ValueTask<AIContext> InvokingCoreAsync(
        InvokingContext context,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var input = context.AIContext;
        if (!string.IsNullOrEmpty(appendSystemPrompt))
            input.Instructions = JoinInstructions(input.Instructions, appendSystemPrompt);
        if (exactTools is not null)
            input.Tools = exactTools;
        return ValueTask.FromResult(input);
    }
}
