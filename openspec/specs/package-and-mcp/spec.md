# package-and-mcp Specification

## Purpose

提供可安装到其他本地项目的单一 npm 工具包，使现有 AI 编程客户端能够通过 MCP 按需启动原型评审、获取操作指南并处理反馈，且不要求使用方构建工具界面或接入自有模型服务。

## Requirements

### Requirement: Installable npm delivery
工具包 SHALL 以 `@littlehobby/ruyi-design` 包含可执行 `ruyi-design` CLI、MCP 服务、本地站点的已构建资源及技能材料；使用方 MUST 无需本项目源码或开发依赖即可启动服务。CLI SHALL 提供 `ruyi-design mcp`、`ruyi-design setup` 和 `ruyi-design doctor`。

#### Scenario: Install an actual package artifact
- **WHEN** 在干净项目中安装发布 tarball 并执行其 `ruyi-design mcp` 命令
- **THEN** 客户端可以完成 MCP 握手并发现评审工具，不要求另外构建工作区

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

### Requirement: Guide resources and explicit local skill setup
包 SHALL 通过 `ruyi-design://guides/review`、`ruyi-design://schemas/manifest` 和 `ruyi-design://templates/manifest` 提供工作流指南与资产材料，并提供显式的 Codex 项目技能安装命令。技能名称 SHALL 为 `ruyi-design-review`，安装目录 SHALL 为 `.agents/skills/ruyi-design-review/`；MUST 不将 Resource 读取等同于原生 Skill 激活，不通过 npm 安装脚本修改客户端配置。打包技能、通过 MCP 返回的评审指南、工具说明及当前用户文档 SHALL 准确反映已实现的追加回复行为：用户保存非空追加回复后，非排队/处理中评论自动重开；活动批次输入与状态保持冻结，发布后追加回复留待下一轮。指南 MUST 不要求该正常流程额外手动重开，也不把自动重开等同于自动唤醒 AI、确认解决或归档。

#### Scenario: Client without MCP Skills extension
- **WHEN** 客户端仅支持基础工具和 Resource
- **THEN** 客户端仍可读取指南并执行完整评审流程，不依赖 Skills 扩展

#### Scenario: Preserve user changes during setup
- **WHEN** setup 遇到用户修改过的同名技能文件
- **THEN** 系统拒绝静默覆盖并报告冲突位置

#### Scenario: Existing legacy skill
- **WHEN** 项目已有 `prototype-review` 或 `ruyi-uxai-review` 技能目录
- **THEN** 新技能安装不静默覆盖或删除旧目录的用户定制内容，并明确报告需要停用或迁移的旧技能

#### Scenario: User replies after clarification or review
- **WHEN** 用户按技能或评审指南对非活动批次的评论保存非空追加回复
- **THEN** 指南说明系统自动重开，用户只需随后在对话中要求更新；不再要求额外点击重新打开，原文、历史和结果保留

#### Scenario: User replies while a batch is active
- **WHEN** 用户在评论所在批次排队或处理时追加回复
- **THEN** 技能与文档说明当前固定输入不变，发布后追加回复作为待处理反馈保留，仍须用户下一次明确要求更新

### Requirement: Protocol output isolation
stdio MCP 服务 MUST 将标准输出专用于协议消息，诊断日志 SHALL 使用其他通道。

#### Scenario: Service reports a startup diagnostic
- **WHEN** MCP 服务输出诊断日志
- **THEN** 客户端接收的标准输出仍可解析为合法 MCP 消息

### Requirement: Canonical MCP identity and tool names
MCP 服务 SHALL 在初始化信息中使用 `ruyi-design-mcp`，分发配置示例 SHALL 默认以 `ruyi_design` 为客户端连接键。客户端连接键 MUST 作为可配置别名，不作为服务协议名称或项目身份。工具发现 SHALL 恰好提供以下 9 个规范名称：`ruyi_design_start_review`、`ruyi_design_get_review_context`、`ruyi_design_prepare_update`、`ruyi_design_claim_batch`、`ruyi_design_get_feedback_context`、`ruyi_design_update_feedback`、`ruyi_design_publish_revision`、`ruyi_design_set_feedback_location`、`ruyi_design_end_review`。

