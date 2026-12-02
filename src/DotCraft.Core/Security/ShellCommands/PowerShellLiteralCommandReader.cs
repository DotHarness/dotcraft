using System.Text;

namespace DotCraft.Security.ShellCommands;

/// <summary>Over-collects command words for dangerous-command detection: words with unresolved expansion are dropped, never guessed.</summary>
internal static class PowerShellLiteralCommandReader
{
    private const int MaxNestingDepth = 8;

    private static readonly HashSet<string> AssignmentOperators = new(StringComparer.Ordinal)
    {
        "=", "+=", "-=", "*=", "/=", "%=", "??="
    };

    public static IReadOnlyList<IReadOnlyList<string>> Read(string script)
    {
        var commands = new List<IReadOnlyList<string>>();
        new Reader(script, commands, depth: 0).Run();
        return commands;
    }

    private sealed class Reader(string script, List<IReadOnlyList<string>> commands, int depth)
    {
        private List<string> _segment = [];

        private int _index;

        private bool _skipNextWord;

        public void Run()
        {
            while (_index < script.Length)
            {
                var c = script[_index];
                if (c is '\n' or '\r' or ';' or '|' or '&' or ')' or '}')
                {
                    Flush();
                    _index++;
                }
                else if (c is '(' or '{')
                {
                    // A group or block runs on its own, and the enclosing command keeps collecting after it.
                    ReadNested(_index);
                }
                else if (c == ',' || char.IsWhiteSpace(c))
                {
                    _index++;
                }
                else if (c == '#')
                {
                    _index = LineEnd(script, _index);
                }
                else if (c == '<' && At(_index + 1) == '#')
                {
                    _index = BlockCommentEnd(script, _index);
                }
                else if (c is '<' or '>')
                {
                    ReadRedirection();
                }
                else if (c == '`' && At(_index + 1) is '\n' or '\r')
                {
                    _index += 1 + PowerShellSyntax.NewlineLength(script, _index + 1);
                }
                else
                {
                    ReadWord();
                }
            }

            Flush();
        }

        private void ReadRedirection()
        {
            while (_index < script.Length && script[_index] is '<' or '>')
                _index++;

            if (At(_index) == '&' && At(_index + 1) is { } stream && char.IsAsciiDigit(stream))
            {
                _index += 2;
                return;
            }

            _skipNextWord = true;
        }

        private static bool IsColonParameter(StringBuilder value) =>
            value.Length > 2 && PowerShellSyntax.IsDash(value[0]) && PowerShellSyntax.IsParameterStart(value[1])
            && value[^1] == ':';

