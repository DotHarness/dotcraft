using System.Reflection;
using System.Text;
using System.Text.Json;
using DotCraft.Security.ShellCommands;
using Xunit;

namespace DotCraft.Tests.Security.ShellCommands;

/// <summary>Plain lowering may refuse what the parser accepts, but must never accept a script the parser reads differently.</summary>
public sealed class PowerShellLoweringOracleTests
{
    private const int GeneratedScriptCount = 30_000;

    private const string NewLine = "\n";

    private static readonly string[] Words =
    [
        "echo", "Remove-Item", "Get-Content", "git", "rm", "del", "Start-Process", "start", "explorer",
        "-Force", "\u2013Force", "\u2014Force", "-Fo`rce", "-Force:$true", "-Force:$false", "-Recurse",
        "-Path:", "-Path:x", "-Path:'a b'", "-Path:\"a b\"", "-Path:a:b", "-x:1", "-x:-y", "-?", "-", "--",
        "---x", "-.x", "--flag=v", "--flag:v", "-foo=bar", "-foo-bar:x", "-1", "-0", "-1x", "01", "1", "100",
        "0x10", "1kb", "1d", "1.", ".5", "+5", "1.0.0", "7z", "2023-01-01", "99999999999999999999",
        "'a b'", "''", "'a''b'", "'a'b", "a'b'", "\"x\"", "\"a`\"b\"", "\"a\"\"b\"", "\"$x\"", "\"`$x\"",
        "\"$(Remove-Item a -Force)\"", "a`e", "a` b", "`u{68}i", "`u{D800}", "`-Force", "`#x", "`n", "``",
        "a`", "$x", "@x", "@(a)", "$(Remove-Item a -Force)", "(a)", "{a}", "{ Remove-Item a -Force }",
        "a,b", "a#b", "#c", "<#c#>", "<# c", "@'\nx\n'@", "@'\n'@", "@\"\nx`ty\n\"@", "@\"\n$x\n\"@",
        "@'\r\nx\r\ny\r\n'@", "@\u2018\nx\n\u2019@", "--%", "'--%'", "[a]", "a[1]", "https://e.com",
        "C:\\x", "src\\*.cs", "*.cs", "a<b", "a>b", "2>&1", "> o", "&", ".", "./x", "if", "param",
        "begin", "using", "trap", "return", "#requires", "\u2018a\u2019", "\u201Ca\u201D", "a\u201Cb",
        "a@b", "a\u00A0b", "a\u200Bb", "x:y", ":x", "%", "a=b", "=", "+=", "a\u2013b", "\u2013", "\u20135",
        "\u2013-x", "--glob='*.cs'", "a\"b\"c", "a'b''c'", "-x\"a b\"", "-Path:x\"y\"", "a\"$x\"", "--%\"x\"",
        "\u2013x\"y\"", "1\"2\"", "a:\"b\"", "a\"b\"`e", "[a\"b\"]",
        "$x=Remove-Item", "$x=Start-Process", "=Start-Process", "$x+=del", "@'\n\"@\n'@", "@\"\n'@\n\"@"
    ];

    private static readonly string[] Separators =
        [" ", " ", " ", "", "\t", " `\n ", " `\r\n ", "\n", "\r\n", "\r", "; ", ";", " | ", "|", " && ", " || ", " & "];

    private const string Alphabet =
        "aZx-\u2013\u2014'\"\u2018\u2019\u201C\u201D`$@#<>|&;(){}[],.:=+*?/\\ 01en\n\r\t\u00A0\u200B%~!^";

    private static readonly DangerousCommandDetector Danger = new(new PosixScriptLowerer());

    [Fact]
    public void FixtureScriptsAgreeWithTheLanguageParser()
    {
        AssertAgreement(LoadFixtureScripts());
    }

    [Fact]
    public void GeneratedWordScriptsAgreeWithTheLanguageParser()
    {
        var random = new Random(4_812);
        var scripts = new List<string>(GeneratedScriptCount);
        for (var i = 0; i < GeneratedScriptCount; i++)
        {
            var script = new StringBuilder();
            var count = random.Next(1, 7);
            for (var w = 0; w < count; w++)
            {
                if (w > 0)
                    script.Append(Separators[random.Next(Separators.Length)]);

                script.Append(Words[random.Next(Words.Length)]);
            }

            scripts.Add(script.ToString());
        }

        AssertAgreement(scripts);
    }

    [Fact]
    public void GeneratedCharacterScriptsAgreeWithTheLanguageParser()
    {
        var random = new Random(9_127);
        var prefixes = new[] { "", "echo ", "Remove-Item a -Force ", "echo a" };
        var scripts = new List<string>(GeneratedScriptCount);
        for (var i = 0; i < GeneratedScriptCount; i++)
        {
            var script = new StringBuilder(prefixes[random.Next(prefixes.Length)]);
            var length = random.Next(1, 14);
            for (var c = 0; c < length; c++)
                script.Append(Alphabet[random.Next(Alphabet.Length)]);

            scripts.Add(script.ToString());
        }

        AssertAgreement(scripts);
    }

