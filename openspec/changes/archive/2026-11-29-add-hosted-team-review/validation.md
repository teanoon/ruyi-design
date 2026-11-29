# 验收记录

日期：2026-11-12。实现与本地 Kubernetes 验收完成；未上线官方公网服务，未提升版本、同步主规范、归档、提交、打标签或发布。

## 实测环境

- context：`kind-local`；kind 集群：`local`；节点 Kubernetes v1.32.2；StorageClass：`standard`。
- 干净测试 namespace：`ruyi-hosted-test-clean-20261112`。另一次初轮测试 namespace 已清理。
- 入口：`https://localhost:8443`；原型来源：`https://<shareId>.preview.localhost:8443`。服务内 TLS + 端口转发，没有 Ingress，不修改系统 hosts 或信任库。
- API/worker/迁移/备份最终镜像：`ruyi-hosted:20261112-recovery-final`；本地镜像清单摘要 `sha256:fe1cbb3a2b2581d372bf96625a1df11777ad7cb8390b7a965d85459212153964`；Pod 实际镜像 ID `sha256:37ae360f1d74b73b84df4f6f8a09de85bb2f72d1c66a2324aa4fa2cd298b26dc`。
- PostgreSQL：`postgres:17.6-alpine`，实际摘要 `sha256:ef257d85f76e48da1c64832459b59fcaba1a4dac97bf5d7450c77753542eee94`。
- 本地 S3：官方 MinIO 固定源码 `9e49d5e7a648` 构建，镜像 ID `sha256:6b31e7998f2c4be22dd4baa426a83bcdc6d847d0df2012eaa4b98dae149bacba`。固定官方镜像/旧二进制获取失败后采用源码构建，仅为本地测试依赖。
- 安装包仍为 `0.3.3`，没有提前执行版本收尾。

## 执行结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck`、`npm run build`、`git diff --check` | 通过 |
| `npm test` | 81 通过；15 项需集群的用例默认跳过，单独执行如下 |
| `RUYI_HOSTED_TEST_STATE=/tmp/ruyi-hosted-test-clean-20261112/state.json npm run test:hosted` | 15 通过，真实 PostgreSQL/S3，独立 schema/桶并清理 |
| `NODE_EXTRA_CA_CERTS=/tmp/ruyi-hosted-test-clean-20261112/tls.crt RUYI_HOSTED_TEST_ORIGIN=https://localhost:8443 RUYI_HOSTED_TEST_K8S_NAMESPACE=ruyi-hosted-test-clean-20261112 npm run test:hosted:browser` | 最终镜像全流程通过，2 个匿名上下文 + 本地 MCP + 发起人管理上下文，浏览器错误为 0 |
| `npm run test:package` | 最终构建的 tarball 安装通过，91 个公开文件，无开发依赖，运行时诊断、九工具发现和完整浏览器流程通过 |
| `npm run test:conversation`、`npm run test:comments` | 最终构建通过，纯本地发布与评论完整操作矩阵保持兼容 |
| `npm run test:browser`、`test:archive`、`test:shortcuts`、`test:gateway`、`test:popup-comments`、`test:focus` | 本轮均通过；包安装再次运行完整 browser workflow |
| `node tests/integration/hosted-k8s-guard.mjs` | 自建的外部归属标签 fixture 被拒绝清理，fixture 保留后由测试自行删除 |
| `openspec validate add-hosted-team-review --strict` | 通过 |

首次在受限沙箱运行 HTTP 测试出现监听端口 EPERM，允许本地监听后复跑全部通过；没有将环境失败或跳过记为通过。

## 规范场景与证据

自动化证据简称：H = `tests/integration/hosted.test.ts`，B = `tests/browser/hosted.mjs`，U = `tests/unit/hosted-contracts.test.ts`。以下列出全部增量规范场景对应的测试组；标注“检查”的项目包含实现审阅证据，不能理解为新增独立自动化用例。

| 规范 | 场景与证据 |
| --- | --- |
| hosted-review | Owner goes offline：B 停本地 MCP 后继续评论、重连补齐；Cross-project access：H 两空间身份替换拒绝，B 跨分享预览授权拒绝；Prototype attempts credential or storage access：B 恶意帧读取父身份/存储、嵌套伪造消息拒绝；Referenced history expires：H 有限保留与 scoped 对象删除，B 历史 410 保留草稿与当前画布；End races with publication：H 关停后拒绝发布/资源访问，关闭先于清理；Unsynchronized feedback exists：H 水位不一致拒绝，B 发起人明确勾选继续；Cleanup resumes after restart：B 暂停独立 worker，确认 closing 持久化后恢复并检查 deleted/空资源前缀。 |
| anonymous-team-review | Same name does not grant ownership / Return and rename：H 重名、改名凭证不变、越权拒绝，B 刷新与新标签恢复；Enforce ownership beyond interface：H 服务端编辑/验收拒绝与 owner 实际 actor 审计；Revoke a participant：H 旧邀请/身份拒绝，B 实时订阅终止；Two requests on one button：H 并发同元素一讨论两需求，B 两人分别验收；Acceptance precedes a newer result：检查 `HostedService` accept 仅接受最新 published result ID，reopen/新批次发布不会移除历史 acceptances，也不会自动验收新结果。 |
| hosted-sync | Feedback arrives while local tool is stopped：B 离线评论/补齐；Snapshot and stream overlap：H 顺序事件与并发事务、U 旧水位不覆盖及原子持久化，B 多浏览器并发与 API 重启后的追平；Network timeout after a successful write：H 创建、导入、发布在服务提交后丢失响应，重启并重试无重复；Validation succeeds but upload fails：H 不完整/损坏/未声明资源拒绝，旧活动版本保留；Stale or closed publisher：H 并发基础版本冲突、过期租约、关停门禁；Initial association is interrupted：H 中断后重启、本地发布/编辑/删除、恢复同空间并导入最新记录，取消未完成分享保留本地最新文本。 |
| hosted-deployment | Restart hosted workloads：H 多连接池持久化与幂等迁移，B 实际重启 API、暂停/恢复 worker；Full team workflow in a local cluster：B 最终镜像全流程；Wrong cluster or unavailable prerequisites：unit hosted-deployment 拒绝非 kind-local/不相关 namespace，脚本检查归属和前置依赖；Teardown after a failed test：所有权 guard fixture、脚本保留无凭证 diagnose 输出，本轮清理结果见下。 |
| preview-revisions | Candidate is only partially uploaded：H 完整性校验及旧活动版本保护；Publish while viewing a retained original：既有 archive/comments 浏览器回归验证只读原版本，检查共享与本地复用 historicalRevision 固定显示逻辑；Remote history has expired：B 过期提示、草稿和画布保留。 |
| package-and-mcp | Start review from a different working directory / End or restart a session：现有 server 单元集成、包消费安装、conversation 与 browser workflow；Local shutdown keeps hosted review available：B；User requests an update：B 仅显式 prepare/claim/update/publish，九工具发现；Read without starting work / Synchronize without waking an agent：B 离线持续评论和读取不创建批次，检查后台同步只拉快照/事件，没有调用智能体。 |
| review-feedback：验收、上下文 | User rejects a claimed fix：comments/archive 回归；Independent hosted acceptance：H/B；Inspect a deleted element / Compare with the original version / Show an original-version action only when useful / Keep discussion while viewing the original：comments 完整策略矩阵、archive、browser workflow 现有回归；Expired remote original revision：B。 |
| review-feedback：归档、讨论 | Confirm and archive a fix / Reopen archived feedback：archive/comments；Partially resolved hosted discussion：H/B 一人验收、另一人待验收；Comment between already commented ancestors and descendants / Reuse existing feedback including resolved feedback / Concurrent creation on the same element / Retain pre-existing duplicate history：comments 操作矩阵、server 集成与既有 comment-policy 单元测试；Different authors share one element discussion：H/B。 |
| review-feedback：操作与回复 | Review a proposed fix / Protect an active processing input：comments 策略矩阵与 H 冻结输入；Hosted actions respect ownership：H/B；Reply to a reviewed or archived comment：comments/archive；Reply after a processing snapshot was fixed：H 新增修改意见留到下一轮；Reply without reopening unrelated accepted requests：H 普通讨论回复保持他人验收。 |