        private void ReadWord()
        {
            var value = new StringBuilder();
            var dynamicAt = -1;
            var quoted = false;
            var redirectsAfter = false;

            while (_index < script.Length)
            {
                var c = script[_index];
                if (char.IsWhiteSpace(c) || c is ';' or '|' or '&' or '(' or ')' or '{' or '}' or ',')
                    break;

                if (c == '>' && value.ToString() is "" or "*" or [>= '1' and <= '9'])
                {
                    redirectsAfter = true;
                    break;
                }

                if (value.Length == 0 && dynamicAt < 0 && c == '@' && At(_index + 1) is { } quote && PowerShellSyntax.IsQuote(quote))
                {
                    ReadHereString(value, ref dynamicAt);
                    quoted = true;
                    break;
                }

                if (PowerShellSyntax.IsQuote(c))
                {
                    // A quoted token or the quoted argument of `-Name:` ends at its closing quote, a quote inside a bare token does not.
                    var endsAtClose = value.Length == 0 || IsColonParameter(value);
                    if (PowerShellSyntax.IsSingleQuote(c))
                        ReadSingleQuoted(value);
                    else
                        ReadDoubleQuoted(value, ref dynamicAt);

                    quoted = true;
                    if (endsAtClose)
                        break;

                    continue;
                }

                // At statement start, `$x=Start-Process ...` assigns the command that starts right after the '='.
                if (c == '=' && dynamicAt == 0)
                {
                    if (_segment.TrueForAll(typeName => typeName.StartsWith('[')))
                    {
                        Flush();
                        _index++;
                    }

                    break;
                }

                if (c == '$' || (c == '@' && value.Length == 0))
                {
                    MarkDynamic(value, ref dynamicAt);
                    _index++;
                    if (At(_index) is '(' or '{')
                        break;

                    continue;
                }

                if (c == '`')
                {
                    if (At(_index + 1) is null)
                    {
                        _index++;
                        break;
                    }

                    // Inside a token, an escaped line break is a literal character, not a continuation.
                    if (At(_index + 1) is { } escapedBreak && PowerShellSyntax.IsNewline(escapedBreak))
                    {
                        value.Append(escapedBreak);
                        _index += 2;
                        continue;
                    }

                    AppendEscape(value);
                    continue;
                }

                value.Append(c);
                _index++;
            }

            if (_skipNextWord)
            {
                _skipNextWord = false;
                return;
            }

            if (redirectsAfter)
                return;

            var word = value.ToString();
            var stopsParsing = !quoted && dynamicAt < 0 && word == "--%" && _segment.Count > 0
                && (At(_index) is not { } after || char.IsWhiteSpace(after) || after is ';' or '|' or '&' or '(' or ')' or '{' or '}' or ',');
            AddWord(word, dynamicAt);

            // After the stop-parsing token, the rest of the line up to a pipe or chain is verbatim text.
            // PowerShell does not always honor the token, so the text is read both as arguments and as commands.
            if (stopsParsing)
            {
                var verbatimStart = _index;
                while (_index < script.Length && script[_index] is not ('|' or '\n' or '\r')
                       && !(script[_index] == '&' && At(_index + 1) == '&'))
                    _index++;

                var verbatim = script[verbatimStart.._index];
                _segment.AddRange(verbatim.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
                if (depth < MaxNestingDepth)
                    new Reader(verbatim, commands, depth + 1).Run();
            }
        }

        private void AddWord(string word, int dynamicAt)
        {
            if (word.Length > 0 && PowerShellSyntax.IsDash(word[0]))
                word = "-" + word[1..];

            if (word.Length > 1 && word[0] == '-' && PowerShellSyntax.IsParameterStart(word[1]))
            {
                AddParameter(word, dynamicAt);
                return;
            }

            if (dynamicAt >= 0 || word.Length == 0)
                return;

            // After an expression that was dropped, an assignment operator introduces the command it assigns.
            if (_segment.Count == 0 && AssignmentOperators.FirstOrDefault(op => word.StartsWith(op, StringComparison.Ordinal)) is { } assignment)
            {
                word = word[assignment.Length..];
                if (word.Length == 0)
                    return;
            }

            if (_segment.Count == 0 && (word == "." || PowerShellSyntax.IsStatementKeyword(word)))
                return;

            _segment.Add(word);
        }

        private void AddParameter(string word, int dynamicAt)
        {
            var end = word.IndexOfAny([':', '.', '[']);
            if (end > 1 && word[end] != ':')
            {
                // PowerShell ends a parameter name at '.' or '[', and the rest is the next word.
                if (dynamicAt < 0 || dynamicAt >= end)
                    _segment.Add(word[..end]);

                AddWord(word[end..], dynamicAt < 0 ? -1 : Math.Max(0, dynamicAt - end));
                return;
            }

            if (end < 0)
            {
                if (dynamicAt < 0)
                    _segment.Add(word);
                return;
            }

            if (dynamicAt >= 0 && dynamicAt <= end)
                return;

            var argument = word[(end + 1)..];
            var literal = dynamicAt < 0 && argument.Length > 0;
            _segment.Add(literal ? word[..(end + 1)] : word[..end]);
            if (literal)
                _segment.Add(argument);
        }

        private void ReadNested(int open)
        {
            var close = FindClose(script, open);
            if (depth < MaxNestingDepth)
                new Reader(script[(open + 1)..close], commands, depth + 1).Run();

            _index = Math.Min(close + 1, script.Length);
        }

        private void ReadSingleQuoted(StringBuilder value)
        {
            _index++;
            while (_index < script.Length)
            {
                var c = script[_index++];
                if (!PowerShellSyntax.IsSingleQuote(c))
                {
                    value.Append(c);
                    continue;
                }

                if (At(_index) is not { } next || !PowerShellSyntax.IsSingleQuote(next))
                    return;

                value.Append(next);
                _index++;
            }
        }

        private void ReadDoubleQuoted(StringBuilder value, ref int dynamicAt)
        {
            _index++;
            while (_index < script.Length)
            {
                var c = script[_index];
                if (PowerShellSyntax.IsDoubleQuote(c))
                {
                    _index++;
                    if (At(_index) is not { } next || !PowerShellSyntax.IsDoubleQuote(next))
                        return;

                    value.Append(next);
                    _index++;
                    continue;
                }

                ReadExpandableCharacter(value, ref dynamicAt);
            }
        }

        private void ReadHereString(StringBuilder value, ref int dynamicAt)
        {
            var expandable = PowerShellSyntax.IsDoubleQuote(script[_index + 1]);
            var header = script.IndexOfAny(['\n', '\r'], _index);
            if (header < 0)
            {
                _index = script.Length;
                return;
            }

            _index = header + PowerShellSyntax.NewlineLength(script, header);
            while (_index < script.Length)
            {
                var c = script[_index];
                if (PowerShellSyntax.IsNewline(script[_index - 1]) && IsClosingQuote(c, expandable) && At(_index + 1) == '@')
                {
                    _index += 2;
                    return;
                }

                if (expandable)
                {
                    ReadExpandableCharacter(value, ref dynamicAt);
                }
                else
                {
                    value.Append(c);
                    _index++;
                }
            }
        }

        private void ReadExpandableCharacter(StringBuilder value, ref int dynamicAt)
        {
            var c = script[_index];
            if (c == '`' && At(_index + 1) is not null)
            {
                AppendEscape(value);
                return;
            }

            if (c == '$' && At(_index + 1) == '(')
            {
                MarkDynamic(value, ref dynamicAt);
                ReadNested(_index + 1);
                return;
            }

            if (c == '$')
                MarkDynamic(value, ref dynamicAt);

            value.Append(c);
            _index++;
        }

        private void AppendEscape(StringBuilder value)
        {
            var start = _index;
            if (PowerShellSyntax.TryDecodeEscape(script, ref _index, value, out _))
                return;

            if (script[start + 1] == 'u' && At(start + 2) == '{')
            {
                var close = script.IndexOf('}', start + 3);
                value.Append('\uFFFD');
                _index = close < 0 ? script.Length : close + 1;
                return;
            }

            value.Append(script[start + 1]);
            _index = start + 2;
        }

        private static void MarkDynamic(StringBuilder value, ref int dynamicAt)
        {
            if (dynamicAt < 0)
                dynamicAt = value.Length;
        }

        private void Flush()
        {
            if (_segment.Count > 0)
                commands.Add(_segment);

            _segment = [];
        }

        private char? At(int index) => index >= 0 && index < script.Length ? script[index] : null;
    }

