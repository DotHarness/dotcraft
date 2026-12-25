using System.Text.RegularExpressions;

namespace DotCraft.Tools.BackgroundTerminals;

internal static partial class LongLivedCommand
{
    public static bool IsMatch(string command) => Pattern().IsMatch(command);

    [GeneratedRegex(
        """
        (?<![^\s;&|"'(])(?<!\bcd\s+)
        (?:dev|develop|start|serve|server(?:\.\w+)?|http\.server|runserver|preview|(?:--)?watch|nodemon
          |vite(?!\s+build\b)|uvicorn|gunicorn|compose\s+up|tail\b[^;&|]*\s--?\w*f\w*|Get-Content\b[^;&|]*\s-Wait)
        (?=[\s:;&|"')]|$)
        """,
        RegexOptions.IgnoreCase | RegexOptions.IgnorePatternWhitespace | RegexOptions.CultureInvariant)]
    private static partial Regex Pattern();
}
