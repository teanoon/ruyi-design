# 本地部署与人工审核

Helm chart 的维护入口为 `deploy/helm/ruyi-review/`。本地环境固定使用 context `kind-local`、namespace `ruyi-local` 和单个 Helm release `ruyi-membership`，部署后保留供人工审核。一次性故障测试继续使用 `scripts/hosted-k8s.mjs` 与 `ruyi-hosted-test-*`，不会清理 `ruyi-local`。

## 安装或升级

需要已存在的 kind 集群 `local`、Helm 3、kubectl、Docker、Node 24、OpenSSL 和 `standard` StorageClass；不自动创建或切换集群。

```bash
npm run build:local
node scripts/build-hosted-objects.mjs
kind load docker-image --name local ruyi-hosted-objects:minio-9e49d5e7a648
docker build -f deploy/hosted/Dockerfile -t ruyi-hosted:local-review .
kind load docker-image --name local ruyi-hosted:local-review
node deploy/local.mjs up --context kind-local --image ruyi-hosted:local-review
node deploy/local.mjs status --context kind-local
```

`up` 使用 Helm 安装或升级会员服务，等待服务和迁移完成。已有 namespace 必须带 `app.kubernetes.io/part-of=ruyi-local` 标签。脚本复用 `ruyi-membership-credentials`。该 Secret 丢失但会员 PVC 仍在时，须恢复原凭证。默认由现有开发网关终止 TLS，集群内运行 HTTP。

四个 Deployment 分别为 `ruyi-membership-api`、`ruyi-membership-worker`、`ruyi-membership-postgres` 和 `ruyi-membership-objects`。每次 release 有独立迁移 Job，另有每日备份与每 15 分钟清理备份的 CronJob。PostgreSQL 和 S3 的 PVC 标有保留策略，`helm uninstall` 后仍保留。Secret 在 Helm 之外管理。脚本将凭证副本写到权限为 0600 的 `/tmp/ruyi-local/membership-state.json`。

## 打开审核环境

用户入口为 `https://ruyi.dev.test:34000`，每个分享的原型来源为 `https://ruyi-membership-<shareId>.dev.test:34000`。官网、会员工作区、运营后台、评审邀请和独立原型域名均通过共享 Caddy 网关转发至 `local-control-plane:30086`（NodePort）。PostgreSQL 和 S3 仅在集群内开放。

使用 [Caddyfile.ruyi](Caddyfile.ruyi) 替换现有 `https://*.dev.test:34000` 站点中的如意路由，先执行 `caddy validate` 再热加载。`flush_interval -1` 保持 SSE 实时转发。共享网关的配置独立于 Helm 安装脚本。DNS 须将这些单层 dev.test 子域名解析到现有网关，浏览器须信任该网关的 CA。

先完成下文的账号注册与插件 Key 配置，再启动示例发起人进程。审核入口均使用网关域名。

```bash
# 从已有网关导出公共 CA；不要导出私钥。
docker cp harness-caddy-1:/data/caddy/pki/authorities/local/root.crt /tmp/ruyi-local/gateway-ca.crt
NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node scripts/preview-hosted-local.mjs
```

示例复制到 `/tmp/ruyi-local/acceptance/design`，再次启动会保留示例修改和反馈。程序将入口写入私有文件 `/tmp/ruyi-local/review.json`。`sharing.reviewUrl` 是参与者邀请链接，`sharing.managementUrl` 是发起人管理入口。

服务默认保留当前版加 9 个历史版。工作区与每个 UUID 原型使用不同浏览器来源，原型 API 被拒绝。Node/MCP 使用网关公共 CA，脚本不修改系统信任或 hosts。

人工审核步骤：

1. 用两个独立浏览器打开评审邀请，在左侧栏底部点击「取名参与评审」，分别取名，对同一元素提出需求、回复；同名不共享内容权限。
2. 在发起人管理页面及本地同步记录检查反馈。停止示例进程后继续在线评论，再启动并确认补齐；这不会自动启动 AI。
3. 需要测试 AI 修改时，先停止示例进程，在 Codex 中对相同示例 projectRoot/designRoot 启动评审，再明确要求处理反馈。真实浏览器验证通过后上传发布，参与者页面自动更新。
4. 两名参与者分别验收自己的需求，确认不会关闭对方需求。发起人可代操作、移除成员或撤销邀请。
5. 最后再测试「结束分享」：旧链接失效，远程资源异步清理，本地已同步内容保留。仅关闭页面不会结束。

部署不会自动清理。结束人工审核后如需卸载服务，先明确决定是否保留 PVC/Secret；彻底删除 `ruyi-local` 会一并删除该 namespace 的持久数据，需要显式授权。

