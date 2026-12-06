using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Contributions;
using DotCraft.Tracing;
using DotCraft.Memory;
using DotCraft.Sessions;
using DotCraft.Skills;
using Microsoft.Extensions.Logging;

namespace DotCraft.Context;

/// <summary>
/// Enhanced context provider combining memory, skills, and system prompt.
/// </summary>
public sealed class MemoryContextProvider(
    MemoryStore? memoryStore,
    SkillsLoader skillsLoader,
    string dotCraftPath,
    string workspacePath,
    Func<IReadOnlyList<string>>? toolNamesProvider = null,
    IReadOnlyList<string>? deferredMcpServerNames = null,
    IContextPageManager? contextPageManager = null,
    string? threadId = null,
    string? originChannel = null,
    ILoggerFactory? loggerFactory = null,
    IContributionView? contributions = null,
    ThreadSkillsPolicy? skillsPolicy = null,
    IReadOnlyList<AttachedMemoryStore>? attachedMemoryStores = null,
    string? commitAttribution = null,
    Func<MemoryPolicy>? memoryPolicy = null,
    MemoryStore? personalMemoryStore = null,
    bool compactionEnabled = true,
    bool identifyAsEmbedded = false) : AIContextProvider
{
    private readonly PromptBuilder _promptBuilder = new(
        memoryStore,
        skillsLoader,
        dotCraftPath,
        workspacePath,
        deferredMcpServerNames,
        toolNamesProvider,
        contextPageManager,
        originChannel,
        loggerFactory?.CreateLogger<PromptBuilder>(),
        contributions,
        skillsPolicy,
        attachedMemoryStores,
        commitAttribution,
        memoryPolicy,
        personalMemoryStore,
        compactionEnabled,
        identifyAsEmbedded);

    public ValueTask<string> ProvideInstructionsAsync(CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        // An unbound build falls back to the active session so the prompt still resolves its thread's context pages.
        var promptThreadId = threadId
            ?? TracingChatClient.CurrentSessionKey
            ?? TracingChatClient.GetActiveSessionKey();
        return ValueTask.FromResult(_promptBuilder.BuildSystemPrompt(promptThreadId));
    }

    protected override async ValueTask<AIContext> ProvideAIContextAsync(
        InvokingContext context,
        CancellationToken cancellationToken = default) =>
        new()
        {
            Instructions = await ProvideInstructionsAsync(cancellationToken).ConfigureAwait(false)
        };
}
