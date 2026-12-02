using System.Text;

namespace DotCraft.Security.ShellCommands;

public sealed class PowerShellScriptLowerer : IShellScriptLowerer
{
    public ShellFamily Family => ShellFamily.PowerShell;

    public LoweredScript Lower(string script)
    {
        if (string.IsNullOrWhiteSpace(script))
            return LoweredScript.Opaque(ShellFamily.PowerShell, "PowerShell script is empty.");

        var commands = new PlainScanner(script).Scan(out var reason);
        return commands is null
            ? LoweredScript.Opaque(ShellFamily.PowerShell, reason, PowerShellLiteralCommandReader.Read(script))
            : LoweredScript.Plain(ShellFamily.PowerShell, commands);
    }

    private sealed class PlainScanner(string script)
    {
        private const string StopParsingToken = "--%";

        private const int ReasonTextLimit = 60;

        private readonly List<IReadOnlyList<string>> _commands = [];

        private List<string> _current = [];

        private bool _awaitingCommand;

        private bool _parametersEnded;

        private int _index;

        private string _reason = string.Empty;

        public List<IReadOnlyList<string>>? Scan(out string reason)
        {
            var ok = ScanAll();
            reason = _reason;
            return ok ? _commands : null;
        }

        private bool ScanAll()
        {
            while (_index < script.Length)
            {
                if (!Step())
                    return false;
            }

            if (_awaitingCommand)
                return Reject("PowerShell script ends with a pipeline operator that has no command after it.");

            EndStatement();
            return _commands.Count > 0 || Reject("PowerShell script contains no commands.");
        }

        private bool Step()
        {
            var c = script[_index];
            switch (c)
            {
                case '\n' or '\r':
                    _index += PowerShellSyntax.NewlineLength(script, _index);
                    if (!_awaitingCommand)
                        EndStatement();
                    return true;
                case ' ' or '\t':
                    _index++;
                    return true;
                case ';':
                    _index++;
                    return _awaitingCommand
                        ? Reject("PowerShell script has an empty command after a pipeline operator.")
                        : EndStatement();
                case '|':
                    return ReadOperator(script.AtOffset(_index + 1) == '|' ? "||" : "|");
                case '&':
                    return script.AtOffset(_index + 1) == '&'
                        ? ReadOperator("&&")
                        : Reject("PowerShell script uses '&', which invokes a command by name or runs it in the background.");
                case '#':
                    return SkipLineComment();
                case '<' when script.AtOffset(_index + 1) == '#':
                    return SkipBlockComment();
                case '<' or '>':
                    return Reject($"PowerShell script redirects with '{c}', which reads or writes outside the command.");
                case '`':
                    return ReadBacktickAtBoundary();
                default:
                    return ReadWord();
            }
        }

        private bool ReadOperator(string op)
        {
            if (_current.Count == 0)
                return Reject($"PowerShell script has an empty command before '{op}'.");

            _index += op.Length;
            _commands.Add(_current);
            _current = [];
            _awaitingCommand = true;
            return true;
        }

        private bool EndStatement()
        {
            if (_current.Count > 0)
            {
                _commands.Add(_current);
                _current = [];
            }

            return true;
        }

        private bool SkipLineComment()
        {
            var end = _index;
            while (end < script.Length && !PowerShellSyntax.IsNewline(script[end]))
                end++;

            var text = script.AsSpan(_index + 1, end - _index - 1).TrimStart();
            if (text.StartsWith("requires", StringComparison.OrdinalIgnoreCase))
                return Reject("PowerShell script declares #requires, which runs before the script body.");

            _index = end;
            return true;
        }

        private bool SkipBlockComment()
        {
            var end = script.IndexOf("#>", _index + 2, StringComparison.Ordinal);
            if (end < 0)
                return Reject("PowerShell script has an unterminated block comment.");

            _index = end + 2;
            return true;
        }

        private bool ReadBacktickAtBoundary()
        {
            var next = script.AtOffset(_index + 1);
            if (next is '\n' or '\r')
            {
                _index += 1 + PowerShellSyntax.NewlineLength(script, _index + 1);
                return true;
            }

            if (next is null)
                return Reject("PowerShell script ends with a dangling escape character.");

            if (char.IsWhiteSpace(next.Value))
                return Reject("PowerShell script escapes whitespace between words.");

            return ReadWord();
        }

