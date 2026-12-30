using DotCraft.Configuration;

namespace DotCraft.CodeMode;

public static class CodeModeDescription
{
    public static string Build(CodeModeSurface surface, CodeModeLimits limits, AppConfig.CodeModeSetting mode)
    {
        var lines = new List<string>
        {
            "Run a JavaScript program that calls this conversation's tools as async functions. Use it to batch independent tool calls, chain calls that depend on earlier results, and reduce large results to what you need before they reach you.",
            "",
            "Runtime: send raw JavaScript source, not JSON, a quoted string, or a Markdown code fence. The program is the body of an async function, so top-level `await` and `return` work. There is no Node.js, network, timers, modules, or `console`; files are reached only through tools such as `ReadFile`.",
            "",
            "Calling tools: `await tools.<name>(args)` resolves to the result type in the tool's declaration and rejects with an `Error` on failure. Calls run concurrently under `Promise.all`; calls still pending when the program ends are cancelled.",
            "",
            "Globals:",
            "- `text(value)` appends text to the output; non-strings are JSON-stringified.",
            "- `image(value)` appends an image from a base64 `data:` URL or an image content block. A tool result that holds images is a `CallToolResult`; pass its image block so you can see it. To view an image file, read it with `ReadFile`: `image((await tools.ReadFile({ path })).content.find(block => block.type === \"image\"))`.",
            "- `exit()` ends the program successfully.",
            "- `store(key, value)` and `load(key)` keep JSON values across `CodeMode` calls in this conversation; storing `undefined` deletes a key.",
            "- `ALL_TOOLS` lists `{ name, description }` for every callable tool; each description ends with the tool's declaration.",
            "Only `text` and `image` produce output; the program's return value is ignored.",
            "",
            $"An optional first line `// @exec: {{\"yield_time_ms\": 10000, \"max_output_tokens\": 10000}}` sets this call's limits; `yield_time_ms` defaults to {(long)limits.DefaultYieldTime.TotalMilliseconds} and `max_output_tokens` to {limits.DefaultMaxOutputTokens}.",
            "A program still running after `yield_time_ms` keeps running, and the call returns `Script running with cell ID <id>` with the output so far; pass the id to `CodeModeWait` for more output or the final result.",
            "",
            mode == AppConfig.CodeModeSetting.Only
                ? "The functions declared below are available inside `CodeMode` through `tools`, not as direct tool calls."
                : "Each tool in your tool list that a program can call ends its description with its call form and result type."
        };
        if (surface.HasUnlistedTools)
        {
            lines.Add(surface.HasNestedSearchTool
                ? "More callable tools are not listed. Find them with `await tools.SearchTools({ query, max_results })` or by filtering `ALL_TOOLS` by name or description."
                : "More callable tools are not listed. Find them by filtering `ALL_TOOLS` by name or description.");
        }
        if (surface.Tools.Any(static tool => CodeModeDeclarations.UsesContentTypes(tool.Registration.Definition)))
            lines.AddRange(["", "MCP tools, and tools returning images, resolve to `CallToolResult`:", CodeModeDeclarations.McpPreamble]);
        if (mode == AppConfig.CodeModeSetting.Only)
            AppendDeclarations(lines, surface);
        else if (surface.HasNestedSearchTool)
            lines.AddRange(["", CodeModeSurface.NestedSearchToolDeclaration.ReplaceLineEndings("\n")]);
        return string.Join('\n', lines);
    }

    public const string Wait = """
        Wait on a `CodeMode` cell that is still running, and return its new output or its final result.
        - Use it only after `CodeMode` returns `Script running with cell ID <id>`.
        - `yield_time_ms` sets how long to wait before yielding again; it defaults to 10000 ms.
        - `max_tokens` limits this call's output; it defaults to 10000 tokens.
        - `terminate: true` stops the cell; false or omitted waits for output.
        - A wait returns only the output since the last yield. Once the cell has ended, it returns the final result and closes the cell.
        - A cell still running when this turn ends is stopped.
        """;

    private static void AppendDeclarations(List<string> lines, CodeModeSurface surface)
    {
        var wroteRootSection = false;
        foreach (var group in surface.Tools
                     .Where(static tool => tool.Listed)
                     .GroupBy(static tool => tool.Registration.Definition.Name.Namespace))
        {
            lines.Add("");
            if (group.Key is { } ns)
            {
                lines.Add(surface.NamespaceDescriptions.TryGetValue(ns, out var description)
                    ? $"Namespace `{ns}`: {description}"
                    : $"Namespace `{ns}`:");
            }
            else
            {
                lines.Add("Tools:");
                wroteRootSection = true;
            }
            foreach (var tool in group)
                lines.AddRange(["", tool.Declaration]);
            if (group.Key is null && surface.HasNestedSearchTool)
                lines.AddRange(["", CodeModeSurface.NestedSearchToolDeclaration.ReplaceLineEndings("\n")]);
        }

        if (!wroteRootSection && surface.HasNestedSearchTool)
            lines.AddRange(["", "Tools:", "", CodeModeSurface.NestedSearchToolDeclaration.ReplaceLineEndings("\n")]);
    }
}
