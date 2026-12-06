namespace DotCraft.Contributions;

/// <summary>A host service registration that puts <see cref="Section"/> in the slot of the built-in system prompt section named <see cref="Target"/>.</summary>
public sealed record SystemPromptSectionReplacement(string Target, ISystemPromptSection Section);
