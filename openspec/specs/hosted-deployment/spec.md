# hosted-deployment Specification

## Purpose

规定官方托管评审服务的可部署、持久化和清理恢复要求，并要求通过本地 Kubernetes 集群运行真实端到端验收，使持续在线协作与故障行为能在生产部署前被复现和审查。

## Requirements

### Requirement: Deployable persistent hosted service
托管服务 SHALL 提供可重复构建的容器、部署配置、数据迁移与健康检查，数据库、资源和清理进度 MUST 跨服务实例重启持久保存，配置与凭证 MUST 分离。客户端本地模式 MUST 不依赖托管基础设施。

#### Scenario: Restart hosted workloads
- **WHEN** 服务和清理任务实例重启
- **THEN** 已发布版本、评论和处理状态保留，未完成清理恢复执行，不丢失或复活评审

### Requirement: Maintained local Helm deployment
仓库 SHALL 在 `deploy/` 维护 Helm chart，用于 `kind-local` 集群的 `ruyi-local` 命名空间。默认本地部署 SHALL 使用单个 `ruyi-membership` release，并要求发起人使用会员 API Key 创建分享。Chart SHALL 提供 API、worker、可选 PostgreSQL/S3、迁移与备份任务，通过外部 Secret 引用凭证；升级 MUST 复用既有凭证及持久数据。人工审核环境 MUST 保留到用户明确要求清理，并提供可访问的示例和操作说明。服务配置 MUST 与 Helm 部署层分离，以允许未来单独实现 FC 适配。

#### Scenario: Install and retain for user review
- **WHEN** 用户要求部署本地审核环境
- **THEN** 在 `ruyi-local` 安装会员 Helm release，验证服务、示例链接和 API Key 要求，并保留工作负载与数据供用户审核

#### Scenario: Upgrade without rotating identity or data
- **WHEN** 重复执行本地 Helm 部署
- **THEN** 既有数据库密码、S3 凭证、签名密钥、TLS Secret 和 PVC 保持，不因升级重新创建身份或丢失评审

#### Scenario: User reviews without local port forwarding
- **WHEN** 用户通过本地人工审核入口访问
- **THEN** 使用现有 dev.test HTTPS 网关直连 ruyi-local 的 NodePort，工作区及每分享原型保持独立来源，不依赖 kubectl port-forward 或本地端口映射进程

### Requirement: Single-origin development ingress for public pages
本地 NetBird 网关 SHALL 使用同一受信 HTTPS 来源提供官网、会员、运营和分享入口，并将这些入口及会员分享的独立 UUID 预览域名转发到同一会员 release。网关 MUST 保留 API/SSE 的来源校验和既有会员邀请的兼容路径。网关规则须可校验并持久保存，重载 MUST 不影响其他项目。

#### Scenario: Verify member review through the local gateway
- **WHEN** 在 `kind-local/ruyi-local` 部署入口调整并热加载网关
- **THEN** 浏览器可完成根路径官网导航、会员与独立运营登录及会员邀请打开，每个分享的预览在独立来源加载

### Requirement: Local Kubernetes end-to-end acceptance
本地端到端验收 MUST 使用明确指定的本地 Kubernetes context，破坏性工作负载测试使用隔离测试 namespace；非破坏性浏览器验收 MAY 在保留的 ruyi-local 中使用独立测试项目和分享，故障集成测试 MUST 使用独立 schema 与测试桶，运行真实托管工作负载、数据库和对象存储，并覆盖独立工作区/预览来源和至少两名匿名成员。测试 MUST 不以纯 mock 或单进程内存环境替代，也不得操作生产集群或其他项目资源。

#### Scenario: Full team workflow in a local cluster
- **WHEN** 执行本地 Kubernetes 验收
- **THEN** 证明发起人离线时可评论、重连补齐、所有权限制、各自验收、验证发布自动更新、历史淘汰和结束分享清理均正常