#### Scenario: Discover the rebranded server
- **WHEN** 客户端按新配置连接 `ruyi-design mcp`
- **THEN** 握手上报 `ruyi-design-mcp`，工具使用 `ruyi_design_` 前缀且没有重复的旧命名工具，指南及工具参数一致

#### Scenario: Choose a custom connection key
- **WHEN** 用户把客户端配置键从 `ruyi_design` 改为其他合法名称
- **THEN** 服务仍报告相同协议身份、工具和资源，不要求移动评审数据

### Requirement: Explicit technical name migration
包 SHALL 提供从 `uxai-review` 包/命令、`uxai_review` 配置、旧工具名、`uxai://` 资源及 `prototype-review` 技能以及上一候选 `@littlehobby/ruyi-uxai` 技术标识迁移到新名称的对应关系和重连步骤；MUST 不宣称旧工具或资源别名仍受支持。受管本地配置升级 SHALL 仅修改对应的如意连接，保留其他连接及用户设置；配置冲突 MUST 明确报告。

#### Scenario: Reconnect a previous client
- **WHEN** 使用方按迁移清单更新安装、配置及技能后重连
- **THEN** 客户端发现一套新工具和资源，能使用同一项目的历史评论与版本继续一轮评审，无需删除或重新初始化运行数据

### Requirement: Purpose-qualified technical identifiers
公开技术标识 SHALL 以 `ruyi-design` 表达此产品归属，并按职责使用适当后缀：包为 `@littlehobby/ruyi-design`，CLI 为 `ruyi-design`，MCP 服务为 `ruyi-design-mcp`，技能为 `ruyi-design-review`；工具 SHALL 使用 `ruyi_design_` 前缀，默认连接键 SHALL 为 `ruyi_design`。产品展示名称 MUST 保持“如意设计 / Ruyi Design”，不能将技术标识和公司署名混为同一名称。

#### Scenario: Trace installation to a review session
- **WHEN** 用户根据新文档安装该包、配置服务并启用技能
- **THEN** 包、命令、服务、连接、技能及工具均符合各自命名映射，指南 URI 使用 `ruyi-design://guides/review`，产品界面仍显示如意设计身份

### Requirement: Conversation-request publication in the existing session
既有 publish_revision SHALL 支持 source=conversation，要求 request、idempotencyKey 和 expectedBaseRevision，禁止同时传批次和租约；默认 feedback 模式 MUST 兼容既有参数与结果流程。对话发布 SHALL 保持 session 和入口，记录版本来源、请求与基版本，验证全部候选入口并原子推进活动版本，不创建虚构评论/批次，不修改已有评论或其归档状态。排队/处理中的反馈和并发发布 MUST 阻止直接发布；提交前须再次检查。失败 MUST 保留旧活动版本，重复相同请求须幂等，冲突键须拒绝。

#### Scenario: User requests a design change directly in chat
- **WHEN** 用户明确提出修改设计并通过 conversation 模式发布
- **THEN** 同一 session 发布新 revision，站点自动更新，已有评论、归档、历史快照和原版本查看保持有效，无需另开静态站点

#### Scenario: Active feedback or failed validation
- **WHEN** 候选验证失败，或提交前出现排队/处理中的反馈
- **THEN** 不切换活动版本，保留待处理反馈，可在解决冲突或修复候选后重试

### Requirement: Reproducible npmjs release artifact
发布流程 SHALL 对 @littlehobby/ruyi-design 的固定版本从确定的代码提交构建 dist/ 下的唯一 tarball，记录清单与摘要，并以该文件进行独立项目安装/CLI/MCP/技能验收及发布预演。真正发布 SHALL 使用通过验收的同一字节产物，不在验收后静默重建。包 MUST 排除源码测试、运行数据库/快照、客户端配置和嵌套 tgz，并保持新环境无需开发依赖。

#### Scenario: Promote a verified archive
- **WHEN** 维护者准备并验收一个待发布版本
- **THEN** dist 中的包名、版本、清单与摘要可复核，发布使用同一文件；任何文件变化必须重新验收

