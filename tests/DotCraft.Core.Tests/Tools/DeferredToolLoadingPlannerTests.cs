using System.Reflection;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Skills;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;
using DeferredToolRegistry = DotCraft.Tools.DeferredToolActivationIndex;

namespace DotCraft.Tests.Tools;

public sealed class DeferredToolLoadingPlannerTests
{
    [Fact]
    public void Apply_DefaultAutoUsesSimulatedForChatCompletions()
    {
        var config = new AppConfig();
        var context = CreateContext(config, ModelProviderProtocols.OpenAIChatCompletions);
        var tools = new List<AITool> { new MetadataFunction("DeferredRuntimeTool", deferLoading: true) };

        DeferredToolLoadingPlanner.Apply(tools, context);

        Assert.Contains(tools, tool => tool.Name == "SearchTools");
        Assert.NotNull(context.DeferredToolActivationIndex);
        Assert.Equal("Simulated", context.DeferredToolActivationIndex!.Mode.ToString());
    }

    [Fact]
    public void Apply_DefersRuntimeToolsOnlyWhenMetadataRequestsIt()
    {
        var config = new AppConfig();
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Simulated;
        var context = CreateContext(config, ModelProviderProtocols.OpenAIChatCompletions);
        var deferred = new MetadataFunction("DeferredRuntimeTool", deferLoading: true);
        var immediate = new MetadataFunction("ImmediateRuntimeTool", deferLoading: false);
        var tools = new List<AITool> { deferred, immediate };

        DeferredToolLoadingPlanner.Apply(tools, context);

        Assert.DoesNotContain(tools, tool => tool.Name == "DeferredRuntimeTool");
        Assert.Contains(tools, tool => tool.Name == "ImmediateRuntimeTool");
        Assert.Contains(tools, tool => tool.Name == "SearchTools");
        Assert.NotNull(context.DeferredToolActivationIndex);
        Assert.Contains("tests__DeferredRuntimeTool", context.DeferredToolActivationIndex!.DeferredTools.Keys);
    }

    [Fact]
    public void Apply_NativeAddsNativeToolSearchMarker()
    {
        var config = new AppConfig();
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Native;
        var context = CreateContext(config, ModelProviderProtocols.OpenAIResponses);
        var tools = new List<AITool> { new MetadataFunction("DeferredRuntimeTool", deferLoading: true) };

        DeferredToolLoadingPlanner.Apply(tools, context);

        var marker = Assert.Single(tools);
        Assert.Equal("SearchTools", marker.Name);
        Assert.Equal("Native", context.DeferredToolActivationIndex!.Mode.ToString());
    }

    [Fact]
    public void Apply_AnthropicNativeAddsAnthropicToolSearchMarker()
    {
        var config = new AppConfig();
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Native;
        var context = CreateContext(config, ModelProviderProtocols.AnthropicMessages);
        var tools = new List<AITool> { new MetadataFunction("DeferredRuntimeTool", deferLoading: true) };

        DeferredToolLoadingPlanner.Apply(tools, context);

        var marker = Assert.IsType<AnthropicToolSearchTool>(Assert.Single(tools));
        Assert.Equal("SearchTools", marker.Name);
        Assert.Equal("Native", context.DeferredToolActivationIndex!.Mode.ToString());
    }

    [Fact]
    public void Apply_AnthropicExplicitSimulatedAddsSearchTools()
    {
        var config = new AppConfig();
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Simulated;
        var context = CreateContext(config, ModelProviderProtocols.AnthropicMessages);
        var tools = new List<AITool> { new MetadataFunction("DeferredRuntimeTool", deferLoading: true) };

        DeferredToolLoadingPlanner.Apply(tools, context);

        Assert.Contains(tools, tool => tool.Name == "SearchTools");
        Assert.DoesNotContain(tools, tool => tool is AnthropicToolSearchTool);
        Assert.Equal("Simulated", context.DeferredToolActivationIndex!.Mode.ToString());
    }

    [Fact]
    public void Registry_Bm25SearchUsesSchemaText()
    {
        var tool = new MetadataFunction(
            "TicketLookup",
            deferLoading: true,
            schema: JsonSerializer.SerializeToElement(new
            {
                type = "object",
                properties = new
                {
                    jiraProject = new { type = "string" }
                }
            }));
        var registry = new DeferredToolRegistry([new DeferredToolEntry(tool, "issue-tracker")]);

        var results = registry.SearchAndActivate("jira");

        Assert.Equal("TicketLookup", Assert.Single(results).Name);
    }

    [Fact]
    public void Registry_SameLocalNameInDifferentNamespaces_RemainsIndependentlyAddressable()
    {
        var alpha = new MetadataFunction("Lookup", deferLoading: true);
        var beta = new MetadataFunction("Lookup", deferLoading: true);
        var registry = new DeferredToolRegistry([
            new DeferredToolEntry(alpha, "alpha-source", "alpha"),
            new DeferredToolEntry(beta, "beta-source", "beta")
        ]);

        Assert.Equal(2, registry.DeferredTools.Count);
        Assert.Contains("alpha__Lookup", registry.DeferredTools.Keys);
        Assert.Contains("beta__Lookup", registry.DeferredTools.Keys);

        var activated = registry.SearchAndActivate("Lookup", maxResults: 2);
        Assert.Equal(["alpha__Lookup", "beta__Lookup"],
            activated.Select(static result => result.Name).Order(StringComparer.Ordinal).ToArray());
    }