## 截图、诊断和清理

`test-results/hosted/workflow.json` 保存实际流程结果；`before-comment.png`、`desktop.png`、`mobile.png` 保存无凭证界面。桌面/390px 移动端截图已人工查看；移动端画布可见、按钮换行，无水平溢出。`cluster-diagnostics.txt` 保存清理前 pod/PVC/service/job/event 信息，不包含 Secret 或链接凭证。这些运行产物按仓库约定不提交。

最终验收后仅停止本轮 PostgreSQL/S3 端口转发，执行 `destroy --context kind-local --namespace ruyi-hosted-test-clean-20261112` 并等待 namespace 删除完成；本轮 `/tmp/<namespace>` 私有凭证和 CA 已移除。其他项目 namespace（包括 `novel-local`、`board-game-assistant`）仍存在。初轮测试 namespace 与 guard fixture 也已删除。Docker 本地构建缓存/镜像保留，不清理集群级资源。

## 实现边界

本轮交付服务代码、隔离部署脚本及实测，不代表官方公网域名已经可用。无账号身份的所有权由随机浏览器凭证决定；不能防止持公开链接的人换浏览器重新加入。远程默认当前版加 9 个旧版，测试窗口为 2 版。主资源关停后由可重试任务清理，备份最多 7 天，独立最小删除账本防止恢复复活；无法收回参与者已自行下载的副本。生产仍需域名、TLS、持久数据库/对象存储、限额与清理告警配置。

## 追加：Helm 部署并保留人工审核环境

用户要求在 deploy 维护 Helm chart，namespace 使用 `ruyi-local`，部署后供其审核。本节为前述一次性测试清理后的新增交付；当前存在保留的本地环境。

- Chart：`deploy/helm/ruyi-review/`；本地入口：`deploy/local.mjs`；指南：`deploy/README.md`。
- `helm lint --strict` 在内置依赖/本地 TLS、外部 PG/S3/外部 TLS 终止两组 values 下均通过，模板渲染通过。
- `kind-local/ruyi-local` 的 release `ruyi` 已安装，升级至 revision 3；4 个 Deployment 全部 Available，迁移 Job 完成，PG 1Gi 与 S3 2Gi PVC Bound。
- 使用已验收镜像 `ruyi-hosted:20261112-recovery-final`。初次安装依赖启动期间发生重试，Chart 加入依赖等待后升级，最终 API/worker/迁移 Pod 均 0 重启。
- 已创建独立示例项目和分享；在分享存在后再次 Helm 升级，已发布原型与同一分享仍可访问。升级复用 Kubernetes 中原 Secret，未重建 PVC、未轮换凭证或 TLS。
- Playwright 实际打开匿名分享、原型 iframe 和本地发起人页面，服务 readiness 返回 200；截图 `test-results/hosted/ruyi-local-user-review.png` 已查看。`ruyi-local.json` 保存无凭证状态结果。
- 新增本地部署 guard 测试后 `npm test`：82 通过，15 项独立集群用例默认跳过（原集群用例的 15 项通过结果见前文）。
- HTTPS 转发和示例本地进程保持运行；入口存于私有 `/tmp/ruyi-local/review.json`，CA 为 `/tmp/ruyi-local/tls.crt`。用户通过完整分享链接进入，左侧栏底部取名。尚未执行结束分享或清理此环境。
- FC 为未来独立部署适配，本轮未部署；没有同步主规范、归档、提升版本、提交或打标签。

## 追加：移除本地端口映射，使用现有开发网关

按用户要求，人工审核环境改为已有 Caddy HTTPS 网关直连 Kubernetes NodePort，不依赖本地端口映射。此节替代上节关于 localhost/TLS 转发的当前访问说明。

- Helm release `ruyi` 升级到 revision 4；`ruyi-review` 为 NodePort `30085`，四个 Deployment 全部 Available，迁移完成，两个 PVC 保持原绑定。
- 工作区为 `https://ruyi.dev.test:34000`，每分享预览为 `https://<shareId>.dev.test:34000`。现有 DNS 只解析单层 dev.test 子域名，多层 preview 子域不解析，因此采用 UUID 单层子域名；仍为每分享独立来源。
- 仓库维护 `deploy/Caddyfile.ruyi`。共享网关先备份、校验候选配置，再只新增 ruyi 工作区及 UUID 预览路由，热加载成功；未改其他项目路由。路由转到 `local-control-plane:30085`，SSE 禁止缓冲。
- 已停止本项目原 kubectl 8443 端口转发；`ss` 确认本地 8443 无监听。`deploy/local.mjs` 已删除 forward 动作，guard 测试验证调用会在访问集群前失败。
- Node 验证网关 CA 后访问 readiness 为 200；浏览器打开匿名页面、同一分享的发起人管理页与真实原型 iframe 成功。独立测试 fixture 验证同源写入成功、外来 Origin 返回 403、SSE 经网关立即传输；fixture 已结束，原审核分享未删除。
- 示例本地关联通过 `--rebind-origin` 先向新 HTTPS 来源确认同一 shareId 再迁移地址，保留原分享 ID、已发布版本及本地记录。原 localhost 域浏览器身份不自动跨来源迁移。
- 无凭证证据：`test-results/hosted/ruyi-local-gateway.json` 与 `ruyi-local-gateway.png`。其他项目入口抽查：novel 健康 HTTP 200，travel 首页 HTTP 307，原路由保持可用。
- 公共网关 CA 位于 `/tmp/ruyi-local/gateway-ca.crt`；所有用户审核入口使用域名，不再提供 localhost 端口链接。namespace 与审核环境继续保留。

## 追加：团队共享评审新设计稿（待审核）

用户要求重新设计并打开设计稿。复用原产品设计会话 `7edf66f6-24ff-4cfe-b3d5-e54bf82f8473` 和原 dataRoot，新增团队评审页、共享协作组件及 14 个桌面/手机状态。未消费旧反馈批次，未代替用户验收，没有改写历史快照。新方案尚待用户批准，实际工作区界面尚未替换。

本轮浏览器检查覆盖同名加入不继承旧内容、本人新增需求、独立验收、普通回复保留验收、定向修改意见重新打开、发起人代验收署名、结束前勾选确认、手机讨论底部面板。桌面/手机、分享和验收截图已查看，没有水平溢出；证据为 `test-results/team-redesign/`。

首次远程上传遇到 MinIO `XMinioStorageFull`：Docker 所在盘仅约 1.3GB 可用，低于存储安全阈值。只回收超过 24 小时未使用的可重建 Docker 构建缓存、保留至少 12GB 缓存，共释放约 518MB；没有删除镜像、容器或业务卷。可用空间恢复至约 1.8GB，实际 PutObject 返回 200，测试对象立即删除。

最终设计版本为 `8bf69ee9-600f-44f2-8507-a7ad34443b1e`，已通过真实浏览器完整入口校验并上传到 `ruyi-local`。同一产品设计会话已恢复到当前运行时，分享 ID `c46e85ef-36ed-4a94-95ff-b50755588271`。网关实际打开后验证内层团队评审页与身份弹窗可交互，浏览器错误为 0；截图为 `test-results/team-redesign/hosted-review-open.png`。已通过 Windows 默认浏览器打开本轮审核链接，入口定位到 team-review/default/desktop，不使用本地端口映射。真实设计反馈在外层评审中保存，新方案的实际工作区实现仍等待用户审核。

## 追加：本轮 5 条设计评论修订

批次 `fe38b09d-931f-4dfd-94db-7924ce8774c9` 固定 5 条新反馈并领取租约，按需续租。最终版本 `60259334-ca59-47a5-99e0-2aa63bdbbb19` 已按 feedback 来源发布到原会话/分享，5 条结果均为待用户复核，没有代用户验收。

