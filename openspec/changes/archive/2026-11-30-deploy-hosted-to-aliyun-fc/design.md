# Design

## Context

托管入口是 Node 24/Fastify 应用，现有镜像和 Helm 使用 PostgreSQL 与 S3。启动过程包含迁移、清理和存储预检，后台工作依赖常驻循环。邮件支持 HTTPS 中继和本地捕获，付费支持支付中继及本地沙箱。公开部署须满足既有原型来源隔离、账号验证、运营身份和订单核验规范。[提案](proposal.md) · [部署规范增量](specs/hosted-deployment/spec.md)

## Goals / Non-Goals

复用现有服务协议和镜像构建，建立独立于 Helm 的 FC 生产入口。生产数据从空库开始，旧环境及其资源继续由原部署管理。现有 Helm、本地构建和评审流程作为兼容性回归基线。

## Decisions

### Web 入口和原型隔离

香港 FC Web 函数运行现有 HTTP 应用，FC 自定义域名终止 TLS。根域承载 `/`、`/share`、`/membership`、`/operation`，后者使用独立管理员会话。预览使用 `https://<shareId>.ruyi-design.com/`，保留按分享签发并校验的票据以及现有资源子路径。主站 Cookie 限定主机，写入校验可信来源和 CSRF，预览域拒绝主站 API。校验 FC 转发后应用可识别原始 Host，拒绝未知主机和伪造转发头，并检查默认函数 URL 的访问边界。正式插件固化根域与会员路径，本地配置继续用于本地测试。

### 证书续期

参考 `game-translator` 的 FC 续签方案，采用独立定时函数、ACME DNS-01 与单张覆盖根域和泛域名的 RSA 证书。首次签发和续期由同一受控流程管理。持久保存 ACME 状态及签发结果，将证书分别更新到 FC 的两个域名绑定，保留路由和 TLS 配置。记录每个绑定实际部署的证书指纹，以便重试时仅补齐未完成的绑定。独立续期角色承担 DNS 验证、证书存取和 FC 绑定操作。验收从公网读取根域和实际预览子域的证书，并测试 DNS 校验、部分更新重试和到期告警。业务发布使用版本及别名管理，证书轮换独立于业务发版。

### 私网数据与任务

核对指定 RDS 的 VPC、内网端点、可用区、vSwitch、安全组和白名单，使用校验证书与主机名的数据库连接。通过受控私网任务使用 `DB_ADMIN_*` 初始化新生产库并执行可重复的 schema 迁移。Web 与维护任务使用 `DB_RUNTIME_*`，按运行所需权限授予，启动只检查 schema 可用性。以 FC 扩容和 Web、维护实例重叠计算连接预算。

香港 OSS 使用内网 S3 兼容端点和虚拟主机寻址，将区域和寻址方式参数化。生产使用私有桶 `ruyi-design-production`，按 `assets/`、`deletions/`、`backups/` 前缀限制列举和对象权限，删除账本只有读取和写入权限。验证当前 SDK 的上传、读取、列举、复制和批量删除。将清理、会话修剪、邮件、备份轮换和支付对账迁至有限时的 FC 定时任务，使用持久状态处理重试。隔离恢复先重放删除账本再开放读取。

### 邮件验证码

复用 `AccountMail` 接口增加 SMTP 适配器，现有 HTTPS 中继和本地捕获继续用于已有部署。按照参考项目的 DirectMail 配置接收 `.env` 中的 `Backend__SmtpHost`、`Backend__SmtpPort`、`Backend__SmtpUser`、`Backend__SmtpPassword` 和 `Backend__SmtpFrom`，使用 `smtpdm.aliyun.com:80` 并强制 STARTTLS 与证书验证。FC 保持 RDS 私网访问，同时具备到该 SMTP 地址的公网出口。使用已配置的发件身份向用户填写的邮箱发信，实际地址和密码通过运行配置注入。