        private bool ReadWord()
        {
            var c = script[_index];
            var atCommandStart = _current.Count == 0;

            if (char.IsWhiteSpace(c) || char.IsControl(c))
                return Reject($"PowerShell script uses the character {PowerShellSyntax.Printable(c)}, whose meaning is not modeled.");

            if (PowerShellSyntax.IsQuote(c) || (c == '@' && script.AtOffset(_index + 1) is '\'' or '"'))
            {
                if (atCommandStart)
                    return Reject("PowerShell script starts a command with a string, which PowerShell evaluates as an expression.");

                return ReadQuotedOrHereString(out var text) && RequireBoundary() && AddArgument(text);
            }

            if (c is '(' or ')' or '{' or '}' or ',' or '$' or '@')
                return Reject(DescribeAt(_index));

            return ReadBareWord(atCommandStart);
        }

        private bool ReadBareWord(bool atCommandStart)
        {
            var start = _index;
            var value = new StringBuilder();
            var escaped = false;
            var quoteAttached = false;
            var embeddedQuote = false;
            var bareColon = false;
            var bareDotOrBracket = false;
            var firstQuote = -1;

            while (_index < script.Length)
            {
                var c = script[_index];
                if (char.IsWhiteSpace(c) || c is ';' or '|' or '&' or '(' or ')' or '{' or '}' or ',')
                    break;

                if (PowerShellSyntax.IsQuote(c))
                {
                    if (IsColonParameter(script.AsSpan(start, _index - start)))
                    {
                        quoteAttached = true;
                        break;
                    }

                    if (atCommandStart)
                        return Reject($"PowerShell script quotes part of the command name '{Snippet(script[start..])}'.");

                    // A quote inside a bare token continues the token, as in --filter="Name~X".
                    if (firstQuote < 0)
                        firstQuote = _index;

                    var quoted = PowerShellSyntax.IsSingleQuote(c) ? ReadSingleQuoted(value) : ReadDoubleQuoted(value);
                    if (!quoted)
                        return false;

                    embeddedQuote = true;
                    continue;
                }

                bareColon |= c == ':';
                bareDotOrBracket |= c is '.' or '[';

                if (c is '$' or '<' or '>')
                    return Reject(DescribeAt(_index));

                if (char.IsControl(c) || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)
                    return Reject($"PowerShell script uses the character {PowerShellSyntax.Printable(c)}, whose meaning is not modeled.");

                if (c == '`')
                {
                    if (!PowerShellSyntax.TryDecodeEscape(script, ref _index, value, out var error))
                        return Reject("PowerShell script " + error + ".");

                    escaped = true;
                    continue;
                }

                value.Append(c);
                _index++;
            }

            var raw = script[start.._index];
            if (atCommandStart)
                return AddCommandName(raw, escaped);

            if (!embeddedQuote)
                return AddBareArgument(raw, value.ToString(), escaped, quoteAttached);

            // PowerShell splits such a token after a lone '.', at a bare ':', and at '.', '[' or an escape in a parameter-shaped prefix.
            var first = raw[0];
            var parameterShaped = first == '-' && raw.Length > 1 && PowerShellSyntax.IsParameterStart(raw[1]);
            var splits = bareColon || first is '[' or ']' || (PowerShellSyntax.IsDash(first) && first != '-')
                || script.AsSpan(start, firstQuote - start) is "."
                || (parameterShaped && (escaped || bareDotOrBracket));
            return splits
                ? Reject($"PowerShell script uses '{Snippet(raw)}', which PowerShell may not read as one literal word.")
                : AddArgument(value.ToString());
        }

        private bool AddCommandName(string raw, bool escaped)
        {
            if (escaped)
                return Reject($"PowerShell script escapes characters in the command name '{Snippet(raw)}'.");

            if (PowerShellSyntax.IsStatementKeyword(raw))
                return Reject($"PowerShell script uses the keyword '{raw}', which introduces a statement rather than a command.");

            var first = raw[0];
            var startsCommand = char.IsLetter(first) || first is '_' or '/' or '\\'
                || (first == '.' && raw.Length > 1 && raw[1] is '/' or '\\' or '.');
            if (!startsCommand || PowerShellSyntax.IsNumberLike(raw))
                return Reject($"PowerShell script starts a command with '{Snippet(raw)}', which PowerShell may not read as a command name.");

            _current.Add(raw);
            _awaitingCommand = false;
            _parametersEnded = false;
            return true;
        }

