# Garmin Connect MCP Gateway (Cloudflare Workers + Multi-User Syncer)

面向 **Garmin 中国区 (`garmin.cn`) 与国际版 (`garmin.com`)** 的私有亲友共享远程 **MCP (Model Context Protocol)** 服务，支持 **ChatGPT**、**Google Gemini / Antigravity** 及任意兼容 **MCP Events** 实时推送的 Agent。

## 核心架构

- **`worker/`（Cloudflare Workers + D1 + KV）**：公网边缘多租户 MCP 网关与 Web 控制台
  - **MCP Streamable HTTP (`2026-07-28`)** 无状态传输，向下兼容 `2025-11-25` / `2025-06-18`
  - **OAuth 2.1**（基于 `@cloudflare/workers-oauth-provider`：RFC 9728 / RFC 8414 / PKCE S256 / RFC 8707 / RFC 7591 DCR）+ 个人专属 PAT Bearer Token
  - **MCP Events (`2026-07-28`)**：面向支持 MCP Events 的 Agent（如 ChatGPT Dots 等）的 `events/list`、`events/subscribe`、`events/unsubscribe` 与 Standard Webhooks HMAC-SHA256 签名推送，严格按 `user_id` 隔离
  - **全运动类型建模 + AI 教练长期记忆（`coach_memory`）**：支持跑步、骑行、游泳、力量训练（含动作组数/次数/重量）、网球/球类、徒步等全部 Garmin 运动类型
  - **Garmin Connect Web 风格管理与个人门户**：
    - `/admin`：管理员专属后台（一次性邀请链接生成与撤销、成员状态管理、全局同步概览）
    - `/invite/:token`：仅限受邀亲友的一次性自助注册入口（无公开注册）
    - `/portal`：Garmin Connect 风格个人仪表盘（今日健康环形仪表、最近运动记录、Garmin 国区/国际版 + 两步验证 MFA 自助绑定、365 天后台回填、个人 PAT 生成、一键彻底清除个人数据）
    - `/authorize`：统一 Garmin SSO 风格 OAuth 2.1 授权确认页
- **`syncer/`（独立 Linux 服务器，Python 3.12+）**：多用户 Garmin 同步守护进程与 Web MFA 认证服务
  - 基于 `python-garminconnect>=0.3` + `curl_cffi` TLS 指纹伪装，支持 `garmin.cn` 与 `garmin.com`
  - 轮询多用户加密 Token（D1 中以 AES-256-GCM 静态加密保存，绝不存储明文密码），错峰增量同步并执行按需 365 天分片历史回填
  - 排队任务每 5 分钟续租；连续 24 小时无心跳或运行满 7 天即失效。Worker 在续租、写入、完成和重新排队时检查租约，定时任务也会清理过期状态。Syncer 收到租约冲突后停止提交。
  - 内置 HMAC-SHA256 签名的 Web 登录/MFA 认证接口（经反向代理如 Caddy 暴露给 Worker 调用，如 `https://garmin-auth.example.com`）
  - 建议部署在可直连 Garmin 且不被 OpenAI Webhook 地区策略拦截的节点（如美区 VPS），以确保 Worker 触发 MCP Events 推送畅通

---

## 目录结构

```text
garmin_cn_mcp/
├── syncer/                  # Python 3.12+ 多用户 Garmin 同步与 Web MFA 服务（部署至独立 VPS）
│   ├── src/garmin_syncer/
│   ├── tests/
│   ├── Dockerfile
│   ├── docker-compose.yml
│   └── .env.example
└── worker/                  # Cloudflare Workers MCP + OAuth 2.1 + MCP Events + D1 + Garmin Web UI
    ├── migrations/
    │   ├── 0001_init.sql
    │   ├── 0002_multitenant.sql
    │   ├── 0003_sync_request_lease.sql
    │   ├── 0004_login_limits_and_token_versions.sql
    │   └── 0005_sync_request_heartbeat.sql
    ├── src/
    ├── tests/
    ├── cloudflare.config.ts
    ├── vite.config.ts
    └── .dev.vars.example
```

---

## 一、部署 Cloudflare Workers (`worker/`)

### 1. 创建 D1 数据库与 OAUTH KV

```bash
cd worker
npm install

npx cf auth login
npx cf d1 create --name garmin-cn-mcp
npx cf kv namespaces create --title OAUTH_KV
```