    private static int FindClose(string script, int open)
    {
        var nesting = 0;
        var i = open;
        while (i < script.Length)
        {
            var c = script[i];
            if (c == '`')
            {
                i += 2;
            }
            else if (c == '@' && i + 1 < script.Length && PowerShellSyntax.IsQuote(script[i + 1]) && IsHereStringHeader(script, i))
            {
                i = HereStringEnd(script, i);
            }
            else if (PowerShellSyntax.IsSingleQuote(c))
            {
                i = QuotedEnd(script, i, expandable: false);
            }
            else if (PowerShellSyntax.IsDoubleQuote(c))
            {
                i = QuotedEnd(script, i, expandable: true);
            }
            else if (c == '#' && (i == 0 || char.IsWhiteSpace(script[i - 1]) || script[i - 1] is ';' or '|' or '&' or '(' or '{'))
            {
                i = LineEnd(script, i);
            }
            else if (c == '<' && i + 1 < script.Length && script[i + 1] == '#')
            {
                i = BlockCommentEnd(script, i);
            }
            else
            {
                if (c is '(' or '{')
                    nesting++;
                else if (c is ')' or '}' && --nesting == 0)
                    return i;

                i++;
            }
        }

        return script.Length;
    }

    private static int QuotedEnd(string script, int open, bool expandable)
    {
        var i = open + 1;
        while (i < script.Length)
        {
            var c = script[i];
            if (c == '`' && expandable)
            {
                i += 2;
                continue;
            }

            if (c == '$' && expandable && i + 1 < script.Length && script[i + 1] == '(')
            {
                i = FindClose(script, i + 1) + 1;
                continue;
            }

            if (IsClosingQuote(c, expandable))
            {
                if (i + 1 < script.Length && IsClosingQuote(script[i + 1], expandable))
                {
                    i += 2;
                    continue;
                }

                return i + 1;
            }

            i++;
        }

        return script.Length;
    }

    private static bool IsClosingQuote(char c, bool expandable) =>
        expandable ? PowerShellSyntax.IsDoubleQuote(c) : PowerShellSyntax.IsSingleQuote(c);

    private static bool IsHereStringHeader(string script, int at)
    {
        var i = at + 2;
        while (i < script.Length && script[i] is ' ' or '\t')
            i++;

        return i < script.Length && PowerShellSyntax.IsNewline(script[i]);
    }

    private static int HereStringEnd(string script, int at)
    {
        var expandable = PowerShellSyntax.IsDoubleQuote(script[at + 1]);
        var i = at + 2;
        while (i < script.Length)
        {
            if (PowerShellSyntax.IsNewline(script[i - 1]) && IsClosingQuote(script[i], expandable)
                && i + 1 < script.Length && script[i + 1] == '@')
                return i + 2;

            i++;
        }

        return script.Length;
    }

    private static int LineEnd(string script, int from)
    {
        var i = from;
        while (i < script.Length && !PowerShellSyntax.IsNewline(script[i]))
            i++;

        return i;
    }

    private static int BlockCommentEnd(string script, int from)
    {
        var end = script.IndexOf("#>", from + 2, StringComparison.Ordinal);
        return end < 0 ? script.Length : end + 2;
    }
}
