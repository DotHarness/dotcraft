# 配置模型 Provider

DotCraft Harness 内置 OpenAI、Anthropic、Google、OpenRouter 与 DeepSeek 集成。Host 通过 `AppConfig` 选择 Provider 和模型，再把最终生效的配置传给 [`AddDotCraftHarness`](./)。

## 配置 OpenAI

使用同一个稳定的 Provider ID 定义 Provider 记录与模型偏好：

```csharp
using DotCraft.Configuration;

const string providerId = "openai";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "gpt-5.1"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "OpenAI",
            Protocol = ModelProviderProtocols.OpenAIResponses,
            ApiKey = Environment.GetEnvironmentVariable("OPENAI_API_KEY")
                ?? throw new InvalidOperationException("Set OPENAI_API_KEY.")
        }
    }
};
```

端点实现 Chat Completions 协议时用 `ModelProviderProtocols.OpenAIChatCompletions`，实现 Responses 协议时用 `ModelProviderProtocols.OpenAIResponses`。

## 用 ChatGPT 订阅认证

OpenAI Provider 还支持第二种认证方式。`AuthMethod = "chatgptOAuth"` 用 OpenAI 的 Sign in with ChatGPT 流程代替静态 API key，请求以 ChatGPT 订阅账号的身份认证：

```csharp
appConfig.Providers["openai"] = new AppConfig.ModelProviderConfig
{
    DisplayName = "OpenAI (ChatGPT)",
    Protocol = ModelProviderProtocols.OpenAIResponses,
    AuthMethod = ModelProviderAuthMethods.ChatGptOAuth
};
```

这种模式下 Provider 的解析规则不同：

- 协议必须是 OpenAI 协议。`anthropic-messages` 搭配 `chatgptOAuth` 会在解析 Provider 时抛出 `ModelProviderConfigurationException`，最终生效的协议始终是 `openai-responses`。
- `ApiKey` 与 `EndPoint` 会被忽略，请求发往 ChatGPT 后端 `https://chatgpt.com/backend-api/codex`。
- 每个请求都会附带最新的 access token，来自用户数据目录下 `auth.json` 中保存的 token 包。token 自动刷新，收到 `401` 时会先采用其他进程轮换后的凭据，再向签发方刷新。

登录只需一次，且发生在 Provider 配置之外。与 OpenAI Provider 一同注册的 `IOpenAIAuthService` 通过 `LoginAsync` 执行 PKCE 浏览器登录并持久化 token。装有 DotCraft 应用的机器上，`dotcraft auth login <provider-id>` 为已配置为 `chatgptOAuth` 的 Provider 完成同样的事。登录从不写入配置，账号 id 与订阅档位来自已保存的 token，一次登录即可供本机所有 `chatgptOAuth` Provider 使用。用 `LogoutAsync` 或 `dotcraft auth logout <provider-id>` 退出登录会删除这些 Provider 共用的 token，Provider 配置保持不变。

## 配置 Anthropic

Anthropic 使用相同的 Provider 注册表与偏好结构：

```csharp
const string providerId = "anthropic";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "claude-sonnet-4-5"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "Anthropic",
            Protocol = ModelProviderProtocols.AnthropicMessages,
            ApiKey = Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY")
                ?? throw new InvalidOperationException("Set ANTHROPIC_API_KEY.")
        }
    }
};
```

`EndPoint` 为空时会使用所选协议的内置默认端点。

## 配置 Google Gemini

Google 使用原生 Gemini Interactions API（`google-interactions`），默认端点为 `https://generativelanguage.googleapis.com/v1`：

```csharp
const string providerId = "google";

var appConfig = new AppConfig
{
    ProviderId = providerId,
    ProviderPreferences =
    {
        [providerId] = new ModelPreference
        {
            Model = "gemini-4-hydrogen"
        }
    },
    Providers =
    {
        [providerId] = new AppConfig.ModelProviderConfig
        {
            DisplayName = "Google",
            Protocol = ModelProviderProtocols.GoogleInteractions,
            ApiKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY")
                ?? throw new InvalidOperationException("Set GEMINI_API_KEY.")
        }
    }
};
```

如需调用 preview 模型或仅限 `v1beta` 的能力，可将 `EndPoint` 设为 `https://generativelanguage.googleapis.com/v1beta`。请求以 `store: false` 无状态方式执行，支持流式思考、工具调用以及跨轮次 thought signature 回放。自定义 Runtime 宿主通过 `services.AddGoogleModelProvider()` 注册该集成。

## 配置 OpenRouter

Harness 已包含 `openrouter` backend。自定义 Runtime 宿主在注册 Runtime 时调用
`services.AddOpenRouterModelProvider()`。将 `BackendId` 配置为 `openrouter`，`Protocol` 配置为 `auto`，
并提供 API key 或使用 `openrouterOAuth` 认证。

自动路由会选择模型支持的协议。设置固定的 `Protocol` 可显式选择协议。
`BackendSettings` 接受 `order`、`only`、`ignore`、`sort`、`allow_fallbacks` 和 `require_parameters`。