#### Scenario: Wrong cluster or unavailable prerequisites
- **WHEN** context 非指定本地环境或入口/持久存储前置条件缺失
- **THEN** 测试停止并说明条件，不静默切换集群或降级为 mock，不宣称验收通过

### Requirement: Reproducible failure evidence and scoped cleanup
验收 SHALL 记录 context、namespace、镜像标识、命令和结果，覆盖重启、断线、重复事件、并发发布及关闭/上传竞态。测试清理 MUST 仅删除本轮资源，凭证 MUST 不进入证据文件或仓库。

#### Scenario: Teardown after a failed test
- **WHEN** 测试中途失败并清理
- **THEN** 保留无凭证诊断证据，只清理该轮测试资源，不删除其他 namespace 或持久卷


### Requirement: Retained browser end-to-end review evidence
真实浏览器验收 SHALL 通过现有 HTTPS 网关运行，不使用本地端口映射或模拟 API/SSE 替代真实服务。每次运行 SHALL 保留发起人与至少两名匿名成员的操作录像，以及逐场景截图、断言结果和本地 HTML/JSON 报告；失败也 MUST 完成录像并记录失败步骤。场景 SHALL 覆盖匿名身份、权限、连续评论与同步、本地离线及恢复、MCP 发布、独立验收、归档分页、历史生命周期、手机与结束清理。非浏览器故障/恢复集成证据 MUST 单独标注。

#### Scenario: Review a successful or failed run
- **WHEN** 一轮真实 E2E 完成或中途失败
- **THEN** 用户可从工作区内报告查看各角色视频、对应步骤与截图、部署标识及通过/失败/阻塞/未执行结果，凭证和完整管理/邀请链接不进入证据

#### Scenario: Preserve the original review environment
- **WHEN** 测试运行及执行清理
- **THEN** 只操作本轮创建的分享、临时项目/schema/桶，不修改用户已有评论、不暂停共享服务、不删除其他项目或持久卷


### Requirement: Website authentication and mail deployment configuration
官方部署 SHALL 提供网站/认证/项目接口、数据库迁移、邮件发送适配、账号配额配置和可撤销会话/Key状态存储，配置与Secret分离；正式来源、邮件与额度策略未明确时 MUST 不将开发默认值当成正式服务启用。部署 SHALL 沿用本地Helm及无端口映射网关，邮件测试捕获入口 MUST 不进入生产。

#### Scenario: Local account workflow with captured mail
- **WHEN** 在kind-local/ruyi-local运行账号网站验收
- **THEN** 使用隔离测试账号和本地收件箱完成邮箱验证/密码重置，通过真实服务持久化，不向真实用户发信或清理原项目

#### Scenario: Upgrade existing hosted service
- **WHEN** 升级增加账号/项目/Key及配额门禁
- **THEN** 迁移可重复并保留原分享/评论，正式模式无匿名创建后门，回滚不重新开放旧上传接口或复活已删除内容

### Requirement: Account and website end-to-end review evidence
端到端验收 SHALL 增加网站桌面/手机、两账号隔离、邮箱密码流程、Key 首显、账号项目边界及撤销、并发配额、候选撤销竞态、首次上传自动建项目与订阅订单及匿名和账号评审回归。报告 SHALL 将场景、操作步骤、预期结果和对应录像放在一起，真实API/MCP/后台断言明确标识；密码、邮箱令牌、会话、Key完整值 MUST 不进入录像/截图/日志。

#### Scenario: Review new authenticated workflow
- **WHEN** 完成新网站及插件账号授权流程验收
- **THEN** 用户可按场景查看脱敏视频、实际操作步骤和断言，原96项完成记录不冒充新增账号功能通过，失败和阻塞明确保留


### Requirement: Controlled administrator bootstrap and recovery
平台管理员 SHALL 通过受控运维初始化流程维护独立运维身份，不能依赖默认密码、首次注册或公开可调用的提权接口。初始化/恢复配置 SHALL 与仓库分离，过程 SHALL 可审计。系统 MUST 阻止删除、禁用或降级最后一个有效管理员；锁死恢复须通过站点外受控流程，不能绕过正常账号验证建立公开后门。