在现有验证状态基础上增加一次性验证码和输入流程。生成随机码并存储带服务端密钥的摘要，按邮箱、用途与尝试次数做持久化校验。原子作废已消费验码和重发前的验证码。密码恢复维持现有受控恢复流程，通过同一生产发件适配器投递。验收以实际收信、输入验证码和获得已验证账号为准。

### 支付宝与部署身份

沿用 `PaymentProvider` 及现有订单、权益和退款状态机，在供应商适配层处理支付宝网页下单、原始通知验签、主动查单及退款。检查应用、商户、订单号、金额币种和状态，再交付规范化事件。首发采用手动续费，用户每次主动发起付款。既有自动续费集成继续使用原授权流程。支付宝运行配置来自 `.env` 的 `PAYMENT_ALIPAY_*`。项目数和存储额度按会员设计稿配置。免费版提供 2 个项目和 256 MiB，专业版提供 20 个项目和 2 GiB，创作版提供 50 个项目和 10 GiB。运营确认的首发价格为专业版每月 ¥5 或每年 ¥50，创作版每月 ¥10 或每年 ¥100。开放购买前确认退款和记录保留策略并验收收款及退款。运营身份通过站点外的受控流程初始化。

当前有效付费账期可申请全额原路退款，由运营人工审核。退款经支付宝核验后撤销对应权益。订单、成交套餐、退款和相关的注销处理记录自相关事项结清后至少保留三年，适用的法定或争议保全期限更长时按较长期限执行。

本地部署入口读取 `ALIYUN_DEPLOY_ACCESS_KEY_*` 执行获授权的阿里云操作。FC 运行时按组件注入应用配置和最小权限角色，独立隔离迁移、Web、维护和续期权限。配置示例和验收证据使用变量名与脱敏结果。

## Risks / Trade-offs

- FC 出入口可能改变请求头或 SSE 的持续时间。通过主站与预览域运行浏览器验收，覆盖冷启动、实时事件、断线游标恢复、长连接与并发上传。
- 泛域名可能将未配置子域指向 FC。路由校验要求主站或符合有效分享身份的预览域，并在调整 DNS 前核对现有记录。
- 支付宝公私钥可本地核验。正式网站收款和退款需核实商户产品权限，并在两个能力验收通过后开放购买。
- SMTP 已在参考项目验证，香港如意函数的出口和实际投递单独验收，证据区分 SMTP 接受与用户实际收信。

## Migration Plan

1. 只读核验阿里云账号访问、RDS 私网信息、DNS、OSS、邮箱配置和支付宝商户能力。落实商户策略、配额与隔离验收资源。
2. 创建如意生产库和独立存储，执行应用迁移及独立管理员初始化。发布受控候选版本，验收 Web 与维护函数。
3. 通过续期函数签发证书，绑定根域和泛域，校验 HTTPS、自动续期及应用路由。仅在支付、邮件、评审和回滚验收完成后开放生产入口，再启用正式插件构建地址。
4. 回退时切回已验证的应用版本或暂停新入口，保留生产数据、对象和删除账本。回退前检查旧版本兼容当前 schema，支付确认或退款仍按可核验结果结算。

## References

- `game-translator/docs/aliyun-smtp-setup.md`、`docs/acceptance/fc-mail-acceptance-20261108.md` 和 `docs/fc-free-certificates.md` 提供已验证的 SMTP 与 FC 证书续签参考。
- [FC 自定义域名](https://help.aliyun.com/zh/functioncompute/configure-custom-domain-names) · [FC 访问 RDS PostgreSQL](https://help.aliyun.com/zh/functioncompute/access-the-rds-postgresql-database) · [DirectMail SMTP 地址](https://help.aliyun.com/zh/direct-mail/smtp-endpoints) · [OSS 的 S3 兼容性](https://help.aliyun.com/zh/oss/developer-reference/compatibility-with-amazon-s3)
