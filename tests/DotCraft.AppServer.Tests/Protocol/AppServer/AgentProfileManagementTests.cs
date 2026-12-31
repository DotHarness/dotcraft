using DotCraft.Context;
using DotCraft.Agents;
using DotCraft.Tools;
using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Memory;
using Microsoft.Extensions.Logging;
using ThreadConfiguration = DotCraft.Sessions.ThreadConfiguration;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class AgentProfileManagementTests : IDisposable
{
    private readonly string _tempRoot = Path.Combine(Path.GetTempPath(), $"agent_profile_mgmt_{Guid.NewGuid():N}");
    private readonly string _workspaceCraftPath;

    public AgentProfileManagementTests()
    {
        _workspaceCraftPath = Path.Combine(_tempRoot, ".craft");
        Directory.CreateDirectory(_workspaceCraftPath);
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

    [Fact]
    public async Task CrudMethods_RoundTripRawMarkdownAndDiagnostics()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        var raw = ProfileMarkdown("reviewer-lite", "Review with read-focused defaults");
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileValidate, new
        {
            rawContent = raw,
            source = "workspace"
        }));
        using (var validateResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(validateResponse);
            var result = validateResponse.RootElement.GetProperty("result");
            Assert.True(result.GetProperty("valid").GetBoolean());
            Assert.Equal("reviewer-lite", result.GetProperty("summary").GetProperty("id").GetString());
            Assert.Equal("reviewer-lite", result.GetProperty("compiledConfig").GetProperty("agentProfileId").GetString());
            Assert.False(result.TryGetProperty("providerPreference", out _));
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer-lite",
            source = "workspace",
            rawContent = raw
        }));
        using (var upsertResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(upsertResponse);
            var profile = upsertResponse.RootElement.GetProperty("result").GetProperty("profile");
            Assert.True(profile.GetProperty("valid").GetBoolean());
            Assert.Equal("workspace", profile.GetProperty("source").GetString());
            Assert.Equal(raw, profile.GetProperty("rawContent").GetString());
        }

        Assert.True(File.Exists(Path.Combine(_workspaceCraftPath, "agents", DotCraft.Agents.AgentProfileName.FileName("reviewer-lite"))));

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileList, new { }));
        using (var listResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(listResponse);
            var profiles = listResponse.RootElement.GetProperty("result").GetProperty("profiles").EnumerateArray().ToList();
            Assert.Contains(profiles, profile =>
                profile.GetProperty("id").GetString() == "reviewer-lite"
                && profile.GetProperty("source").GetString() == "workspace"
                && profile.GetProperty("valid").GetBoolean());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRead, new
        {
            id = "reviewer-lite"
        }));
        using (var readResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(readResponse);
            var profile = readResponse.RootElement.GetProperty("result").GetProperty("profile");
            Assert.Equal(raw, profile.GetProperty("rawContent").GetString());
            Assert.Equal("Review with read-focused defaults", profile.GetProperty("description").GetString());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRemove, new
        {
            id = "reviewer-lite",
            source = "workspace"
        }));
        using (var removeResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(removeResponse);
            Assert.True(removeResponse.RootElement.GetProperty("result").GetProperty("removed").GetBoolean());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer",
            source = "builtIn",
            rawContent = ProfileMarkdown("reviewer", "Built-in override")
        }));
        using var builtInResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsErrorResponse(builtInResponse, AppServerErrors.AgentProfileProtectedCode);
    }

    [Fact]
    public async Task Validate_PinnedUnavailableProvider_RemainsValidWithRuntimeWarning()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        var raw = PinnedProfileMarkdown("portable-reviewer", "gpt-portable", "standard")
            .Replace("providerId: openai", "providerId: unavailable-provider", StringComparison.Ordinal);
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileValidate, new
        {
            rawContent = raw,
            source = "workspace"
        }));

        using var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        var result = response.RootElement.GetProperty("result");
        Assert.True(result.GetProperty("valid").GetBoolean());
        var providerPreference = result.GetProperty("providerPreference");
        Assert.Equal("unavailable-provider", providerPreference.GetProperty("providerId").GetString());
        Assert.Equal("gpt-portable", providerPreference.GetProperty("model").GetString());
        Assert.Equal("standard", providerPreference.GetProperty("speed").GetString());
        Assert.False(providerPreference.GetProperty("reasoning").TryGetProperty("output", out _));
        Assert.Contains(
            result.GetProperty("diagnostics").EnumerateArray(),
            diagnostic => diagnostic.GetProperty("code").GetString() == "PinnedProviderUnavailable");
    }

    [Fact]
    public async Task ThreadStart_WithAgentProfile_PersistsResolvedConfigurationSnapshot()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        var raw = ProfileMarkdown("reviewer-lite", "Review with read-focused defaults");
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer-lite",
            source = "workspace",
            rawContent = raw
        }));
        await harness.Transport.ReadNextSentAsync();

        var stateWorkspace = harness.Identity.WorkspacePath;
        var primary = Directory.CreateDirectory(Path.Combine(stateWorkspace, "primary")).FullName;
        var secondary = Directory.CreateDirectory(Path.Combine(stateWorkspace, "secondary")).FullName;
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = stateWorkspace },
            cwd = primary,
            runtimeWorkspaceRoots = new[] { primary, secondary },
            config = new
            {
                agentProfileId = "reviewer-lite",
                mode = "agent",
                useToolProfileOnly = false,
                overrideBasePrompt = false,
                approvalPolicy = "default",
                model = "gpt-4o-mini"
            }
        }));

        string threadId;
        string fingerprint;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            var thread = startResponse.RootElement.GetProperty("result").GetProperty("thread");
            var config = thread.GetProperty("configuration");
            threadId = thread.GetProperty("id").GetString()!;
            Assert.Equal(stateWorkspace, thread.GetProperty("workspacePath").GetString());
            Assert.Equal(primary, thread.GetProperty("cwd").GetString());
            Assert.Equal(
                [primary, secondary],
                thread.GetProperty("runtimeWorkspaceRoots").EnumerateArray().Select(root => root.GetString()!).ToArray());
            Assert.Equal("reviewer-lite", config.GetProperty("agentProfileId").GetString());
            Assert.Equal("workspace", config.GetProperty("agentProfileSource").GetString());
            fingerprint = config.GetProperty("agentProfileFingerprint").GetString()!;
            Assert.StartsWith("sha256:", fingerprint);
            Assert.Equal("gpt-4o-mini", config.GetProperty("model").GetString());
            Assert.Equal("plan", config.GetProperty("mode").GetString());
            Assert.Equal("Profile body for reviewer-lite.", config.GetProperty("roleInstructions").GetString());
            Assert.Equal("WriteFile", config.GetProperty("toolPolicy").GetProperty("deny")[0].GetString());
            Assert.Equal("deny", config.GetProperty("approvalPolicy").GetString());
        }

        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRemove, new
        {
            id = "reviewer-lite",
            source = "workspace"
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadRead, new
        {
            threadId
        }));
        using var readResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(readResponse);
        var persistedConfig = readResponse.RootElement.GetProperty("result").GetProperty("thread").GetProperty("configuration");
        Assert.Equal("reviewer-lite", persistedConfig.GetProperty("agentProfileId").GetString());
        Assert.Equal(fingerprint, persistedConfig.GetProperty("agentProfileFingerprint").GetString());
        Assert.Equal("Profile body for reviewer-lite.", persistedConfig.GetProperty("roleInstructions").GetString());
    }

    [Fact]
    public async Task ThreadStart_WithOwnMemoryProfile_UsesTheProfileStore()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "Night Shift",
            source = "workspace",
            rawContent = """
---
name: Night Shift
description: Keeps its own memory
memory: own
---

Body.
"""
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new { agentProfileId = "Night Shift" }
        }));

        string threadId;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            threadId = startResponse.RootElement.GetProperty("result").GetProperty("thread").GetProperty("id").GetString()!;
        }

        var thread = await harness.Service.GetThreadAsync(threadId);
        Assert.Equal(
            Path.Combine(_workspaceCraftPath, "scopes", AgentProfileName.MemoryScope("Night Shift"), "memory"),
            MemoryScopes.StoreDirectory(thread.Configuration, _workspaceCraftPath, userDataPath: null));
    }

    [Fact]
    public async Task RefreshThread_KeepsAutoCompactWindowAndGoalsSwitchOnTheSameModel()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "stable-reviewer",
            source = "workspace",
            rawContent = PinnedProfileMarkdown("stable-reviewer", "gpt-pinned", "fast")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new { agentProfileId = "stable-reviewer", goals = false }
        }));
        string threadId;
        System.Text.Json.Nodes.JsonObject windowed;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            var thread = startResponse.RootElement.GetProperty("result").GetProperty("thread");
            threadId = thread.GetProperty("id").GetString()!;
            windowed = System.Text.Json.Nodes.JsonNode.Parse(thread.GetProperty("configuration").GetRawText())!.AsObject();
        }
        await harness.Transport.ReadNextSentAsync();
        windowed["autoCompactWindow"] = 300_000;
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadConfigUpdate, new
        {
            threadId,
            config = windowed
        }));
        using (var updateResponse = await harness.Transport.ReadNextSentAsync())
            AppServerTestHarness.AssertIsSuccessResponse(updateResponse);

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRefreshThread, new
        {
            threadId
        }));
        using (var refreshResponse = await harness.Transport.ReadNextSentAsync())
            AppServerTestHarness.AssertIsSuccessResponse(refreshResponse);

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadRead, new
        {
            threadId
        }));
        using var readResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(readResponse);
        var config = readResponse.RootElement.GetProperty("result").GetProperty("thread").GetProperty("configuration");
        Assert.Equal(300_000, config.GetProperty("autoCompactWindow").GetInt32());
        Assert.False(config.GetProperty("goals").GetBoolean());
    }

    [Fact]
    public async Task PinnedProfile_PersistsCompleteSnapshotThatSurvivesRefreshToInheritedProfile()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "stable-reviewer",
            source = "workspace",
            rawContent = PinnedProfileMarkdown("stable-reviewer", "gpt-pinned", "fast")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new { agentProfileId = "stable-reviewer" }
        }));

        string threadId;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            var thread = startResponse.RootElement.GetProperty("result").GetProperty("thread");
            threadId = thread.GetProperty("id").GetString()!;
            var startConfig = thread.GetProperty("configuration");
            Assert.True(startConfig.TryGetProperty("providerId", out var startProviderId), startConfig.GetRawText());
            Assert.Equal("openai", startProviderId.GetString());
            Assert.Equal("gpt-pinned", startConfig.GetProperty("model").GetString());
            Assert.False(startConfig.GetProperty("reasoning").GetProperty("enabled").GetBoolean());
            Assert.Equal("fast", startConfig.GetProperty("speed").GetString());
        }
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "stable-reviewer",
            source = "workspace",
            rawContent = InheritedProfileMarkdown("stable-reviewer")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRefreshThread, new
        {
            threadId
        }));

        using var refreshResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(refreshResponse);
        var config = refreshResponse.RootElement.GetProperty("result").GetProperty("config");
        Assert.True(config.TryGetProperty("providerId", out var providerId), config.GetRawText());
        Assert.Equal("openai", providerId.GetString());
        Assert.Equal("gpt-pinned", config.GetProperty("model").GetString());
        Assert.Equal("fast", config.GetProperty("speed").GetString());
    }

    [Fact]
    public async Task RefreshThread_ToPinnedProfile_ReplacesCompleteModelSnapshot()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "replace-reviewer",
            source = "workspace",
            rawContent = InheritedProfileMarkdown("replace-reviewer")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new { agentProfileId = "replace-reviewer" }
        }));

        string threadId;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            threadId = startResponse.RootElement.GetProperty("result").GetProperty("thread").GetProperty("id").GetString()!;
        }
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "replace-reviewer",
            source = "workspace",
            rawContent = PinnedProfileMarkdown("replace-reviewer", "gpt-replacement", "fast")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRefreshThread, new
        {
            threadId
        }));

        using var refreshResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(refreshResponse);
        var config = refreshResponse.RootElement.GetProperty("result").GetProperty("config");
        Assert.True(config.TryGetProperty("providerId", out var providerId), config.GetRawText());
        Assert.Equal("openai", providerId.GetString());
        Assert.Equal("gpt-replacement", config.GetProperty("model").GetString());
        Assert.Equal("fast", config.GetProperty("speed").GetString());
    }

    [Fact]
    public async Task ThreadStart_WithUnsupportedProfileOverlay_ReturnsValidationError()
    {
        var logMessages = new List<string>();
        using ILoggerFactory loggerFactory = LoggerFactory.Create(builder =>
            builder.AddProvider(new CollectingLoggerProvider(logMessages)));
        using var harness = new AppServerTestHarness(
            workspaceCraftPath: _workspaceCraftPath,
            loggerFactory: loggerFactory);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer-lite",
            source = "workspace",
            rawContent = ProfileMarkdown("reviewer-lite", "Review with read-focused defaults")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new
            {
                agentProfileId = "reviewer-lite",
                sharedMemory = new { id = "space-a" },
                cwd = harness.Identity.WorkspacePath,
                toolPolicy = new { allow = new[] { "WriteFile" } }
            }
        }));

        using var response = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsErrorResponse(response, AppServerErrors.AgentProfileValidationFailedCode);
        var data = response.RootElement.GetProperty("error").GetProperty("data");
        Assert.Equal("AgentProfileValidationFailed", data.GetProperty("code").GetString());
        Assert.Contains("toolPolicy", data.GetProperty("detail").GetString(), StringComparison.Ordinal);
        Assert.Contains("cwd", data.GetProperty("detail").GetString(), StringComparison.Ordinal);
        Assert.Contains("sharedMemory", data.GetProperty("detail").GetString(), StringComparison.Ordinal);
        Assert.Contains(
            data.GetProperty("params").GetProperty("diagnostics").EnumerateArray(),
            diagnostic => diagnostic.GetProperty("code").GetString() == "UnsupportedOverlayField");
        Assert.Contains(logMessages, message =>
            message.Contains("reviewer-lite", StringComparison.Ordinal)
            && message.Contains("UnsupportedOverlayField", StringComparison.Ordinal));
    }

    private sealed class CollectingLoggerProvider(List<string> messages) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new CollectingLogger(messages);
        public void Dispose() { }
    }

    private sealed class CollectingLogger(List<string> messages) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter) =>
            messages.Add(formatter(state, exception));
    }

    [Fact]
    public async Task RefreshThread_UpdatesProfileSnapshotAndWritesAudit()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer-lite",
            source = "workspace",
            rawContent = ProfileMarkdown("reviewer-lite", "Initial reviewer", "Initial body.")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadStart, new
        {
            identity = new { channelName = "appserver", userId = "test_user", workspacePath = harness.Identity.WorkspacePath },
            config = new
            {
                agentProfileId = "reviewer-lite"
            }
        }));

        string threadId;
        string oldFingerprint;
        using (var startResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(startResponse);
            var thread = startResponse.RootElement.GetProperty("result").GetProperty("thread");
            threadId = thread.GetProperty("id").GetString()!;
            oldFingerprint = thread.GetProperty("configuration").GetProperty("agentProfileFingerprint").GetString()!;
        }
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileUpsert, new
        {
            id = "reviewer-lite",
            source = "workspace",
            rawContent = ProfileMarkdown("reviewer-lite", "Initial reviewer", "Updated body.")
        }));
        await harness.Transport.ReadNextSentAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileList, new { }));
        using (var listResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(listResponse);
            var profile = listResponse.RootElement.GetProperty("result").GetProperty("profiles").EnumerateArray()
                .Single(item => item.GetProperty("id").GetString() == "reviewer-lite"
                                && item.GetProperty("source").GetString() == "workspace");
            Assert.Contains(threadId, profile.GetProperty("staleThreadIds").EnumerateArray().Select(item => item.GetString()));
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileRefreshThread, new
        {
            threadId
        }));
        string newFingerprint;
        using (var refreshResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(refreshResponse);
            var result = refreshResponse.RootElement.GetProperty("result");
            Assert.True(result.GetProperty("wasStale").GetBoolean());
            Assert.Equal("AgentProfileThreadRefreshed", result.GetProperty("audit").GetProperty("code").GetString());
            var config = result.GetProperty("config");
            Assert.Equal("Updated body.", config.GetProperty("roleInstructions").GetString());
            newFingerprint = config.GetProperty("agentProfileFingerprint").GetString()!;
            Assert.NotEqual(oldFingerprint, newFingerprint);
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.ThreadRead, new
        {
            threadId
        }));
        using (var readResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(readResponse);
            var config = readResponse.RootElement.GetProperty("result").GetProperty("thread").GetProperty("configuration");
            Assert.Equal(newFingerprint, config.GetProperty("agentProfileFingerprint").GetString());
            Assert.Equal("Updated body.", config.GetProperty("roleInstructions").GetString());
        }

        var auditPath = Path.Combine(_workspaceCraftPath, "agents", "audit.jsonl");
        Assert.True(File.Exists(auditPath));
        Assert.Contains(
            File.ReadAllLines(auditPath).Select(line => JsonDocument.Parse(line)).ToList(),
            document => document.RootElement.GetProperty("code").GetString() == "AgentProfileThreadRefreshed"
                        && document.RootElement.GetProperty("threadId").GetString() == threadId);
    }

    [Fact]
    public async Task BuilderDraft_RoundTripsForBuilderThreadsFeedsThePromptAndRejectsOrdinaryThreads()
    {
        using var harness = new AppServerTestHarness(workspaceCraftPath: _workspaceCraftPath);
        await harness.InitializeAsync();
        var ordinary = await harness.Service.CreateThreadAsync(harness.Identity);
        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileBuilderDraftRead, new
        {
            threadId = ordinary.Id
        }));
        using (var rejected = await harness.Transport.ReadNextSentAsync())
            AppServerTestHarness.AssertIsErrorResponse(rejected, AppServerErrors.InvalidParamsCode);
        var thread = await harness.Service.CreateThreadAsync(
            harness.Identity,
            new ThreadConfiguration
            {
                AgentBuilderTargetId = "draft-agent",
                AgentBuilderTargetSource = "workspace"
            });
        var raw = ProfileMarkdown("draft-agent", "Draft synced from editor", "Prompt-visible instructions.");

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileBuilderDraftUpdate, new
        {
            threadId = thread.Id,
            rawContent = raw
        }));

        using (var updateResponse = await harness.Transport.ReadNextSentAsync())
        {
            AppServerTestHarness.AssertIsSuccessResponse(updateResponse);
            var result = updateResponse.RootElement.GetProperty("result");
            Assert.Equal(thread.Id, result.GetProperty("threadId").GetString());
            Assert.Equal("draft-agent", result.GetProperty("targetId").GetString());
            Assert.Equal("workspace", result.GetProperty("targetSource").GetString());
            Assert.Equal(raw, result.GetProperty("rawContent").GetString());
        }

        await harness.ExecuteRequestAsync(harness.BuildRequest(DotCraft.Protocol.AppServer.AppServerMethodNames.AgentProfileBuilderDraftRead, new
        {
            threadId = thread.Id
        }));

        using var readResponse = await harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(readResponse);
        Assert.Equal(
            raw,
            readResponse.RootElement.GetProperty("result").GetProperty("rawContent").GetString());

        var section = new ProfileBuilderSystemPromptProvider()
            .GetSystemPromptSection(new ThreadSystemPromptContext(thread.Id, harness.Identity.WorkspacePath));
        Assert.NotNull(section);
        Assert.Contains("Prompt-visible instructions.", section);
        Assert.Contains("draft-agent", section);

        ProfileBuilderDraftStore.Remove(thread.Id);
    }

    private static string ProfileMarkdown(string id, string description, string? body = null) =>
        $"""
---
name: {id}
description: {description}
mode: plan
tools:
  deny: [WriteFile]
  agentControl: disabled
permissions:
  approvalPolicy: deny
---

{body ?? $"Profile body for {id}."}
""";

    private static string PinnedProfileMarkdown(string id, string model, string speed) =>
        $"""
---
name: {id}
description: Pinned profile for {id}
providerPreference:
  providerId: openai
  model: {model}
  reasoning:
    enabled: false
    effort: medium
  speed: {speed}

---

Pinned body for {id}.
""";

    private static string InheritedProfileMarkdown(string id) =>
        $"""
---
name: {id}
description: Inherited profile for {id}
---

Inherited body for {id}.
""";
}
