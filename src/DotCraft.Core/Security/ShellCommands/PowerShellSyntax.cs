using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace DotCraft.Security.ShellCommands;

internal static partial class PowerShellSyntax
{
    private static readonly HashSet<string> StatementKeywords = new(StringComparer.OrdinalIgnoreCase)
    {
        "begin", "break", "catch", "class", "clean", "configuration", "continue", "data", "define", "do",
        "dynamicparam", "else", "elseif", "end", "enum", "exit", "filter", "finally", "for", "foreach",
        "from", "function", "if", "parallel", "param", "process", "return", "sequence", "switch", "throw",
        "trap", "try", "until", "using", "var", "while", "workflow"
    };

    public static bool IsStatementKeyword(string word) => StatementKeywords.Contains(word);

    public static bool IsSingleQuote(char c) => c is '\'' or '\u2018' or '\u2019' or '\u201A' or '\u201B';

    public static bool IsDoubleQuote(char c) => c is '"' or '\u201C' or '\u201D' or '\u201E';

    public static bool IsQuote(char c) => IsSingleQuote(c) || IsDoubleQuote(c);

    public static bool IsDash(char c) => c is '-' or '\u2013' or '\u2014' or '\u2015';

    public static bool IsNewline(char c) => c is '\n' or '\r';

    public static bool IsParameterStart(char c) => char.IsLetter(c) || c is '_' or '?';

    /// <summary>Over-matches the tokens PowerShell may read as numbers, whose runtime spelling can differ from the source.</summary>
    public static bool IsNumberLike(string token) => NumberLike().IsMatch(token);

    public static bool IsCanonicalInteger(string token) => CanonicalInteger().IsMatch(token);

    public static int NewlineLength(string script, int index) =>
        script[index] == '\r' && index + 1 < script.Length && script[index + 1] == '\n' ? 2 : 1;

    /// <summary>Rejects escapes of a letter, digit, or line break that PowerShell does not define, rather than guessing them.</summary>
    public static bool TryDecodeEscape(string script, ref int index, StringBuilder value, out string error)
    {
        error = string.Empty;
        if (index + 1 >= script.Length)
        {
            error = "ends with a dangling escape character";
            return false;
        }

        var next = script[index + 1];
        char? simple = next switch
        {
            '0' => '\0',
            'a' => '\a',
            'b' => '\b',
            'e' => '\u001b',
            'f' => '\f',
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'v' => '\v',
            _ => null
        };

        if (simple is { } decoded)
        {
            value.Append(decoded);
            index += 2;
            return true;
        }

        if (next == 'u')
            return TryDecodeUnicodeEscape(script, ref index, value, out error);

        if (char.IsAsciiLetterOrDigit(next) || char.IsSurrogate(next) || (char.IsWhiteSpace(next) && next != ' '))
        {
            error = $"uses the escape '`{Printable(next)}', whose meaning is not modeled";
            return false;
        }

        value.Append(next);
        index += 2;
        return true;
    }

    private static bool TryDecodeUnicodeEscape(string script, ref int index, StringBuilder value, out string error)
    {
        error = "uses a malformed `u{...} escape";
        var open = index + 2;
        if (open >= script.Length || script[open] != '{')
            return false;

        var close = script.IndexOf('}', open + 1);
        if (close < 0 || close - open - 1 is < 1 or > 6)
            return false;

        var digits = script.AsSpan(open + 1, close - open - 1);
        foreach (var digit in digits)
        {
            if (!char.IsAsciiHexDigit(digit))
                return false;
        }

        var codePoint = int.Parse(digits, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);
        if (codePoint > 0x10FFFF || codePoint is >= 0xD800 and <= 0xDFFF)
            return false;

        value.Append(char.ConvertFromUtf32(codePoint));
        index = close + 1;
        error = string.Empty;
        return true;
    }

    public static string Printable(char c) =>
        char.IsControl(c) || (char.IsWhiteSpace(c) && c != ' ')
            ? $"U+{(int)c:X4}"
            : c.ToString();

    [GeneratedRegex(
        @"^[+-]?(0x[0-9a-f]*|0b[01]*|([0-9]+\.?[0-9]*|\.[0-9]+)(e[+-]?[0-9]+)?)(y|uy|s|us|l|ul|u|n|d|kb|mb|gb|tb|pb){0,2}$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex NumberLike();

    [GeneratedRegex("^(0|[1-9][0-9]{0,17})$", RegexOptions.CultureInvariant)]
    private static partial Regex CanonicalInteger();
}
