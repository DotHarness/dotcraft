using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Skills;
using Microsoft.Extensions.AI;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Sessions;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using ThreadSource = DotCraft.Sessions.ThreadSource;
using Xunit;
using DotCraft.Tools;
using DotCraft.Tracing;

namespace DotCraft.Tests.Protocol;

public sealed class ThreadCapabilityPolicyEvaluatorTests : IDisposable
{
    private readonly string _tempRoot = Path.Combine(
        Path.GetTempPath(),
        "dotcraft-thread-policy-tests",
        Guid.NewGuid().ToString("N"));

    [Fact]
    public void AllowsTool_ComposesLegacyAndStructuredPolicy()
    {
        var config = new ThreadConfiguration
        {
            ToolAllowList = ["ReadFile", "WriteFile"],
            ToolDenyList = ["WriteFile"],
            ToolPolicy = new ThreadToolPolicy
            {
                Allow = ["ReadFile", "Exec"],
                Deny = ["Exec"]
            }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        Assert.True(policy.AllowsTool(Tool("ReadFile")));
        Assert.False(policy.AllowsTool(Tool("WriteFile")));
        Assert.False(policy.AllowsTool(Tool("Exec")));
        Assert.False(policy.AllowsTool(Tool("WebSearch")));
    }

    [Fact]
    public void AllowsTool_AppliesMcpWildcardPolicyToMcpNamedTools()
    {
        var config = new ThreadConfiguration
        {
            McpPolicy = new ThreadMcpPolicy
            {
                Tools = new ThreadNamePolicy
                {
                    Deny = ["mcp__github__*write*"]
                }
            }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        Assert.False(policy.AllowsTool(Tool("mcp__github__write_issue")));
        Assert.True(policy.AllowsTool(Tool("mcp__github__get_issue")));
    }

    [Fact]
    public void EvaluateCall_DeniesStaleToolNamesBeforeResolution()
    {
        var config = new ThreadConfiguration
        {
            ToolPolicy = new ThreadToolPolicy
            {
                Deny = ["WriteFile"]
            }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        var decision = policy.EvaluateCall(new FunctionCallContent(
            "call-1",
            "WriteFile",
            new Dictionary<string, object?> { ["path"] = "a.txt" }));

        Assert.Equal(ModeToolPolicyDecisionKind.DenyRecoverable, decision.Kind);
        Assert.Contains("PROFILE_TOOL_POLICY_DENIED", decision.Message, StringComparison.Ordinal);
        Assert.Contains("Tool: WriteFile", decision.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void EvaluateCall_EnforcesSkillsPolicyBySkillName()
    {
        var config = new ThreadConfiguration
        {
            SkillsPolicy = new ThreadSkillsPolicy
            {
                Allow = ["code-review"],
                Deny = ["secret"]
            }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        var allowed = policy.EvaluateCall(new FunctionCallContent(
            "call-1",
            "SkillView",
            new Dictionary<string, object?> { ["name"] = "code-review" }));
        var deniedByName = policy.EvaluateCall(new FunctionCallContent(
            "call-2",
            "SkillView",
            new Dictionary<string, object?> { ["name"] = "secret" }));

        Assert.Equal(ModeToolPolicyDecisionKind.Allow, allowed.Kind);
        Assert.Equal(ModeToolPolicyDecisionKind.DenyRecoverable, deniedByName.Kind);
    }

    [Fact]
    public void RuntimeManagedTools_BypassProfilePolicyOnlyWhenRegisteredByTheRuntime()
    {
        var config = new ThreadConfiguration
        {
            ToolPolicy = new ThreadToolPolicy
            {
                Allow = ["ReadFile"],
                Deny = ["AssignTask"]
            }
        };
        var runtimeManaged = Registration(
            new ToolName("runtime", "Execute"),
            ToolSourceKind.PluginNative,
            "sample-runtime",
            ToolPolicyScope.RuntimeManaged);
        var profileManaged = Registration(
            new ToolName("runtime", "Execute"),
            ToolSourceKind.PluginNative,
            "sample-runtime");
        var runtimeSnapshot = new EffectiveToolSnapshotBuilder().Build([runtimeManaged], revision: 1);
        var profileSnapshot = new EffectiveToolSnapshotBuilder().Build([profileManaged], revision: 1);
        var runtimeProviderName = runtimeSnapshot.ProviderFlatNames[runtimeManaged.Definition.Name];
        var profileProviderName = profileSnapshot.ProviderFlatNames[profileManaged.Definition.Name];
        var runtimePolicy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());
        runtimePolicy.SetRuntimeManagedTools(runtimeSnapshot);
        var ordinaryPolicy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        var runtimeDecision = runtimePolicy.EvaluateCall(new FunctionCallContent(
            "call-1",
            runtimeProviderName,
            new Dictionary<string, object?>()));
        var unqualifiedDecision = runtimePolicy.EvaluateCall(new FunctionCallContent(
            "call-2",
            "AssignTask",
            new Dictionary<string, object?>()));
        var ordinaryDecision = ordinaryPolicy.EvaluateCall(new FunctionCallContent(
            "call-3",
            profileProviderName,
            new Dictionary<string, object?>()));

        Assert.Equal("runtime__Execute", runtimeProviderName);
        Assert.Equal(ModeToolPolicyDecisionKind.Allow, runtimeDecision.Kind);
        Assert.Equal(ModeToolPolicyDecisionKind.DenyRecoverable, unqualifiedDecision.Kind);
        Assert.Equal(ModeToolPolicyDecisionKind.DenyRecoverable, ordinaryDecision.Kind);
        Assert.True(runtimePolicy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(
            runtimeSnapshot,
            runtimeManaged.Definition)));
        Assert.False(ordinaryPolicy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(
            profileSnapshot,
            profileManaged.Definition)));
        Assert.True(runtimePolicy.EvaluateRegistration(runtimeManaged, [], AgentMode.Agent).Allowed);
        Assert.False(ordinaryPolicy.EvaluateRegistration(profileManaged, [], AgentMode.Agent).Allowed);
    }

    [Theory]
    [InlineData(ImageGenerationToolSource.ToolNamespace, ImageGenerationToolSource.ToolName, "image-generation")]
    [InlineData(WebSearchToolSource.ToolNamespace, WebSearchToolSource.ToolName, "web-search")]
    public void ConditionalNativeTools_AreGovernedByTheirBuiltInCatalogName(string toolNamespace, string toolName, string sourceId)
    {
        var name = new ToolName(toolNamespace, toolName);
        var registration = Registration(name, ToolSourceKind.CoreNative, sourceId);
        var catalogName = Assert.Single(
            BuiltInToolCatalog.Enumerate(),
            tool => tool.Name == ProviderToolProjector.Project([name])[name]).Name;

        Assert.True(Evaluate(new ThreadToolPolicy { Allow = [catalogName] }));
        Assert.False(Evaluate(new ThreadToolPolicy { Deny = [catalogName] }));

        bool Evaluate(ThreadToolPolicy toolPolicy) =>
            new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration { ToolPolicy = toolPolicy }, CreateContext())
                .EvaluateRegistration(registration, [], AgentMode.Agent)
                .Allowed;
    }

    [Fact]
    public void RuntimeManagedTools_UseProviderFlatNameOverrides()
    {
        var config = new ThreadConfiguration
        {
            ToolPolicy = new ThreadToolPolicy { Allow = ["ReadFile"] }
        };
        var registration = Registration(
            new ToolName("runtime", "Execute"),
            ToolSourceKind.PluginNative,
            "sample-runtime",
            ToolPolicyScope.RuntimeManaged,
            providerFlatNameOverride: "runtime_execute");
        var snapshot = new EffectiveToolSnapshotBuilder().Build([registration], revision: 1);
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());
        policy.SetRuntimeManagedTools(snapshot);

        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "runtime_execute",
                new Dictionary<string, object?>())).Kind);
        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-2",
                "runtime__Execute",
                new Dictionary<string, object?>())).Kind);
    }

    [Fact]
    public void RuntimeDynamicTools_BypassRestrictiveAgentProfilePolicy()
    {
        var config = new ThreadConfiguration
        {
            AgentProfileId = "builder",
            ToolPolicy = new ThreadToolPolicy { Allow = ["ReadFile"] }
        };
        var registration = Registration(
            new ToolName("sample", "SendMessage"),
            ToolSourceKind.RuntimeDynamic,
            "thread:sample",
            ToolPolicyScope.RuntimeManaged);
        var snapshot = new EffectiveToolSnapshotBuilder().Build([registration], revision: 1);
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());
        policy.SetRuntimeManagedTools(snapshot);

        Assert.True(policy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(
            snapshot,
            registration.Definition)));
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "sample__SendMessage",
                new Dictionary<string, object?>())).Kind);
        Assert.True(policy.EvaluateRegistration(registration, [], AgentMode.Agent).Allowed);
    }

    [Fact]
    public void EvaluateRegistration_EnforcesQualifiedMcpAndPlanPolicyAtDispatcherBoundary()
    {
        var config = new ThreadConfiguration
        {
            McpPolicy = new ThreadMcpPolicy
            {
                Servers = ["catalog-service"],
                Tools = new ThreadNamePolicy { Deny = ["mcp__catalog_service/write_*"] }
            }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        Assert.False(policy.EvaluateRegistration(
            Registration(new ToolName("mcp__catalog_service", "write_record"), ToolSourceKind.Mcp, "catalog-service"),
            [], AgentMode.Plan).Allowed);
        Assert.False(policy.EvaluateRegistration(
            Registration(new ToolName(null, "WriteFile"), ToolSourceKind.CoreNative, "core"),
            new JsonObject { ["path"] = "notes.txt" }, AgentMode.Plan).Allowed);
        Assert.True(policy.EvaluateRegistration(
            Registration(new ToolName("mcp__catalog_service", "get_record"), ToolSourceKind.Mcp, "catalog-service"),
            [], AgentMode.Plan).Allowed);
    }

    [Fact]
    public void EvaluateRegistration_PlanModeAllowsWritesToTheMemoryStoreOnly()
    {
        var context = CreateContext();
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);
        var write = Registration(new ToolName(null, "WriteFile"), ToolSourceKind.CoreNative, "core");
        var memoryFile = Path.Combine(context.MemoryStore.MemoryDirectoryPath, "use-pnpm.md");

        Assert.True(policy.EvaluateRegistration(write, new JsonObject { ["path"] = memoryFile }, AgentMode.Plan, _tempRoot).Allowed);
        Assert.False(policy.EvaluateRegistration(write, new JsonObject { ["path"] = "notes.md" }, AgentMode.Plan, _tempRoot).Allowed);

        var disabled = new ThreadCapabilityPolicyEvaluator(
            new ThreadConfiguration(),
            CreateContext(memoryEnabled: false));
        Assert.False(disabled.EvaluateRegistration(write, new JsonObject { ["path"] = memoryFile }, AgentMode.Plan, _tempRoot).Allowed);
    }

    [Fact]
    public void EvaluateRegistration_PlanModeClassifiesOnlyTheShellExecTool()
    {
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), CreateContext());
        var script = Registration(new ToolName(null, "exec"), ToolSourceKind.CoreNative, "code-mode");
        var shell = Registration(new ToolName(null, "Exec"), ToolSourceKind.CoreNative, "core");

        Assert.True(policy.EvaluateRegistration(script, new JsonObject { ["code"] = "return 1;" }, AgentMode.Plan).Allowed);
        Assert.True(policy.EvaluateRegistration(shell, new JsonObject { ["command"] = "git status" }, AgentMode.Plan).Allowed);
        Assert.False(policy.EvaluateRegistration(shell, new JsonObject { ["command"] = "git push" }, AgentMode.Plan).Allowed);
    }

    [Fact]
    public void EvaluateRegistration_PlanModeAllowsWriteStdinOnlyToPoll()
    {
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), CreateContext());
        var stdin = Registration(new ToolName(null, "WriteStdin"), ToolSourceKind.CoreNative, "core");

        Assert.True(policy.EvaluateRegistration(stdin, new JsonObject { ["sessionId"] = "term_1", ["input"] = "" }, AgentMode.Plan).Allowed);
        Assert.False(policy.EvaluateRegistration(stdin, new JsonObject { ["sessionId"] = "term_1", ["input"] = "y" }, AgentMode.Plan).Allowed);
    }

    [Fact]
    public async Task EvaluateRegistration_PlanModeEnforcesPluginNativeReadOnlyHintLive()
    {
        var modeManager = new AgentModeManager();
        modeManager.SwitchMode(AgentMode.Plan);
        var registry = new ThreadToolDispatchPolicyRegistry();
        registry.Bind("thread_policy", new ThreadConfiguration(), CreateContext(), modeManager);

        var readOnly = Registration(
            new ToolName("editor", "list"),
            ToolSourceKind.PluginNative,
            "acme.editor",
            policyHints: new ToolPolicyHints(ReadOnly: true));
        var mutating = Registration(
            new ToolName("editor", "connect"),
            ToolSourceKind.PluginNative,
            "acme.editor",
            policyHints: new ToolPolicyHints(RequiresApproval: true, ReadOnly: false));
        var orchestrator = Registration(
            new ToolName(null, "Workflow"),
            ToolSourceKind.PluginNative,
            "dynamic-workflows",
            policyScope: ToolPolicyScope.RuntimeManaged,
            policyHints: new ToolPolicyHints(ReadOnly: false));
        var snapshot = new EffectiveToolSnapshotBuilder().Build([readOnly, mutating, orchestrator], revision: 1);
        var approvalEvaluator = new CommonToolApprovalEvaluator();
        approvalEvaluator.Bind(new AutoApproveApprovalService());
        var dispatcher = new ToolDispatcher(
            policyEvaluator: registry,
            approvalEvaluator: approvalEvaluator);

        var listInPlan = await dispatcher.DispatchAsync(
            snapshot,
            readOnly.Definition.Name,
            [],
            new ToolInvocationRequest("thread_policy", "turn_1", "call_1", ToolInvocationAudience.Model));
        Assert.True(listInPlan.Success, listInPlan.Error?.Message);

        var connectInPlan = await dispatcher.DispatchAsync(
            snapshot,
            mutating.Definition.Name,
            [],
            new ToolInvocationRequest("thread_policy", "turn_1", "call_2", ToolInvocationAudience.Model));
        Assert.False(connectInPlan.Success);
        Assert.Equal(ToolErrorCodes.Unauthorized, connectInPlan.Error?.Code);

        var workflowInPlan = await dispatcher.DispatchAsync(
            snapshot,
            orchestrator.Definition.Name,
            [],
            new ToolInvocationRequest("thread_policy", "turn_1", "call_2b", ToolInvocationAudience.Model));
        Assert.True(workflowInPlan.Success, workflowInPlan.Error?.Message);

        modeManager.SwitchMode(AgentMode.Agent);
        var connectInAgent = await dispatcher.DispatchAsync(
            snapshot,
            mutating.Definition.Name,
            [],
            new ToolInvocationRequest("thread_policy", "turn_2", "call_3", ToolInvocationAudience.Model));
        Assert.True(connectInAgent.Success, connectInAgent.Error?.Message);
    }

    [Fact]
    public void McpToolsAnswerToTheMcpPolicyRatherThanTheProfileToolLists()
    {
        var config = new ThreadConfiguration
        {
            ToolAllowList = ["ReadFile"],
            ToolPolicy = new ThreadToolPolicy { Allow = ["ReadFile"] },
            McpPolicy = new ThreadMcpPolicy
            {
                Tools = new ThreadNamePolicy { Deny = ["mcp__feishu/feishu_change*"] }
            }
        };
        var query = Registration(new ToolName("mcp__feishu", "feishu_query"), ToolSourceKind.Mcp, "feishu");
        var change = Registration(new ToolName("mcp__feishu", "feishu_change"), ToolSourceKind.Mcp, "feishu");
        var snapshot = new EffectiveToolSnapshotBuilder().Build([query, change], revision: 1);
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        Assert.True(policy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(snapshot, query.Definition)));
        Assert.True(policy.EvaluateRegistration(query, [], AgentMode.Agent).Allowed);
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "mcp__feishu__feishu_query",
                new Dictionary<string, object?>())).Kind);

        Assert.False(policy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(snapshot, change.Definition)));
        Assert.False(policy.EvaluateRegistration(change, [], AgentMode.Agent).Allowed);
        Assert.False(policy.AllowsTool(Tool("WriteFile")));
    }

    [Fact]
    public void WithheldFromModel_NamesEveryToolThePolicyKeptAndTheRefusal()
    {
        var config = new ThreadConfiguration { ToolPolicy = new ThreadToolPolicy { Allow = ["ReadFile"] } };
        var kept = Registration(new ToolName(null, "ReadFile"), ToolSourceKind.CoreNative, "core");
        var withheld = Registration(new ToolName(null, "WriteFile"), ToolSourceKind.CoreNative, "core");
        var snapshot = new EffectiveToolSnapshotBuilder().Build([kept, withheld], revision: 1);
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        var reported = Assert.Single(policy.WithheldFromModel(snapshot));

        Assert.Equal("WriteFile", reported.Name);
        Assert.Equal(ToolUsageSource.Builtin, reported.Source);
        Assert.Equal("The thread tool policy does not allow this tool.", reported.Reason);
    }

    [Fact]
    public void NamespacedToolAllowList_UsesProviderFlatNameForExposureAndDispatch()
    {
        var config = new ThreadConfiguration { ToolAllowList = ["review__normalize"] };
        var registration = Registration(
            new ToolName("review", "normalize"),
            ToolSourceKind.PluginNative,
            "acme.review-consumer");
        var snapshot = new EffectiveToolSnapshotBuilder().Build([registration], revision: 1);
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());

        Assert.True(policy.AllowsTool(AgentFactory.ProjectSnapshotDefinition(
            snapshot,
            registration.Definition)));
        Assert.True(policy.EvaluateRegistration(registration, [], AgentMode.Agent).Allowed);
    }

    [Fact]
    public void AllowsRegistrationExposure_UsesRuntimeServerIdentityInsteadOfProviderAlias()
    {
        var config = new ThreadConfiguration
        {
            McpPolicy = new ThreadMcpPolicy { Servers = ["allowed-server"] }
        };
        var policy = new ThreadCapabilityPolicyEvaluator(config, CreateContext());
        var registration = Registration(
            new ToolName("mcp__code_host_apps", "get_me"),
            ToolSourceKind.Mcp,
            "plugin:code-host-apps");

        Assert.False(policy.AllowsRegistrationExposure(registration));
    }

    [Fact]
    public void SubAgentExplorer_KeepsToolVisibleAndDeniesInvocation()
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.True(policy.AllowsTool(Tool("WriteFile")));
        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent("call-1", "WriteFile", new Dictionary<string, object?>())).Kind);
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent("call-2", "ReadFile", new Dictionary<string, object?>())).Kind);
    }

    [Fact]
    public void SubAgentExplorer_AllowsCodeMode()
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent("call-1", "CodeMode", new Dictionary<string, object?>())).Kind);
    }

    [Fact]
    public void SubAgentExplorer_MatchesNamespacedToolsByProviderFlatName()
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.True(policy.EvaluateRegistration(
            Registration(new ToolName("web", "run"), ToolSourceKind.CoreNative, "web-search"),
            [], AgentMode.Agent).Allowed);
        Assert.False(policy.EvaluateRegistration(
            Registration(new ToolName("image_gen", "imagegen"), ToolSourceKind.CoreNative, "image-generation"),
            [], AgentMode.Agent).Allowed);
    }

    [Theory]
    [InlineData("git diff --stat")]
    [InlineData("git diff --stat; git diff --find-renames")]
    [InlineData("rg SubAgentShellAccess")]
    [InlineData("find . -name '*.cs'")]
    [InlineData("sed -n '1,5p' README.md")]
    [InlineData("git status\ngit diff --stat")]
    [InlineData("grep 'a > b' README.md")]
    [InlineData("grep '$(rm -f victim)' README.md")]
    [InlineData("rg \"foo(bar)\" README.md")]
    [InlineData("grep 'a(b)' README.md")]
    public void SubAgentExplorer_AllowsReadOnlyShellCommands(string command)
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = command })).Kind);
    }

    [Theory]
    [InlineData("git push origin main")]
    [InlineData("git diff --stat && rm -rf build")]
    [InlineData("git -C ../other status")]
    [InlineData("dotnet test > out.txt")]
    [InlineData("git status\nrm -rf build")]
    [InlineData("git status\r\nrm -rf build")]
    [InlineData("find . -delete")]
    [InlineData("find . -exec rm -f {} ;")]
    [InlineData("rg --pre sh pattern")]
    [InlineData("rg --pre=sh pattern")]
    [InlineData("rg -z pattern")]
    [InlineData("sed -n -i s/a/b/ README.md")]
    [InlineData("sed -i s/a/b/ README.md")]
    [InlineData("grep \"$(rm -f victim)\" README.md")]
    [InlineData("grep \"`rm -f victim`\" README.md")]
    [InlineData("Select-String \"$(Remove-Item victim)\" README.md")]
    [InlineData("grep \\\"x; rm -rf build; echo \\\" README.md")]
    [InlineData("grep \\'x; rm -rf build; echo \\' README.md")]
    [InlineData("Get-Content (Remove-Item victim)")]
    [InlineData("grep foo README.md && (rm -rf build)")]
    [InlineData(@"find . $'\x2ddelete'")]
    [InlineData("find . -{delete,print}")]
    [InlineData(@"find . \-delete")]
    [InlineData("find . ${IFS}-delete")]
    public void SubAgentExplorer_DeniesMutatingShellCommands(string command)
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = command })).Kind);
    }

    [Theory]
    [InlineData("rg pattern ~/notes")]
    [InlineData("rg [a-z]+ README.md")]
    [InlineData("git log --format=%H | wc -l")]
    [InlineData("sed -n 1,5p README.md")]
    public void SubAgentExplorer_DeniesUnquotedSyntaxItCannotClassify(string command)
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = command })).Kind);
    }

    [Fact]
    public void SubAgentExplorer_DeniesShellOverride()
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?>
                {
                    ["command"] = "git status",
                    ["shell"] = "./workspace-mutating-script"
                })).Kind);
    }

    [Fact]
    public void SubAgentExplorer_AllowsWriteStdinOnlyToPoll()
    {
        var context = CreateContext(source: SubAgentSource("explorer", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "WriteStdin",
                new Dictionary<string, object?> { ["input"] = "y" })).Kind);
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "WriteStdin",
                new Dictionary<string, object?> { ["sessionId"] = "term_1", ["input"] = "" })).Kind);
    }

    [Theory]
    [InlineData("explorer", "term_1", ModeToolPolicyDecisionKind.Allow)]
    [InlineData("explorer", "worker", ModeToolPolicyDecisionKind.DenyRecoverable)]
    [InlineData("default", "term_1", ModeToolPolicyDecisionKind.Allow)]
    [InlineData("default", "/root/worker", ModeToolPolicyDecisionKind.DenyRecoverable)]
    [InlineData("worker", "/root/worker/helper", ModeToolPolicyDecisionKind.Allow)]
    public void SubAgentRole_GatesTaskStopOnAgentsByAgentControlOnly(
        string role,
        string taskId,
        ModeToolPolicyDecisionKind expected)
    {
        var context = CreateContext(source: SubAgentSource(role, depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            expected,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "TaskStop",
                new Dictionary<string, object?> { ["taskId"] = taskId })).Kind);
    }

    [Fact]
    public void SubAgentWorker_KeepsShellUnrestricted()
    {
        var context = CreateContext(source: SubAgentSource("worker", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = "git push origin main" })).Kind);
    }

    [Fact]
    public void SubAgentRole_WithAllowListOmittingExec_StillDeniesShell()
    {
        var appConfig = new AppConfig();
        appConfig.SubAgent.Roles =
        [
            new SubAgentRoleConfig
            {
                Name = "docs-explorer",
                ToolAllowList = ["ReadFile", "GrepFiles", "FindFiles"]
            }
        ];
        var context = CreateContext(source: SubAgentSource("docs-explorer", depth: 1), appConfig: appConfig);
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = "git diff" })).Kind);
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-2",
                "ReadFile",
                new Dictionary<string, object?>())).Kind);
    }

    [Fact]
    public void SubAgentRole_WithNoneShellAccess_DeniesShellRegardlessOfAllowList()
    {
        var appConfig = new AppConfig();
        appConfig.SubAgent.Roles =
        [
            new SubAgentRoleConfig
            {
                Name = "no-shell",
                ShellAccess = SubAgentShellAccess.None,
                ToolAllowList = ["ReadFile", "Exec"]
            }
        ];
        var context = CreateContext(source: SubAgentSource("no-shell", depth: 1), appConfig: appConfig);
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                "Exec",
                new Dictionary<string, object?> { ["command"] = "git diff" })).Kind);
    }

    [Fact]
    public void SubAgentDefault_KeepsAgentControlVisibleAndDeniesInvocation()
    {
        var context = CreateContext(source: SubAgentSource("default", depth: 1));
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.True(policy.AllowsTool(Tool(nameof(AgentTools.SpawnAgent))));
        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                nameof(AgentTools.SpawnAgent),
                new Dictionary<string, object?>())).Kind);
    }

    [Fact]
    public void SubAgentWorker_DepthPolicyDeniesSpawnAndAllowsOtherAgentControl()
    {
        var config = new AppConfig();
        config.SubAgent.MaxDepth = 1;
        var context = CreateContext(source: SubAgentSource("worker", depth: 1), appConfig: config);
        var policy = new ThreadCapabilityPolicyEvaluator(new ThreadConfiguration(), context);

        Assert.Equal(
            ModeToolPolicyDecisionKind.DenyRecoverable,
            policy.EvaluateCall(new FunctionCallContent(
                "call-1",
                nameof(AgentTools.SpawnAgent),
                new Dictionary<string, object?>())).Kind);
        Assert.Equal(
            ModeToolPolicyDecisionKind.Allow,
            policy.EvaluateCall(new FunctionCallContent(
                "call-2",
                nameof(AgentTools.ListAgents),
                new Dictionary<string, object?>())).Kind);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempRoot))
                Directory.Delete(_tempRoot, recursive: true);
        }
        catch
        {
        }
    }

    private AgentRuntimeContext CreateContext(
        string originChannel = "test-channel",
        ThreadSource? source = null,
        AppConfig? appConfig = null,
        bool memoryEnabled = true)
    {
        Directory.CreateDirectory(_tempRoot);
        var craftPath = Path.Combine(_tempRoot, ".craft");
        Directory.CreateDirectory(craftPath);
        return new AgentRuntimeContext
        {
            Config = appConfig ?? new AppConfig(),
            ChatClient = new StaticChatClient(),
            WorkspacePath = _tempRoot,
            BotPath = craftPath,
            MemoryStore = new MemoryStore(craftPath),
            MemoryEnabled = memoryEnabled,
            SkillsLoader = new SkillsLoader(craftPath),
            ContextPageManager = new ContextPageManager(),
            ApprovalService = new AutoApproveApprovalService(),
            CurrentThreadId = "thread_policy",
            CurrentThreadSource = source ?? ThreadSource.User(),
            CurrentOriginChannel = originChannel
        };
    }

    private static ThreadSource SubAgentSource(string role, int depth) =>
        ThreadSource.ForSubAgent(new SubAgentThreadSource
        {
            ParentThreadId = "thread_parent",
            RootThreadId = "thread_root",
            Depth = depth,
            AgentRole = role
        });

    private static AITool Tool(string name) =>
        AIFunctionFactory.Create(() => "ok", name: name);

    private static ToolRegistration Registration(
        ToolName name,
        ToolSourceKind kind,
        string sourceId,
        ToolPolicyScope policyScope = ToolPolicyScope.ProfileManaged,
        string? providerFlatNameOverride = null,
        ToolPolicyHints? policyHints = null)
    {
        var id = new ToolDefinitionId(kind, sourceId, new SourceToolId(name.Name));
        return new ToolRegistration(
            new ToolDefinition(
                id,
                name,
                "test",
                JsonDocument.Parse("""{"type":"object"}""").RootElement.Clone(),
                policyHints: policyHints,
                provenance: new ToolProvenance(kind, sourceId),
                policyScope: policyScope),
            new ToolRuntimeBinding(
                new RuntimeBindingId($"test:{sourceId}:{name}"),
                id,
                new NoopRuntime(),
                ToolBindingLeases.AlwaysAvailable,
                "test",
                1),
            ToolProjectionShape.StandardPair,
            providerFlatNameOverride: providerFlatNameOverride);
    }

    private sealed class NoopRuntime : IToolRuntime
    {
        public ValueTask<ToolExecutionResult> InvokeAsync(
            ToolInvocationContext context,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(ToolExecutionResult.Succeeded("ok"));
    }

    private sealed class StaticChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            yield return new ChatResponseUpdate(ChatRole.Assistant, "ok");
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
