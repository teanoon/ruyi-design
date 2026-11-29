## MODIFIED Requirements

### Requirement: Explicit project binding and lifecycle
MCP 服务 SHALL 按需接受 projectRoot、designRoot、监听地址与端口启动评审，返回会话身份和可用 URL；MUST 不依赖进程 cwd 猜测项目，不混用不同项目数据。

托管模式 SHALL 通过显式分享创建/关联操作保存本地会话与远程空间关系，返回独立分享入口。结束本地 listener、MCP 退出或关闭页面 MUST 不结束远程分享；只有发起人显式执行结束分享才触发远程清理。本地会话关闭与远程删除 MUST 有明确不同语义。

#### Scenario: Start review from a different working directory
- **WHEN** 客户端从其他目录对指定项目调用 `ruyi_design_start_review`
- **THEN** 系统仅加载指定项目的原型并返回该项目的会话与预览地址

#### Scenario: End or restart a session
- **WHEN** 会话被结束或 MCP 进程退出后重新启动
- **THEN** 原 listener 被关闭，持久记录可从原项目恢复

#### Scenario: Local shutdown keeps hosted review available
- **WHEN** MCP 结束本地会话或退出但分享仍有效
- **THEN** 远程成员继续评审，本地重连后可恢复相同关联并补齐反馈

### Requirement: User-initiated feedback tools
MCP SHALL 提供读取已保存评论、`ruyi_design_prepare_update` 固定本轮快照、领取批次、更新处理结果、发布修订、记录删除位置与结束会话的工具；MUST 不提供智能体轮询或持续监控工具。AI SHALL 仅在用户主动要求更新后处理一轮，完成后结束，不自动消费后来新增评论。

托管模式 SHALL 通过后台传输连接实时同步云端反馈并在本地持久化，该组件 MUST 不启动智能体回合、不自动创建或消费批次。共享批次操作 SHALL 在线由云端确认。既有九项工具 SHALL 继续可发现；分享管理通过显式 CLI/工作区入口提供，不借新增智能体监控工具实现。

#### Scenario: User requests an update
- **WHEN** 用户告知 AI 已保存评论、可以更新
- **THEN** AI 读取上下文、固定并领取本轮快照、修改验证发布，用户无需回到页面提交

#### Scenario: Read without starting work
- **WHEN** 客户端读取上下文但没有准备处理快照
- **THEN** 评论可读取，处理批次和领取状态不变

#### Scenario: Synchronize without waking an agent
- **WHEN** 远程成员保存评论且本地后台同步连接在线
- **THEN** 本地镜像自动更新，无新智能体回合或处理批次


## ADDED Requirements

### Requirement: Local official-service API Key configuration
插件 SHALL 提供显式的本地API Key设置/清除、账号与凭证状态、首次上传自动建项目与既有关联恢复入口，先校验维护者固定官方来源再安全保存。Key MUST 不作为九项MCP工具参数、不进入项目/manifest/仓库、工具上下文/返回或公开邀请；项目只持久关联和凭证引用。未配置Key或认证失败 MUST 不阻止纯本地评审，也不能把分享显示为已上传成功。

#### Scenario: Configure and use a valid Key
- **WHEN** 发起人在本地设置有效的如意托管账号级 API Key
- **THEN** 插件验证账号归属及 Key 状态后保存到用户级受保护存储，明确展示账号及项目，后续经同一官方来源上传并可在网站管理

#### Scenario: Missing or invalid Key
- **WHEN** 发起人未配置Key或Key已失效而请求托管上传
- **THEN** 清楚提示前往官网创建/重新配置Key，保留本地工作区、设计稿和镜像，不发送凭证到任意地址，不自动注册账号

#### Scenario: MCP context and project export
- **WHEN** 客户端发现九项MCP工具、读取上下文或导出项目设计
- **THEN** 工具数量与用户主动更新规则保持，不泄露密码/账号会话/API Key，也不将账号登录实现为智能体持续监控