#### Scenario: Initialize the first administrator
- **WHEN** 运维通过受保护输入对独立管理身份执行有效初始化
- **THEN** 仅创建指定独立运维身份并留审计，不能改变普通用户账号角色，凭证不进入网站、日志或仓库

#### Scenario: Protect and recover administrative access
- **WHEN** 操作会使最后一个有效管理员不可用，或站点需要执行锁死恢复
- **THEN** 普通后台拒绝最后管理员破坏操作，恢复只由受控站点外流程执行并记录，不暴露公开恢复接口

### Requirement: Administrator workflow acceptance evidence
本地真实验收 SHALL 覆盖后台桌面/手机、普通账号/Key直访拒绝、自提权拒绝、角色撤销、最后管理员保护、会员订单/套餐发布、隐私接口拒绝、套餐冲突/并发门禁、订阅到期和运营审计。测试 MUST 使用隔离管理员/账号/项目，不操作原用户身份和资源，报告 SHALL 将场景步骤、预期和脱敏录像放在一起。

#### Scenario: Review platform governance safely
- **WHEN** 在kind-local/ruyi-local验收管理员流程
- **THEN** 提供普通账号和管理员的真实权限断言、会员权益/上传竞态证据及可播放场景录像，测试清理仅覆盖本轮资源

### Requirement: Local subscription acceptance without real charges
本地k8s验收 SHALL 使用隔离支付适配器验证订单核验、重复及乱序回调、自动续费及取消竞态、扣款失败、退款审核与核验、退款及到期权益；生产支付提供方/密钥、价格、退款资格和记录保留政策 SHALL 在上线前显式配置审核。本地测试 MUST 不进行真实付款，不在报告暴露支付凭证。

#### Scenario: Review membership flow locally
- **WHEN** 在ruyi-local运行订阅验收
- **THEN** 通过现有HTTPS网关提供场景、步骤、脱敏视频和真实服务断言，支付为隔离适配器，无端口映射

### Requirement: Official Hong Kong FC ingress
生产服务 SHALL 在阿里云香港 FC 提供 `https://ruyi-design.com/`、`/share`、`/membership` 和 `/operation`。分享链接 MUST 使用主站 `/share`，每个分享的原型 MUST 通过 `https://<shareId>.ruyi-design.com/` 加载。生产插件 SHALL 使用维护者配置的同一正式来源，原型来源 MUST 与主站会话和其他分享隔离。

#### Scenario: Visit the site and an active share
- **WHEN** 用户访问正式首页、会员入口、运营入口或有效分享邀请
- **THEN** 路由到对应页面，未登录的运营访问进入 `/operation/login`，评审从该分享专属域名加载原型

#### Scenario: Verify preview isolation and event recovery
- **WHEN** 原型尝试访问主站凭证或替换分享域名，且参与者的评审事件连接断开并重连
- **THEN** 未授权访问被拒绝，评审恢复持续接收事件并按游标补齐遗漏

### Requirement: Automatic FC certificate renewal
生产 TLS 证书 MUST 覆盖 `ruyi-design.com` 和 `*.ruyi-design.com`，证书 SHALL 由定时 FC 自动续签并部署到两个域名绑定，HTTP 请求 SHALL 跳转 HTTPS。续签状态和剩余有效期 MUST 可监测，失败 MUST 可重试并保留各绑定上仍可用的证书。私钥 MUST 仅存于受控存储与绑定流程。

#### Scenario: Renew both production bindings
- **WHEN** 云端定时任务完成一次到期前续签
- **THEN** 根域及实际分享子域均呈现有效新证书，已有域名路由继续工作

#### Scenario: Retry a partial certificate update
- **WHEN** 一个绑定已更新而另一个更新失败
- **THEN** 任务记录失败并发出告警，仍可用的证书继续服务，重试后两个绑定收敛到新证书