### Requirement: Explicit npmjs publication lifecycle
流程 SHALL 区分准备/dry-run 与远程发布，默认操作 MUST 不上传。远程发布 SHALL 明确选择 npmjs 公共 registry、public access 及 dist-tag，确认 scope 权限、许可意图和目标版本；重复版本或无法确定 registry 状态 MUST 阻止上传，不覆盖版本。发布后 SHALL 校验 registry 中的名称、版本、tag 和完整性信息；本地流程与 GitHub 发布流程 MUST 不把普通分支提交或测试当成发布授权；维护者推送符合校验条件的版本标签 SHALL 作为该版本的明确发布授权，手动触发 SHALL 保留显式确认。

#### Scenario: Prepare without publishing
- **WHEN** 用户执行准备、包测试或 dry-run
- **THEN** 得到可审核的本地产物与检查结果，不写入 registry，也不宣称已拥有发布权限

#### Scenario: Publish a new public version
- **WHEN** 获得维护者明确发布授权且前置条件通过
- **THEN** 上传已验收 tarball，核验远端元数据；失败不伪造成功、不自动递增版本或更换 registry

### Requirement: Controlled trusted-publisher automation
仓库 SHALL 提供 GitHub Actions 的版本标签推送发布流程，并保留手动触发入口，使用明确的版本/ref 和受保护发布环境，并将校验与上传分开。后续自动认证 SHALL 使用 npm Trusted Publisher/OIDC；首次创建包的交互式发布和外部信任配置 SHALL 有明确操作说明。仓库 MUST 不保存 npm token 或账号凭据，不因缺少信任关系静默转为 token 发布；当前项目许可 SHALL 为维护者明确选择的 Apache-2.0，工作流确认及发布文档 SHALL 与该许可一致，改变许可 MUST 由维护者明确决定。采用开源许可 MUST 不被视为远程发布授权。

#### Scenario: Trust is not configured
- **WHEN** npm package、Trusted Publisher 或发布环境配置尚未完成
- **THEN** 准备及 dry-run 仍可验证，真实发布停在明确的配置关口，说明手工首发及后续信任配置所需步骤

#### Scenario: Confirm publication under the selected license
- **WHEN** 维护者查看手动发布确认与发布操作说明
- **THEN** 许可均明确为 Apache-2.0，仍须确认 scope 权限和目标版本；创建许可变更、提交或运行测试均不自动上传 npm

#### Scenario: Publish a pushed stable or prerelease tag
- **WHEN** 维护者推送 `vVERSION` 标签且该标签对应版本与包一致、提交属于 origin/main 并与触发事件提交一致
- **THEN** 工作流自动验收并通过 OIDC 发布同一字节产物，稳定版使用 latest，预发布版使用 next；配置的环境审批仍须满足

#### Scenario: Reject an invalid tag publication
- **WHEN** 标签版本与包不一致、提交不属于 main、标签已移动而不再对应触发事件，或事件为标签删除、普通分支推送或 PR
- **THEN** 工作流不得发布 npm；重复 npm 版本仍由既有发布检查阻止

### Requirement: Human-readable doctor summary by default
`ruyi-design doctor` SHALL 默认输出人类可读文本，首先明确整体检查通过或失败，再展示工作区资源、桥接资源及浏览器检查的实际结果。浏览器结果 SHALL 使用可辨认名称、可获得的版本和来源，不要求用户根据 `chromium`、`channel` 或失败尝试列表推断是否可用。新数据目录 SHALL 标注为首次评审时创建，不因尚未创建而被报告为检查失败。输出格式 MUST 不因 TTY、重定向或管道而自动改变。

#### Scenario: Edge satisfies the browser requirement
- **WHEN** 工作区和桥接资源可用，系统 Edge 通过启动检查，但默认 Playwright Chromium 文件不存在
- **THEN** 默认文本明确显示整体通过、Microsoft Edge、其可获得版本、系统来源，以及无需额外安装浏览器；不显示误导性的 Chromium 缺失失败项

#### Scenario: Required package asset is missing
- **WHEN** 浏览器可用，但工作区或桥接必需资源不存在
- **THEN** 总体结果明确失败，指明实际缺失的资源；浏览器仍显示其真实可用状态，不建议为此额外安装浏览器

#### Scenario: Redirect the default report
- **WHEN** 用户将不带格式选项的 doctor 输出重定向到文件
- **THEN** 文件仍包含与交互运行相同类型的文本摘要，机器调用方须显式使用 `--json`

