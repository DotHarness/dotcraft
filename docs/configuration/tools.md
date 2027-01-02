# Tools

Limits and switches for the built-in tools. What the agent may touch is set in [Permissions](./permissions).

## Files and shell

| Field | Description | Default |
|---|---|---|
| `Tools.File.MaxFileSize` | Max readable file size in bytes | `10485760` |
| `Tools.File.RipgrepPath` | Optional `rg` path; empty tries `DOTCRAFT_RG_PATH`, `PATH`, then fallback | `""` |
| `Tools.File.SearchTimeoutSeconds` | Max `GrepFiles` content-search time before timeout | `30` |
| `Tools.Shell.Timeout` | Seconds the agent waits for a command before stopping it. A command still running after `Tools.Shell.Background.ForegroundBudgetMs` is instead returned to the agent and keeps running until it exits or is stopped, unless background terminals are disabled | `300` |
| `Tools.Shell.MaxOutputLength` | Max shell output length in characters | `10000` |

## Background terminals

| Field | Description | Default |
|---|---|---|
| `Tools.Shell.Background.Enabled` | Enable background terminal sessions | `true` |
| `Tools.Shell.Background.ForegroundBudgetMs` | How long the agent waits for a command before it continues in the background. A message you send while it waits moves it to the background at once | `120000` |
| `Tools.Shell.Background.DefaultYieldTimeMs` | Default wait when `waitFor` is set on a background launch with `yieldTimeMs` omitted (otherwise `runInBackground: true` returns immediately) | `10000` |
| `Tools.Shell.Background.MaxYieldTimeMs` | Maximum wait for a background command to return, and for a background-session read or write | `300000` |
| `Tools.Shell.Background.MaxSessionsPerThread` | Maximum concurrent background terminals per chat | `8` |
| `Tools.Shell.Background.MaxSessionsPerWorkspace` | Maximum concurrent background terminals in one workspace | `32` |
| `Tools.Shell.Background.IdleTimeoutSeconds` | Reserved; not currently enforced by the background terminal service | `1800` |
| `Tools.Shell.Background.OutputMaxBytes` | Reserved; not currently enforced by the background terminal service | `67108864` |
| `Tools.Shell.Background.OutputRetentionDays` | Retention window for completed or lost terminal metadata and output; running terminals are excluded | `7` |
| `Tools.Shell.Background.StallWatchdogSeconds` | Seconds of silence after a prompt-like line, such as `(y/n)`, before a running command is reported as waiting for input. `0` turns this off | `45` |
| `Tools.Shell.Background.DefaultReadMaxOutputChars` | Default maximum characters returned in a terminal snapshot | `10000` |

## Background tasks

Background commands, subagents, and workflows report back to the agent when they finish.

| Field | Description | Default |
|---|---|---|
| `Tools.BackgroundTasks.CompletionDelivery` | `wake` tells the agent when a background command, subagent, or workflow it started finishes, starting a new turn if the chat is idle. `off` holds the notice until the agent's next turn | `wake` |

## Web

| Field | Description | Default |
|---|---|---|
| `Tools.Web.MaxChars` | Max chars for web fetch | `50000` |
| `Tools.Web.Timeout` | Web request timeout in seconds | `30` |
| `Tools.Web.MaxResponseBytes` | Max bytes read from a fetched page; longer pages are truncated | `5000000` |
| `Tools.Web.SearchMaxResults` | Default search result count | `5` |
| `Tools.Web.SearchProvider` | `Auto` / `Exa` / `Bing` / `DeepSeek` / `ChatGPT` / `Keenable` / `TinySearch` / `Automatio` | `Auto` |
| `Tools.Web.ExaApiKey` | Your Exa API key; empty uses `EXA_API_KEY`, and without either Exa search uses the free, rate-limited endpoint | `""` |
| `Tools.Web.KeenableApiKey` | Your Keenable API key. Empty uses `KEENABLE_API_KEY`, and without either Keenable search uses the free, rate-limited endpoint | `""` |
| `Tools.Web.TinySearchApiKey` | Your TinySearch API key. Empty reads `TINYFISH_API_KEY` | `""` |
| `Tools.Web.AutomatioApiKey` | Your Automatio API key. Empty reads `AUTOMATIO_API_KEY` | `""` |
| `Tools.Web.DeepSeekCredentialSource` | `Provider` reuses an existing provider. `ApiKey` uses an independent search key | `Provider` |
| `Tools.Web.DeepSeekProvider` | Provider id to reuse. Empty prefers the current eligible provider, then the only available DeepSeek provider | `""` |
| `Tools.Web.DeepSeekApiKey` | Independent search key in `ApiKey` mode. Empty reads `DEEPSEEK_API_KEY` | `""` |

