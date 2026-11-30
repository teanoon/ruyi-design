# Proposal

## Why

如意设计需要可持续运行的正式托管服务，面向真实用户提供原型分享、协作评审、会员和商业运营。现有部署入口用于本地 Helm 验收，香港 FC 需要独立的生产配置与可重复验收流程。

## What Changes

- 在阿里云香港 FC 3.0 部署托管站点，使用 `ruyi-design.com` 提供官网、`/share`、`/membership` 和 `/operation`，在 `https://<shareId>.ruyi-design.com/` 加载各分享的原型。
- 由独立定时 FC 自动续签并部署覆盖根域和预览泛域名的 HTTPS 证书。
- 使用香港私有 RDS PostgreSQL `pgm-j6cphtprt042j6h8` 上的新生产库和香港私有 OSS。按新环境初始化，保留原环境数据。
- 通过杭州阿里云 DirectMail 发放注册验证码，沿用 `.env` 已配置的发件身份。首发采用支付宝一次性付费和手动续费。首发价格由运营确认，专业版为每月 ¥5 或每年 ¥50，创作版为每月 ¥10 或每年 ¥100。
- 增加生产预检、独立数据库迁移、定时维护、正式插件地址配置和上线验收。

## Capabilities

### New Capabilities

### Modified Capabilities

- `hosted-deployment` 增加官方生产部署、证书续期、私网持久化、注册发信、支付宝接入和上线验收要求。
- `hosted-review` 让会员支持由支付方决定的手动续费，兼容既有自动续费。

## Impact

涉及托管应用启动、认证邮件适配、支付宝接入、生产配置、FC 部署和维护入口。正式插件构建使用生产来源，生产凭证从独立环境注入。现有 Helm 继续用于本地部署和回归验收。
