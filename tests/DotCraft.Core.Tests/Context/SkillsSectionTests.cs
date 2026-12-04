using DotCraft.Context.WorldState;
using DotCraft.Sessions;
using DotCraft.Skills;
using Xunit;

namespace DotCraft.Tests.Context;

public sealed class SkillsSectionTests
{
    private static readonly SkillCatalogEntry Review = new("code-review", "Review code changes", "/skills/code-review/SKILL.md", false);
    private static readonly SkillCatalogEntry Release = new("release-notes", "Write release notes", "/skills/release-notes/SKILL.md", false);

    private readonly WorldState _world = WorldStateComposer.Build();
    private List<SkillCatalogEntry> _skills = [Review];

    [Fact]
    public void AChangedCatalogIsRestatedWholeAsSingleLineMarkdownWithoutLocation()
    {
        var first = _world.RenderFull(Context());
        _skills = [Review, Release];

        var text = SkillsText(_world.Render(Context(), first.Snapshot, sectionIdsInHistory: null))!;

        Assert.Contains("- code-review: Review code changes", text, StringComparison.Ordinal);
        Assert.Contains("- release-notes: Write release notes", text, StringComparison.Ordinal);
        Assert.DoesNotContain("/skills/code-review/SKILL.md", text, StringComparison.Ordinal);
    }

    [Fact]
    public void IncludesLocationFallbackWhenSkillViewIsUnavailable()
    {
        var text = SkillsText(_world.RenderFull(Context(skillViewAvailable: false)))!;

        Assert.Contains("- code-review (/skills/code-review/SKILL.md): Review code changes", text, StringComparison.Ordinal);
    }

    [Fact]
    public void CapsIndividualDescriptionAt250Characters()
    {
        var longDesc = new string('a', 400);
        _skills = [new SkillCatalogEntry("long-skill", longDesc, "/skills/long-skill/SKILL.md", false)];

        var text = SkillsText(_world.RenderFull(Context()))!;
        var line = text.Split('\n').Single(l => l.StartsWith("- long-skill: ", StringComparison.Ordinal));
        var renderedDesc = line["- long-skill: ".Length..];

        Assert.Equal(SkillsSection.MaxEntryDescriptionChars, renderedDesc.Length);
        Assert.EndsWith("...", renderedDesc, StringComparison.Ordinal);
    }

    [Fact]
    public void TruncatesDescriptionsEvenlyAndFallsBackToNamesOnlyUnderTightBudget()
    {
        _skills = Enumerable.Range(1, 20)
            .Select(i => new SkillCatalogEntry(
                $"skill-{i:D2}",
                $"Detailed description number {i:D2} " + new string('x', 120),
                $"/skills/skill-{i:D2}/SKILL.md",
                false))
            .ToList();

        var truncatedText = SkillsText(_world.RenderFull(Context(contextWindowTokens: 25_000)))!;
        Assert.Contains("- skill-01: ", truncatedText, StringComparison.Ordinal);
        Assert.Contains("...", truncatedText, StringComparison.Ordinal);

        var namesOnlyText = SkillsText(_world.RenderFull(Context(contextWindowTokens: 8_000)))!;
        Assert.Contains("- skill-01", namesOnlyText, StringComparison.Ordinal);
        Assert.DoesNotContain("- skill-01: ", namesOnlyText, StringComparison.Ordinal);
    }

    [Fact]
    public void RemovingEverySkillRetractsTheListOnce()
    {
        var first = _world.RenderFull(Context());
        _skills = [];

        var second = _world.Render(Context(), first.Snapshot, sectionIdsInHistory: null);

        Assert.NotNull(SkillsText(second));
        Assert.Null(SkillsText(_world.Render(Context(), second.Snapshot, sectionIdsInHistory: null)));
    }

    private WorldStateContext Context(bool skillViewAvailable = true, int? contextWindowTokens = null) => new()
    {
        Thread = new SessionThread { Id = "thread_test" },
        Skills = () => _skills,
        SkillViewAvailable = skillViewAvailable,
        ContextWindowTokens = contextWindowTokens
    };

    private static string? SkillsText(WorldStateRender render) =>
        render.Fragments.SingleOrDefault(fragment => fragment.SectionId == SkillsSection.SectionId)?.Text;
}