    [Fact]
    public void CommonAgentCommandsLowerPlainlyAsTheParserReadsThem()
    {
        string[] scripts =
        [
            "git status --short",
            "git log --oneline -20 --format='%h %s'",
            "git diff --stat HEAD~1",
            "git commit -m \"fix: tighten parsing\"",
            "git commit -m @'" + NewLine + "fix: tighten parsing" + NewLine + "'@",
            @"git -C ..\other status",
            "Get-ChildItem -Path src -Recurse -Filter *.cs | Select-Object -First 20",
            "Get-Content README.md -TotalCount 40",
            @"Get-Content -Path:'docs\guide.md' -Raw",
            @"Select-String -Path src\*.cs -Pattern 'TODO' -SimpleMatch",
            "Remove-Item build -Recurse -Force",
            @"Test-Path .\artifacts",
            "dotnet build dotcraft.sln -c Release",
            @"dotnet test tests\DotCraft.Core.Tests\DotCraft.Core.Tests.csproj --filter ""FullyQualifiedName~Shell""",
            "dotnet test --filter=\"FullyQualifiedName~Shell\"",
            "rg -n \"TODO\" src `" + NewLine + "  --glob *.cs",
            "rg --glob='*.cs' -l Exec src",
            "npm run build && npm test",
            "npm install --save-dev typescript@5",
            "npx tsc --noEmit -p desktop",
            "python -m pytest tests -k \"shell and not slow\"",
            "cargo test --workspace -- --nocapture",
            "Write-Output \"done`n\"",
            "Start-Process https://example.com",
            "where.exe pwsh",
            "./build.ps1 -Configuration Release",
            @".\scripts\setup.cmd --quiet"
        ];

        var lowerer = new PowerShellScriptLowerer();
        foreach (var script in scripts)
        {
            var oracle = PowerShellAstOracle.Lower(script);
            Assert.True(oracle.Plain is not null, $"the parser does not read {script} as plain commands");

            var lowered = lowerer.Lower(script);
            Assert.True(lowered.IsPlain, $"{script}: {lowered.PlainRejectReason}");
            Assert.True(SameCommands(lowered.PlainCommands!, oracle.Plain), script);
        }
    }

    private static void AssertAgreement(IEnumerable<string> scripts)
    {
        var lowerer = new PowerShellScriptLowerer();
        var failures = new List<string>();
        foreach (var script in scripts)
        {
            var actual = lowerer.Lower(script);
            var oracle = PowerShellAstOracle.Lower(script);

            if (actual.IsPlain && !SameCommands(actual.PlainCommands!, oracle.Plain))
            {
                failures.Add($"plain mismatch for {JsonSerializer.Serialize(script)}: "
                    + $"lowered {JsonSerializer.Serialize(actual.PlainCommands)}, parser {JsonSerializer.Serialize(oracle.Plain)}");
            }

            // What the parser's error recovery salvages from a broken script is not a contract.
            if (!oracle.ParsedCleanly)
                continue;

            var parserDanger = Danger.MatchAny(
                LoweredScript.Opaque(ShellFamily.PowerShell, "oracle", oracle.Literals),
                CommandPlatform.Windows);
            if (parserDanger is not null && Danger.MatchAny(actual, CommandPlatform.Windows) is null)
            {
                failures.Add($"missed danger in {JsonSerializer.Serialize(script)}: parser found '{parserDanger.Evidence}', "
                    + $"literals {JsonSerializer.Serialize(actual.LiteralCommands)}");
            }

            if (failures.Count >= 20)
                break;
        }

        Assert.True(failures.Count == 0, string.Join(Environment.NewLine, failures));
    }

    private static bool SameCommands(IReadOnlyList<IReadOnlyList<string>> actual, IReadOnlyList<IReadOnlyList<string>>? expected) =>
        expected is not null
        && actual.Count == expected.Count
        && actual.Zip(expected).All(pair => pair.First.SequenceEqual(pair.Second));

    private static IEnumerable<string> LoadFixtureScripts()
    {
        using var stream = Assembly.GetExecutingAssembly()
            .GetManifestResourceStream("DotCraft.Tests.PowerShellLowering.json")
            ?? throw new InvalidOperationException("Embedded PowerShell lowering fixture was not found.");

        using var document = JsonDocument.Parse(stream);
        return document.RootElement.EnumerateArray()
            .Select(element => element.GetProperty("script").GetString()!)
            .ToArray();
    }
}
