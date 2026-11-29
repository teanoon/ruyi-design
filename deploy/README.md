# 本地部署与人工审核

Helm chart 的维护入口为 `deploy/helm/ruyi-review/`。本地环境固定使用 context `kind-local`、namespace `ruyi-local`、Helm release `ruyi`，部署后保留供人工审核。一次性故障测试继续使用 `scripts/hosted-k8s.mjs` 与 `ruyi-hosted-test-*`，不会清理 `ruyi-local`。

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

`up` 使用 Helm 安装/升级，等待服务和迁移完成。已有 namespace 必须带 `app.kubernetes.io/part-of=ruyi-local` 标签，否则拒绝操作。已有 Secret 会复用；Secret 丢失但 PVC 仍在时拒绝生成新密码，须恢复原凭证。不会在升级时重新生成数据库密码或签名密钥。默认由现有开发网关终止 TLS，集群内运行 HTTP。

四个 Deployment：`ruyi-api`、`ruyi-worker`、`ruyi-postgres`、`ruyi-objects`；每次 release 有独立迁移 Job，另有每日备份与每 15 分钟清理备份的 CronJob。PostgreSQL/S3 资源通过 PVC 持久化，PVC 标注保留策略，`helm uninstall` 后也不会自动删除。Secret 在 Helm 之外管理，不写入 values、Chart 或日志。私有本地副本位于 `/tmp/ruyi-local/`，目录 0700、凭证文件 0600；系统清空该目录后，重新运行 `up` 可以从 Kubernetes Secret 恢复。

## 打开审核环境

用户入口固定为 `https://ruyi.dev.test:34000`，每个分享的原型来源为 `https://<shareId>.dev.test:34000`。访问经过现有共享 Caddy 网关直接到 `local-control-plane:30085`（NodePort）再进入 API，不使用 kubectl port-forward、SSH 隧道或本地监听端口映射。PostgreSQL 和 S3 仍仅在集群内开放。

网关配置片段维护在 `deploy/Caddyfile.ruyi`，加入现有 `https://*.dev.test:34000` 站点，先 `caddy validate` 再热加载。它匹配如意的工作区、会员路径及两类独立预览域名。`flush_interval -1` 保持 SSE 实时转发。部署脚本不自动修改共享网关。DNS 须将这些单层 dev.test 子域名解析到现有网关，浏览器须信任该网关已有 CA。本环境已完成路由配置与访问验证。

示例发起人进程只负责本地原型和同步，审核入口均使用网关域名：

```bash
# 从已有网关导出公共 CA；不要导出私钥。
docker cp harness-caddy-1:/data/caddy/pki/authorities/local/root.crt /tmp/ruyi-local/gateway-ca.crt
NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node scripts/preview-hosted-local.mjs
```

示例复制到 `/tmp/ruyi-local/acceptance/design`，不会修改仓库示例；再次启动保留修改和反馈。入口保存在私有 `/tmp/ruyi-local/review.json`：`sharing.reviewUrl` 为匿名分享，`sharing.managementUrl` 为发起人管理页面；两者都通过集群域名访问。不要把发起人入口交给参与者。

若从旧的 localhost 托管地址迁移，先停止旧示例进程，再为上述命令增加 `--rebind-origin`。脚本用既有发起人凭证向新 HTTPS 入口核对同一 shareId，成功后只修改本地关联地址；失败保留旧关联，不新建分享或复制反馈。后续正常启动无需该参数。此前基于 localhost 浏览器来源保存的匿名身份不会自动迁移到新域名。

服务默认保留当前版加 9 个历史版。工作区与每个 UUID 原型使用不同浏览器来源，原型 API 被拒绝。Node/MCP 使用网关公共 CA，脚本不修改系统信任或 hosts。

人工审核步骤：

1. 用两个独立浏览器打开匿名分享，在左侧栏底部点击「取名参与评审」，分别取名，对同一元素提出需求、回复；同名不共享内容权限。
2. 在发起人管理页面及本地同步记录检查反馈。停止示例进程后继续在线评论，再启动并确认补齐；这不会自动启动 AI。
3. 需要测试 AI 修改时，先停止示例进程，在 Codex 中对相同示例 projectRoot/designRoot 启动评审，再明确要求处理反馈。真实浏览器验证通过后上传发布，匿名页面自动更新。
4. 两名参与者分别验收自己的需求，确认不会关闭对方需求。发起人可代操作、移除成员或撤销邀请。
5. 最后再测试「结束分享」：旧链接失效，远程资源异步清理，本地已同步内容保留。仅关闭页面不会结束。