In Desktop, choose a search service under **Settings → Model providers → Web search**. Automatic mode searches with DeepSeek through the chat's provider when it is an authenticated official DeepSeek provider, and uses Exa otherwise. The DeepSeek credential settings apply only when DeepSeek is selected. An explicit Exa, Bing, DeepSeek, ChatGPT, Keenable, TinySearch, or Automatio selection takes precedence outside ChatGPT subscription chats. Automatic mode never chooses ChatGPT, Keenable, or TinySearch.

### Search with DeepSeek

Select **DeepSeek** to use its search with any chat model. By default, DotCraft reuses your existing DeepSeek provider without asking for its API key again. It prefers the current eligible provider, or the only available provider. When you have more than one DeepSeek provider, the settings ask which one to use. Providers using the official OpenAI-compatible or Anthropic-compatible DeepSeek endpoint are supported. Third-party model gateways do not qualify.

For an independent search account, choose **API key** under **DeepSeek credentials** and enter it or set `DEEPSEEK_API_KEY`:

```json
{
  "Tools": {
    "Web": {
      "SearchProvider": "DeepSeek",
      "DeepSeekCredentialSource": "ApiKey",
      "DeepSeekApiKey": "your-deepseek-api-key"
    }
  }
}
```

Remote model service providers also reuse their server-side credentials when the service advertises DeepSeek search support. Upgrade the service if the provider is unavailable for search. Search calls are billed separately according to [DeepSeek pricing](https://api-docs.deepseek.com/zh-cn/guides/search/). Web fetch continues to download pages directly.

### Search with Keenable

Select **Keenable** to search right away using its free, IP-rate-limited public endpoint without an API key. Keyless requests share per-second, hourly, and monthly per-IP limits and send a fixed `X-Keenable-Title: DotCraft` header that names the app and carries no user data.

To lift the keyless limits, enter a Keenable API key or set `KEENABLE_API_KEY`:

```json
{
  "Tools": {
    "Web": {
      "SearchProvider": "Keenable",
      "KeenableApiKey": "your-keenable-api-key"
    }
  }
}
```

### Search with TinySearch

Select **TinySearch** and enter a TinySearch API key from the [TinyFish dashboard](https://agent.tinyfish.ai/api-keys), or set `TINYFISH_API_KEY`. Without a key, search reports an error and does not send a request. Searches send no location or language, so TinySearch uses its defaults (US, English). Requests also carry a fixed `X-TF-Client-Name: DotCraft` header that names the app and carries no user data.

```json
{
  "Tools": {
    "Web": {
      "SearchProvider": "TinySearch",
      "TinySearchApiKey": "your-tinysearch-api-key"
    }
  }
}
```

### Search with Automatio

Select **Automatio** and enter an API key from the [Automatio dashboard](https://automatio.ai/integrations?tab=api-keys), or set `AUTOMATIO_API_KEY`. Without a key, search reports an error and does not send a request. Each search sends only the query and uses credits from your Automatio account.

```json
{
  "Tools": {
    "Web": {
      "SearchProvider": "Automatio",
      "AutomatioApiKey": "your-automatio-api-key"
    }
  }
}
```

### Web search with a ChatGPT subscription

When the chat uses a provider that [signs in with ChatGPT](./models#sign-in-with-chatgpt), web search runs through your subscription's search service as the `web.run` tool instead of `WebSearch`. It can search, open and read pages, and look up finance, weather, sports, and time data, and the answer cites the pages it used. The generic search provider, credential, and result-count settings do not apply to it. `WebFetch` is unchanged and keeps using the settings above.

To search through the same subscription while chatting with another provider, select **ChatGPT** as the search service. It becomes available once a ChatGPT provider is signed in, and it searches with the model you last chose for that provider. Only the search query is sent to ChatGPT, and each search counts toward your subscription's usage. The model still calls `WebSearch`, which returns titles, URLs, and snippets as it does with the other services.

## Tool results

| Field | Description | Default |
|---|---|---|
| `Tools.ResultLimits.MaxToolResultChars` | Default tool result length in characters before the result spills to disk; `0` removes the limit for tools that use the global default | `50000` |
| `Tools.ResultLimits.SpillPreviewLines` | Head and tail lines kept in the preview when a result spills to disk; the preview is capped at 2,000 characters | `40` |

The results of one round of tool calls together hold at most 200,000 characters. When a round goes over, its largest results spill to disk the same way until it fits.

## Image generation

| Field | Description | Default |
|---|---|---|
| `Tools.ImageGeneration.Enabled` | Lets the agent generate and edit images with supported OpenAI providers or model backend plugins | `true` |
| `Tools.ImageGeneration.Provider` | Provider id that generates images. Empty uses the chat's provider | Empty |
| `Tools.ImageGeneration.Model` | Image model used by OpenAI providers. Model backend plugins choose their own | `gpt-image-2` |
| `Tools.ImageGeneration.MaxReferenceImages` | Maximum reference images one edit can use, from `1` to `5`. Some backend plugins allow fewer | `5` |

Generated images are saved under the Agent data directory at `generated_images/<threadId>/<callId>.png`. When connected to a remote computer, files are saved to the remote workspace’s `.craft/generated_images/<threadId>/<callId>.png` instead. If saving fails, the chat still displays the generated image and reports the storage failure.

With a supported provider, ask DotCraft to generate an image, or to edit an attached, local, or previously generated one, in a normal chat. DotCraft calls the OpenAI Images API, saves the PNG, and shows the image inline in clients that render rich content.

Two switches gate the `image_gen.imagegen` tool, and both must be true: the global `Tools.ImageGeneration.Enabled`, and the image provider's own `SupportsImageGeneration`. The image provider must also use an OpenAI protocol. Omitting the provider field leaves ChatGPT OAuth and the official OpenAI API-key endpoint enabled, and other endpoints disabled. Enable another endpoint only once you know it serves `images/generations` and `images/edits`.

The image provider is the chat's provider unless `Tools.ImageGeneration.Provider` names another one. Set it to keep image generation available while you chat through a provider without an Images API, such as an Anthropic or a custom OpenAI-compatible endpoint:

```json
{
  "Tools": {
    "ImageGeneration": {
      "Provider": "openai"
    }
  }
}
```

If the named provider is missing or cannot generate images, the tool is not offered; DotCraft does not fall back to the chat's provider.

## Code mode

| Field | Description | Default |
|---|---|---|
| `Tools.CodeMode.Mode` | Scripted tool calls: `only`, `on`, or `off` | `only` |

`Tools.CodeMode.Mode` controls scripted tool calls. The `CodeMode` tool runs one JavaScript program that calls the chat's other tools and returns only what the model needs, so batches of calls take one model round trip and large intermediate results stay out of context. With `only`, every tool a script can call leaves the model's direct tool list and is reached through `CodeMode`. `on` adds `CodeMode` and keeps every tool directly callable, and `off` removes it. In Desktop, change it under **Settings › Personalization › Tools**.

Scripts run in a worker process started from the DotCraft executable. If the worker cannot start, `on` falls back to direct tools, while `only` fails the turn with `code_mode_unavailable`; use `on` or `off` where the host cannot launch it.