        private bool AddBareArgument(string raw, string value, bool escaped, bool quoteAttached)
        {
            if (value == StopParsingToken)
                return RejectStopParsing();

            // PowerShell keeps backticks literally in some tokens that contain a colon.
            if (escaped && raw.Contains(':'))
                return Reject($"PowerShell script escapes characters in '{Snippet(raw)}', which PowerShell may keep literally.");

            var first = raw[0];
            if (_parametersEnded && PowerShellSyntax.IsDash(first))
                return AddAfterParameterEnd(raw, escaped);

            if (raw == "--")
                _parametersEnded = true;

            if (PowerShellSyntax.IsDash(first) && raw.Length > 1 && PowerShellSyntax.IsParameterStart(raw[1]))
                return AddParameter(raw, escaped, quoteAttached);

            if (PowerShellSyntax.IsDash(first))
            {
                // A dash before another dash or a digit is ordinary text, not a parameter or a number.
                var plainDash = first == '-' && (raw.Length == 1 || raw[1] == '-' || char.IsAsciiDigit(raw[1]));
                return plainDash
                    ? AddArgument(value)
                    : Reject($"PowerShell script uses '{Snippet(raw)}', which PowerShell may not read as literal text.");
            }

            if (PowerShellSyntax.IsNumberLike(raw) && !PowerShellSyntax.IsCanonicalInteger(raw))
                return Reject($"PowerShell script uses the number '{Snippet(raw)}', whose runtime value is spelled differently.");

            if (escaped && (char.IsAsciiDigit(first) || first is '+' or '.'))
                return Reject($"PowerShell script escapes characters in '{Snippet(raw)}', which PowerShell may read as a number.");

            if (first is '[' or ']')
                return Reject($"PowerShell script starts an argument with '{first}' in '{Snippet(raw)}', which PowerShell may read as a separate token.");

            return AddArgument(value);
        }

        // After a bare '--', PowerShell reads dashed words as text, without escapes or dash aliases.
        private bool AddAfterParameterEnd(string raw, bool escaped) =>
            !escaped && raw[0] == '-' && !raw.Contains(':')
                ? AddArgument(raw)
                : Reject($"PowerShell script uses '{Snippet(raw)}' after '--', where PowerShell reads it differently.");

        private bool AddParameter(string raw, bool escaped, bool quoteAttached)
        {
            if (escaped)
                return Reject($"PowerShell script escapes characters in the parameter '{Snippet(raw)}'.");

            var colon = raw.IndexOf(':');
            var name = colon < 0 ? raw[1..] : raw[1..colon];
            if (!IsParameterName(name))
                return Reject($"PowerShell script uses the parameter '{Snippet(raw)}', whose name is not modeled.");

            if (colon < 0)
                return AddArgument("-" + name);

            var attached = raw[(colon + 1)..];
            if (attached.Length == 0)
            {
                if (!quoteAttached)
                    return Reject($"PowerShell script attaches no literal argument to '-{name}:'.");

                if (!ReadQuotedOrHereString(out attached) || !RequireBoundary())
                    return false;
            }
            else if (!IsPlainAttachedArgument(attached))
            {
                return Reject($"PowerShell script attaches '{Snippet(attached)}' to '-{name}', which is not a literal string.");
            }

            return AddArgument("-" + name + ":") && AddArgument(attached);
        }

        private static bool IsColonParameter(ReadOnlySpan<char> raw) =>
            raw.Length > 2 && PowerShellSyntax.IsDash(raw[0]) && PowerShellSyntax.IsParameterStart(raw[1])
            && raw[^1] == ':' && raw[..^1].IndexOf(':') < 0;

        private static bool IsParameterName(string name)
        {
            if (name.Length == 0 || !PowerShellSyntax.IsParameterStart(name[0]))
                return false;

            foreach (var c in name)
            {
                if (!char.IsLetterOrDigit(c) && c is not ('_' or '-' or '?' or '='))
                    return false;
            }

            return true;
        }

        private static bool IsPlainAttachedArgument(string text)
        {
            var first = text[0];
            return (char.IsLetter(first) || first is '_' or '/' or '\\' or '~')
                && !PowerShellSyntax.IsNumberLike(text);
        }

        private bool AddArgument(string value)
        {
            if (value.Length == 0)
                return Reject("PowerShell script uses an empty word, which stands for no command or argument.");

            if (value == StopParsingToken)
                return RejectStopParsing();

            _current.Add(value);
            return true;
        }

        private bool RejectStopParsing() =>
            Reject("PowerShell script uses the stop-parsing token '--%', which passes the rest of the line through unparsed.");

        private bool RequireBoundary()
        {
            var next = script.AtOffset(_index);
            return next is null or ' ' or '\t' or '\n' or '\r' or ';' or '|' or '&'
                || Reject($"PowerShell script joins a string to '{Snippet(script[_index..])}', which PowerShell may read as separate words.");
        }

        private bool ReadQuotedOrHereString(out string text)
        {
            text = string.Empty;
            var value = new StringBuilder();
            var c = script[_index];
            var ok = c == '@'
                ? ReadHereString(value)
                : PowerShellSyntax.IsSingleQuote(c) ? ReadSingleQuoted(value) : ReadDoubleQuoted(value);
            if (ok)
                text = value.ToString();

            return ok;
        }