### Requirement: Explicit machine-readable doctor report
`ruyi-design doctor --json` SHALL 在标准输出生成且仅生成一个合法 JSON 对象，不混入文本摘要或 ANSI 控制序列。报告 SHALL 提供 `status`、`summary`、每项检查结果和结构化 `recommendations`；`status` 为 `ok` 或 `error`，整体通过时退出码为 0，检查失败时为 1。JSON SHALL 保留已有 `product`、`package`、`node` 以及已执行检查对应的 `data`、`workspace`、`bridge`、`chromium`、`browser` 和可选 `catalog` 字段含义，浏览器的完整尝试链 SHALL 保持可获取。`browserInstall` SHALL 仅在对应的安装建议适用时出现。可预期的数据目录解析、浏览器诊断及可选目录清单错误 MUST 转换为一致的 doctor 失败报告，未执行的检查 MUST 明确标注为未检查，不得伪称通过或不可用。

#### Scenario: Machine consumer requests JSON
- **WHEN** 自动化脚本使用 `doctor --json`，系统 Edge 可用而 Playwright Chromium 不存在
- **THEN** 可解析的报告具有 `status: "ok"`、`chromium: false`、`browser.available: true` 和 `browser.channel: "msedge"`，无浏览器安装建议，退出码为 0

#### Scenario: An expected diagnostic error prevents completion
- **WHEN** `doctor --json` 遇到多个评审数据目录的歧义或用户指定的设计目录清单无效
- **THEN** 输出可解析且 `status` 为 `error` 的 JSON，包含具体失败原因及与原因对应的建议，退出码为 1；没有运行的检查标注为未检查

#### Scenario: Existing JSON automation migrates
- **WHEN** 原先直接解析默认 doctor JSON 的脚本升级到新的输出契约
- **THEN** 文档明确要求调用方增加 `--json`，并说明 `browserInstall` 不再是无条件存在的字段，不能宣称默认格式完全向后兼容

### Requirement: Opt-in detailed doctor diagnostics
`doctor --verbose` SHALL 在文本摘要之后提供标注清晰的详细诊断，包括浏览器尝试顺序、未选用候选的原因和最终所选候选。候选级失败 MUST 不被误标为整体失败。`--json` 与 `--verbose` 同时指定时 MUST 保持纯 JSON 输出，并保留完整诊断，不追加文本。

#### Scenario: Inspect successful fallback
- **WHEN** 自动发现 Chrome 失败后成功使用 Edge，用户运行 `doctor --verbose`
- **THEN** 首先显示整体成功和所选 Edge，再将 Chrome 失败标记为未选用候选的诊断信息，而非当前必须修复的错误

#### Scenario: JSON takes precedence over verbose text
- **WHEN** 用户同时指定 `doctor --json --verbose`
- **THEN** 标准输出仍能整体解析为单个 JSON 对象，其中保留诊断依据，不出现额外的文本报告

### Requirement: Apache-2.0 licensed distribution
项目自有代码与随仓库提供的项目材料 SHALL 默认采用 Apache License 2.0，另有明确第三方授权声明的材料保持原有许可。仓库根目录与实际 npm 分发包 MUST 包含完整的 Apache-2.0 `LICENSE`；项目包元数据与 lock 根条目的许可标识 SHALL 一致为 `Apache-2.0`。中英文 README SHALL 指向许可证并准确说明许可，MUST 不将项目许可证解释为第三方材料的重新授权或产品商标授权。分发物 SHALL 保留实际包含的第三方材料所要求的许可及归属声明。

#### Scenario: Inspect source and installed package licensing
- **WHEN** 使用方查看仓库或从实际 tarball 安装 `@littlehobby/ruyi-design`
- **THEN** 两处均可读取完整 LICENSE，包的 license 为 Apache-2.0，仓库 lock 根条目和中英文文档一致，另行授权材料的声明可辨认且得到保留

#### Scenario: Reject inconsistent license metadata or missing license
- **WHEN** 待验收产物缺失 LICENSE、包含不完整许可证，或项目包和 lock 根条目的许可不是一致的 Apache-2.0
- **THEN** 本地发布准备或包验收失败，不将其视为合格的发布产物

