using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Tests.Sessions.Protocol;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Core.Tests.Hooks;

public sealed class PreToolUseFailurePolicyTests : IDisposable
{
    private readonly DirectoryInfo _workspace = Directory.CreateTempSubdirectory();

    public void Dispose() => _workspace.Delete(recursive: true);

    [Fact]
    public void DiscoveryRejectsUnsupportedPoliciesWithoutDroppingOtherChecks()
    {
        var loader = new HooksLoader(_workspace.FullName);
        File.WriteAllText(loader.WorkspaceHooksPath, """
            { "hooks": {
              "PreToolUse": [{ "hooks": [
                { "command": "echo optional" },
                { "command": "echo check", "onFailure": "block", "async": true },
                { "command": "echo check", "onFailure": "block", "asyncRewake": true },
                { "command": "echo check", "onFailure": "invalid" }
              ] }],
              "PostToolUse": [{ "hooks": [{ "command": "echo check", "onFailure": "block" }] }]
            } }
            """);

        var discovery = loader.Discover(new AppConfig(), _workspace.FullName);
        Assert.Equal("echo optional", Assert.Single(discovery.Hooks).Command);
        Assert.Equal(4, discovery.Warnings.Count);
    }

    [Fact]
    public async Task ChangingPolicyRequiresTrustBeforeAFailedCheckCanBlock()
    {
        var loader = new HooksLoader(_workspace.FullName);
        var config = new AppConfig();
        var calls = 0;
        HookDiscoveryResult Discover() => loader.Discover(config, _workspace.FullName);

        void WriteCheck(string policy)
        {
            var command = JsonSerializer.Serialize(TestHookCommands.StderrAndExit("private-check-output", 1));
            File.WriteAllText(loader.WorkspaceHooksPath, $$"""
                { "hooks": { "PreToolUse": [{ "hooks": [{
                    "command": {{command}}, "shell": "{{TestHookCommands.Shell}}", "onFailure": "{{policy}}"
                }] }] } }
                """);
        }

        WriteCheck("continue");
        var hook = Assert.Single(Discover().Hooks);
        config.Hooks.State[hook.Key] = new HookStateConfig { TrustedHash = hook.CurrentHash };
        var runner = new HookRunner(Discover(), _workspace.FullName);
        var tool = new HookWrappedFunction(AIFunctionFactory.Create(() => ++calls, name: "WriteFile"), runner);
        await tool.InvokeAsync();
        Assert.Equal(1, calls);

        WriteCheck("block");
        var changed = Discover();
        var modified = Assert.Single(changed.Hooks);
        Assert.Equal(HookTrustStatuses.Modified, modified.TrustStatus);
        Assert.Empty(changed.RuntimeConfig.Hooks);
        config.Hooks.State[hook.Key].TrustedHash = modified.CurrentHash;
        runner.ReplaceSnapshot(Discover());
        var denial = Assert.IsType<string>(await tool.InvokeAsync());
        Assert.Contains("code 1", denial);
        Assert.DoesNotContain("private-check-output", denial);
        Assert.Equal(1, calls);
    }

    [Theory]
    [InlineData(true, "shell")]
    [InlineData(false, "timed out")]
    public async Task RequiredCheckPreventsExecutionWhenItCannotFinish(bool missingShell, string reason)
    {
        var check = new HookEntry
        {
            OnFailure = "block",
            Shell = missingShell ? "missing-test-shell" : null,
            Command = OperatingSystem.IsWindows() ? "Start-Sleep -Seconds 10" : "sleep 10",
            Timeout = 1
        };
        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks = { [nameof(HookEvent.PreToolUse)] = [new HookMatcherGroup { Hooks = [check] }] }
        }, _workspace.FullName);
        var calls = 0;
        var tool = AIFunctionFactory.Create(() => ++calls, name: "WriteFile");
        var denial = await new HookWrappedFunction(tool, runner).InvokeAsync();
        Assert.Contains(reason, Assert.IsType<string>(denial));
        Assert.Equal(0, calls);
    }
}
