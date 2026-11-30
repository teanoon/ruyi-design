# 香港 FC 部署

`s.yaml` 定义独立的数据库迁移、后台维护和 Web 函数。Web 默认公网函数 URL 关闭，生产域名及证书由独立流程绑定。维护函数接收 FC 定时事件，处理邮件队列、清理、备份和续费检查。

## 只读预检

| 检查 | 结果 |
| --- | --- |
| FC | `ruyi-hosted-web` 和 `ruyi-hosted-maintenance` 已部署到香港。Web 的 `candidate` 和 `production` 均指向版本 `5`。版本 `4` 仅用于支付宝验收，版本 `3` 可回退至验收前配置。根域和泛域 HTTPS 已绑定 `production`。 |
| RDS | `pgm-j6cphtprt042j6h8` 运行 PostgreSQL 18，开放私网 5432，实例连接上限 200。香港 FC 验证了 TLS 1.3、证书链及私网主机名。初始化前 `ruyi_production` 没有用户关系、用户例程和应用 schema。 |
| VPC | 从 `vpc-j6cbsennus6h52bbks272` 的香港 B 区 vSwitch `vsw-j6chhl9qqa4oarcjcdeoz` 和默认安全组 `sg-j6c6qs1mo55jiz6h3xss` 验证了 FC 到 RDS 和 OSS 私网端点的实际出站。vSwitch 网段 `172.31.0.0/24` 已由 RDS 的 `172.31.0.0/16` 白名单覆盖。 |
| DNS 与 RAM | 已从两台权威 DNS 验证根域和随机预览子域均解析到部署账号的香港 FC 公网 CNAME。部署身份完成首次 HTTPS 绑定。`fc-certificates` 可执行 DNS-01，`ruyi-deploy` 可由香港 FC 扮演并访问生产桶。 |
| OSS 与 ACR | 部署身份已确认 `ruyi-design-production` 位于香港。香港 FC 使用 `fc-certificates` 查询该桶返回 403。香港私有仓库 `registry.cn-hongkong.aliyuncs.com/teanoon/ruyi-design` 已接收候选镜像。已回读 `linux/amd64` manifest，匿名访问该标签返回 401。 |
| 邮件与支付 | 香港 FC 对 DirectMail 完成 STARTTLS、主机名校验和 SMTP 认证。指定 Gmail 测试收件箱已收到生产验证码和密码重置邮件，发件身份与配置一致。支付宝应用密钥配对、网站收款、签名查单和原路全额退款均已验收。首发采用手动续费。生产已发布专业版和创作版的价格及额度。运营已确认人工退款审核和最少三年记录保留策略。 |

## 准备部署配置

