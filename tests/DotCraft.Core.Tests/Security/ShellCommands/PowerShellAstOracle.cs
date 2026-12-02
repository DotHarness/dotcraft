using System.Globalization;
using System.Management.Automation.Language;

namespace DotCraft.Tests.Security.ShellCommands;

/// <summary>The former lowering built on the PowerShell language parser, kept as the test oracle.</summary>
internal static class PowerShellAstOracle
{
    public sealed record Result(
        IReadOnlyList<IReadOnlyList<string>>? Plain,
        IReadOnlyList<IReadOnlyList<string>> Literals,
        bool ParsedCleanly);

    public static Result Lower(string script)
    {
        ScriptBlockAst root;
        ParseError[] errors;
        try
        {
            root = Parser.ParseInput(script, out _, out errors);
        }
        catch (System.Management.Automation.ParseException)
        {
            // The parser throws on some malformed input instead of reporting errors.
            return new Result(null, [], ParsedCleanly: false);
        }

        var nodes = root.FindAll(_ => true, searchNestedScriptBlocks: true).ToList();
        var literals = ExtractLiterals(nodes);
        if (errors.Length > 0)
            return new Result(null, literals, ParsedCleanly: false);

        if (HasPreludeBlocks(root))
            return new Result(null, literals, ParsedCleanly: true);

        var commands = new List<IReadOnlyList<string>>();
        foreach (var node in nodes)
        {
            if (!IsAllowedNode(node))
                return new Result(null, literals, ParsedCleanly: true);

            if (node is not CommandAst command)
                continue;

            if (!TryLowerCommand(command, out var words))
                return new Result(null, literals, ParsedCleanly: true);

            commands.Add(words);
        }

        return new Result(commands.Count == 0 ? null : commands, literals, ParsedCleanly: true);
    }

    private static bool HasPreludeBlocks(ScriptBlockAst root) =>
        root.ScriptRequirements is not null
        || root.UsingStatements.Count > 0
        || root.ParamBlock is not null
        || root.DynamicParamBlock is not null
        || root.BeginBlock is not null
        || root.ProcessBlock is not null
        || root.CleanBlock is not null
        || root.EndBlock?.Traps?.Count > 0;

    private static bool IsAllowedNode(Ast node) => node switch
    {
        ScriptBlockAst or NamedBlockAst or PipelineChainAst or PipelineAst or CommandAst
            or StringConstantExpressionAst or CommandParameterAst => true,
        ConstantExpressionAst number => TryPlainInteger(number, out _),
        _ => false
    };

    private static bool TryLowerCommand(CommandAst command, out IReadOnlyList<string> words)
    {
        words = [];
        if (command.InvocationOperator != TokenKind.Unknown || command.Redirections.Count > 0)
            return false;

        var lowered = new List<string>();
        foreach (var element in command.CommandElements)
        {
            switch (element)
            {
                case StringConstantExpressionAst { Value: "--%" or "" }:
                    return false;
                case StringConstantExpressionAst text:
                    lowered.Add(text.Value);
                    break;
                case CommandParameterAst { ParameterName.Length: 0 }:
                    return false;
                case CommandParameterAst { Argument: null } parameter:
                    lowered.Add("-" + parameter.ParameterName);
                    break;
                case CommandParameterAst { Argument: StringConstantExpressionAst { Value.Length: > 0 } argument } parameter:
                    lowered.Add("-" + parameter.ParameterName + ":");
                    lowered.Add(argument.Value);
                    break;
                case ConstantExpressionAst number when TryPlainInteger(number, out var literal):
                    lowered.Add(literal);
                    break;
                default:
                    return false;
            }
        }

        words = lowered;
        return lowered.Count > 0;
    }

    private static bool TryPlainInteger(ConstantExpressionAst node, out string literal)
    {
        literal = node.Extent.Text;
        var digits = literal.StartsWith('-') ? literal[1..] : literal;
        return node.Value is not null
            && digits.Length > 0
            && digits.All(char.IsAsciiDigit)
            && string.Equals(Convert.ToString(node.Value, CultureInfo.InvariantCulture), literal, StringComparison.Ordinal);
    }

    private static IReadOnlyList<IReadOnlyList<string>> ExtractLiterals(IReadOnlyList<Ast> nodes)
    {
        var commands = new List<IReadOnlyList<string>>();
        foreach (var node in nodes)
        {
            if (node is not CommandAst command
                || command.CommandElements.Count == 0
                || command.CommandElements[0] is not StringConstantExpressionAst { Value.Length: > 0 } name)
                continue;

            var words = new List<string> { name.Value };
            foreach (var element in command.CommandElements.Skip(1))
            {
                switch (element)
                {
                    case StringConstantExpressionAst { Value.Length: > 0 } text:
                        words.Add(text.Value);
                        break;
                    case ConstantExpressionAst number when TryPlainInteger(number, out var literal):
                        words.Add(literal);
                        break;
                    case CommandParameterAst { ParameterName.Length: > 0, Argument: StringConstantExpressionAst { Value.Length: > 0 } argument } parameter:
                        words.Add("-" + parameter.ParameterName + ":");
                        words.Add(argument.Value);
                        break;
                    case CommandParameterAst { ParameterName.Length: > 0 } parameter:
                        words.Add("-" + parameter.ParameterName);
                        break;
                }
            }

            commands.Add(words);
        }

        return commands;
    }
}