- 恢复原侧栏单按钮「预览 / 退出预览」及 C 键，移除新加的评论/体验分段切换；复用原状态/设备组件与 ↑↓、←→ 提示和键盘行为，输入、原生选择控件及原型交互保留自身按键，首尾不循环。
- 删除讨论面板底部在线保存说明；删除位置通过 set_feedback_location 指向仍存在的唯一 `[data-review-id="team-discussions"]` 容器。
- 恢复「进行中 / 已归档」评论分组、新增独立归档状态。验收不跳归档，归档内重新打开也保留当前标签，讨论的数字编号不变。
- 401 根因是脚本以 `new URL(relative, import.meta.url)` 构造图片地址，丢失基础 URL 的预览授权查询参数。网关现在保留访问参数及 URL 对象语义，不向外部域名传播授权。新增实际执行转换脚本的单元测试；修复同时适用于品牌图片与插图。
- 修复镜像 `ruyi-hosted:20261112-asset-url` 已部署到 kind-local/ruyi-local，Helm revision 5；清单摘要 `sha256:a1035c2af31919ad4948ce9924059d6ea3f60d0e35d5d8073be1b57ff0d8c952`。原网关/NodePort 和数据保留。
- typecheck、build、83 项本地测试、gateway 浏览器回归、设计真实浏览器完整入口校验通过。15 项独立集群用例在默认测试中跳过，此轮没有重跑该组。
- 同一发布候选的浏览器检查验证 C/状态/设备键、首尾不循环、原模式按钮、归档访问、验收/重开保持当前分组、底部说明移除及手机无水平溢出；截图已人工查看。原托管页面实际图片 decode 成功，资源 401 为 0。
- 证据：`test-results/team-feedback-round1/` 的 checks.json、desktop/mobile/mobile-archive/hosted.png。待用户审核新设计后再执行实际工作区的布局实现与收尾。

## 追加：第二轮 14 条设计评论

批次 `572462de-c5c2-45f6-8f37-297ac0cb0abf` 固定 14 条反馈，保留上一轮结果及用户修改后的同一评论 ID。租约过期后重新领取同一批次并续租，没有新建重复批次。处理结果按 component 范围逐条记录，主反馈版本为 `25998c30-aa1d-4a11-b524-7b4b3b52cc25`，等待用户复核。

- 仅一行标签：全部、我的、待我验收、已归档。讨论标题使用页面名与真实元素 tag/id，移除个人需求标签/计数，状态放在时间右侧；同元素共用定位和原版本操作。
- 删除顶部已保存提示及重复的个人身份入口，头像悬停/聚焦和点击均可看完整姓名，自己的改名入口归入头像详情。回复与普通评论复用作者样式。
- 移除固定回复区，在对应评论下方缩进输入；元素新评论放在该元素列表下方。统一回复入口，用“需要再次修改”复选项明确是否重开，仅作用于本人/允许代操作的对应需求。切换回复保留各自草稿。
- 分享弹窗使用单行具体链接和可复制输入框，原型内为演示链接，不创建真实分享。新增本地未分享、创建、创建中、错误重试、成功、回复、元素评论、姓名详情与同步说明状态；团队页共 25 个桌面/手机状态。
- 同步提示仅发起人可见，说明包含 MCP 检查、请智能体修复连接、恢复同一会话/分享、补齐在线评论的可复制指令。同步不自动授权修改设计。
- 本轮改动限设计资产，资源网关沿用上一轮已部署修复。所有设计入口通过真实浏览器校验；独立交互检查验证单行标签、共用操作、状态/时间排列、姓名、行内回复、普通/再次修改语义、草稿、归档、创建流程、单行链接与同步说明权限，手机无水平溢出。
- 截图审阅后补正组级回复的 flex 排列、手机头像圆形及重新修改后的提示语，作为同一用户请求的对话补正版本发布；未再次消费评论。证据保存在 `test-results/team-feedback-round2/`。

最终对话补正版本为 `15fcbaa3-7a4f-40ab-814f-aaa21a2d8dcf`，完整入口校验与交互检查再次通过。6 个实际删除的区域（个人需求行、逐评论定位按钮、顶部保存提示、重复身份入口、固定回复区、独立追加修改按钮）已在主反馈版本中记录存续容器。原托管链接已实测显示一行标签和缩进回复，图片加载成功，浏览器错误为 0；没有使用本地端口映射，没有代用户验收。

## 追加：第三轮 2 条反馈与旧快照回归

批次 `92169478-5e0d-49f7-80d8-12b612ae1be5` 处理两条反馈，版本 `fc98f0c0-9c9e-43fb-b144-e8611be40de4` 已在原会话和分享发布，两项均待用户验收。

“未看见修复”的实际用户快照包含 `role=member`、`actor=xiaoman`，来源为早期 disconnected 场景。原预览恢复无版本校验，将这份参与者身份覆盖到新稿发起人场景，导致同步提示和弹窗再次隐藏。新预览状态增加 schemaVersion=2 与 scene，旧快照不恢复身份能力；发起人场景固定相应角色，旧草稿与视图继续保留，同版本同场景的取名身份可以正常恢复。

头像及分享入口现位于反馈栏标题右侧，头像最多 3 个；超过显示 +N，点击在分享弹窗读取完整成员名单。全局顶部行移除，手机菜单和取名入口移到对应内容区域，新增超过 3 人的设计状态；团队页共 26 个桌面/手机状态。旧顶部区域的删除定位指向唯一存续的 team-discussions 容器。

完整入口校验通过。专门注入与用户记录一致的旧参与者状态，验证发起人提示仍可见，点击“了解同步”能够看到 MCP/智能体修复步骤与复制指令，草稿保留；同版本身份恢复、非发起人不显示断线提示、3 人上限、5 人弹窗、手机导航及无水平溢出均通过。原托管链接也完成旧状态注入与实际点击回归，浏览器错误为 0。证据位于 test-results/team-feedback-round3/，桌面、手机及同步说明截图已查看。

## 追加：第四轮人数入口

批次 `300c93c3-f5c9-423e-9ee0-35de1bbc76da` 固定一条人数反馈。超过 3 人时显示总人数（如“5 人”），取代仅显示额外人数的 +N；头像仍最多三个，3 人及以内不显示数字。数字入口直接进入分享弹窗并选中成员列表，不落到链接页。

浏览器覆盖 1/3/4/5 人、移除成员后总数更新、降至 3 人后数字消失、鼠标/键盘打开成员列表、桌面/手机无横向溢出。证据在 `test-results/team-feedback-round4/`，截图已查看。未代用户确认反馈。

第四轮最终版本 `40f93b9c-4e4b-49d7-8615-46762c30e2c6` 已通过完整入口校验并发布到原审核分享；反馈待用户复核。原托管页面实测显示“5 人”，点击后分享弹窗直接选中成员列表，完整展示 5 人，浏览器错误为 0。


## 2026-11-12 用户批准后的实际工作区接入（12.3）

用户“审核通过”批准设计稿 `40f93b9c-4e4b-49d7-8615-46762c30e2c6`。实际工作区接入反馈标题右侧协作区、最多三个头像与总人数、成员页和发起人管理操作；协作弹窗仅展示邀请凭证，无法取得邀请时明确提供撤销并重新生成入口，不复制管理令牌。

共享模式按元素讨论分组，数字编号、页面+标签/选择器、共用定位和原版本、独立作者/时间/状态/验收；保留多原版本选项。统一一行筛选，验收和重开不自动跳转。回复表单位于原评论下方，目标切换保留文本/再次修改意图；普通回复保留验收，勾选后仅重开相应需求。发起人代操作使用明确标签，验收显示实际操作者。手机使用导航抽屉和讨论面板。纯本地评论策略与原快捷键保留。

同步说明仅发起人可见：本地工作区依据真实连接状态警示；远程弹窗提供 MCP 排查帮助，不虚构远程浏览器能够检测本地智能体在线。

验证：

- `npm run typecheck`、`npm run build` 通过。
- `npm test`：83 通过，15 项独立集群测试按默认配置跳过；此前集群验收记录保留。
- `npm run test:comments`：父子元素、完整操作矩阵、队列、历史、并发草稿、重启及桌面/手机通过。
- `npm run test:shortcuts`：直接跨源和 opaque gateway 两种运行方式通过，包含焦点/输入/IME、历史、归档和手机布局。
- 新增 `tests/browser/hosted-layout.mjs`，通过现有 Caddy HTTPS 网关运行真实多用户测试，无端口映射。验证同元素两位作者独立需求、共用操作、匿名身份权限、参与者 revoke 403、发起人移除、5→4→3 人边界、行内回复草稿/正文、发布自动更新、自己的需求独立验收、普通回复保留验收、明确再次修改不影响他人需求、标签不跳转、手机讨论和导航。测试仅结束自身新建分享。
- 原型画布渲染等待真实 iframe 内容，浏览器无脚本错误。截图在 `test-results/approved-workspace/desktop.png`、`mobile.png`。

