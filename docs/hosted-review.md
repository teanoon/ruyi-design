# 托管团队评审

## 官网账号与插件 Key

在官网注册并验证邮箱后，从「API Key」创建一把 Key。完整 Key 只在创建成功时显示一次。在受信终端运行 `ruyi-design key set`，按提示输入 Key。使用 `ruyi-design key status` 查看当前认证状态，使用 `ruyi-design key clear` 清除本机凭证。换用另一个账号时执行 `ruyi-design key set --replace-account`。给同一账号更换 Key 后，已关联项目继续使用原项目和同步进度。需要让旧 Key 立即失效时，请在官网撤销它。

在如意设计工作区选择在线分享并完成首次上传。发布成功后，项目会出现在官网项目列表。项目详情分别显示当前版本和历史版本的用量，账号总用量也会计入候选、评审数据和待清理资源。可在项目详情中结束分享并保留项目，或确认删除；未同步反馈的处置需单独确认。

启用会员后，在结账前确认月付或年付价格及续费授权。官网会员页可管理自动续费，订单页显示付款和退款结果。首版只接受当前已付账期订单的退款申请，退款由运营审核并在支付渠道确认后更新权益。

本地模式无需云服务。托管模式在线保存明确发布的设计快照和评审记录，源代码与智能体仍在本地。本仓库提供服务实现及本地 Kubernetes 验收；公网入口需单独部署，本文不表示官方生产服务已经上线。

## 分享与匿名身份

在本地工作区点击「分享」，确认后由插件连接官方托管服务，无需填写地址。明确要求分享时，也可给 `ruyi_design_start_review` 增加 `share: true`。界面、MCP 和创建分享 API 均不接受自定义托管地址。返回的 `sharing.reviewUrl` 给参与者；`sharing.managementUrl` 是发起人独立管理入口，不应发给其他成员。

首次创建须等待本地正在处理的批次结束或释放。创建中断时不展示可用链接，本地评审仍可继续，重启后可以「重试分享」或「取消创建分享」。重试沿用原空间并同步中断期间本地已发布的原型、修改和删除的反馈；取消会清理未完成的远程数据并保留本地最新记录。

访问者无需账号即可查看。点击「取名参与」后，浏览器保存随机身份凭证，可评论、回复、编辑自己的内容并验收自己的需求。名字允许重复和修改，不作为授权依据。换浏览器、无痕模式或清除存储后，无法自动恢复旧内容所有权。

同一元素只有一条讨论，讨论内「提出我的需求」创建个人需求，一人验收不解决其他人的需求。「回复」默认用于普通讨论，勾选“需要再次修改”才要求再次处理；待澄清需求收到非空回复后回到待处理。普通讨论回复不撤销其他人已完成的验收。

发起人有最高管理权限，代操作记录实际操作者。所有人都不能改写冻结输入，带处理历史的需求不能永久删除。移除成员撤销该浏览器凭证；公开链接不能阻止其换浏览器重新加入。「撤销分享入口」使旧邀请链接失效，已加入成员仍保有身份。

## 同步与更新

共享期间云端是评审记录的权威来源。本地后台连接实时同步，不启动智能体。本地工具关闭后成员继续评审，重连后补齐；工作区显示同步状态和最后同步时间，未确认写入不能显示为已在线保存。

发起人在对话中明确要求更新后，仍使用九个 MCP 工具准备固定批次、领取、处理、记录结果和发布。每项个人需求对应一个 MCP comment ID。共享批次必须在线确认。`update_feedback` 可提供稳定 `idempotencyKey` 处理传输重试；续租使用新键。

本地真实浏览器验证完整候选后上传，再由云端检查资源、租约、基础版本和空间状态，原子切换。失败保留旧版，成功自动更新浏览器并尽可能恢复交互状态，保留评论草稿。智能体不代为验收。

远程默认保留当前版及最近 9 个历史版，可配置；本地集群测试总计保留 2 版以验证淘汰。归档需求随验收绑定的修复版本保留，版本过期时清理该需求及专属回复和处理结果；进行中需求、其他有效归档和共有讨论回复继续保留。原始版过期不提前清理较新版本验收的需求，「查看原版本」明确提示已过期；纯本地保留行为不变。

## 结束分享

只有发起人显式点击「结束分享」才结束。关闭标签页、停止 MCP 或断网不会结束分享。本地结束入口检测未同步水位，允许先同步；远程管理入口的确认说明包含可能丢失的本地未同步内容。