在仓库根目录运行 `dotnet run scripts/update-model-catalog.cs`，更新内置 OpenRouter 目录和
模型官方基准价。追加 `-- --pricing-only` 可仅更新基准价。

## 使用兼容端点

如果 OpenAI 兼容或 Anthropic 兼容的 Provider 由其他服务转发，可以设置 `EndPoint`：

```csharp
appConfig.Providers["company-models"] = new AppConfig.ModelProviderConfig
{
    DisplayName = "Company models",
    Protocol = ModelProviderProtocols.OpenAIChatCompletions,
    ApiKey = secretStore.Get("company-models"),
    EndPoint = "https://models.example.com/v1"
};

appConfig.ProviderId = "company-models";
appConfig.ProviderPreferences["company-models"] = new ModelPreference
{
    Model = "engineering-agent"
};
```

端点必须实现 `Protocol` 选中的协议。自定义 Provider ID 只是给配置记录起名，不会定义新的传输协议——可选协议仅限上面列出的内置协议。

## 为单个 Thread 选择模型

新建 Thread 时会捕获当前 workspace 最终生效的 Provider 与模型。用 `ThreadConfiguration` 可以只为这一个 Thread 覆盖它们：

```csharp
var thread = await sessions.CreateThreadAsync(
    identity,
    new ThreadConfiguration
    {
        ProviderId = "anthropic",
        Model = "claude-sonnet-4-5"
    },
    ct: cancellationToken);
```

Host 配置发生变化时，不会改写已有 Thread 的模型快照。

> [!TIP]
> 不要在 workspace 配置中保存 API key。请在 Host 中解析 Secret，并在组合前构造最终生效的 `AppConfig`。

## Provider 注册

`AddDotCraftHarness` 以幂等方式注册所有内置 Provider 实现，重复注册不会产生重复项。

每个协议只能有一个 `IModelProvider`。同一协议出现多个实现时，Runtime 会在组合期间抛错，Host 启动失败。

## 相关文档

- [配置与路径](./configuration-paths)——应用如何在注册之前准备最终生效的 `AppConfig`。
- [线程与轮次](./threads-turns)——Thread 在哪一步捕获 Provider 与模型快照。

## 连接模型服务

在 Harness 选项中设置连接，通过普通配置选择 provider ID 和模型。服务中的 provider 与 `AppConfig` 中的 provider 同时可用，只有使用服务 provider 的请求才会发往服务。

```csharp
using DotCraft.Agents.Remote;
using DotCraft.Harness;

builder.Services.AddDotCraftHarness(appConfig, options =>
{
    options.WorkspacePath = workspacePath;
    options.UserDataPath = userDataPath;
    options.ModelService = new ModelServiceConnection(
        new Uri("https://models.example/model-service/"),
        Environment.GetEnvironmentVariable("MODEL_SERVICE_TOKEN")!,
        Id: "team");
});
```

设置 `Id` 后，服务 provider 的 ID 以它开头，例如 `team:openai`。未设置时，provider 沿用服务端的 ID，并在连接期间替换同名的本地 provider。

不设置 `options.ModelService` 时，使用用户配置中的 `ModelService`。`Endpoint` 和 `Token` 必填，`Id` 和 `DisplayName` 可选。工作区配置不能设置此项。通过 `config/batchWrite` 写入的更改无需重启即可生效。选项中设置的连接优先于配置中的连接。

Harness 包含远程传输，原生历史、工具、重试和会话持久化由 Runtime 管理。提供商配置和客户端凭据操作见[部署模型服务](../../self-hosting/model-service)。

## 嵌入服务

在 ASP.NET Core 宿主中引用 `DotCraft.ModelService`，注册负责调用方授权和上游快照的 `IModelServiceAccess`。文件实现使用与 CLI 相同的状态目录：

```csharp
using DotCraft.ModelService;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<IModelServiceAccess>(new FileModelServiceAccess("model-state"));
builder.Services.AddDotCraftModelService();
var app = builder.Build();
app.MapDotCraftModelService();
await app.RunAsync();
```

自行实现 `IModelServiceAccess` 时，在 `GetProviderAsync` 中根据提供商配置和调用方授权查找推理目标，不要根据可用提供商目录判断。提供商未配置或调用方无权使用时，返回 `null`。已授权的提供商无法提供推理时，抛出状态为 `503`、错误码为 `backend_unavailable` 的 `ModelServiceException`。

服务注册不创建工作区、Session 或工具。通过 `IModelServiceObserver` 接收每次 HTTP 调用的完成状态、规范化用量和可空 decimal 金额 `ModelServiceCall.CostUsd`。有上游美元金额时优先采用，包括明确的零，否则按内置模型目录及 OpenAI 服务档位估值。金额缺失表示该调用无法定价。回调失败不改变模型响应。数据库存储的订阅为每个凭据身份绑定一个 `OpenAIAuthManager`，实现 `IOpenAITokenStore`，其中 `TryReplace` 需要原子写入轮换后的令牌。
