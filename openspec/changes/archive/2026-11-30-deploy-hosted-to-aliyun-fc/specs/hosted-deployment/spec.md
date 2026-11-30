# Spec Delta

## ADDED Requirements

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