部署：`kind-local` / `ruyi-local`，Helm `ruyi` revision 8，镜像 `ruyi-hosted:20261112-approved`，镜像 manifest list `sha256:bb9cb8062914667459795dfeb0bfec1c039aa64b84afc1128b73cb7d5bf402c2`；API/worker/PostgreSQL/对象存储四 Deployment 正常，两个 PVC Bound，已有分享与持久数据保留。依然使用 `https://ruyi.dev.test:34000` → 现有 Caddy → NodePort 30085，无新增端口映射。

一次真实上传测试因 Docker 根盘仅余 1.3GB 被对象存储阈值阻止；清理超过一天未使用的可重建构建缓存后，重新创建的完整测试分享成功。未删除容器、镜像、卷或用户评审数据。

尚未执行主规范同步、归档、版本提升、提交或标签；按项目约定待用户授权本轮收尾。

最终只读复核原用户分享 `c46e85ef-36ed-4a94-95ff-b50755588271`：新版工作区、真实团队设计原型和两张图片均正常，浏览器脚本错误 0；截图 `test-results/approved-workspace/retained-entry.png`。未修改该分享的评论、需求或设计。OpenSpec apply 汇总 59/59 完成，严格校验通过。


## 2026-11-12 官方托管地址固定（17）

用户补充：服务地址由插件官方提供，不能任意填写；本地开发先使用已给出的 `https://ruyi.dev.test:34000`。

实现：`config/hosted-service.json` 由维护者统一维护正式/开发地址，`build:local` 在构建产物中固定开发地址；默认正式构建暂未配置域名，分享不可用，本地评审不受影响。`prepack` 通过跨平台 Node 包装器强制正式配置，外部 `RUYI_BUILD_PROFILE=local` 也不能使正常 npm pack 带入开发地址。运行时不提供地址环境覆盖。分享表单删除地址输入和浏览器地址偏好，MCP 使用 `share: true`，HTTP share API 只接受空对象，未知地址字段拒绝。客户端对恢复的关联核对固定服务来源，不向非官方地址发送凭证或生成管理链接，命令、上传与事件读取不跟随重定向。

验证：

- Typecheck / 本地构建通过，`npm test` 86 通过、15 项独立集群测试默认跳过。新增测试包含未配置正式服务、自定义 MCP 参数拒绝、精确来源匹配和恢复关联时 fetch 未被调用；HTTP 集成验证 baseUrl/hostedBaseUrl 被拒绝且未创建连接。
- 包安装完整浏览器回归通过（93 个公开文件），CLI/MCP 九工具和工作流兼容。另在外层设置 local profile 实际执行 npm pack，包内服务模块仍为 release / undefined 且不含 dev.test；对该正式 tarball 再次安装，MCP 参数确认存在 share 布尔开关、没有 hostedBaseUrl，CLI/技能/重启诊断通过。未发布包。
- `tests/browser/hosted-layout.mjs` 通过最终现有 HTTPS 网关：从真实本地工作区点击分享，确认对话框没有地址输入，直接创建真实分享，伪造自定义地址请求返回 400；继续完成多用户权限、发布、独立验收、回复、手机等回归。测试仅清理自身分享。
- 原产品本地 MCP 正常关闭并恢复同一数据目录，新进程 sessionId 与 shareId 保持；当前批准设计版本 `40f93b9c-4e4b-49d7-8615-46762c30e2c6`、49 项评论保留。演示项目也加载新构建并保留原分享。原用户入口只读复核：工作区/原型/两张图片正常、浏览器错误 0。

部署：kind-local / ruyi-local，Helm ruyi revision 9，`ruyi-hosted:20261112-official-origin`，manifest list `sha256:6a5697d2199ec7581409010341d1e4ceeb9a7e2c225d506de0950c3322a67bdc`。四项 Deployment 正常、两个 PVC Bound；使用现有 Caddy → NodePort，无新增端口映射。

最终上传曾再次受 Docker 可用空间约 1.4GB 阈值限制。一天以上缓存已无可清理项；在确认无 Docker 容器使用后，仅删除本项目旧测试镜像标签（保留当前及最近审核镜像；未移除集群中的镜像），并清理一小时前未使用的可重建缓存。未删除容器或持久卷，根盘恢复约 2GB 后上传与最终回归通过。测试还修正了成功关闭对话框后的等待竞态。

正式域名待维护者确定；无用户服务地址输入。收尾操作仍待授权。


## 2026-11-12 实际界面与批准稿还原修正（18）

用户指出设计稿与实现差距很大。本轮只改实际实现，不改批准设计稿或用户反馈。读取原会话，批准版本仍为 `40f93b9c-4e4b-49d7-8615-46762c30e2c6`，无 queued/processing 批次。前一轮功能验收没有覆盖完整视觉还原，本轮补充同尺寸对照和真实 UI 指标断言。

已修正：

- 桌面三栏为 192 / 自适应 / 332px；工具栏 104→88px，标题 23→17px；反馈栏标题区 70px、筛选区约 46px，与批准稿的布局一致。移除画布重复标题和圆角外壳，恢复灰绿画布、尺寸/版本说明及底部版本栏。保留真实目录层级、页面、设备逻辑视口与原型内容。
- 筛选改为浅绿选中块与真实计数，卡片恢复 1px 边框、9px 圆角、15/14/12px 内边距；头像恢复圆形、姓名/本人标记/时间/状态的同一行，回复缩进并使用相同署名结构，结果使用独立浅色块；行内编辑和草稿继续保留。
- 共享模式仅展开当前元素讨论，其他元素以数字/标题收起；可通过真实元素数字标记或讨论入口切换。标记基于唯一锚点定位，保留 source/origin/frameId 校验，预览模式隐藏；无效锚点不猜测。没有把设计稿演示评论注入真实评审。
- 新版本待验收提示显示真实数量，并提供查看结果入口；版本历史来自已发布元数据，排除候选/失败版本。旧版本使用原画布只读查看，返回最新不改变评审状态，有限历史策略保持。
- 分享、成员、新建分享与身份资料弹窗恢复说明层级、图标、间距和关闭入口；创建分享有明确等待状态。发起人管理入口携带独立邀请凭证，在浏览器校验其确为 visitor 凭证后保存，以直接展示真实邀请链接；管理凭证不进入公共邀请输入。匿名成员权限及服务器校验保持。
- 手机恢复紧凑横向/换行工具栏、可直接切换的预览按钮、底部讨论抽屉和导航；桌面不显示手机菜单/关闭按钮。

验证：

- Typecheck / build:local 通过。最终 `npm test`：86 通过，15 项独立集群测试默认跳过；`test:comments` 和 `test:shortcuts`（跨源与 opaque gateway）通过，保留纯本地完整操作矩阵、归档、历史、输入、IME 与快捷键。
- 最终真实网关 `tests/browser/hosted-layout.mjs` 通过：额外断言 88px 工具栏、17px 标题、1px/9px 卡片、无旧圆角画布、圆形头像、桌面手机控件显隐；数字标记切换讨论、预览隐藏标记、真实历史只读/返回、待验收提示、独立验收、普通回复/再次修改、草稿、手机预览及抽屉均通过。发起人邀请输入存在且不含管理令牌。测试仅结束自身新建分享。
- 同尺寸对照 `test-results/design-parity/approved.png` / `after-actual.png`；真实示例工作区及分享弹窗 `live-workspace.png` / `live-share.png`；流程截图 `test-results/approved-workspace/desktop.png` / `mobile.png`。批准稿演示姓名、数量和画布内容不作为真实业务数据复制。
- 原产品会话正常重启并恢复相同 sessionId/shareId，批准版本与 49 条评论保留；原示例分享 `309bc538-e168-40dd-b864-1b69a56b3c6d` 保留，未新增替代用户项目。只读复核实际工作区与分享弹窗，浏览器错误 0。已通过 Windows 默认浏览器打开实际示例工作区供用户复核。

