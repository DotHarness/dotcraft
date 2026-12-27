using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Auth.OpenAI;
using DotCraft.Configuration;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.ModelService.Tests;

public sealed class ModelServiceTransportTests
{
    [Fact]
    public async Task NativeRequestAndStreamRetainWireSemanticsAndUseServerCredentials()
    {
        var bytes = new byte[] { 0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3 };
        const string stream = "event: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",\"name\":\"shell\"}}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":12,\"output_tokens\":8,\"input_tokens_details\":{\"cached_tokens\":4}}}}\n\n";
        var calls = 0;
        await using var fixture = await Fixture.CreateAsync(async request =>
        {
            calls++;
            Assert.Equal("https://upstream.example/v1/responses", request.RequestUri!.AbsoluteUri);
            Assert.Equal("upstream-secret", request.Headers.Authorization?.Parameter);
            Assert.False(request.Headers.Contains("Cookie"));
            Assert.False(request.Headers.Contains(ModelServiceProtocol.ContextHeader));
            Assert.Equal("zstd", request.Content!.Headers.ContentEncoding.Single());
            Assert.Equal(bytes, await request.Content.ReadAsByteArrayAsync());
            var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(stream, Encoding.UTF8, "text/event-stream") };
            response.Headers.Add("x-request-id", "upstream-request");
            response.Headers.Add("x-codex-turn-state", "continuation");
            return response;
        });
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://upstream.example/v1/responses")
        {
            Content = new ByteArrayContent(bytes)
        };
        request.Headers.Authorization = new("Bearer", "sdk-placeholder");
        request.Headers.Add("Cookie", "secret-cookie");
        request.Content.Headers.ContentEncoding.Add("zstd");
        using var tier = ProviderRequestServiceTierScope.Push("priority");
        using var response = await fixture.ProviderClient.SendAsync(request);
        Assert.Equal(stream, await response.Content.ReadAsStringAsync());
        Assert.Equal("upstream-request", response.Headers.GetValues("x-request-id").Single());
        Assert.Equal("continuation", response.Headers.GetValues("x-codex-turn-state").Single());
        Assert.Equal(1, calls);
        var call = await fixture.Access.ReadCallAsync();
        Assert.Equal(new ProviderHttpUsage(12, 8, 4), call.Usage);
        Assert.Equal("priority", call.Context.RequestedServiceTier);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ResponsesLiteSelectorReachesUpstreamForSamplingAndCompaction(bool compact)
    {
        const string selector = "x-openai-internal-codex-responses-lite";
        const string otherHeader = "x-openai-internal-codex-responses-lite-extra";
        const string endpoint = "https://upstream.example/v1/responses";
        var body = compact
            ? """{"model":"test-model","input":[{"type":"compaction_trigger"}],"stream":true}"""
            : """{"model":"test-model","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"Hello"}]}],"stream":true}""";
        await using var fixture = await Fixture.CreateAsync(async upstream =>
        {
            Assert.Equal(endpoint, upstream.RequestUri!.AbsoluteUri);
            Assert.Equal("true", Assert.Single(upstream.Headers.GetValues(selector)));
            Assert.False(upstream.Headers.Contains(otherHeader));
            Assert.Equal("Bearer upstream-secret", upstream.Headers.Authorization?.ToString());
            Assert.Equal(body, await upstream.Content!.ReadAsStringAsync());
            return new HttpResponseMessage(HttpStatusCode.OK);
        }, authMethod: ModelProviderAuthMethods.ChatGptOAuth);

        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json")
        };
        request.Headers.Authorization = new("Bearer", "sdk-placeholder");
        request.Headers.Add("X-OpenAI-Internal-Codex-Responses-Lite", "true");
        request.Headers.Add(otherHeader, "not-allowlisted");
        using var response = await fixture.ProviderClient.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task ChatGptCatalogCarriesHiddenBundledModelBudgetWithoutListingTheModel()
    {
        const string model = ModelProviderDefaults.DefaultChatGptCodexModel;
        var accountId = Guid.NewGuid().ToString("N");
        var state = Directory.CreateTempSubdirectory();
        try
        {
            await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent($$"""
                    {"models":[{"slug":"{{model}}","visibility":"hidden","max_context_window":800000,
                      "effective_context_window_percent":92,"auto_compact_token_limit":700000}]}
                    """, Encoding.UTF8, "application/json")
            }), authMethod: ModelProviderAuthMethods.ChatGptOAuth);
            var source = Assert.Single(await fixture.Access.GetProvidersAsync(new ModelServiceCaller("test"), default));
            var runtime = source.Runtime with { ProviderStateDirectory = state.FullName };
            var provider = (IModelCatalogProvider)new OpenAIClientProvider(httpTransport: fixture.Transport);
            var catalog = await provider.FetchModelsAsync(runtime with { IsRemote = true, AccountId = accountId }, default);
            Assert.DoesNotContain(catalog.Models, item => item.Id == model);
            var bundled = (IProviderRuntimeMetadataResolver)new OpenAIClientProvider();
            var fallback = catalog.Models.First(item =>
                bundled.Resolve(runtime with { Model = item.Id }).UseLightweightResponses);

            var tokenStore = new OpenAITokenStore(state.FullName);
            tokenStore.Save(new AuthDotJson { Tokens = new OpenAITokenSet { AccountId = accountId, IdToken = "e30.e30." } });
            fixture.Access.Provider = source with { Runtime = runtime, Authentication = new OpenAIAuthManager(tokenStore) };
            var remote = Assert.Single((await fixture.Transport.GetCatalogAsync()).Providers);

            Assert.NotNull(remote.Models);
            Assert.Equal(new ProviderContextBudget(800_000, 92, 700_000), remote.Models[model].ContextBudget);
            Assert.True(remote.Models[fallback.Id].UseResponsesLite);
        }
        finally
        {
            state.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task StreamWithoutContentTypeRecordsUsageAndRetainsResponse()
    {
        const string stream = "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":2400,\"output_tokens\":120,\"input_tokens_details\":{\"cached_tokens\":1800},\"output_tokens_details\":{\"reasoning_tokens\":64}}}}\n\n";
        var bytes = Encoding.UTF8.GetBytes(stream);
        await using var fixture = await Fixture.CreateAsync(_ =>
        {
            var content = new ByteArrayContent(bytes);
            Assert.Null(content.Headers.ContentType);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = content });
        });
        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/responses", new StringContent("{}"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(bytes, await response.Content.ReadAsByteArrayAsync());
        var call = await fixture.Access.ReadCallAsync();
        Assert.True(call.Completed);
        Assert.Equal(new ProviderHttpUsage(2400, 120, 1800, ReasoningTokens: 64), call.Usage);
    }

    [Theory]
    [InlineData(401)]
    [InlineData(429)]
    public async Task UpstreamErrorsReachNativeProviderUnchanged(int status)
    {
        const string body = "{\"error\":{\"code\":\"context_length_exceeded\",\"message\":\"too long\"}}";
        await using var fixture = await Fixture.CreateAsync(_ =>
        {
            var response = new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body) };
            response.Headers.Add("retry-after", "7");
            return Task.FromResult(response);
        });
        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/responses", new StringContent("{}"));
        Assert.Equal(status, (int)response.StatusCode);
        Assert.Equal(body, await response.Content.ReadAsStringAsync());
        Assert.Equal("7", response.Headers.GetValues("retry-after").Single());
    }

    [Fact]
    public async Task NativeImageGenerationAndEditsUseTheRemoteTransport()
    {
        var operations = new List<string>();
        await using var fixture = await Fixture.CreateAsync(async request =>
        {
            operations.Add(request.RequestUri!.AbsolutePath);
            var body = await request.Content!.ReadAsStringAsync();
            Assert.Contains("image-model", body);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"created":1,"data":[{"b64_json":"AQID"}]}""",
                    Encoding.UTF8, "application/json")
            };
        });
        var provider = new OpenAIClientProvider(httpTransport: fixture.Transport);
        var runtime = new EffectiveModelRuntime("primary", "chat-model", ModelProviderProtocols.OpenAIResponses,
            "Primary", "", "https://upstream.example/v1", 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses), IsRemote: true);
        var images = (IProviderImageGeneration)provider;
        Assert.Equal(new byte[] { 1, 2, 3 }, (await images.GenerateImageAsync(
            runtime, new ProviderImageRequest("image-model", "draw", false, [], "turn"), default)).Image);
        Assert.Equal("images/generations", (await fixture.Access.ReadCallAsync()).Context.Operation);
        Assert.Equal(new byte[] { 1, 2, 3 }, (await images.GenerateImageAsync(
            runtime, new ProviderImageRequest("image-model", "edit", false, ["data:image/png;base64,AQID"], "turn"), default)).Image);
        Assert.Equal(["/v1/images/generations", "/v1/images/edits"], operations);
        var call = await fixture.Access.ReadCallAsync();
        Assert.Equal("image-model", call.Context.Model);
        Assert.Equal("images/edits", call.Context.Operation);
    }

    [Fact]
    public async Task NativeWebSearchUsesTheRemoteTransport()
    {
        string? path = null;
        string? userAgent = null;
        await using var fixture = await Fixture.CreateAsync(request =>
        {
            path = request.RequestUri!.AbsolutePath;
            userAgent = request.Headers.UserAgent.ToString();
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"output":"found","results":[]}""", Encoding.UTF8, "application/json")
            });
        });
        var provider = new OpenAIClientProvider(httpTransport: fixture.Transport);
        var runtime = new EffectiveModelRuntime("primary", "chat-model", ModelProviderProtocols.OpenAIResponses,
            "Primary", "", "https://upstream.example/v1", 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses),
            AuthMethod: ModelProviderAuthMethods.ChatGptOAuth, IsRemote: true);
        var result = await ((IProviderWebSearch)provider).SearchAsync(
            runtime, new ProviderWebSearchRequest("thread", [], new JsonObject()), default);
        Assert.Equal("found", result.Output);
        Assert.Equal("/v1/alpha/search", path);
        Assert.False(string.IsNullOrEmpty(userAgent));
        Assert.Equal("alpha/search", (await fixture.Access.ReadCallAsync()).Context.Operation);
    }

    [Fact]
    public async Task CallerRevocationAndProviderAuthorizationPreventUpstreamCalls()
    {
        await using var fixture = await Fixture.CreateAsync(_ => throw new Xunit.Sdk.XunitException("Unexpected upstream call."));
        using var other = fixture.Transport.CreateClient("forbidden", new Uri("https://upstream.example/v1"));
        var forbidden = await Assert.ThrowsAsync<ModelServiceException>(() =>
            other.PostAsync("https://upstream.example/v1/responses", new StringContent("{}")));
        Assert.Equal("provider_forbidden", forbidden.Code);
        fixture.Access.Revoked = true;
        var revoked = await Assert.ThrowsAsync<ModelServiceException>(() => fixture.Transport.GetCatalogAsync());
        Assert.Equal("client_unauthorized", revoked.Code);
    }

    [Theory]
    [InlineData(ModelProviderProtocols.OpenAIResponses)]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions)]
    [InlineData(ModelProviderProtocols.AnthropicMessages)]
    [InlineData(ModelProviderProtocols.GoogleInteractions)]
    public async Task SpentAllowanceIsATerminalFailureWithTheServiceMessage(string protocol)
    {
        const string message = "Your allowance returns on 1 January.";
        await using var fixture = await Fixture.CreateAsync(
            _ => throw new Xunit.Sdk.XunitException("Unexpected upstream call."), protocol: protocol);
        fixture.Access.Refusal = new ModelServiceException(ModelServiceErrorCodes.UsageLimitReached, message, 429);
        using var client = ChatClient(protocol, fixture.Transport, isRemote: true, fixture.Access.Endpoint);

        var exception = await Assert.ThrowsAnyAsync<Exception>(() => client.GetStreamingResponseAsync("hello").ToListAsync().AsTask());

        var failure = ((IProviderFailureClassifier)client.GetService(typeof(IProviderFailureClassifier))!).Classify(exception);
        Assert.Equal(ProviderFailureKind.UsageLimitExceeded, failure.Kind);
        Assert.True(failure.IsTerminal);
        Assert.Equal(message, failure.Message);
        Assert.Equal(1, fixture.Access.Requests);
    }

    [Theory]
    [InlineData(ModelProviderProtocols.OpenAIResponses)]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions)]
    [InlineData(ModelProviderProtocols.AnthropicMessages)]
    [InlineData(ModelProviderProtocols.GoogleInteractions)]
    public async Task LocalProvidersCallTheirOwnEndpointWhileAServiceIsConnected(string protocol)
    {
        var calls = 0;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var vendor = builder.Build();
        vendor.Run(context =>
        {
            Interlocked.Increment(ref calls);
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return Task.CompletedTask;
        });
        await vendor.StartAsync();
        using var transport = new RemoteProviderTransport(
            new ModelServiceConnection(new Uri("http://localhost/model-service/"), "caller-secret"),
            new HttpClient(new Handler((_, _) => throw new Xunit.Sdk.XunitException("The model service received a local request."))));
        using var client = ChatClient(protocol, transport, isRemote: false, vendor.Urls.Single() + "/v1");

        await Assert.ThrowsAnyAsync<Exception>(() => client.GetStreamingResponseAsync("hello").ToListAsync().AsTask());

        Assert.Equal(1, calls);
    }

    private static IChatClient ChatClient(string protocol, IProviderHttpTransport transport, bool isRemote, string endpoint)
    {
        IModelProvider provider = protocol switch
        {
            ModelProviderProtocols.AnthropicMessages => new AnthropicClientProvider(transport),
            ModelProviderProtocols.GoogleInteractions => new GoogleClientProvider(transport),
            _ => new OpenAIClientProvider(httpTransport: transport)
        };
        return provider.CreateChatClient(new EffectiveModelRuntime("primary", "test-model", protocol, "Primary",
            isRemote ? "" : "local-key", endpoint, 30, 256, ModelProviderCapabilities.ForProtocol(protocol), IsRemote: isRemote));
    }

    [Fact]
    public async Task ServiceRejectsOperationsOutsideModelApi()
    {
        await using var fixture = await Fixture.CreateAsync(_ => throw new Xunit.Sdk.XunitException("Unexpected upstream call."));
        var error = await Assert.ThrowsAsync<ModelServiceException>(() =>
            fixture.ProviderClient.GetAsync("https://upstream.example/v1/organization/api_keys"));
        Assert.Equal("operation_not_supported", error.Code);
    }

    [Fact]
    public async Task ObserverFailureDoesNotChangeResponse()
    {
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{\"usage\":{\"prompt_tokens\":4,\"completion_tokens\":2}}")
        }));
        fixture.Access.ThrowOnUsage = true;
        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/chat/completions", new StringContent("{}"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("prompt_tokens", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions, "https://api.deepseek.com/v1")]
    [InlineData(ModelProviderProtocols.AnthropicMessages, "https://api.deepseek.com/anthropic")]
    public async Task DeepSeekSearchUsesServerCredentialsAndCanonicalEndpoint(string protocol, string endpoint)
    {
        string? path = null;
        await using var fixture = await Fixture.CreateAsync(request =>
        {
            path = request.RequestUri!.ToString();
            Assert.Equal("Bearer upstream-secret", request.Headers.Authorization!.ToString());
            Assert.False(request.Headers.Contains("x-api-key"));
            Assert.DoesNotContain("caller-secret", request.Headers.ToString());
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"results":[]}""", Encoding.UTF8, "application/json")
            });
        }, endpoint, protocol);
        using var client = fixture.Transport.CreateClient("primary", new Uri(endpoint));
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint + "/tools/search")
        {
            Content = new StringContent("""{"query":"test","count":5,"need_content":false}""", Encoding.UTF8, "application/json")
        };
        request.Headers.TryAddWithoutValidation("x-api-key", "worker-secret");
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("https://api.deepseek.com/v1/tools/search", path);
        Assert.Equal("tools/search", (await fixture.Access.ReadCallAsync()).Context.Operation);
        var description = ModelServiceProviderCatalog.Describe(
            (await fixture.Access.GetProvidersAsync(new ModelServiceCaller("stack-a"), default))[0], []);
        Assert.Equal("deepseek", description.WebSearchBackend);
        Assert.DoesNotContain("upstream-secret", System.Text.Json.JsonSerializer.Serialize(description));
    }

    [Fact]
    public async Task DeepSeekAnthropicModelListingUsesCanonicalModelsEndpoint()
    {
        string? path = null;
        const string endpoint = "https://api.deepseek.com/anthropic";
        await using var fixture = await Fixture.CreateAsync(request =>
        {
            path = request.RequestUri!.ToString();
            Assert.Equal("Bearer upstream-secret", request.Headers.Authorization!.ToString());
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"object":"list","data":[{"id":"deepseek-chat"}]}""", Encoding.UTF8, "application/json")
            });
        }, endpoint, ModelProviderProtocols.AnthropicMessages);
        using var client = fixture.Transport.CreateClient("primary", new Uri(endpoint));
        using var response = await client.GetAsync(endpoint + "/v1/models?limit=1000");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("https://api.deepseek.com/models", path);
        Assert.Equal("v1/models", (await fixture.Access.ReadCallAsync()).Context.Operation);
        Assert.Contains("deepseek-chat", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task DeepSeekSearchIsRejectedForOtherProviders()
    {
        await using var fixture = await Fixture.CreateAsync(_ => throw new Xunit.Sdk.XunitException("Unexpected upstream call."));
        var error = await Assert.ThrowsAsync<ModelServiceException>(() =>
            fixture.ProviderClient.PostAsync("https://upstream.example/v1/tools/search", new StringContent("{}")));
        Assert.Equal("operation_not_supported", error.Code);
    }

    [Fact]
    public async Task CancellingDeepSeekSearchStopsTheUpstreamRequest()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var stopped = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var fixture = await Fixture.CreateAsync(_ => throw new InvalidOperationException(),
            "https://api.deepseek.com/v1", cancellableSend: async (_, token) =>
            {
                started.SetResult();
                try { await Task.Delay(Timeout.Infinite, token); }
                finally { stopped.TrySetResult(); }
                throw new InvalidOperationException();
            });
        using var client = fixture.Transport.CreateClient("primary", new Uri("https://api.deepseek.com/v1"));
        using var cancellation = new CancellationTokenSource();
        var sending = client.PostAsync("https://api.deepseek.com/v1/tools/search", new StringContent("{}"), cancellation.Token);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await cancellation.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => sending);
        await stopped.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }

    [Theory]
    [InlineData("gpt-6-luna", "priority", "fast", false, 2)]
    [InlineData("gpt-5.5", "priority", "default", true, 2.5)]
    [InlineData("gpt-5.5", "priority", null, true, 2.5)]
    public async Task CompletionCostUsesTheSameCalculatorWithTheEffectiveServiceTier(
        string model, string requestTier, string? responseTier, bool codex, double multiplier)
    {
        var terminal = new JsonObject
        {
            ["service_tier"] = responseTier,
            ["usage"] = new JsonObject
            {
                ["input_tokens"] = 1_000_000,
                ["output_tokens"] = 100_000,
                ["input_tokens_details"] = new JsonObject { ["cached_tokens"] = 200_000, ["cache_write_tokens"] = 100_000 }
            }
        };
        var stream = "data: " + new JsonObject { ["type"] = "response.completed", ["response"] = terminal }.ToJsonString() + "\n\n";
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(stream, Encoding.UTF8, "text/event-stream")
        }), authMethod: codex ? ModelProviderAuthMethods.ChatGptOAuth : ModelProviderAuthMethods.ApiKey);
        var runtime = new EffectiveModelRuntime("primary", model, ModelProviderProtocols.OpenAIResponses,
            "Primary", "", "https://upstream.example/v1", 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses));
        using var pipeline = ProviderPipelineOptionsScope.Push(new(runtime, null, null, false, "standard", false, null));
        using var tier = ProviderRequestServiceTierScope.Push(requestTier);

        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/responses", new StringContent("{}"));

        Assert.Equal(stream, await response.Content.ReadAsStringAsync());
        var call = await fixture.Access.ReadCallAsync();
        Assert.Equal(new ProviderHttpUsage(1_000_000, 100_000, 200_000, 100_000), call.Usage);
        var pricing = model == "gpt-5.5"
            ? new ModelPricing(5m, 30m, 0.5m)
            : new ModelPricing(0.1m, 0.5m, 0.01m, 0.125m);
        Assert.Equal(ModelCostCalculator.Resolve(pricing, call.Usage, (decimal)multiplier), call.CostUsd);
        Assert.NotNull(call.CostUsd);
    }

    [Theory]
    [InlineData(false, "0")]
    [InlineData(false, "0.0375")]
    [InlineData(true, "0")]
    [InlineData(true, "0.0375")]
    public async Task ReportedAmountOverridesCatalogAndTierInJsonAndStreams(bool stream, string amount)
    {
        var json = "{\"service_tier\":\"priority\",\"usage\":{\"input_tokens\":1000000,\"cost\":" + amount + "}}";
        var body = stream ? "data: {\"type\":\"response.completed\",\"response\":" + json + "}\n\n" : json;
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, stream ? "text/event-stream" : "application/json")
        }));
        var runtime = new EffectiveModelRuntime("primary", "gpt-5.5", ModelProviderProtocols.OpenAIResponses,
            "Primary", "", "https://upstream.example/v1", 30, null,
            ModelProviderCapabilities.ForProtocol(ModelProviderProtocols.OpenAIResponses));
        using var pipeline = ProviderPipelineOptionsScope.Push(new(runtime, null, null, false, "standard", false, null));
        using var tier = ProviderRequestServiceTierScope.Push("priority");

        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/responses", new StringContent("{}"));

        Assert.Equal(body, await response.Content.ReadAsStringAsync());
        Assert.Equal(decimal.Parse(amount, System.Globalization.CultureInfo.InvariantCulture), (await fixture.Access.ReadCallAsync()).CostUsd);
    }

    [Theory]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions, "chat/completions", "gpt-5.5", 5)]
    [InlineData(ModelProviderProtocols.OpenAIResponses, "chat/completions", "gpt-5.5", 5)]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions, "responses", "gpt-5.5", 12.5)]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions, "responses/compact", "gpt-5.5", 12.5)]
    [InlineData(ModelProviderProtocols.AnthropicMessages, "v1/messages", "claude-opus-5-5", 4)]
    public async Task CostAdjustmentsFollowTheActualOperationNotTheProviderDefault(string protocol, string operation, string model, double expected)
    {
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{\"service_tier\":\"priority\",\"usage\":{\"input_tokens\":1000000}}", Encoding.UTF8, "application/json")
        }), protocol: protocol);
        var runtime = new EffectiveModelRuntime("primary", model, protocol, "Primary", "", "https://upstream.example/v1",
            30, null, ModelProviderCapabilities.ForProtocol(protocol));
        using var pipeline = ProviderPipelineOptionsScope.Push(new(runtime, null, null, false, "fast", false, null));
        using var tier = ProviderRequestServiceTierScope.Push("priority");

        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/" + operation, new StringContent("{}"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal((decimal)expected, (await fixture.Access.ReadCallAsync()).CostUsd);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("0")]
    [InlineData("0.025")]
    public async Task FallbackRequiresReportedCostEvenWithAKnownRequestPrice(string? amount)
    {
        var cost = amount is null ? "" : $",\"cost\":{amount}";
        var body = $$$"""
            {"usage":{"input_tokens":7,"output_tokens":4,"iterations":[
              {"type":"message","model":"first","input_tokens":3,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
              {"type":"fallback_message","model":"second","input_tokens":7,"output_tokens":4,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}
            ]{{{cost}}} }}
            """;
        const string protocol = ModelProviderProtocols.AnthropicMessages;
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json")
        }), protocol: protocol);
        var runtime = new EffectiveModelRuntime("primary", "claude-opus-5-5", protocol, "Primary", "", "https://upstream.example/v1",
            30, null, ModelProviderCapabilities.ForProtocol(protocol));
        using var pipeline = ProviderPipelineOptionsScope.Push(new(runtime, null, null, false, "standard", false, null));
        using var response = await fixture.ProviderClient.PostAsync(runtime.EndPoint + "/v1/messages", new StringContent("{}"));
        response.EnsureSuccessStatusCode();
        var call = await fixture.Access.ReadCallAsync();
        Assert.Equal(10, call.Usage?.InputTokens);
        Assert.Equal(amount is null ? (decimal?)null : decimal.Parse(amount, System.Globalization.CultureInfo.InvariantCulture), call.CostUsd);
    }

    [Fact]
    public async Task UnknownPriceRemainsUnknownInsteadOfZero()
    {
        await using var fixture = await Fixture.CreateAsync(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{\"usage\":{\"input_tokens\":100}}", Encoding.UTF8, "application/json")
        }));

        using var response = await fixture.ProviderClient.PostAsync("https://upstream.example/v1/responses", new StringContent("{}"));

        var call = await fixture.Access.ReadCallAsync();
        Assert.NotNull(call.Usage);
        Assert.Null(call.CostUsd);
    }

    private sealed class Fixture(WebApplication app, HttpClient client, Access access, RemoteProviderTransport transport) : IAsyncDisposable
    {
        public Access Access => access;
        public RemoteProviderTransport Transport => transport;
        public HttpClient ProviderClient { get; } = transport.CreateClient("primary", new Uri("https://upstream.example/v1"));
        public static async Task<Fixture> CreateAsync(Func<HttpRequestMessage, Task<HttpResponseMessage>> send,
            string endpoint = "https://upstream.example/v1", string protocol = ModelProviderProtocols.OpenAIResponses,
            Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? cancellableSend = null,
            string authMethod = ModelProviderAuthMethods.ApiKey)
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseTestServer();
            var access = new Access { Endpoint = endpoint, Protocol = protocol, AuthMethod = authMethod };
            builder.Services.AddSingleton<IModelServiceAccess>(access);
            builder.Services.AddSingleton<IModelServiceObserver>(access);
            builder.Services.AddDotCraftModelService();
            builder.Services.AddHttpClient("DotCraft.ModelService.Upstream").ConfigurePrimaryHttpMessageHandler(() => new Handler(cancellableSend ?? ((request, _) => send(request))));
            var app = builder.Build();
            app.MapDotCraftModelService();
            await app.StartAsync();
            var client = app.GetTestClient();
            var transport = new RemoteProviderTransport(new ModelServiceConnection(new Uri("http://localhost/model-service/"), "caller-secret"), client);
            return new Fixture(app, client, access, transport);
        }
        public async ValueTask DisposeAsync()
        {
            transport.Dispose();
            client.Dispose();
            await app.DisposeAsync();
        }
    }

    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => send(request, cancellationToken);
    }

    private sealed class Access : IModelServiceAccess, IModelServiceObserver
    {
        public ModelServiceProvider? Provider { get; set; }
        public string Endpoint { get; init; } = "https://upstream.example/v1";
        public string Protocol { get; init; } = ModelProviderProtocols.OpenAIResponses;
        public string AuthMethod { get; init; } = ModelProviderAuthMethods.ApiKey;
        public bool Revoked { get; set; }
        public bool ThrowOnUsage { get; set; }
        public ModelServiceException? Refusal { get; set; }
        public int Requests { get; private set; }
        private readonly Channel<ModelServiceCall> _calls = Channel.CreateUnbounded<ModelServiceCall>();
        public Task<ModelServiceCall> ReadCallAsync() =>
            _calls.Reader.ReadAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(5));
        public ValueTask<ModelServiceCaller?> AuthenticateAsync(HttpContext context, CancellationToken cancellationToken) =>
            ValueTask.FromResult(!Revoked && context.Request.Headers.Authorization == "Bearer caller-secret" ? new ModelServiceCaller("stack-a") : null);
        public Task<IReadOnlyList<ModelServiceProvider>> GetProvidersAsync(ModelServiceCaller caller, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ModelServiceProvider>>([ConfiguredProvider()]);

        public Task<ModelServiceProvider?> GetProviderAsync(ModelServiceCaller caller, string providerId, CancellationToken cancellationToken)
        {
            var provider = ConfiguredProvider();
            return Task.FromResult<ModelServiceProvider?>(providerId == provider.Description.Id ? provider : null);
        }

        private ModelServiceProvider ConfiguredProvider() => Provider ?? new(
            new RemoteModelProvider("primary", "Primary", Protocol, Endpoint, AuthMethod, true, true, new ProviderAuthenticationStatus(true)),
            new EffectiveModelRuntime("primary", "", Protocol, "Primary", "upstream-secret",
                Endpoint, 30, null, ModelProviderCapabilities.ForProtocol(Protocol), AuthMethod: AuthMethod));
        public ValueTask<IDisposable?> BeginRequestAsync(ModelServiceCaller caller, ModelServiceRequestContext request, CancellationToken cancellationToken)
        {
            Requests++;
            return Refusal is null ? ValueTask.FromResult<IDisposable?>(null) : throw Refusal;
        }
        public ValueTask OnCompletedAsync(ModelServiceCall call, CancellationToken cancellationToken)
        {
            _calls.Writer.TryWrite(call);
            if (ThrowOnUsage)
                throw new IOException("Usage store unavailable.");
            return ValueTask.CompletedTask;
        }
    }
}
