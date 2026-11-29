## ADDED Requirements

### Requirement: Hosted publication and bounded revision access
托管分享 SHALL 复用完整候选验证、基础版本检查、原子发布与失败保护；远程活动版本仅在全部上传且服务端确认后推进；候选与提交均须满足账号项目归属、Key 或账号会话的有效授权及账号配额，既有分享owner凭证不能独立绕过此门禁。历史资源 SHALL 按有限保留策略访问，过期 MUST 明确返回已过期，纯本地既有保留行为不变。

#### Scenario: Candidate is only partially uploaded
- **WHEN** 本地验证通过但远程候选上传不完整
- **THEN** 本地和云端不宣称远程发布成功，远程浏览器继续展示上一版，重试受幂等和基础版本检查保护

#### Scenario: Publish while viewing a retained original
- **WHEN** 用户正在只读查看仍保留的评论原版本而远程发布成功
- **THEN** 原版本画布保持不被自动替换，讨论和草稿保留，返回最新版本时使用新活动版本

#### Scenario: Remote history has expired
- **WHEN** 访问已过期的远程历史版本
- **THEN** 返回明确过期提示且保留返回最新版本入口，不篡改原评论的版本身份


#### Scenario: Account quota or Key authorization blocks publication
- **WHEN** 候选上传/发布期间账号额度不足、Key 撤销、会话失效或项目权限不符
- **THEN** 不推进远程活动版本，不丢失本地验证结果与草稿，明确提示授权/额度原因并允许持有效权限安全重试