将返回的 `database_id` 和 KV `id` 填入 `worker/cloudflare.config.ts`（并同步更新 `worker/package.json` 中的 D1 迁移脚本数据库 ID），同时配置自定义域名 `domains`（如 `garmin.example.com`）与 `env.SYNC_AUTH_URL`（如 `https://garmin-auth.example.com`）。

### 2. 初始化远端 D1 表结构

```bash
npm run db:migrate:remote
```

### 3. 配置 Worker Secrets

```bash
# 1) 管理员 (owner) 登录密码
npx cf workers secrets update OWNER_PASSWORD --worker garmin-cn-mcp --text "<OWNER_PASSWORD>"

# 2) OAuth Cookie 签名密钥（至少 32 字符随机串，如 `openssl rand -hex 32`）
npx cf workers secrets update COOKIE_ENCRYPTION_KEY --worker garmin-cn-mcp --text "<COOKIE_ENCRYPTION_KEY>"

# 3) 与 syncer 共享的 HMAC-SHA256 签名密钥（`openssl rand -hex 32`）
npx cf workers secrets update INGEST_SECRET --worker garmin-cn-mcp --text "<INGEST_SECRET>"

# 4) 静态加密各用户 Garmin Token 的 AES-256-GCM 主密钥（`openssl rand -base64 32`）
npx cf workers secrets update TOKEN_ENCRYPTION_KEY --worker garmin-cn-mcp --text "<TOKEN_ENCRYPTION_KEY>"

# 5) 可选：owner 静态 Bearer PAT Token
npx cf workers secrets update PAT_TOKEN --worker garmin-cn-mcp --text "<PAT_TOKEN>"
```

（也可在首次部署时通过 `npx cf deploy --secrets-file <PATH>` 批量上传。）

### 4. 部署并检查健康状态

```bash
npm run deploy
curl https://garmin.example.com/health
```

---

## 二、部署多用户同步器 (`syncer/`)

```bash
# 在目标同步服务器准备目录并同步代码
ssh <user>@<your-syncer-host> "mkdir -p /opt/garmin-cn-syncer/tokens && chmod 700 /opt/garmin-cn-syncer/tokens"
rsync -av --exclude '.venv' --exclude '__pycache__' --exclude '.env' --exclude 'tokens' \
  ./syncer/ <user>@<your-syncer-host>:/opt/garmin-cn-syncer/
```

配置 `/opt/garmin-cn-syncer/.env`（参考 `syncer/.env.example`，填写与 Worker 一致的 `INGEST_SECRET` 和 `WORKER_BASE_URL=https://garmin.example.com`），启动容器并通过反向代理（如 Caddy / Nginx）将本机 `127.0.0.1:18790` 暴露为 `https://garmin-auth.example.com`。该 HMAC 认证服务同时负责 MFA 和 webhook 安全中继。中继会解析并校验所有 DNS 地址，固定连接到已校验的 IP，保留 HTTPS 主机名校验，并且不跟随重定向。

```bash
ssh <user>@<your-syncer-host> "cd /opt/garmin-cn-syncer && docker compose up -d --build"
```

---

## 三、亲友接入与 AI 配置

1. **管理员发邀请**：登录 `https://garmin.example.com/admin`（账号 `owner`），生成一次性专属邀请链接发给亲友。
2. **亲友自助绑定 Garmin**：打开邀请链接注册个人账号后，在 `https://garmin.example.com/portal` 选择 `garmin.cn` 或 `garmin.com` 完成登录（支持两步验证 MFA），系统会自动在后台回填近 365 天数据。
3. **接入支持 OAuth 的 MCP 客户端 / Agent**：添加自定义远程 MCP 连接器，URL 填写 `https://garmin.example.com/mcp`，认证选择 **OAuth**，使用个人网关账号批准授权即可启用工具调用与 MCP Events 实时推送（`garmin.workout.completed`、`garmin.daily_readiness.ready`、`garmin.training_alert.triggered`、`garmin.sync.attention_required`），并在 `/portal#agent-prompt` 一键复制事件订阅 Prompt。
4. **接入 Gemini / Antigravity / 其他 MCP 客户端**：可在 `/portal` 生成个人专属 PAT Token，通过 `Authorization: Bearer <PAT>` 访问同一 MCP 端点。

---

## 四、本地开发与测试

```bash
# 运行 Python Syncer 单元测试
cd syncer && uv run pytest -v

# 运行 Worker 类型检查与多租户端到端测试（SQLite D1 + 加密 + 隔离 + MCP Events）
cd worker && npm run typecheck && npm test
```