### Requirement: Fresh private production data and recovery
生产服务 SHALL 使用香港私有 RDS `pgm-j6cphtprt042j6h8` 上的新生产数据库，并在同一个香港私有 OSS 桶内按不同对象前缀持久化资源、删除账本及备份。现有环境数据 MUST 留在原环境。应用 MUST 通过私网访问数据库并使用运行账号，迁移 MUST 使用独立管理凭证执行。定时维护 SHALL 处理未完成清理和备份，恢复 MUST 应用删除账本，防止已结束分享重新可访问。

#### Scenario: Initialize and upgrade production
- **WHEN** 首次部署、重新部署或 FC 实例重启
- **THEN** 首次使用新库和独立存储，后续部署保留新增的生产数据，原环境数据未迁移，应用仍可通过私网读写

#### Scenario: Resume interrupted maintenance
- **WHEN** 定时任务重复执行或清理、备份及恢复中断
- **THEN** 可继续处理，清理状态保持一致，已结束分享保持关闭

### Requirement: Production verification codes by DirectMail
生产注册 SHALL 通过阿里云 DirectMail 将一次性验证码发至用户填写的邮箱，并要求输入有效验证码完成邮箱验证。SMTP MUST 使用加密连接和配置的发件身份。验证码 MUST 限时、限次并绑定邮箱与用途，重发后旧码失效。未验证用户 MUST 无法创建托管项目或 API Key。

#### Scenario: Register using a delivered code
- **WHEN** 用户收到验证码并在注册页输入有效值
- **THEN** 邮箱完成验证，用户可按现有权限与配额继续操作，验证码不可重放

#### Scenario: Resend or submit an invalid code
- **WHEN** 用户重发验证码或提交过期、错误、超出尝试次数的验证码
- **THEN** 只有仍有效的最新验证码可完成验证，服务在多实例间一致执行重发和尝试限制

### Requirement: Production Alipay subscriptions
生产付费 SHALL 使用支付宝，通过服务端核验支付通知及订单归属、收款方、金额、币种和状态，幂等更新权益。首发 SHALL 使用一次性支付和手动续费，每个新账期由用户主动付款。上线前 MUST 核实正式网站收款及退款能力，并落实价格、配额、退款和记录保留策略。运行凭证 MUST 与部署凭证分离。

#### Scenario: Reconcile payment and refund
- **WHEN** 同一订单或退款收到重复、乱序通知，或浏览器先报告成功
- **THEN** 只有经核验的结果可生效，权益至多变化一次，未确认退款仍保留原权益

#### Scenario: Open paid plans after verifying payment capability
- **WHEN** 支付宝网站收款或退款尚未验收
- **THEN** 保持公开付费入口关闭并报告阻塞

### Requirement: Independent website and MCP release versions

官网的发布版本 SHALL 独立于 MCP、CLI 和 npm 包版本。官网构建 SHALL 提供可从页面核对的版本，官网版本标签 MUST 不触发 npm 发布。

#### Scenario: Build a website-only change

- **WHEN** 维护者提升官网版本并构建网站
- **THEN** 构建页面显示新的官网版本，MCP 握手和 CLI 继续报告各自所用的 npm 包版本

#### Scenario: Tag a website version

- **WHEN** 维护者推送官网的 `web-vVERSION` 标签
- **THEN** npm 发布工作流不触发

### Requirement: Independently build the website and hosted sharing service

官网、会员与运营页面以及分享服务端 SHALL 作为一个独立子项目构建和部署。其容器 SHALL 使用官网子项目的构建结果，继续支持现有 FC 与本地 Helm 的应用、迁移和维护入口。

#### Scenario: Build the hosted service from a clean checkout

- **WHEN** 维护者只构建官网子项目及其共享依赖
- **THEN** 生成可用于 FC 与 Helm 的官网服务容器，容器使用官网版本并能启动、通过就绪检查及运行维护入口

#### Scenario: Connect the MCP package to the independently built service

- **WHEN** 用户以现有 API Key 从 MCP 客户端上传并分享原型
- **THEN** 官网服务继续按现有协议处理请求，分享及预览沿用原来的访问路径