最终部署：kind-local / ruyi-local，Helm ruyi revision 14，镜像 `ruyi-hosted:20261112-parity-ready`，manifest list `sha256:f5b4b071350e06d4bc6ee51bc4993f8e1bc1bf44cf2b20ea667098f4b480262e`。沿用现有 Caddy → NodePort 30085，无端口映射。

用户尚未复核本轮还原结果；未执行规范同步、归档、升版、提交或标签。


## 2026-11-12 用户要求逐项并排评审（本地文件）

交付 `reports/design-implementation-review/index.html`，批准版本固定为 `40f93b9c-4e4b-49d7-8615-46762c30e2c6`，对照实现 `ruyi-hosted:20261112-parity-ready`。26 个场景逐项包含桌面 1280×900 和手机 390×844，共 52 组 / 104 张截图，全部保持 1× 像素尺寸。

截图从批准的不可变资源和真实实现捕获。实现侧使用独立测试项目、真实匿名成员与真实托管接口；使用相同示例文案，画布内为提取的隔离样例，并明确不以样例内部像素差异冒充工具还原结论。创建中/失败只通过请求延迟和 HTTP 503 触发实际组件，未改写 DOM/上下文响应。所有测试分享关闭后才准备交付，已验证 4 个完整采集阶段的测试分享不可访问。未改动原产品会话与用户反馈。

逐项发现位于 `findings.md`：初步标记 5 项缺失或替代呈现、15 项差异、6 项主要结构接近待人工确认，不宣称全部还原。重点遗留包括未分享状态仍用旧布局、远程缺少本地离线警示、结束页缺少独立页面、历史过期提示形式、同步说明缺少可见文本框及身份资料路径差异。

评审页支持逐项导航、桌面/手机切换、整页/工具栏/导航/反馈/弹窗/底栏区域查看、原尺寸缩放、同步滚动、浏览器本地意见保存和导出 52 条评审记录。真实浏览器通过 file:// 验证全部图片、缩放、意见刷新保留和 JSON 导出；测试意见已清除，浏览器脚本错误 0。截图证据 `test-results/design-comparison-report/desktop.png` / `mobile-pair.png`。

共享 artifacts 网关复制被自动审批拒绝，理由是工作区外目的地导出设计截图缺少明确授权。随后用户明确选择“仅保留工作区内的本地文件”，因此未发布到网关。通过 Windows 默认 HTML 文件关联打开工作区文件（WSL 本地路径），用户可以离线并排审核。

本轮交付为评审材料，未继续修改产品实现、原批准稿、版本或提交，也未同步/归档变更。


## 2026-11-13 逐项初审结论

用户明确要求由 Agent 初审并给出差异意见。本轮逐项查看 26 场景、桌面/手机共 52 组截图，并核对相关实现代码；没有修改产品代码、批准设计稿或线上用户评论。意见保存在本地 `reports/design-implementation-review/initial-review.json` / `initial-review.md`，并接入原并排页；没有向共享网关或外部目的地发布。

结论：初审不通过；19 项需修改、6 项有条件通过、1 项待补证据。P1 场景为 09、10、11、12、14、16、20，按六个根因处理（11/14 同源）：移动端过期反馈被抽屉遮挡、本地同步状态不可核验、结束确认未区分同步状态、结束后保留旧评论/绿色待验收提示、未分享仍是旧布局、创建成功没有直接交付链接。后端未同步保护应保留，不能为了 UI 一致移除。

区分误报/合理差异：不要求真实姓名、编号、时间和版本号等于演示值；保留有价值的搜索、授权管理、关闭/取消能力；画布缩放需等价原型补证；第15项归档画面处于定位/加载中间态，先补拍再判，不能据此宣称画布缺失。

并排页每项增加 AI 初审优先级、依据、建议、验收标准及证据边界。人工结论和浏览器本地意见保持独立，导出同时包含初审和人工意见。真实浏览器通过本地 file:// 检查52组意见及图片、人工意见刷新保留、导出包含双方独立结论，脚本错误 0。测试意见仅位于隔离浏览器并已清除。

任务12.3重新标为未完成，反映完整设计还原尚未达到要求；没有把局部回归通过当作整体验收通过。未开始本轮整改、规范同步、归档、升版、提交或标签。

## 2026-11-13 全场景差异后的第一版修复

- 按现有差异报告优先修复核心流程：持久镜像确认/心跳与远程同步提示、过期历史模态提示、结束确认与并发保护、独立结束页、共享视觉外壳、创建成功直达邀请链接、可选择的同步修复说明。未将本轮视为全部设计对齐完成，12.3 保持未完成。
- `npm run typecheck`、`npm run build:local` 通过。普通 Vitest 回归 90 项通过，随后新增的“SQLite 提交后才确认、写入失败不确认”测试及相关同步测试 8 项通过（其中 7 项为已运行项）。HTTP 测试最初在受限网络环境中遇到监听 EPERM，改用正常测试权限后全部通过。
- `tests/browser/hosted-parity-v1.mjs` 在真实 `ruyi-local` 服务和独立测试项目验证 13 个检查：本地手机外壳、创建后直接复制独立邀请、成员不能伪造确认、拒绝未来水位、确认不推进事件、真实同步状态、可选择修复说明、未勾选禁用结束、同步结束不强制丢弃、确认期间新反馈阻止删除、实际停本地后的离线警示、强制删除终态、旧链接刷新终态。截图位于 `test-results/parity-v1/`，没有浏览器脚本错误。
- `tests/browser/hosted-layout.mjs` 通过：多用户权限、同元素独立需求与验收、行内回复/草稿、筛选、历史只读、预览、头像成员和手机导航。更新既有断言以匹配“保存回复”和“没有结果时不显示再次修改”。`npm run test:browser` 通过原纯本地 stdio MCP 工作流，覆盖两次发布、CSS/JS 状态恢复、非法候选、组件、令牌与进程重启。
- 已使用 Helm 升级 `kind-local/ruyi-local`，release `ruyi` revision 15。API/worker 镜像 `ruyi-hosted:20261113-parity-v1`，OCI 清单 `sha256:97c30317b773b4df0aeabc0853ce27500244b0aa3f592781e3215c21c7f1b2ba`。四个 Deployment 均 1/1，复用现有 Secret/PVC 与 dev.test 网关，没有端口映射。
- 恢复既有人工审核客户端并确认原分享 `309bc538-e168-40dd-b864-1b69a56b3c6d` 仍可用；远程发起人上下文返回实际 `synced` 状态。没有重新创建用户空间或改变原反馈。
- 第一版复审报告位于 `artifacts/team-review-parity/v1/report.html`，沿用不可变批准版本的基准截图与对应结构，实现侧重新采集；旧报告保留供对照。采集脚本按新手机面板与成功直达链接/过期模态路径更新。

- 最终复审报告校验通过：52 组对照、104 张界面截图、104 份结构记录、156 张衍生差异/放大图，采集错误与页面脚本错误均为 0。补充断言区分“结束确认”与前一层分享设置，明确等待心跳过期后再采集未同步风险；两种结束文案和未勾选禁用态均通过。
- `http://192.168.31.192:8765/v1/report.html` 已通过 HTTP 浏览器验证全部 52 组、深链接、差异过滤、手机宽度与本地报告目录边界；仅提供用户已授权的报告目录。修复前报告保留在上一层。复审仍有 12 个状态需调整、14 个状态条件通过/待用户复核，不等于用户验收完成。

## 2026-11-13 元素讨论编号与无法展开

用户报告大量编号条目点开没有正文。只读核对当前权威数据：49 条评论均为 resolved，归属于 47 个讨论。原实现折叠列表遍历所有讨论，而正文按“全部”实际未归档条件过滤，造成无效条目。修复为选择、折叠条目、正文共用筛选；将该筛选明确标注为“进行中”；显式点击画布已有讨论时按其状态展示，保持记录与验收状态不变。展开正文先于画布定位，旧目标不可定位不阻塞阅读。

