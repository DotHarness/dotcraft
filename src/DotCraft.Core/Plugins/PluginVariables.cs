using System.Reflection;
using System.Text;
using System.Text.Json;

namespace DotCraft.Plugins;

internal static class PluginVariables
{
    public const string ClaudeRootVariable = "CLAUDE_PLUGIN_ROOT";
    private const string UserConfigPrefix = "${user_config.";

    public const string ClaudeDataVariable = "CLAUDE_PLUGIN_DATA";

    public static string Expand(
        string value,
        string? pluginRoot,
        string? pluginDataPath,
        bool claudeVariables = false,
        IReadOnlyDictionary<string, string>? userConfig = null,
        HashSet<string>? missingUserConfigKeys = null)
    {
        const string rootToken = "${PLUGIN_ROOT}";
        const string dataToken = "${PLUGIN_DATA}";
        const string binToken = "${DOTCRAFT_BIN}";
        const string claudeRootToken = "${" + ClaudeRootVariable + "}";
        const string claudeDataToken = "${" + ClaudeDataVariable + "}";
        var dotcraftBin = ResolveDotCraftBinary();
        var remaining = value.AsSpan();
        var output = new StringBuilder(value.Length);
        while (!remaining.IsEmpty)
        {
            var bestIndex = -1;
            var bestLength = 0;
            string? bestValue = null;
            string? missingKey = null;

            Consider(remaining, rootToken, pluginRoot, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);
            Consider(remaining, dataToken, pluginDataPath, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);
            Consider(remaining, binToken, dotcraftBin, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);
            if (claudeVariables)
            {
                Consider(remaining, claudeRootToken, pluginRoot, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);
                Consider(remaining, claudeDataToken, pluginDataPath, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);
            }
            if (userConfig is not null)
                ConsiderUserConfig(remaining, userConfig, ref bestIndex, ref bestLength, ref bestValue, ref missingKey);

            if (bestIndex < 0 || bestLength <= 0)
            {
                output.Append(remaining);
                break;
            }

            output.Append(remaining[..bestIndex]);
            if (missingKey is not null)
            {
                missingUserConfigKeys?.Add(missingKey);
                output.Append(remaining.Slice(bestIndex, bestLength));
            }
            else
            {
                output.Append(bestValue);
            }
            remaining = remaining[(bestIndex + bestLength)..];
        }

        return output.ToString();
    }

    private static void Consider(
        ReadOnlySpan<char> remaining,
        string token,
        string? replacement,
        ref int bestIndex,
        ref int bestLength,
        ref string? bestValue,
        ref string? missingKey)
    {
        if (replacement is null)
            return;
        var index = remaining.IndexOf(token, StringComparison.Ordinal);
        if (index >= 0 && (bestIndex < 0 || index < bestIndex))
        {
            bestIndex = index;
            bestLength = token.Length;
            bestValue = replacement;
            missingKey = null;
        }
    }

    private static void ConsiderUserConfig(
        ReadOnlySpan<char> remaining,
        IReadOnlyDictionary<string, string> userConfig,
        ref int bestIndex,
        ref int bestLength,
        ref string? bestValue,
        ref string? missingKey)
    {
        if (!TryFindUserConfigToken(remaining, out var index, out var length, out var keySpan))
            return;
        if (bestIndex >= 0 && index >= bestIndex)
            return;

        var key = keySpan.ToString();
        bestIndex = index;
        bestLength = length;
        if (userConfig.TryGetValue(key, out var replacement) && !string.IsNullOrWhiteSpace(replacement))
        {
            bestValue = replacement;
            missingKey = null;
        }
        else
        {
            bestValue = null;
            missingKey = key;
        }
    }

    private static bool TryFindUserConfigToken(
        ReadOnlySpan<char> span,
        out int tokenStart,
        out int tokenLength,
        out ReadOnlySpan<char> key)
    {
        var offset = 0;
        while (offset < span.Length)
        {
            var start = span[offset..].IndexOf(UserConfigPrefix, StringComparison.Ordinal);
            if (start < 0)
                break;

            var candidateStart = offset + start;
            var keyStart = candidateStart + UserConfigPrefix.Length;
            var endOffset = span[keyStart..].IndexOf('}');
            if (endOffset < 0)
                break;

            if (endOffset > 0)
            {
                tokenStart = candidateStart;
                tokenLength = UserConfigPrefix.Length + endOffset + 1;
                key = span.Slice(keyStart, endOffset);
                return true;
            }

            offset = keyStart + 1;
        }

        tokenStart = -1;
        tokenLength = 0;
        key = default;
        return false;
    }

    internal static string? ResolveDotCraftBinary()
    {
        var processPath = Environment.ProcessPath;
        if (!string.IsNullOrWhiteSpace(processPath)
            && Path.GetFileNameWithoutExtension(processPath).Equals("dotcraft", StringComparison.OrdinalIgnoreCase))
        {
            return processPath;
        }

        var entryPath = Assembly.GetEntryAssembly()?.Location;
        if (!string.IsNullOrWhiteSpace(entryPath) && File.Exists(entryPath))
            return entryPath;

        return !string.IsNullOrWhiteSpace(processPath) ? processPath : null;
    }

    public static void CollectUserConfigKeys(string? value, HashSet<string> keys)
    {
        if (string.IsNullOrEmpty(value))
            return;

        var remaining = value.AsSpan();
        while (TryFindUserConfigToken(remaining, out var tokenStart, out var tokenLength, out var key))
        {
            keys.Add(key.ToString());
            remaining = remaining[(tokenStart + tokenLength)..];
        }
    }

    public static string ExpandUserConfig(
        string value,
        IReadOnlyDictionary<string, string> userConfig,
        HashSet<string> missingKeys)
    {
        if (string.IsNullOrEmpty(value))
            return value;

        var remaining = value.AsSpan();
        if (!TryFindUserConfigToken(remaining, out var tokenStart, out var tokenLength, out var keySpan))
            return value;

        var output = new StringBuilder(value.Length);
        while (true)
        {
            output.Append(remaining[..tokenStart]);
            var key = keySpan.ToString();
            if (userConfig.TryGetValue(key, out var replacement) && !string.IsNullOrWhiteSpace(replacement))
            {
                output.Append(replacement);
            }
            else
            {
                missingKeys.Add(key);
                output.Append(remaining.Slice(tokenStart, tokenLength));
            }

            remaining = remaining[(tokenStart + tokenLength)..];
            if (!TryFindUserConfigToken(remaining, out tokenStart, out tokenLength, out keySpan))
            {
                output.Append(remaining);
                break;
            }
        }

        return output.ToString();
    }

    public static bool IsScalarSettingType(string type) =>
        type is "text" or "textarea" or "number" or "bool" or "select";

    public static IReadOnlyDictionary<string, string> ReadUserConfigValues(
        JsonElement value,
        PluginSettingsSchema schema)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (value.ValueKind != JsonValueKind.Object)
            return result;

        var scalarKeys = schema.Fields
            .Where(field => IsScalarSettingType(field.Type))
            .Select(field => field.Key)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        foreach (var property in value.EnumerateObject())
        {
            if (!scalarKeys.Contains(property.Name))
                continue;

            string? text = property.Value.ValueKind switch
            {
                JsonValueKind.String => property.Value.GetString(),
                JsonValueKind.Number => property.Value.GetRawText(),
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                _ => null
            };
            if (!string.IsNullOrWhiteSpace(text))
                result[property.Name] = text;
        }

        return result;
    }
}
