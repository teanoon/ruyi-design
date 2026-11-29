# 托管账号与会员验收 · 2026-11-28

验收站 [ruyi-membership.dev.test:34000](https://ruyi-membership.dev.test:34000/) 通过 NetBird 和现有 Caddy HTTPS 网关访问，首次验收的后端是 `kind-local/ruyi-local` 中独立的 `ruyi-membership` Helm release（第 6 版）。镜像 `ruyi-hosted:20261128-membership-v6` 的 OCI 摘要为 `sha256:ac19e5e474829507c50b85db03604d42bf06ea5b78253068133651bf99fb6c2c`。使用独立数据库、对象存储、捕获收件箱和支付沙盒。

[当前逐页截图对照](page-parity-current-differences.html) 覆盖 21 个页面，包含桌面和手机实拍。

| 验收场景 | 操作与通过条件 | 录像 |
| --- | --- | --- |
| 会员确认 | 选择月付或年付。确认续费条款后进入沙盒并完成付款。 | [桌面](desktop.webm) · [手机](phone.webm) |
| 关闭续费、申请退款 | 关闭续费后显示到期不续费。会员可在当前已付账期内提交退款，运营审核后由支付沙盒确认。 | [桌面](desktop.webm) · [手机](phone.webm) |

浏览器录像从登录后的页面开始，未录入密码、邮箱验证链接、Cookie 或完整 Key。桌面为 1280 × 900，手机为 390 × 844，两段录像均通过 HTTP Range 206 检查。

网关 API 验收覆盖两个独立账号的注册及捕获邮件、Key 首显和撤销、首次上传和发布、项目隔离、登录及同名匿名评审、移除成员、结束分享。沙盒验收覆盖重复付款、独立 worker 自动续费、拒绝上一账期和其他账号的退款申请、退款后释放付费权益及配额。独立 PostgreSQL 的签名适配器测试另覆盖乱序回调、失败退款重试，以及旧账期退款时保留新账期权益。首次上传和评审边界由 API 验证，站点预览域名、云端插件全流程和逐页设计比对待验收。

使用说明见 [托管团队评审](../../docs/hosted-review.md)。本地 Helm 和测试适配器见 [本地部署与人工审核](../../deploy/README.md)。