原项目只读浏览器验证已逐一展开全部 47 个归档讨论，49 条记录与事件水位不变，页面错误 0。证据：`test-results/discussion-expansion/result.json`、`project-archive.png`。本地工作区使用 `scripts/preview-project-local.mjs`，明确原项目/设计/数据路径，加载既有网关 CA，独立后台运行并保留原会话。

- 讨论筛选修复已部署到 kind-local/ruyi-local，Helm revision 16，镜像 `ruyi-hosted:20261113-discussions`，OCI 清单 `sha256:b1f94db5c7db625afa1d6e26df5575bf711c868ea239ea236440ac1d564f9556`。Typecheck、本地构建及带新增“混合状态归档不得出现进行中折叠条目”断言的真实托管浏览器回归通过。已重新打开本项目 4181 本地入口，原会话与评论不变。

## 2026-11-13 固定顺序始终展开与保存竞态

- 按用户澄清实施“始终展开”：匹配筛选的讨论按稳定创建顺序显示，创建下一条、选择元素或定位不把旧讨论移动到顶部。原项目只读验证当前 51 条评论，49 条归档评论对应 47 个展开讨论，定位前后顺序和记录水位不变；截图及结果为 `test-results/expanded-discussions/project.png`、`result.json`。
- 隔离浏览器测试通过 10 次评论保存，覆盖本地工作区、团队界面投影、从归档/待验收筛选新建和保存响应延迟竞态；确认先前评论持续展开、选择前后顺序不变、旧响应不关闭或清空新草稿。测试显式使用临时 SQLite 与 hosted UI projection，不声称已完成云端完整回归。
- 真实云端新测试分享创建遇到环境阻塞：S3 写入返回 `XMinioStorageFull`（HTTP 507），/data 对应文件系统约 147 GiB，剩余约 1.2 GiB，达到 MinIO 最低余量保护。没有降低保护阈值或清理共享 Docker/其他项目数据。旧分享的读取与现有评论功能仍可验证；新分享上传完整回归待空间问题解决后补跑。
- Typecheck、本地构建和 OpenSpec 严格校验通过。已部署 kind-local/ruyi-local，Helm revision 17，镜像 `ruyi-hosted:20261113-expanded-discussions`，OCI 清单 `sha256:4007d15bc5be02f292cbc1d501589fd39775f3e9006aecc2a28b74fb3362c71a`。原项目本地工作区已更新，未改动设计资源与用户评论。

- 最终 `npm run test:browser` 通过纯本地浏览器与 stdio MCP 工作流：两次发布、CSS/JS 状态恢复、非法候选、组件、令牌与重启。

## 2026-11-13 内层设计稿遗留折叠

用户指出设计稿内层仍含折叠评论。确认实际工作区已修复，但 `design/components/team-review/app.js` 仍只渲染当前 target，并有 other-discussion 切换条目。源文件草案现按固定 target 顺序同时渲染全部筛选匹配的讨论；补充按目标添加/回复/定位，不因选择改变顺序，保留讨论容器滚动位置。

草案通过 26 个设计状态与桌面/手机验证，折叠条目 0、页面错误 0，新增和定位后顺序不变。证据位于 `artifacts/design-expanded-draft/{desktop.png,mobile.png,verification.json}`。验证仅在独立浏览器的原会话不可变预览上临时替换待发布资源，不写真实评论。当前发布版本仍是 40f93b9c，不能将草案截图视为已发布。

新增持久发布 Unix socket 控制面并重启服务的提案被自动审批拒绝，理由是持久控制面未明确授权。拒绝命令没有执行，`scripts/preview-project-local.mjs` 保持原版，未添加该通道。用户确认后应使用既有 MCP 流程；本地对象存储磁盘余量保护仍阻碍新资源上传，未绕开校验或改写分享关联。

存档策略目前仅讨论：建议分享期间不按条数自动删除，按元素讨论分页且页内始终展开；尚未实现分页、保留条数或自动清理策略，等待用户选择。

## 2026-11-13 归档分页与生命周期确认

用户确认分页，且归档随设计稿历史版本保留，版本过期时清理相关归档评论。规范以验收结果版本作为锚点，保护进行中需求和混合讨论；自动清理、删除事件同步和恢复防复活仍为任务 23.3，未执行现有数据清理。

前端归档按 20 个完整讨论分页。3 个单元测试、typecheck、OpenSpec strict 校验通过；真实项目只读浏览器验证 47 个讨论分为 20/20/7、页内展开、跨页回复草稿保留、评论及同步水位不变，证据 `test-results/archive-pagination/result.json`。分页尚未部署到集群。

内层设计草稿通过 27 个状态、桌面/手机验证：47 个讨论分三页，无折叠条目和页面错误；画布标记可跳到对应页，跨页草稿恢复通过。修复新增画布标记继承 pointer-events:none 导致不可点击的问题。证据 `artifacts/design-expanded-draft/verification.json` 及 `archive-{desktop,mobile}.png`；仅测试浏览器替换资源，线上版本仍 40f93b9c。对象存储空间保护阻碍发布，未调整阈值或清理共享磁盘。

## 2026-11-13 从原设计稿工作区交付

用户要求设计稿统一通过原工作区返回，不使用独立 HTML。已停止独立报告 HTTP 服务，通过已有交互式 MCP 客户端读取原会话 idle 上下文，再以 conversation 来源发布分页设计稿。发布成功版本 `907ae691-22f8-4ca9-a805-2942b6ed771f`，会话仍 `7edf66f6-24ff-4cfe-b3d5-e54bf82f8473`，分享仍 `c46e85ef-36ed-4a94-95ff-b50755588271`，发布后 51 条评论保持不变。原保持在线脚本恢复提供工作区，未添加 Unix socket 或其他新控制通道。此前对象存储空间阻碍本次已解除，发布成功；自动清理和集群分页部署仍未完成。

## 2026-11-13 已批准归档设计同步实现

以用户通过的设计稿 `907ae691-22f8-4ca9-a805-2942b6ed771f` 为准，同步实际工作区归档分页（20 个完整讨论/页、固定顺序/编号、跨页草稿与画布定位），补齐服务端归档清理。清理只匹配最后一次有效验收及最新处理结果的过期版本，不按原始提出版本推测。重新打开、活动批次、其他有效归档及混合讨论中的进行中需求保留；没有可靠验收记录的历史导入评论保留。批次快照、专属消息和含旧正文的幂等结果一起清理。

删除意图先写入独立删除账本（仅 shareId/requestIds），然后提交 SQL 并产生 share.changed 水位事件。旧操作返回 feedback_expired，旧导入跳过 tombstone；备份恢复先重放删除记录。本地 SQLite 镜像和 hosted-recovery 恢复快照同步移除对应记录，纯本地评审不受影响。

验证：
- typecheck、build:local、OpenSpec strict、git diff --check 通过。5 个相关单元测试文件共 21 项通过，其中包含恢复到较低水位时清理旧恢复快照。
- `tests/browser/archive-pagination.mjs` 临时项目真实桥接验证跨页画布编号与重复点击同一编号，不改序、不拆页；`test-results/archive-marker-pagination/result.json`。
- `tests/browser/project-archive-pagination.mjs` 本地与 --hosted 只读验证原项目 47 个归档讨论分为 20/20/7，49 条归档评论不拆组，跨页草稿保留、手机不横向溢出、页面错误 0，评论总数 51 和水位在检查期间不变。证据为 `test-results/archive-pagination{,-hosted}/result.json` 及截图。
- 隔离连续评论回归：SQLite 实际保存 + 托管界面投影，10 次保存和延迟响应竞态通过，证据 `test-results/sequential-comments/result.json`。因真实存储空间限制，此项不声称新建分享完整云端流程通过。
- `tests/integration/archive-retention-k8s.mjs` 在 ruyi-local 临时测试 Pod 中运行，真实 PostgreSQL 独立 schema `archive_test_df5f2196708e` + 临时内存卷 MinIO；原始版过期不提前删除、验收版过期清理、混合讨论和未知历史保留、写删除账本后中断的恢复、事件水位、旧命令/导入不复活、恢复旧备份不复活全部通过。脚本自行清理 schema/三个测试桶，临时 Pod 已删除，无测试评论写入原项目。