将从目标 RDS 获取并验证过的 CA 公钥证书放在受控的构建目录中，文件名为 `rds-ca.pem`。先运行 `npm run build:website`，再构建 `deploy/hosted/Dockerfile` 镜像，再以只包含 CA 文件的目录为构建上下文，使用 `deploy/fc/Dockerfile` 将证书加入基础镜像。`RUYI_HOSTED_IMAGE` 构建参数填写基础镜像。为如意使用同账号下的香港私有 ACR 仓库，目标路径按项目名取 `registry.cn-hongkong.aliyuncs.com/teanoon/ruyi-design`。推送后将 `RUYI_FC_IMAGE` 设置为该仓库的构建标签或摘要，用香港 FC 签名候选调用验证冷启动拉取。 [阿里云个人版镜像仓库](https://help.aliyun.com/zh/acr/user-guide/use-a-container-registry-personal-edition-instance-to-push-and-pull-images)

香港生产 Web 使用 `fc-checkout-20261130030610`，远端 OCI 索引摘要为 `sha256:a2d2eb7d82b929a208de7af2c280ab09c4196b28a57e7851b4b354a9e4dcef97`。维护函数使用 `fc-maintenance-20261130033308`，摘要为 `sha256:9b4b2475a751b6cc185f1dc56163c4782c7fe6bc20c6059ee1f9867e5f0b3eca`。候选容器使用非 root 用户 `node` 运行，构建时为 CA 所在目录设置遍历权限。后续构建使用新标签，并通过 `RUYI_FC_IMAGE` 指定。

香港临时探针回读了相同镜像摘要。签名冷启动调用返回 HTTP 200，验证了 `linux/amd64` 容器的应用入口、CA 文件的可读性与运行 UID `1000`。另用两个不可变版本验证了 `candidate` 别名切换到新版及回退到原版，签名调用确认实际运行版本。别名更新后调用结果需要等待传播。临时函数、版本和别名已删除。真实业务函数及其域名仍需独立验收。

部署脚本读取项目根目录的 `.env` 和当前环境。`ALIYUN_DEPLOY_ACCESS_KEY_ID`、`ALIYUN_DEPLOY_ACCESS_KEY_SECRET` 和 `RUYI_FC_ACCOUNT_ID` 仅提供给本地 Serverless Devs。`DB_ADMIN_*` 和 `DB_RUNTIME_*` 分别构造指向 `ruyi_production` 的私网连接。签名预检确认专用空库及运行角色缺失后，使用 `DB_RUNTIME_*` 创建了独立低权限角色。候选镜像的签名迁移调用连续两次返回成功，迁移函数随即删除。运行角色通过 TLS 读取 schema 版本 `1` 和扩展版本 `8`，测试写入在同一事务回滚后已确认不存在。运行角色无 schema 创建权限和 schema 版本更新权限，分享及会员记录数均为零。

Web 和维护使用 `ruyi-deploy`，可用 `RUYI_FC_OSS_ROLE` 指定其他角色。使用 FC 在每次调用中注入的临时 STS 凭据访问 `ruyi-design-production`。免费档为 2 个项目、256 MiB（`268435456` 字节）。稳定的 `RUYI_HOSTED_SIGNING_KEY` 可由项目 `.env` 或 Git 忽略的 `deploy/fc/.secrets/hosted.env` 提供。 [FC 临时凭据](https://www.alibabacloud.com/help/en/functioncompute/context-and-log-format)

[OSS 运行策略](./oss-runtime-policy.json) 将 `assets/` 和 `backups/` 限定为读、写、删，并将 `deletions/` 限定为读、写。列举请求必须指定这三个前缀之一，Web 就绪检查使用限量的前缀列举。发信使用已有的 `Backend__Smtp*` 密钥和杭州 DirectMail 的 STARTTLS 端点。部署和服务日志仅记录脱敏结果。 [OSS RAM 授权](https://help.aliyun.com/zh/oss/user-guide/ram-policy/)

单桶布局已在隔离 PostgreSQL 和 S3 环境中验证备份恢复、删除账本重放及按前缀清理旧备份。香港 FC 使用 `ruyi-deploy` 的 STS 凭据，在 `ruyi-design-production` 上验证了三个前缀列举、上传、同桶复制、读取和批量删除。该角色也可删除测试账本对象，实际权限覆盖范围大于建议策略。生产签名预检已验证 RDS 和 OSS 同时可用，清理和备份的签名调用均通过，四项定时维护已启用。香港时间 2026 年 11 月 30 日 03:00 的真实备份定时任务已在生产桶生成备份清单。

生产对同一定时备份事件重复签名调用两次，返回相同的完成快照，清理、邮件和支付宝对账的重复调用均成功。隔离 PostgreSQL 和单桶 S3 验证了备份清单写入前中断、重试复用同一快照、删除账本跨恢复重放，以及对账查单中断后的支付与退款幂等。

## 应用入口

官网版本记录在 `config/website.json`，对应的 Git 附注标签为 `web-v<版本>`。只改官网时更新这个文件。正式构建会把版本写入公开页面的 `ruyi-website-version` 元标签，可在部署后检查实际页面。部署计划报告当前源码版本，FC 函数版本号和镜像摘要用于定位部署与回退。MCP 和 npm 包另用 `packages/mcp/package.json` 及 `v<版本>` 标签，官网标签不会触发 npm 发布。

`node deploy/fc/run.mjs plan` 输出离线部署顺序。安装 Serverless Devs 后通过 `deploy migration --skip-push` 和 `deploy maintenance --skip-push` 选择对应资源。只通过签名调用迁移函数，事件内容为 `{"action":"migrate"}`。迁移完成后通过应用连接验证 schema，并单独收回不再需要的管理访问。香港 FC 拒绝 30 秒间隔，已将邮件队列调整为每分钟处理。临时函数收到了符合维护事件格式的真实定时调用。

首次使用 `deploy web --function --skip-push` 只部署 Web 函数。使用 `version web publish` 发布不可变版本，再用 `alias web publish --alias-name <alias> --version-id <version>` 管理候选与生产别名。建立 `production` 别名后运行 `deploy web --skip-push`，HTTP 触发器和自定义域名均指向该别名。临时函数验证了绑定别名的 HTTP 触发器，禁用默认公网 URL 后从公网调用返回 403。切换前核对实际镜像、网络、环境配置、DNS、TLS、SMTP、支付宝及端到端验收，回退保留数据库和 OSS 内容。 [Serverless Devs 部署选项](https://docs.serverless-devs.com/user-guide/aliyun/fc3/deploy/) [FC HTTP 触发器](https://help.aliyun.com/zh/functioncompute/configure-an-http-trigger-for-a-function-and-invoke-the-function-by-using-http-requests)

生产 HTTPS 已验收 `/`、`/share`、`/membership`、`/operation` 和 Web 就绪接口。匿名浏览器从 `/operation` 进入 `/operation/login`。免费额度返回 `2` 个项目和 `268435456` 字节。匿名、会员会话和插件 Key 请求运营数据接口均返回 401，未知来源的会员 API 请求返回 403，默认 FC 公网 URL 返回 403。

通过受控签名探针创建了两个临时会员账号，验证码由内存捕获。使用正式域名验证了验证码只能使用一次、会员登录、插件 Key 鉴权、项目上传和发布、匿名评论、SSE 重连补齐事件、跨分享隔离及主站会话隔离。带有效凭据的分享子域根路径现在打开默认原型，结束分享后预览返回 410，清理后删除了临时账号和项目。版本 `2` 发布前，已验证 `candidate` 别名在版本 `2`、`1`、`2` 之间切换。

香港生产回退演练将 Web 别名从版本 `5` 切到 `3`，再恢复为 `5`。两个版本共享相同生产配置。演练期间核对了健康检查、免费额度、套餐、两笔已退款订单和支付宝维护对账。

正式插件构建使用 `https://ruyi-design.com` 和 `/membership`，已通过打包安装、CLI、MCP 和浏览器验证。开发构建使用本地 Helm 网关 `https://ruyi.dev.test:34000`，会员 release 第 24 版的 20 项端到端场景全部通过。纯本地评审的浏览器和 MCP 回归也已通过。

指定测试邮箱完成了生产验证码登录和重复验证码拒绝验收。实际重置邮件中的链接可用一次。重置后旧密码、旧会员会话及旧插件 Key 均被拒绝，新密码可登录。普通会员使用 `/account/login`，运营使用 `/operation/login`。生产验证了会员凭据和会话无法进入运营，运营凭据和会话也无法用于会员登录。首个正式运营账号已创建并验证登录、查询概览和退出。

首个独立运营账号通过官网 workspace 的 `npm run operator --workspace apps/hosted -- provision` 创建。运营邮箱和密码来自项目 `.env` 中的 `MANAGEMENT_ADMIN_USER` 和 `MANAGEMENT_ADMIN_PASSWORD`。临时签名 FC 通过校验证书和主机名的 TLS 连接私有 RDS，通过受保护标准输入把密码交给 CLI，执行完成后删除该函数。数据库只保存密码哈希，业务函数环境只保留运行所需配置。若运营邮箱也用于会员，初始化会拒绝复用会员密码。

## 支付宝

线上按[会员设计稿](../../design/components/portal/views-membership.js)配置套餐名称和额度。付费价格采用运营确认的版本，以[线上套餐页](https://ruyi-design.com/pricing)为准。

| 套餐 | 月付 | 年付 | 项目数 | 存储 |
| --- | ---: | ---: | ---: | ---: |
| 免费版 | ¥0 | ¥0 | 2 | 256 MiB |
| 专业版 | ¥5 | ¥50 | 20 | 2 GiB |
| 创作版 | ¥10 | ¥100 | 50 | 10 GiB |

部署读取现有 `PAYMENT_ALIPAY_*`。服务使用电脑或手机网站支付，每个付费周期由用户主动付款。通知地址为 `https://ruyi-design.com/membership/api/billing/alipay/notify`。通知验签和签名查单通过后才发放权益。维护函数会重查待确认订单和已发起退款。`RUYI_HOSTED_ALIPAY_SALES` 默认 `0`，由运营决定何时开放购买。

当前有效付费账期可在会员订单页申请全额原路退款，由运营人工审核。支付宝确认退款后撤销该笔订单的付费账期。订单、成交套餐、退款和相关的注销处理记录自相关事项结清后至少保留三年，适用的法定或争议保全期限更长时按较长期限执行。到达最短期限后的归档或删除由运营核对保留义务后处理。

官网实付验收可为 Web 函数设置 `RUYI_HOSTED_ALIPAY_TEST_ACCOUNT_ID`，同时保持公开购买关闭。只有该 ID 对应的已验证会员会话能通过 `/membership/plan` 下单或继续付款。会员可在 `/membership/orders` 申请退款，运营在 `/operation/orders` 审批。验收结束后移除测试账号配置。

2026 年 11 月 30 日，测试会员在官网完成两笔专业版月付 ¥5 付款。待付款时未发放权益。首笔到账后，会员获得 20 个项目和 2 GiB，自动续费处于关闭状态。首笔退款撤销该账期后，会员在官网主动发起第二笔付款，获得独立的新账期。第二笔在运营网页审批退款。支付宝签名查询确认两笔均已按原金额原路退款，生产数据库确认两个账期均已撤销，会员恢复为免费权益。生产通知端点拒绝无签名请求。自然到期后手动购买新账期、重复通知及退款状态另在隔离 PostgreSQL 中验证通过。

## 证书自动续期

证书函数默认复用部署账号的 `fc-certificates` 执行角色，可用 `RUYI_FC_CERTIFICATE_ROLE` 指定其他角色 ARN。用 [证书权限策略](./certificates/role-policy.json) 核对 `ruyi-design.com` 的 DNS-01 写入与清理、CAS 读写和香港 FC 域名配置权限。部署身份需能将该角色关联到 FC。通过私有部署配置提供如意的 ACME 账号密钥 `RUYI_ACME_ACCOUNT_KEY_BASE64`，可使用 Git 忽略的 `deploy/fc/.secrets/acme.env`（权限 `0600`）。联系邮箱 `RUYI_ACME_CONTACT_EMAIL` 可选。该函数只接受 FC 签名事件和每天两次的定时触发。部署前在 `deploy/fc/certificates` 内执行 `npm ci --omit=dev` 打包运行依赖。

域名管理员在云解析 DNS 为 `ruyi-design.com` 手动添加 `@` 和 `*` 两条 CNAME，均指向 `<部署账号 ID>.cn-hongkong.fc.aliyuncs.com`。两条记录的解析线路均选默认。`@` 用于主站，`*` 用于 `https://<分享ID>.ruyi-design.com/`。证书函数按需创建和清理 DNS-01 验证记录。 [FC 自定义域名配置](https://help.aliyun.com/zh/functioncompute/configure-custom-domain-names)

香港签名探针验证了现有角色可以关联到 FC，并能查询 CAS 证书列表及香港的根域和泛域绑定。补充 AliDNS 授权后，探针成功查询 `ruyi-design.com` 的 DNS 记录，成功添加并删除了 `_acme-challenge` 测试 TXT。两台权威 DNS 均确认测试 TXT 已清理。香港 FC 使用 Let’s Encrypt 测试环境完成了根域和泛域名的真实 DNS-01 签发，临时函数已删除。

`ruyi-hosted-certificates` 已启用每天两次的 `renew` 定时触发器。切换演练签发并从 CAS 读回正式新证书，根域与实际分享的预览子域均已通过公网 TLS 握手验证。新证书覆盖 `ruyi-design.com` 和 `*.ruyi-design.com`，有效期至 `2027-02-28T02:40:21Z`，SHA-256 指纹为 `62653e108d91499eb307ddc7a619725e5bc016b2d7f5f1bb649354182064b462`。演练前指纹为 `0dfb8fc7f6adcf19766a2690f3357e5f793262ec9cc68979aff00123154296aa`。再次签名调用续期，已部署证书保持一致且未重绑。故障测试覆盖根域先成功、泛域更新失败后仅重试泛域，并核对路由保留。

续签失败告警通过 DirectMail STARTTLS 发送到 `RUYI_ACME_ALERT_TO`。距到期不足 30 天且续签失败时，主题标明临近到期。运营已确认收到香港 FC 的演练邮件。生产目前已清空告警收件人并暂停邮件，定时续签和失败日志继续运行。恢复邮件告警时可显式配置该变量。

先通过签名调用执行 `{"action":"rehearse"}` 做 Let's Encrypt 测试环境 DNS-01 和 TXT 清理，再执行 `{"action":"issue"}` 首签并将证书和私钥归档到 CAS。生产别名与 CNAME 就绪后，从 CAS 安全取得如意的 PEM 证书链及配套私钥，运行 `node deploy/fc/bind-domains.mjs <certificate-chain.pem> <private-key.pem>`。此命令使用 `.env` 的 `ALIYUN_DEPLOY_ACCESS_KEY_*` 查询并创建两个 HTTPS 绑定，部署身份需具备 `fc:GetCustomDomain` 和 `fc:CreateCustomDomain`。可重复运行此命令以完成只成功一侧的首次绑定。

完成 HTTPS 绑定后启用 `renew` 定时触发器。定时续期将证书存入 CAS 并比较两个绑定的实际指纹，单侧失败时下次继续更新未完成绑定。证书角色只更新已有绑定。验证两个公网来源的证书、HTTP 跳转和定时失败告警后记录验收结果。确认旧部署仍在提供服务的情况下，保留其路由及证书。