部署不会自动清理。结束人工审核后如需卸载服务，先明确决定是否保留 PVC/Secret；彻底删除 `ruyi-local` 会一并删除该 namespace 的持久数据，需要显式授权。

## Chart 配置与后续 FC

`helm lint --strict deploy/helm/ruyi-review` 校验 Chart。自定义配置可通过 values 文件或 `--set` 传入，凭证仍须由独立 Secret 提供（键：`databaseUrl`、`signingKey`、`s3Key`、`s3Secret`，启用内置 PostgreSQL 时另需 `postgresPassword`）。数据库 URL 必须指向对应 release 的 PostgreSQL Service，默认安装脚本配置为 `ruyi-postgres`。

Chart 可关闭 `postgres.enabled`、`objects.enabled` 并指定 `objects.endpoint`，使用独立 PostgreSQL 和 S3。默认 `service.type=NodePort`、`service.nodePort=30085`、`tls.enabled=false`，由现有受控网关终止 HTTPS；也支持其他环境的 ClusterIP 与服务内 TLS。工作区和每分享预览仍必须使用隔离来源。

使用隔离的 `*.dev.test` 站点验收账号与会员时，设置 `accounts.enabled=true`、测试项目数和字节上限 `accounts.freeProjects`、`accounts.freeBytes`，以及 `accounts.mail.capture=true`、`accounts.payment.sandbox=true`。收件箱在 API Pod 的 `/mail/inbox`，仅供有权进入 Pod 的验收人员读取。每个 API Pod 的测试收件箱随 Pod 生命周期管理。验收文档和录像应隐藏收件箱链接、密码及 Key。

两个本地实例共用 `https://ruyi.dev.test:34000`。会员验收 release 设置 `workspaceOrigin=https://ruyi.dev.test:34000/membership`、`siteRoutes=sections`，对外提供官网 `/`、登录后的工作区 `/membership`、运营后台 `/operation`。会员 API 和静态资源仍走 `/membership/` 下的前缀。两套分享的对外路径均为 `/share`，会员分享链接通过 `site=membership` 参数路由到 NodePort 30086，原分享路由到 30085。原邀请和旧会员域名通过重定向兼容。两套服务的原型继续使用独立的 UUID 子域名。网关示例见 [Caddyfile.ruyi](Caddyfile.ruyi)。

正式环境设置 `accounts.mail.relay` 并在独立 Secret 添加 `mailRelayToken`。启用支付时设置 `accounts.payment.relay`、`accounts.payment.checkoutOrigin`，在 Secret 加入 `paymentRelayToken` 与 `paymentCallbackKey`。受信反向代理地址由 `accounts.trustedProxies` 指定。

未来 FC 部署将维护单独适配层，复用现有运行环境变量、PostgreSQL/S3 与共享协议；需要验证 FC 对 HTTP/SSE 长连接的支持，并将清理与备份改为相应定时任务。当前 worker 的常驻循环、Kubernetes Secret/PVC、Helm 不直接作为 FC 部署方案。本轮未实现或部署 FC。

本地构建的托管地址固定来自 `config/hosted-service.json` 的 `localOrigin`。插件用户只选择是否分享，不能填写服务地址。正式打包始终选择 `officialOrigin`；尚未配置正式域名时禁用分享，不使用开发网关替代正式服务。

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
NODE_EXTRA_CA_CERTS=.ruyi-design/netbird-gateway-ca.crt node dist/cli/index.js key set
node dist/cli/index.js key status
```

在终端隐藏输入中粘贴 Key，随后从如意设计的本地评审页首次分享。网站项目列表会自动出现已发布的项目。用同账号的新 Key 替换撤销的 Key，可以继续恢复原项目。撤销 Key 或退出官网不会结束匿名评审。

运行会员托管端到端验收：

```bash
NODE_EXTRA_CA_CERTS=.ruyi-design/netbird-gateway-ca.crt npm run test:e2e
```

测试校验网关提供的前端资源与本地构建一致，随后创建隔离账号、项目和临时插件凭证，复用现有 HTTPS 入口。真实截屏、录像和失败记录写入 `artifacts/hosted-e2e/`。本机已有 Key、原分享和原评审数据目录无需参与测试。
