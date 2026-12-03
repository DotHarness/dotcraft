using DotCraft.Sessions;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal static class ThreadCompositionRequest
{
    internal static ThreadComposition? Resolve(AppServerConnection connection, Contract.ThreadStartParams parameters)
    {
        RejectMisplacedComposition(parameters.Config);

        if (parameters.Composition is not { } composition)
            return null;

        if (!connection.CanSetThreadComposition)
            throw AppServerErrors.Unsupported("This AppServer connection does not allow thread composition.");

        if (composition.ExtensionData is { Count: > 0 })
            throw AppServerErrors.InvalidParams("'composition' accepts only 'systemPrompt', 'appendSystemPrompt', and 'tools'.");

        if (parameters.Config?.AgentProfileId is { IsSet: true, Value: not null }
            || parameters.AdditionalContext is not null
            || parameters.DynamicTools is not null
            || parameters.AdditionalMcpServers is not null)
        {
            throw AppServerErrors.InvalidParams(
                "'composition' cannot be combined with an Agent Profile, additional context, dynamic tools, or additional MCP servers.");
        }

        try
        {
            return ThreadComposition.ForClientOverrides(composition.SystemPrompt, composition.AppendSystemPrompt, composition.Tools);
        }
        catch (ArgumentException exception)
        {
            throw AppServerErrors.InvalidParams(exception.Message);
        }
    }

    internal static void RejectMisplacedComposition(params Protocol.ExtensibleJsonObject?[] objects)
    {
        foreach (var value in objects)
        {
            if (value?.ExtensionData?.Keys.Any(key => string.Equals(key, "composition", StringComparison.OrdinalIgnoreCase)) == true)
                throw AppServerErrors.InvalidParams("'composition' is only accepted as a top-level field on 'thread/start'.");
        }
    }
}
