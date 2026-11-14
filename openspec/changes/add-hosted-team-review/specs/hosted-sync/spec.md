## Purpose

在共享评审期间以云端保存的反馈为权威来源，可靠同步到本地创作端，支持断线补读、幂等处理和明确状态，并将本地验证后的智能体修改自动发布给在线评审者。

## ADDED Requirements

### Requirement: Authoritative cloud feedback and durable local synchronization
共享期间评论、回复、需求、批次、结果和验收 SHALL 以服务端提交为准。本地在线时 SHALL 自动实时接收变化并持久保存同步位置；重连 MUST 补齐遗漏，重复投递 MUST 不重复写入，游标失效 MUST 全量恢复。后台同步 MUST 不唤醒智能体。

#### Scenario: Feedback arrives while local tool is stopped
- **WHEN** 团队在线保存反馈后本地工具重新连接
- **THEN** 所有反馈同步到本地，显示追平状态，不自动创建批次或开始修改

#### Scenario: Snapshot and stream overlap
- **WHEN** 全量恢复期间又有新评论且事件被重复投递
- **THEN** 本地最终记录无遗漏、无重复，同步位置与持久记录一致

### Requirement: Explicit cloud processing and safe retries
准备/领取共享批次、提交处理结果及发布 SHALL 在线确认并绑定分享空间、操作幂等键、有效租约和基础版本。离线镜像 MUST 不自行成为权威写入源，重试 MUST 不重复创建批次或覆盖并发修改。

#### Scenario: Network timeout after a successful write
- **WHEN** 云端已提交批次但本地未收到响应并重试
- **THEN** 返回同一批次；冲突幂等键明确拒绝，新反馈不进入既有固定输入

### Requirement: Verified automatic hosted publication
智能体在发起人明确要求后完成修改 SHALL 验证完整候选、上传资源并请求原子发布。服务 SHALL 检查完整性、发布授权、基础版本及空间存活；失败 MUST 保留旧共享版本，成功 SHALL 自动通知浏览器更新并保留评论草稿。

#### Scenario: Validation succeeds but upload fails
- **WHEN** 本地验证通过而上传中断
- **THEN** 团队继续看到旧版，本地明确尚未共享发布，重试不会产生半成品活动版本

#### Scenario: Stale or closed publisher
- **WHEN** 上传完成时基础版本已变化或分享已结束
- **THEN** 提交被拒绝，不覆盖新版也不重建已结束空间

### Requirement: Explicit local-to-hosted association
创建分享 SHALL 明确关联本地会话与远程空间，保留本地原身份和来源信息；初次迁移反馈 MUST 幂等，旧本地作者 MUST 不被同名匿名成员冒领。结束后重连 MUST 停止写入旧空间，新分享 MUST 不隐式复用旧入口。

#### Scenario: Initial association is interrupted
- **WHEN** 首次上传或反馈迁移中断并重试
- **THEN** 不重复创建反馈或丢失本地内容，未完成关联不得显示分享已经可用


### Requirement: Credential-bound project synchronization and publication
插件与远程项目关联 SHALL 绑定官方来源、账号身份及projectId，使用有相应范围的账号授权读取/同步、准备/领取批次、提交结果和上传发布。Key校验或撤销检查 SHALL 覆盖长期连接及提交阶段；失效 MUST 明确提示重新配置，不自动更换账号、扩大权限、结束分享或丢失本地数据。

#### Scenario: Replace Key for the same account and project
- **WHEN** 原Key过期/撤销后用户配置同账号、同项目的新有效Key
- **THEN** 恢复原分享和同步位置并补齐反馈，重试不重复创建项目、需求或版本

#### Scenario: Switch account or bind another project
- **WHEN** 用户配置不同账号的Key或尝试将已有本地会话绑定到其他项目
- **THEN** 要求明确确认并验证目标归属，不凭项目名/本地路径静默改绑或上传已有项目数据

#### Scenario: Invalid parent authorization at publish time
- **WHEN** 上传期间父账号会话/Key失效或权限收窄
- **THEN** 继续上传/发布被拒绝且旧版本保留，派生授权不能绕过撤销门禁


### Requirement: Subscription gates apply to new allocations
插件上传 SHALL 使用最新已核验会员权益，Key撤销仍即时校验。会员到期超额 MUST 不被解释为远程已删除，不阻止现有评审同步或用户清理；不够额度的候选 SHALL 保留旧活动版本并可恢复释放预留。

#### Scenario: Expiry during upload
- **WHEN** 上传途中套餐到期而提交新增分配已超额
- **THEN** 以账号权益版本原子拒绝新增，旧版本与本地源保持，提示续费而不结束评审