结束时先禁止访问和写入，再清理设计稿、评论、历史、成员凭证与缓存。界面显示正在清理，任务可跨重启恢复。本地已同步内容保留并回到本地评审记录，无法恢复从未同步的数据。再次分享创建新空间、新链接，不自动转移上一分享的反馈。

主存储由秒级任务清理，故障时重试；私有备份访问保留期最多 7 天，由服务与定时任务清理，运维须监测失败和延迟。独立删除账本只保留空间 ID、创建键摘要和结束时间，不含名字、设计稿或评论，且不得随旧评审备份回滚。恢复对外服务前先应用账本。无法收回访问者已经下载的副本。

## 本地人工审核部署

使用仓库 [Helm chart 和部署指南](../deploy/README.md)，在 `kind-local` 的 `ruyi-local` 命名空间保留人工审核环境。安装入口为 `node deploy/local.mjs up --context kind-local --image <repository:tag>`，不随自动测试清理。

## 一次性本地 Kubernetes 验收

需要 Node.js 24+、Go、Docker、kind、kubectl、OpenSSL 和已经存在的 `kind-local` 集群。脚本不创建集群或切换 context，只操作指定测试 namespace。使用 `standard` StorageClass；无 Ingress 时使用服务内 HTTPS 加端口转发，工作区与每分享预览仍保持独立来源。

```bash
npm ci --ignore-scripts
npm run build
node scripts/build-hosted-objects.mjs
kind load docker-image --name local ruyi-hosted-objects:minio-9e49d5e7a648
node scripts/hosted-k8s.mjs setup --context kind-local --namespace ruyi-hosted-test-example
kubectl --context kind-local -n ruyi-hosted-test-example rollout status deployment/postgres --timeout=60s
kubectl --context kind-local -n ruyi-hosted-test-example rollout status deployment/objects --timeout=60s
docker build -f deploy/hosted/Dockerfile -t ruyi-hosted:local-test .
kind load docker-image --name local ruyi-hosted:local-test
node scripts/hosted-k8s.mjs deploy --context kind-local --namespace ruyi-hosted-test-example --image ruyi-hosted:local-test
```

