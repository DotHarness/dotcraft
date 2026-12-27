# 部署模型服务

让 Oratorio、机器人和其他 DotCraft Runtime 共用模型提供商。模型服务保存 API key 和 ChatGPT 登录凭据，每个 Runtime 使用独立、可撤销的客户端凭据连接。

## 启动服务

从 DotCraft 源码目录复制 Compose 模板：

```bash
cp -r docker/model-service /opt/dotcraft-models
cd /opt/dotcraft-models
mkdir -p state
cp config.example.json state/config.json
```

示例配置使用名为 `openai` 的 ChatGPT 提供商。使用 API key 时，编辑 `state/config.json`：

```json
{
  "Providers": {
    "openai": {
      "Protocol": "openai-responses",
      "ApiKey": "$OPENAI_API_KEY"
    }
  }
}
```

在该部署的 `.env` 中填写密钥：

```dotenv
OPENAI_API_KEY=your-openai-api-key
```

Compose 模板会将 `OPENAI_API_KEY` 传入 model-service 容器。其他提供商使用的环境变量，需要在 `docker-compose.yml` 中该服务的 `environment` 下添加对应条目。

使用 ChatGPT 时，在有浏览器的电脑上转发回调端口：

```bash
ssh -N -L 1455:localhost:1455 -L 1457:localhost:1457 user@model-host
```

在 Linux 服务器上运行：

```bash
docker compose --profile auth run --rm auth
```

在浏览器中打开输出的链接并完成登录。登录凭据保存在 `state/credentials` 中。

在此部署的 `.env` 中，将 `MODEL_SERVICE_PUBLISH_HOST` 设置为服务器的私有网络地址，然后启动服务：

```bash
docker compose up -d model-service
```

默认端口为 `8090`。跨不可信网络连接时，在反向代理上配置 HTTPS。

如果插件支持模型服务，将它安装到 `state/plugins`，并按插件说明配置提供商。启动服务或运行需要该插件的命令时，为插件及其必需依赖分别传入 `--plugin <id>`。启动前，用同一个状态目录和相同的插件参数运行 `plugin trust <id>`。受信任的插件以服务进程的权限运行。

## 使用 OpenRouter

在 `state/config.json` 中添加 OpenRouter 提供商，并将其环境变量传入容器：

```json
{
  "Providers": {
    "router": {
      "BackendId": "openrouter",
      "Protocol": "auto",
      "ApiKey": "${OPENROUTER_API_KEY}"
    }
  }
}
```

使用浏览器登录时，将 `ApiKey` 替换为 `"AuthMethod": "openrouterOAuth"`，然后运行：

```bash
docker compose run --rm model-service dotcraft model-service --state /state \
  auth login --provider router --no-browser
```

在浏览器中打开输出的链接，将完整回调 URL 粘贴回终端。在下方创建客户端凭据时使用
`--provider router`，然后在连接的 Stack 中选择 `router` 和完整的 OpenRouter 模型 ID。

## 连接 Stack

为每个 Runtime 创建凭据。命令会输出客户端 ID，并将凭据写入文件：

```bash
docker compose run --rm model-service dotcraft model-service --state /state \
  client create --name oratorio --provider openai --output /state/oratorio.token
```

将 `state/oratorio.token` 复制到运行 Stack 的机器，然后初始化部署：

```bash
dotcraft stack init --dir /opt/oratorio-stack --no-start \
  --model-service-url http://model-host:8090/model-service/ \
  --model-service-token-file /opt/oratorio.token \
  --provider openai --model your-model-id
cd /opt/oratorio-stack
docker compose up -d
dotcraft stack doctor --dir /opt/oratorio-stack
```

机器人部署使用单独创建的客户端凭据，在自己的 `.env` 中填写：

```dotenv
DOTCRAFT_MODEL_MODE=remote
DOTCRAFT_MODEL_SERVICE_URL=http://model-host:8090/model-service/
DOTCRAFT_MODEL_SERVICE_TOKEN=your-client-credential
DOTCRAFT_PROVIDER=openai
DOTCRAFT_MODEL=your-model-id
```

每个 Runtime 的工作区和配置卷与模型服务的 `state` 目录分开挂载。Desktop 可以选择所连接 Runtime 的模型。共享提供商的配置和登录在模型服务端修改。

## 在自己的电脑上使用

为每个人创建一份客户端凭据，然后在 DotCraft Desktop 中连接：

1. 打开**设置 → 模型提供商 → 服务商**，选择**新建提供商**。
2. 选择**模型服务**。
3. 填写服务地址（例如 `http://model-host:8090/model-service/`）和凭据，然后选择**连接**。

服务提供的模型会与自己的提供商一起列出，每个对话使用为它选择的提供商。在新电脑上，可以直接在首次设置中选择**模型服务**。

插件也可以为用户完成连接，参见[连接模型服务](../extend/desktop-extension-api.md#连接模型服务)。

## 管理访问

使用客户端 ID 撤销访问：

```bash
docker compose run --rm model-service dotcraft model-service --state /state \
  client revoke --id your-client-id
```

通过同一个 Compose 服务运行 `dotcraft model-service --state /state check` 检查提供商配置，运行 `dotcraft model-service --state /state auth logout` 退出登录。

备份模型服务的 `state` 目录，其中包含提供商配置、客户端授权和订阅凭据。