    [Fact]
    public void Registry_SelectResolvesExactProviderName()
    {
        var registry = new DeferredToolRegistry([
            new DeferredToolEntry(
                new MetadataFunction("LookupRecords", deferLoading: true),
                "fixture",
                "fixture")
        ]);

        Assert.True(registry.TrySelectAndActivate("select:fixture__LookupRecords", 5, out var selection));

        Assert.Equal("fixture__LookupRecords", Assert.Single(selection).Name);
        Assert.Equal(["fixture__LookupRecords"], registry.GetActivatedToolNames());
    }

    [Theory]
    [InlineData("select:LookupRecords")]
    [InlineData("select:fixture__lookuprecords")]
    [InlineData("select:MissingTool")]
    public void Registry_SelectRejectsNonExactNameWithoutActivation(string query)
    {
        var registry = new DeferredToolRegistry([
            new DeferredToolEntry(
                new MetadataFunction("LookupRecords", deferLoading: true),
                "fixture",
                "fixture")
        ]);

        Assert.True(registry.TrySelectAndActivate(query, 5, out var selection));

        Assert.Empty(selection);
        Assert.Empty(registry.GetActivatedToolNames());
    }

    [Fact]
    public void Registry_SelectAppliesResultLimitBeforeActivation()
    {
        var registry = new DeferredToolRegistry([
            new DeferredToolEntry(new MetadataFunction("Lookup", deferLoading: true), "alpha-source", "alpha"),
            new DeferredToolEntry(new MetadataFunction("Lookup", deferLoading: true), "beta-source", "beta")
        ]);

        Assert.True(registry.TrySelectAndActivate(
            "select:alpha__Lookup,beta__Lookup",
            1,
            out var selection));

        Assert.Equal("alpha__Lookup", Assert.Single(selection).Name);
        Assert.Equal(["alpha__Lookup"], registry.GetActivatedToolNames());
    }

    [Fact]
    public void Registry_SearchSupportsExactNameNamespacePrefixAndRequiredTerms()
    {
        var trackerRead = new MetadataFunction("read", deferLoading: true);
        var trackerDeleteThread = new MetadataFunction("delete_thread", deferLoading: true);
        var trackerSearch = new MetadataFunction("search", deferLoading: true);
        var docsRead = new MetadataFunction("read", deferLoading: true);
        var registry = new DeferredToolRegistry([
            new DeferredToolEntry(trackerRead, "tracker", "mcp__tracker", "Inspect tickets and items."),
            new DeferredToolEntry(trackerDeleteThread, "tracker", "mcp__tracker", "Inspect tickets and items."),
            new DeferredToolEntry(trackerSearch, "tracker", "mcp__tracker", "Inspect tickets and items."),
            new DeferredToolEntry(docsRead, "docs", "mcp__docs", "Read markdown docs.")
        ]);

        var exact = registry.Search("MCP__TRACKER__READ", maxResults: 5);
        Assert.Equal(["mcp__tracker__read"], exact.Select(static r => r.Name));

        var prefix = registry.Search("mcp__tracker", maxResults: 5);
        Assert.Equal(["mcp__tracker__delete_thread", "mcp__tracker__read", "mcp__tracker__search"], prefix.Select(static r => r.Name));

        var required = registry.Search("+tracker +read", maxResults: 5);
        Assert.Equal(["mcp__tracker__read"], required.Select(static r => r.Name));

        var simulatedTool = new ToolSearchTool(registry);
        var simulatedOutput = simulatedTool.SearchTools("select:mcp__tracker__read");
        Assert.Contains("mcp__tracker__read", simulatedOutput, StringComparison.Ordinal);
        Assert.Contains("Inspect tickets and items.", simulatedOutput, StringComparison.Ordinal);
        Assert.Equal(["mcp__tracker__read"], registry.GetActivatedToolNames());
    }

    private static AgentRuntimeContext CreateContext(AppConfig config, string protocol)
    {
        var root = Path.Combine(Path.GetTempPath(), "dotcraft-deferred-tools-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var botPath = Path.Combine(root, ".craft");
        Directory.CreateDirectory(botPath);
        return new AgentRuntimeContext
        {
            Config = config,
            ChatClient = null!,
            EffectiveProviderProtocol = protocol,
            WorkspacePath = root,
            BotPath = botPath,
            MemoryStore = new MemoryStore(botPath),
            SkillsLoader = new SkillsLoader(botPath),
            ContextPageManager = new ContextPageManager(),
            ApprovalService = new AutoApproveApprovalService(),
            PathBlacklist = new PathBlacklist([])
        };
    }

    private sealed class MetadataFunction : AIFunction, IDeferredToolMetadata
    {
        private readonly JsonElement _schema;

        public MetadataFunction(string name, bool deferLoading, JsonElement? schema = null)
        {
            Name = name;
            DeferLoading = deferLoading;
            _schema = schema ?? JsonSerializer.SerializeToElement(new { type = "object" });
        }

        public override string Name { get; }

        public override string Description => "Runtime metadata test function.";

        public override JsonElement JsonSchema => _schema;

        public override JsonElement? ReturnJsonSchema => null;

        public override MethodInfo? UnderlyingMethod => null;

        public override JsonSerializerOptions JsonSerializerOptions => JsonSerializerOptions.Default;

        public bool DeferLoading { get; }

        public string? DeferredToolSource => "runtime";

        public string? DeferredToolNamespace => "tests";

        protected override ValueTask<object?> InvokeCoreAsync(
            AIFunctionArguments arguments,
            CancellationToken cancellationToken) =>
            ValueTask.FromResult<object?>("ok");
    }
}