对象存储从[官方 MinIO 固定源码](https://github.com/minio/minio/tree/9e49d5e7a648)构建，仅作本地测试依赖，不包含在 npm 包内。脚本生成凭证和测试证书，保存在私有 `/tmp/<namespace>/state.json` 等文件中，不提交到仓库。

真实浏览器验收使用已保留的 `kind-local/ruyi-local` 与现有 HTTPS 网关，不使用端口映射：

```bash
npm run build:local
NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt npm run test:e2e
```

`test:hosted:browser` 指向同一入口。脚本固定核对维护者配置的 `https://ruyi.dev.test:34000`、本地 context/namespace、API/worker/数据库/对象存储及镜像，前置条件失败则生成阻塞报告并返回非零，不降级为 mock。测试在临时项目中创建独立分享，只结束自己的分享；不重启、暂停或清理保留环境的工作负载、PVC 或用户项目。上面的旧隔离部署辅助工具用于独立基础设施实验，不能直接代替此网关录像验收入口。

每轮在 `artifacts/hosted-e2e/<run>/` 保留 `report.html`、`result.json`、`videos/*.webm`、`screenshots/*.png`；`latest.json` 指向最新一轮，失败录像也保留。报告提供角色视频及步骤跳转、结果和证据边界。只读链接输入框在录制时遮蔽文字；不保存凭证、storageState、原始 trace 或管理链接。可启动简单本地 HTTP 预览：

```bash
node tests/e2e/serve-report.mjs artifacts/hosted-e2e 8766
```

浏览器覆盖真实分享、两名同名成员及浏览器身份记忆、本人改名、连续评论、共用讨论、编辑/越权、来源与项目隔离、本地关闭仍可评论、恢复补齐、真实断网草稿、MCP 冻结批次/幂等发布、自动更新、个人验收及再次修改、真实47讨论分页与草稿、10版历史窗口及归档清理、手机操作、撤销身份/邀请、未同步结束门禁及远程数据清理。批量分页数据通过真实 API 准备，处理发布走 MCP；测试验收的是本轮合成需求，不操作用户原有需求。

故障恢复通过 `kubectl exec` 在当前服务镜像中运行 `tests/integration/archive-retention-k8s.mjs` 和 `hosted-resilience-k8s.mjs`，使用真实 PostgreSQL 和现有 S3 的独立 schema/三个临时桶，无端口映射。覆盖验收版本关联、混合讨论、清理中断重放、备份不复活、不完整候选、并发发布、幂等写入、重建服务及数据库连接、结束与迟到上传/发布门禁；结果单独标注服务集成，不冒充浏览器录像或真实工作负载滚动重启。脚本自行清理独立 schema/桶。历史 `test:hosted` 集成套件仍需要独立实验环境；默认 `npm test` 跳过未配置的集群用例，跳过不算通过。

## 服务配置

运行 `node dist/hosted/index.js` 或 `ruyi-design hosted`。镜像只包含构建产物和生产依赖。必填变量：

| 变量 | 用途 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接，放入 Secret |
| `RUYI_HOSTED_WORKSPACE_ORIGIN` | 工作区公开来源 |
| `RUYI_HOSTED_PREVIEW_DOMAIN` | 每分享预览子域名后缀 |
| `RUYI_HOSTED_SIGNING_KEY` | 至少 32 字符的独立资源签名密钥 |
| `RUYI_HOSTED_S3_ENDPOINT` / `RUYI_HOSTED_S3_BUCKET` | 私有对象存储 |
| `RUYI_HOSTED_S3_KEY` / `RUYI_HOSTED_S3_SECRET` | 存储凭证，放入 Secret |

可选：`RUYI_HOSTED_PORT`（8443）、`RUYI_HOSTED_RETAIN`（10）、`RUYI_HOSTED_CANDIDATE_TTL`（3600000 毫秒）、`RUYI_HOSTED_TLS_CERT` / `RUYI_HOSTED_TLS_KEY`、`RUYI_HOSTED_ROLE`（`all`、`api` 或 `worker`）。Kubernetes 配置将 API/预览入口与清理 worker 分开部署。TLS 可在受控入口终止，代理须保留配置的 Host，不能将预览代理成管理来源。

账号服务同时配置 `RUYI_HOSTED_FREE_PROJECTS`、`RUYI_HOSTED_FREE_BYTES` 和 HTTPS 邮件中继 `RUYI_HOSTED_MAIL_RELAY`。中继令牌 `RUYI_HOSTED_MAIL_RELAY_TOKEN` 由 Secret 注入。经过受控入口时，可配置 `RUYI_HOSTED_TRUSTED_PROXIES` 为代理 IP 或 CIDR 列表，使账号限流使用实际客户端地址。独立的 `*.dev.test` 测试站可以将邮件写入 `RUYI_HOSTED_LOCAL_MAIL_CAPTURE` 指定的私有目录。

商业运营使用独立身份。由有权访问服务数据库的运维人员在终端运行 `ruyi-design hosted-operator provision --email <运维邮箱>`，在隐藏提示中设置密码。使用同一命令的 `recover` 或 `disable` 子命令恢复或停用身份。启用正式支付前，提供 HTTPS 中继、结账来源、API 令牌及回调签名密钥。隔离开发环境使用本地沙盒，便于验收而不触发真实扣款。

资源桶、`<bucket>-backups`、`<bucket>-deletions` 分桶保存，桶名须满足服务长度限制。恢复不得覆盖独立删除账本。`RUYI_HOSTED_BACKUP_ACTION=create|prune|restore` 执行一次操作后退出；恢复另需 `RUYI_HOSTED_BACKUP_ID`，目标数据库必须为空且服务停止。部署脚本提供每日备份和定时清理 CronJob。

启用账号后，另行备份 PostgreSQL 的账号、项目和商业记录。恢复账号所属分享时，须先恢复相应的账号与项目目录，再运行对象快照恢复。

默认限额：单文件 16 MiB、设计包 64 MiB/2048 文件、目标上下文 128 KiB、500 名成员、5000 项需求、32 MiB 聚合评审数据，每 IP 每分钟 300 次写请求。结束分享不被评审容量上限阻止。生产上线前配置正式 HTTPS/通配预览域名、私有存储、持久数据库、清理告警和恢复演练；生产部署、推送、发布需另行授权。


## 协作界面与回归

共享评审按固定顺序展开匹配的讨论，点击画布数字标记只定位和高亮，不调整顺序。保留共用的定位/原版本入口。进行中、我的、待我验收与归档在同一行；验收和重开不自动切换标签。回复表单位于原评论下，切换回复目标保留草稿。普通回复保留验收；勾选“需要再次修改”只重开相应需求。发起人代验收显示实际验收人。

头像最多显示三个，超过时显示总人数并打开分享弹窗的成员页。成员只能改自己的名字；移除成员、撤销入口和结束分享由服务端校验发起人身份。邀请输入不会复制管理凭证；如果当前浏览器没有邀请链接，发起人可以明确撤销旧入口并生成新入口。

发起人可从分享弹窗查看 MCP 同步帮助；本地工作区在已知同步中断时显示警示。远程浏览器不会将自己的在线连接状态冒充为本地 MCP 状态。手机共享评审使用讨论抽屉和可收起导航。

最终保留部署的界面回归可通过现有网关运行，无需端口映射：

```bash
NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt \
RUYI_HOSTED_TEST_ORIGIN=https://ruyi.dev.test:34000 \
node tests/browser/hosted-layout.mjs
```

该测试仅创建和清理自身的临时分享，验证真实多用户权限、发布/独立验收、普通回复/再次修改、草稿、成员人数和手机操作，不关闭用户的分享。


托管地址由维护者在 `config/hosted-service.json` 配置并在构建时固化，运行时不能通过评论页面、MCP 参数或环境变量替换。`npm run build:local` 使用本地开发地址 `https://ruyi.dev.test:34000`。有账号 Key 的项目经同域 `/membership` 连接会员服务，原评审沿用其根路径 API。默认 `npm run build` 和打包前构建使用正式配置。正式域名暂未确定，正式构建的分享功能保持未配置，本地评审照常可用。`prepack` 强制正式构建，不将本地开发地址带入发布包。

实际工作区的版本栏和历史列表使用已发布的真实元数据；候选和失败版本不列入已发布历史。原版本只读查看保留当前评论草稿，返回最新不改变验收状态。新版本提示显示个人待验收数量。

### 归档分页与生命周期

已确认采用分页：每页 20 个元素讨论，讨论内评论和回复不拆页，页内始终展开。前端显示分页已实现，服务端仍返回完整快照。分页版已部署至 kind-local/ruyi-local，画布编号可以跳到对应归档页，手动翻页不会改变编号；跨页保留回复草稿。

归档随最后一次有效验收绑定的处理结果版本保留，版本过期时由后台清理对应需求、专属回复与结果，移除批次及幂等缓存中的旧正文。进行中需求不因原始资源过期而被删除；旧导入记录没有可靠验收版本时保留，不推测清理。清理以无正文需求 ID 记录到独立删除账本，再更新数据库并发出同步事件；本地镜像及恢复快照按相同删除记录清理，备份恢复和旧导入不能带回已删除归档。结束分享的原有规则不变。

本地验证命令：`node tests/browser/archive-pagination.mjs` 使用临时项目检查跨页画布标记；`NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node tests/browser/project-archive-pagination.mjs --hosted` 只读检查原项目。`tests/integration/archive-retention-k8s.mjs` 在测试 Pod 中通过 stdin 执行，使用独立 schema/桶完成清理、故障续跑和备份恢复后自行清理；当前共享 MinIO 受磁盘空间保护，完整集群验证改用临时内存卷 MinIO，不改变实际存储阈值。

### 版本事件先后顺序回归

`node tests/browser/publication-context-race.mjs` 使用真实本地评论和发布服务，只控制 SSE 事件到达顺序，验证上下文提前刷新时旧画布仍会更新。该测试已证明旧构建失败、修复构建通过；它是确定性回归，不替代 `test:e2e` 的真实网关录像。

### 按场景审核录像

报告按场景将前置条件、执行角色、编号操作步骤、预期结果与对应录像放在同一块；桌面左右并排，手机上下排列。选择角色视角后点击“从本场景开始播放”，自动定位原录像的场景起止范围，片段结束暂停，可选择0.5倍或0.25倍观看。MCP、真实API及后台断言明确标识，不将它们描述为手工页面操作。环境检查与纯服务集成没有浏览器录像，报告直接列出执行步骤和结构化断言结果。原8段录像及原始测试结果保持不变；操作说明维护在 tests/e2e/review-guide.mjs，未来运行自动生成相同布局。

本地报告服务器仍只提供静态文件，监听0.0.0.0:8766，并支持HTTP字节范围请求（206），以便浏览器准确跳到长录像中的场景时间。`node --test tests/e2e/serve-report.test.mjs` 验证范围读取、尾段、越界、HEAD和目录隔离。普通不支持Range的服务器可能从录像开头播放，不能作为场景定位的验证环境。