## Chart 配置与后续 FC

`helm lint --strict deploy/helm/ruyi-review` 校验 Chart。自定义配置可通过 values 文件或 `--set` 传入。独立 Secret 提供 `databaseUrl`、`signingKey`、`s3Key`、`s3Secret`，内置 PostgreSQL 另需 `postgresPassword`。安装脚本将数据库 URL 指向 `ruyi-membership-postgres`。

Chart 可关闭 `postgres.enabled`、`objects.enabled` 并指定 `objects.endpoint`，使用独立 PostgreSQL 和 S3。默认 `service.type=NodePort`、`service.nodePort=30086`、`tls.enabled=false`，由现有受控网关终止 HTTPS，也支持 ClusterIP 与服务内 TLS。工作区和每个分享的预览必须使用独立来源。

会员账号和项目配额随 Chart 启用。调整 `accounts.freeProjects` 和 `accounts.freeBytes` 可更改免费额度。本地默认开启 `accounts.mail.capture` 与 `accounts.payment.sandbox`。测试收件箱位于 API Pod 的 `/mail/inbox`，仅供有权进入 Pod 的验收人员读取，随 Pod 生命周期管理。验收文档和录像应隐藏收件箱链接、密码及 Key。

Chart 默认使用 `workspaceOrigin=https://ruyi.dev.test:34000/membership`。官网为 `/`，会员工作区为 `/membership`，运营后台为 `/operation`，评审邀请为 `/share`。会员 API 和静态资源使用 `/membership/` 前缀。旧会员域名和会员邀请地址通过网关重定向兼容。

如在非本地环境使用 Chart，将 `accounts.mail.capture` 和 `accounts.payment.sandbox` 设为 `false`，设置 `accounts.mail.relay` 并在独立 Secret 中添加 `mailRelayToken`。启用支付时设置 `accounts.payment.relay`、`accounts.payment.checkoutOrigin`，在 Secret 中加入 `paymentRelayToken` 与 `paymentCallbackKey`。受信反向代理地址由 `accounts.trustedProxies` 指定。

香港 FC 使用独立部署入口，复用托管镜像、PostgreSQL 和共享协议。生产预检、私网连接、定时维护、证书续期和支付宝配置见 [香港 FC 部署](fc/README.md)。

本地构建的托管地址来自 `config/hosted-service.json` 的 `localOrigin`。正式打包使用 `https://ruyi-design.com`，会员服务路径为 `/membership`。插件用户只需选择是否分享。

## 本项目设计稿的本地工作区

产品设计稿使用仓库本身的 `design/` 与 `.ruyi-design/`，不要用 `/tmp/ruyi-local/acceptance` 示例替代。恢复同一设计稿会话可运行：

```bash
NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node scripts/preview-project-local.mjs
```

本地控制入口监听 `127.0.0.1:4181`，原型入口为 `127.0.0.1:4182`；带当前有效凭证的地址保存在私有 `.ruyi-design/hosted-entry.json`。该脚本固定使用原项目与数据目录，加载开发网关 CA，不创建新设计会话或关闭既有分享。运行时需保持进程存活；由后台启动器运行时应分离标准输入与终端生命周期。评论已关联在线分享时，即使从本地地址打开，保存仍由云端确认。

## 会员站点与本地插件验收

通过 NetBird 访问 `https://ruyi.dev.test:34000/` 进入官网。`/membership` 是个人工作区，`/operation` 使用独立运维账号，`/share` 打开邀请。网站先注册并完成邮箱验证，再从会员工作区的「API Key」创建 Key。测试邮件只写入会员 API Pod 的私有收件箱。

使用本地构建的插件连接会员服务：

```bash
npm run build:local
NODE_EXTRA_CA_CERTS=.ruyi-design/netbird-gateway-ca.crt node packages/mcp/dist/packages/mcp/src/cli/index.js key set
node packages/mcp/dist/packages/mcp/src/cli/index.js key status
```

在终端隐藏输入中粘贴 Key，随后从如意设计的本地评审页发起分享。网站项目列表会自动出现已发布的项目。用同账号的新 Key 替换撤销的 Key，可以继续使用原项目。发起人可在项目详情中结束评审。

运行会员托管端到端验收：

```bash
NODE_EXTRA_CA_CERTS=.ruyi-design/netbird-gateway-ca.crt npm run test:e2e
```

测试校验网关提供的前端资源与本地构建一致，随后创建隔离账号、项目和临时插件凭证，复用现有 HTTPS 入口。真实截屏、录像和失败记录写入 `artifacts/hosted-e2e/`。本机已有 Key、原分享和原评审数据目录无需参与测试。