        private bool ReadSingleQuoted(StringBuilder value)
        {
            for (var i = _index + 1; i < script.Length; i++)
            {
                var c = script[i];
                if (!PowerShellSyntax.IsSingleQuote(c))
                {
                    value.Append(c);
                    continue;
                }

                if (script.AtOffset(i + 1) is { } next && PowerShellSyntax.IsSingleQuote(next))
                {
                    if (c != '\'' || next != '\'')
                        return Reject("PowerShell script doubles a typographic quote inside a string.");

                    value.Append('\'');
                    i++;
                    continue;
                }

                _index = i + 1;
                return true;
            }

            return Reject("PowerShell script has an unterminated string.");
        }

        private bool ReadDoubleQuoted(StringBuilder value)
        {
            var i = _index + 1;
            while (i < script.Length)
            {
                var c = script[i];
                if (PowerShellSyntax.IsDoubleQuote(c))
                {
                    if (script.AtOffset(i + 1) is { } next && PowerShellSyntax.IsDoubleQuote(next))
                    {
                        if (c != '"' || next != '"')
                            return Reject("PowerShell script doubles a typographic quote inside a string.");

                        value.Append('"');
                        i += 2;
                        continue;
                    }

                    _index = i + 1;
                    return true;
                }

                if (!ReadExpandableCharacter(ref i, value))
                    return false;
            }

            return Reject("PowerShell script has an unterminated string.");
        }

        private bool ReadHereString(StringBuilder value)
        {
            var quote = script[_index + 1];
            var i = _index + 2;
            while (i < script.Length && script[i] is ' ' or '\t')
                i++;

            if (i >= script.Length || !PowerShellSyntax.IsNewline(script[i]))
                return Reject("PowerShell script has text after a here-string header.");

            i += PowerShellSyntax.NewlineLength(script, i);
            var contentStart = i;
            var lineStart = i;
            while (lineStart <= script.Length)
            {
                if (script.AtOffset(lineStart) is { } first && PowerShellSyntax.IsQuote(first)
                    && script.AtOffset(lineStart + 1) == '@')
                {
                    if (first != quote)
                        return Reject("PowerShell script has a here-string line that starts like a different terminator.");

                    var contentEnd = lineStart == contentStart ? contentStart : PrecedingLineBreak(lineStart);
                    if (!AppendHereStringContent(quote, contentStart, contentEnd, value))
                        return false;

                    _index = lineStart + 2;
                    return true;
                }

                var next = script.IndexOfAny(['\n', '\r'], lineStart);
                if (next < 0)
                    break;

                lineStart = next + PowerShellSyntax.NewlineLength(script, next);
            }

            return Reject("PowerShell script has an unterminated here-string.");
        }

        private int PrecedingLineBreak(int lineStart) =>
            lineStart >= 2 && script[lineStart - 2] == '\r' && script[lineStart - 1] == '\n'
                ? lineStart - 2
                : lineStart - 1;

        private bool AppendHereStringContent(char quote, int start, int end, StringBuilder value)
        {
            if (quote == '\'')
            {
                value.Append(script, start, end - start);
                return true;
            }

            var i = start;
            while (i < end)
            {
                if (!ReadExpandableCharacter(ref i, value))
                    return false;
            }

            return true;
        }

        private bool ReadExpandableCharacter(ref int i, StringBuilder value)
        {
            var c = script[i];
            if (c == '$')
                return Reject("PowerShell script expands '$' inside a string, which yields a value known only at run time.");

            if (c != '`')
            {
                value.Append(c);
                i++;
                return true;
            }

            return PowerShellSyntax.TryDecodeEscape(script, ref i, value, out var error)
                || Reject("PowerShell script " + error + ".");
        }

        private string DescribeAt(int index)
        {
            var c = script[index];
            var meaning = c switch
            {
                '(' or ')' => "groups an expression or subexpression that runs first",
                '{' or '}' => "introduces a script block",
                ',' => "builds an array",
                '$' => "reads a variable or runs a subexpression",
                '@' => "splats or builds a collection",
                '<' or '>' => "redirects input or output",
                _ => "is not modeled"
            };
            return $"PowerShell script uses '{c}' in '{Snippet(script[index..])}', which {meaning}.";
        }

        private bool Reject(string reason)
        {
            _reason = reason;
            return false;
        }

        private static string Snippet(string text)
        {
            var collapsed = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            return collapsed.Length <= ReasonTextLimit ? collapsed : collapsed[..ReasonTextLimit] + "...";
        }
    }
}

file static class ScriptIndexing
{
    public static char? AtOffset(this string script, int index) =>
        index >= 0 && index < script.Length ? script[index] : null;
}