### Requirement: Actual package version and live runtime identity
MCP 初始化上报的服务版本 SHALL 来自该运行实例启动时加载的项目包元数据，不使用独立硬编码版本。既有 start_review、get_review_context 和受认证的 HTTP session context 返回 SHALL 以新增 `runtime` 对象提供 `packageVersion`、`instanceId`、`pid` 和 `startedAt`；其中 startedAt SHALL 为 UTC ISO 8601 服务初始化时间，instanceId SHALL 标识本次进程运行实例。同一进程内这些字段 MUST 保持一致，MCP 重启后 MUST 产生新的 instanceId，持久 sessionId、历史评论及修订 MUST 不因诊断元数据改变。运行中的旧进程 MUST 不因磁盘包元数据更新而冒充新版本。读取运行诊断 MUST 不创建批次、不修改评论或触发发布，不新增工具或资源。

#### Scenario: Identify an installed running server
- **WHEN** 客户端连接已安装 tarball 的 MCP 并启动评审、读取 MCP 与 HTTP 上下文
- **THEN** 握手版本与该进程启动时的包版本一致，三处 runtime 的 packageVersion、instanceId、pid 和 startedAt 一致，原有返回字段和九项工具保持可用

#### Scenario: Restart while preserving a review session
- **WHEN** 服务结束后以相同项目与数据目录启动新的 MCP 进程
- **THEN** 新 runtime.instanceId 与上次不同，pid 与启动时间描述本次进程，原 sessionId、评论与已发布修订保留；再次读取同一进程的信息不会改变实例身份

#### Scenario: Package files change without a process restart
- **WHEN** 已运行 MCP 的安装目录被升级，而原进程尚未重启
- **THEN** 原进程仍报告启动时的 packageVersion 与原 instanceId，不将磁盘新版本误报为已加载版本

### Requirement: Doctor version distinguishes local installation from live service
doctor 文本与 JSON SHALL 显示当前 doctor 进程加载的包版本，JSON SHALL 新增 `packageVersion`，保留既有字段、诊断结果、退出码和纯 JSON 输出契约。文档 SHALL 明确 doctor 检查的是本次执行的本地安装，而非已连接 MCP；确认重启 SHALL 比较 MCP 返回的运行实例身份与版本，不以刷新浏览器、复用 sessionId 或单独运行 doctor 为成功证据。无法读取或解析包版本时 MUST 明确报告错误，不静默回退为旧硬编码版本。

#### Scenario: Run doctor after installing an upgrade
- **WHEN** 用户升级后运行 doctor，但客户端仍连接旧 MCP 进程
- **THEN** doctor 输出该命令加载的包版本，操作说明要求另行重连并检查 live runtime，而不据此宣称旧 MCP 已重启

#### Scenario: Preserve doctor machine output
- **WHEN** 自动化调用 doctor --json 或 doctor --json --verbose
- **THEN** 标准输出仍为单个 JSON 对象并新增 packageVersion，既有状态、检查项及退出码语义不变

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

### Requirement: Independent npm build and distribution for MCP

MCP SHALL 作为同一仓库中独立构建和打包的子项目发布。GitHub Actions 的 npm 发布流程 MUST 只构建 MCP 及其所需共享代码。安装包 MUST 保留现有 CLI、MCP、本地评审与官方分享客户端能力，同时排除官网页面、分享服务端、运营 CLI 和相关服务端依赖。

#### Scenario: Prepare an npm release without building the website

- **WHEN** GitHub Actions 从有效的 MCP 版本标签或手动选择的受信提交准备 npm 发布
- **THEN** 读取目标提交的 MCP 子项目版本并完成 MCP 的独立构建、验证和安装包生成，官网构建不执行且官网产物不进入发布清单

#### Scenario: Install the MCP archive independently

- **WHEN** 用户在仓库外的项目安装发布候选包
- **THEN** CLI 和 MCP 可运行，本地评审与官方分享客户端可用，且无需官网子项目、仓库内的 workspace 链接或独立发布的内部模块

#### Scenario: Reject a historical target lacking the MCP workspace

- **WHEN** npm 工作流选择的目标提交缺少 MCP 子项目清单
- **THEN** 发布准备在构建前失败，并说明该提交无法按独立 MCP 流程发布