部署：kind-local/ruyi-local，release ruyi，Helm revision 19，API/worker 都为 `ruyi-hosted:20261113-archive-pagination-v2`，镜像列表摘要 `sha256:8894379cac16391d04f2c891262c4cf1cb3bc84c120c318c5118df7ece64456e`，两个工作负载就绪。原本地工作区重载新实现，仍使用同一 session/share，设计稿版本保持 907ae691。

环境限制：真实 MinIO 上传测试返回 XMinioStorageFull / HTTP 507；完整清理验证改用临时内存 MinIO，未降低真实存储阈值、清理共享缓存或更改 PVC。实际浏览器读取和分页通过，新增设计资源、删除账本写入及备份仍依赖共享磁盘恢复可用空间。任务 23.2/23.3 完成，12.3 的其余界面对齐仍未完成，不归档整个变更。

## 2026-11-13 批准稿 907ae691 与实现全状态复审

用户要求重新对照设计与实现并交付 HTML。报告为 `artifacts/approved-parity-20261113/report.html`，不修改实现或设计，不代验收；任务 12.3 继续未完成。27 个状态 × 桌面/手机 54 组，108 张成对截图、108 份结构快照、54 张原始像素热图、108 张局部红框截图，另有 4 张未替换数据的真实项目截图。部署原始 JS/CSS 与本地构建逐字节一致，摘要保存在 captures.json；API/SSE/业务样例为隔离视觉 fixture，明确不冒充后端 E2E。所有 fixture API 禁止访问真实 share，真实项目只读检查 51 条评论及水位不变。

复审结论：归档分页核心结构对齐，手机分页外框均为 (1,782,388,61)，面积差 0%；20 个状态需调整、7 个状态条件通过/待复核（按状态计数，不代表 20 个独立缺陷）。主要差异：分享弹窗 440×592.9 -> 460×720.6，外框面积 +27.1%；手机评论标题区 55 -> 67px；取名/创建/同步/结束弹窗操作行未对齐；纯本地评论沿用旧结构；待处理删除和待验收重新打开操作在批准稿未呈现，需协调设计与旧规范；回复输入仍复用新增需求占位文案。历史列表已校准为两侧 3 条记录，版本数字/日期作为数据差异，不将额外记录造成的高度差误判为 CSS。焦点边框不单独判错，画布 iframe 缩放不当作工具样式缺陷。

报告逐组加载检查通过：54 组原图及裁图全部可读，页面和 HTTP 错误 0，检索/筛选/缩放/红框与手机无横向溢出通过，见 verification.json。使用本机 0.0.0.0:8765 简单 HTTP 服务预览，未发布到 artifacts 外部网关。

## 2026-11-13 按初审执行首轮整改

用户授权初审并修复后，统一 dialogShell：440px 宽、标题/说明/关闭区、body与等宽操作行、遮罩、创建错误/进度、取名全宽按钮；分享中同步帮助和撤销邀请改为行内操作，进入同步说明不再叠加分享弹窗。历史以整行入口展示版本、日期和真实发布摘要（来自 request 或 source，不伪造演示变更内容）；过期条目打开明确解释。手机工具栏标题改为左对齐14px，评论标题区从67px恢复55px，评论上下文和动作行恢复批准稿间距。

纯本地通过只读呈现适配复用讨论头、卡片、结果和署名回复；同元素旧记录仅显示在同组，不合并存储ID、状态、批次、结果或线程。保留本地动作矩阵、单元素复用、追加回复自动重开、撤销重开和冻结批次。定位/原版本移至讨论头部，测试同步验证这些动作仍存在。删除、待复核重新打开继续保留，不以减少截图差异删除原有能力。回复区采用正确占位文案、三行输入及单需求重开说明，未丢弃未保存草稿。

回归曾捕获初始化前点击归档标签的错误；修复 renderComments 在上下文到达前的保护，并通过请求握手确定性延迟初次 context、提前点击归档、再放行响应的浏览器测试验证。不是用固定 sleep 掩盖竞态。

验证通过：typecheck、build:local、git diff --check；5个单元/接口文件21项；最终冻结构建的 npm run test:browser（两次发布、CSS/JS恢复、非法候选、组件/令牌及重启）；test:comments（父子元素、完整动作矩阵、历史草稿、冻结输入、两浏览器冲突、旧记录重启保留）；test:archive、test:conversation、test:deleted、test:gateway；隔离连续评论10次保存及延迟响应；归档20/20/7、跨页画布编号及重复选择；实际托管项目只读分页和草稿验证。

部署 kind-local/ruyi-local，release ruyi revision21，API与worker就绪，镜像 ruyi-hosted:20261113-review-alignment-v2，列表摘要 sha256:24b111c1bbe577b1a19b6c013f298c5bc4f7d114316b9ab16e934e9f45283c01。原本地工作区保持相同session/share并重载，设计稿版本仍907ae691，51条评论与同步水位未变，未代验收。

修复后报告 artifacts/approved-parity-20261113/fixes/report.html，54组均从最终部署资源重新采集，摘要核对一致，candidate=false；另有4张真实项目只读截图。原始初审与修复前截图保留，每组可回看。手机标题区55px及首卡139.2px与稿一致；取名弹窗440×331.2px与稿一致；分享弹窗从460×720.6改善至440×583.5px（稿440×592.9）。报告54组图片、红框、检索筛选、缩放、手机无溢出均通过，页面/HTTP错误0。

说明：演示姓名、版本数字、来源摘要和聚焦描边不作为独立缺陷；发起人角色不伪装成演示人物。保留操作差异和少量终态/卡片强调等细节，未声称像素级一致，12.3仍未完成。视觉 fixture 不冒充后端 E2E；此前 MinIO 507 导致的新建分享/资源上传链路本轮未重新宣称通过。没有提交、升版、打标签或推送。

最终交付时已用默认浏览器打开原项目工作区和 fixes/report.html。只读核对 ruyi-objects 的 /data：147G 总量、141G 已用、可用 0、使用率100%；未清理共享磁盘、降低 MinIO 阈值或声称资源上传恢复。此环境限制需单独解除。

## 2026-11-13 最终用户验收

用户先确认第24场景审核通过，随后明确确认“12.3 审核通过”。据此关闭整体界面对齐任务12.3，当前变更87/87项任务完成。此前待复核说明作为历史记录保留；本次记录用户验收，不新增测试通过声明，也不改变受控视觉场景与真实后端测试的证据边界。此前记录的 MinIO 507 环境限制没有因此被视为已修复。同步主规范、归档、升版、提交及附注标签待用户授权后执行。

## 2026-11-13 第24场景：头像、完整姓名与修改名字入口

用户指出桌面第24场景排列不齐、缺少修改名字按钮。核对批准稿发现应为本人小满详情；旧报告误采以安（他人）详情，不能将他人没有本人改名入口当作权限缺陷。同时实现本人头像直接进入改名表单，确实缺少批准稿的“详情 -> 修改我的名字 -> 表单”路径。本轮已修正两者。

本人详情复用 dialogShell，头像42px、姓名15px/角色11px按行垂直居中，移除旧hint段落额外上下间距；全宽“修改我的名字”只对当前参与者出现。改名使用原rename命令，保留身份ID与评论归属；成员列表的修改名字仍可直接打开编辑。查看他人不提供改名入口，发起人移除他人的能力保留。头像色彩与顶部同一成员顺序保持一致。

验证：typecheck/build通过；tests/browser/member-profile.mjs 在临时项目、隔离API响应中验证先看详情、排布居中、本人改名保存/刷新、ID不变、他人无改名入口、手机无横向溢出，页面错误0；未改真实用户名或评论。批准稿与实现桌面详情外框均为 x420 y297.109375 width440 height305.78125，修改按钮及说明已出现。

部署kind-local/ruyi-local，Helm revision22，镜像ruyi-hosted:20261113-member-profile，摘要sha256:d2e3fe2966a79f32a67714f6bf07ed9843c65e9a2909e56e8fb2229420237dbb。成员列表与本人详情桌面/手机4组重新采集；50组未受影响场景沿用review-alignment-v2，并分别标明implementationImage/bundles/reused，旧图不冒充新图。第24项明确更正本人/他人采样错误，旧图仅供追溯，不直接比较两种身份条件的操作数或高度。报告仍为artifacts/approved-parity-20261113/fixes/report.html。54组报告导航、截图、红框、缩放及手机校验通过，页面/HTTP错误0；原项目51条评论和水位未变。未提交、升版、打标签、推送或归档。


## 2026-11-13 新增真实 E2E 与录像验收

用户要求更新变更并实现 E2E、保留视频。新增 tests/e2e/hosted.mjs、report.mjs、verify-report.mjs 及 npm run test:e2e；test:hosted:browser 改指向真实网关入口。固定 kind-local/ruyi-local 与维护者官方开发网关，真实 API/SSE、两名同名匿名成员、MCP 发布，临时项目及独立分享；不使用端口映射。服务集成使用当前 API 镜像中的独立 schema/测试桶，明确不冒充浏览器端到端或共享工作负载重启。

调试真实 E2E 时发现实际画布更新竞态：上下文因评论刷新先读到新版本，revision.published 到达后旧的上下文版本比较提前返回，导致版本号更新而 iframe 仍显示旧版。已改为同时检查实际 frame.target.revisionId。确定性回归 tests/browser/publication-context-race.mjs 在旧构建稳定失败、修复构建通过；其仅控制 SSE 时序，真实本地保存评论及验证发布，不作为托管 E2E 证据。typecheck、build:local、完整 npm run test:browser 通过（两次发布、CSS/JS 恢复、无效候选、组件/令牌、重启）。

已部署 Helm revision23，API/worker 镜像 ruyi-hosted:20261113-e2e-publication-race，OCI index sha256:667e72debe552eafbb0cf3c81d06eea8211264c88abaf235e0e15a5853e63390，复用既有 Secret/PVC。前置只读检查对象存储约15GB可用；本轮重新执行真实写入，不再沿用此前507阻塞为当前结论。新报告记录远程 JS/CSS 与本地构建逐字节一致。

测试按原限额执行；连续发布可能触发 rate_limited，使用相同幂等键每10秒退避，不降低服务限额。失败同样保留报告及录像。调试期间三条本轮测试分享因早期注册凭证错误/清理遇到限流而遗留，已通过准确ID与测试名称断言写正常删除账本，由 worker 清理；未修改用户分享。已补清理退避、创建后恢复关联及失败私有临时恢复信息，凭证不进入报告。

最终真实运行：`NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt npm run test:e2e`，run `2026-11-13T09-08-31-441Z-dd7b94`，20/20场景通过，浏览器错误0、清理错误0。包括环境前置、真实分享、两名同名成员及身份记忆、连续评论和同步、本人改名、编辑与越权/跨项目/来源隔离、本地停止及恢复、真实断网草稿、冻结批次/幂等、MCP完整验证发布和自动更新、独立验收/回复意图、真实47讨论分页、发布至v13验证10版保留窗口及归档清理、手机、移除/撤销、结束竞态、真实数据与对象清理、本地保留及新分享隔离，以及单独标注的2组真实PG/S3故障集成。新发布主路径未替换API或SSE响应；大量分页需求用真实API准备，处理发布走MCP。

报告 `artifacts/hosted-e2e/2026-11-13T09-08-31-441Z-dd7b94/report.html`，JSON及8段WebM保留同目录，39张逐步截图。角色包括本地、远程发起人、甲、乙、甲的新标签、恢复本地、手机及结束后本地。通过 `tests/e2e/verify-report.mjs` 真实浏览器验证8段视频元数据和画面解码、步骤跳转、39张图全部加载、桌面/手机报告无横向溢出，HTTP/页面错误0；独立ffprobe全部视频时长非零。验证结果 `report-verification.json`，审核页截图 `report-desktop.png` / `report-mobile.png`。

现有简单HTTP服务器监听0.0.0.0:8766，仅服务工作区内 artifacts/hosted-e2e，不上传外部。审核入口 `http://localhost:8766/2026-11-13T09-08-31-441Z-dd7b94/report.html`。失败运行视频及诊断保留，不把失败或未执行项记为通过。最终只读核对本轮所有测试名称/时间范围下仍含正文的分享0条、archive_test_/resilience_test_临时schema 0个；最小无正文删除账本与tombstone按产品策略保留。用户原有项目、分享与评论不纳入测试写入或清理范围。

本节仅声明自动化结果，视频仍待用户审核；不表示执行共享工作负载的故障重启或生产部署。变更94/94任务完成；同步主规范、归档、升版、提交和附注标签仍待授权。


## 2026-11-13 按场景并排审核录像和操作步骤

用户要求视频和场景放在一起，并提供操作步骤。新增 tests/e2e/review-guide.mjs，为20个实际执行场景提供前置条件、执行角色、编号操作步骤及预期结果；UI、MCP、真实API和后台断言分清证据边界。report.mjs 改为桌面左步骤右视频、手机上下排列，17个浏览器场景内嵌对应角色录像，支持视角切换、按原录像时间段播放、片段末尾暂停、0.5/0.25倍速及截图封面。环境前置与2组纯服务集成没有浏览器录像，直接列步骤和结构化断言结果。原8段视频、39张截图、20/20业务结果不变，旧角色视图保存在report-role-view.html，未重跑或改写业务测试结果。

校验暴露原 Python 简单HTTP服务器不支持Range，非零时间定位会从头播放。改为同地址的简单Node静态服务器 tests/e2e/serve-report.mjs，监听0.0.0.0:8766，支持206/Content-Range；不引入端口映射。node --test tests/e2e/serve-report.test.mjs 通过，覆盖中段/尾段读取、416越界、HEAD和文件目录隔离。已替换准确核对属于本项目的旧预览进程。

最终 tests/e2e/verify-report.mjs 校验20个场景、17个内嵌播放器、8段原视频的全部角色视角、39张图、各场景时间实际推进与起止边界、减速控件、桌面两列及手机一列/无溢出，页面及HTTP错误0。report-verification.json、report-desktop.png和report-mobile.png已更新。审核地址保持 http://localhost:8766/2026-11-13T09-08-31-441Z-dd7b94/report.html 。本次仅更新报告、说明及本地静态预览，不改变产品设计稿或用户评论；没有同步主规范、归档、升版、提交或打标签。


## 2026-11-14 官网、账号、项目、Key及平台后台设计阶段

用户明确“先完成设计稿，通过用户审核后再继续代码实现”。本轮只编辑design原型、设计矩阵/记录与本地审核辅助脚本，未实现网站/账号/配额/管理员业务，未部署新产品服务、注册真实账号或发送邮件。新增19页、93个确定性状态和186个桌面/手机入口，原team-review/workbench及manifest稳定ID保留；导航树分官方网站、个人控制台、平台后台和既有评审设计。共享组件portal-shell/forms/feedback复用原品牌标志与tokens。页面及交互为本地模拟，示例Key均ruyi_demo_假数据。

node scripts/verify-portal-design.mjs 通过186个入口、桌面/手机注册登录、建项目、Key范围/重新认证/一次展示、停用账号、降低配额、结束分享及403场景；无横向溢出、无脚本错误。关键表单标签ID和评论锚点唯一性抽查通过。截图和验证保存在artifacts/website-design-20261114；仅作内部证据，不作为独立设计稿入口。页面状态/审核路径见design/website-review-matrix.md。

在原会话idle、无queued/processing批次情况下，以conversation来源经stdio MCP发布；没有合成用户评论或领取现存待审核批次。原工作区helper暂时停止释放锁，SDK使用相同projectRoot/designRoot/dataRoot，并在发布后恢复helper和原本地4181/4182监听；不结束远程分享，不新增控制socket/后台评论监控。新版本4729237a-9588-4f61-9974-1e2d06da319f，基版907ae691-22f8-4ca9-a805-2942b6ed771f；MCP完整真实浏览器验证340个页面与组件入口成功。原sessionId 7edf66f6-24ff-4cfe-b3d5-e54bf82f8473保持，发布前后51条评论ID与状态一致。publication.json记录证据，凭证仅在私有.ruyi-design/hosted-entry.json中。

已完成28.1/28.2/28.3/34.1；28.4与34.2仍待用户审核与后续意见处理。用户批准前不推进网站、账号、API Key、配额及平台后台业务实现，不同步主规范、归档、升版、提交或打标签。
