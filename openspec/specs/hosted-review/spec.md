# hosted-review Specification

## Purpose

为本地创作的原型提供官方持续在线分享，隔离不同项目和运行中的原型脚本，在发起人离线时保留团队评审能力，并通过有限历史保留和显式结束分享实现可理解的数据生命周期。

## Requirements

### Requirement: Persistent hosted share
系统 SHALL 显式创建具有稳定链接的独立分享空间，仅上传批准的设计资源；发起人关闭页面、停止本地工具或断网 MUST 不结束分享。重新分享已结束项目 MUST 创建新空间和新链接。

#### Scenario: Owner goes offline
- **WHEN** 分享创建成功后发起人关闭电脑
- **THEN** 其他成员仍可访问已发布原型、保存评论、回复和验收，数据在服务重启后仍存在

### Requirement: Project and executable preview isolation
服务 MUST 校验每次数据、资源、事件及发布访问所属空间和有效身份，阻止跨项目访问。原型脚本 MUST 与管理凭证及其他分享空间隔离，上传包 MUST 不暴露源目录外文件、数据库和凭证。

#### Scenario: Cross-project access
- **WHEN** 甲空间参与者替换资源、评论、事件或版本标识以请求乙空间
- **THEN** 服务拒绝访问且不泄露乙空间数据

#### Scenario: Prototype attempts credential or storage access
- **WHEN** 上传原型尝试读取工作区凭证或其他分享的浏览器数据
- **THEN** 浏览器隔离和服务端授权阻止该访问，原型仍可在允许边界内正常交互

### Requirement: Bounded remote revision retention
远程服务 SHALL 公布有限的版本保留策略，始终保留当前发布版本，清理超出策略的历史资源和失败候选。进行中需求 SHALL 保留原版本身份；已归档需求 SHALL 随最后一次有效验收所绑定的处理结果版本保留，该版本过期时清理相关归档需求及其专属记录。混合讨论 MUST 保留进行中需求、其他仍在保留期的归档需求和仍被使用的共有记录。历史资源过期 MUST 返回明确过期状态而非展示最新内容。纯本地模式保留行为 MUST 不变。

#### Scenario: Referenced history expires
- **WHEN** 进行中需求引用的原始历史版本超出远程保留策略
- **THEN** 远程资源被清理，进行中需求和处理记录保留，原版本入口解释已过期，不静默重定向

#### Scenario: Accepted revision expires
- **WHEN** 已归档需求的验收结果版本超出远程保留策略
- **THEN** 清理该归档需求及其专属回复和结果，不删除同讨论的其他需求；清理事件同步到浏览器与本地镜像，并在备份恢复后重放

#### Scenario: Acceptance is newer than original feedback
- **WHEN** 需求在 v03 提出并于 v08 验收，v03 过期而 v08 仍被保留
- **THEN** 归档需求仍保留，原版本入口解释 v03 已过期；缺少可靠验收版本的旧记录不被推测清理

### Requirement: Explicit end and durable remote erasure
只有发起人的显式结束分享操作 SHALL 关闭空间。系统 MUST 先拒绝访问和后续写入，再幂等清理远程设计稿、评论、历史、成员凭证与缓存，并披露主存储及备份的有限清理期限。清理未完成 MUST 显示进行中，重启和备份恢复 MUST 不恢复已结束空间。默认 SHALL 保留本地已同步数据。

#### Scenario: End races with publication
- **WHEN** 发起人结束分享时上传或发布正在进行
- **THEN** 关闭门禁生效后迟到提交不能重新开放空间，候选和已发布资源均被纳入清理

#### Scenario: Unsynchronized feedback exists
- **WHEN** 结束前发现本地尚未同步部分云端反馈
- **THEN** 系统提示并允许先同步，或由发起人明确确认仍结束，不声称未同步内容已在本地保存

#### Scenario: Cleanup resumes after restart
- **WHEN** 清理中断或恢复的备份包含已结束空间
- **THEN** 系统继续执行删除，恢复对外访问前应用删除记录，最终不留可访问的设计稿、评论和历史


### Requirement: Plugin-provided official hosting endpoint
插件 SHALL 使用维护者在构建时固化的官方托管地址，用户 MUST 无需填写且不能通过界面、MCP 参数或分享 API 任意指定地址。开发构建 SHALL 使用维护者批准的本地网关；正式构建 MUST 不默认使用开发地址，正式域名未配置时 SHALL 明确不启用分享并保留本地评审。

#### Scenario: Start official sharing
- **WHEN** 用户在工作区确认分享或通过 MCP 显式要求分享
- **THEN** 插件使用构建配置的服务创建空间并返回邀请链接，不询问服务地址

#### Scenario: Override or stale endpoint
- **WHEN** 请求包含自定义托管地址，或恢复的关联指向非当前配置的服务
- **THEN** 系统拒绝参数覆盖，且不向非官方地址发送分享凭证或上传内容

#### Scenario: Release without a configured official domain
- **WHEN** 默认正式构建未配置官方服务域名
- **THEN** 分享明确不可用、本地评审可用，打包不会携带本地开发服务地址


### Requirement: Official website and owner console
系统 SHALL 提供正式网站产品介绍、使用入门/安装指引、注册登录入口，以及项目、账号和API Key控制台；控制台显示真实账号数据，桌面/手机均可使用。网站 MUST 使用维护者配置的官方来源，保持分享与官网路由隔离；设计资源 SHALL 继续由本地插件验证上传，不因网站增加而自动上传整个仓库。

#### Scenario: Open website and existing review link
- **WHEN** 用户访问官方首页或有效匿名分享链接
- **THEN** 首页显示产品与账号入口，分享链接打开对应评审而不丢失身份/评论或跳到产品首页

#### Scenario: Review website design before implementation
- **WHEN** 新网站页面进入产品审核
- **THEN** 从本项目设计工作区提供桌面/手机页面与完整关键状态，批准后才作为实现基准，不以独立HTML报告替代设计稿

### Requirement: Member session on the official homepage

官网首页 SHALL 根据会员会话显示适用的操作入口，并在桌面和手机均可使用。

#### Scenario: Return to the homepage while signed in

- **WHEN** 会员持有有效会话并访问官网首页
- **THEN** 页眉右侧仅显示「开始使用」，首屏主按钮显示「进入工作区」，二者均进入会员工作区

#### Scenario: Open the homepage without a valid member session

- **WHEN** 首页没有可确认的有效会员会话，包括退出、会话失效或请求失败
- **THEN** 首页仍可访问，页眉显示「登录」和「开始使用」，开始使用与首屏主按钮进入注册

### Requirement: Canonical website and share routes
本地同源网站 SHALL 在 `/` 提供官网，在 `/membership` 提供会员工作区，在 `/operation` 提供独立运营后台，并在 `/share` 打开托管邀请。会员登录后 SHALL 进入 `/membership`，未认证的运营访问 SHALL 进入 `/operation/login`。路由变更 MUST 保留已有账号、订单、分享、评论和权限；原型 MUST 继续使用每分享独立来源。

#### Scenario: Open a legacy page bookmark
- **WHEN** 用户打开旧会员控制台、运营或账号页面的书签
- **THEN** 浏览器进入相应规范路径，保留必要的查询参数或验证片段，并使用原有认证流程

#### Scenario: Follow an existing review invitation
- **WHEN** 用户打开旧根路径邀请或旧会员分享地址
- **THEN** 请求跳转到 `/share` 并继续打开原分享；会话标识、邀请凭证和原评论归属保留，匿名与会员评审权限仍按各自规则校验

### Requirement: Verified email and password owner accounts
发起人 SHALL 使用邮箱与密码注册和登录，邮箱唯一性 SHALL 使用一致规范化规则；密码 MUST 安全单向散列，不明文或可逆保存。系统 SHALL 提供邮箱验证、找回/重置及修改密码。未验证邮箱的账号 MUST 不能创建托管项目或API Key；匿名评审参与者 MUST 不因此被强制注册。

#### Scenario: Register and verify before allocating resources
- **WHEN** 用户注册但尚未完成邮箱验证，然后尝试创建项目或API Key
- **THEN** 系统提示完成验证且不分配资源；有效一次性验证成功后可按权限和配额创建

#### Scenario: Reject expired or replayed email tokens
- **WHEN** 邮箱验证或密码重置令牌过期、无效或被重复使用
- **THEN** 操作被拒绝，不改变密码/账号状态；找回入口不泄露邮箱是否注册

### Requirement: Revocable account sessions
网站 SHALL 通过受保护、服务端可撤销的会话认证账号，支持退出、撤销其他会话和密码恢复。基于Cookie的写入 MUST 防范跨站请求伪造，会话 MUST 不暴露给原型或网页脚本。登录尝试 SHALL 按账号及IP限制，撤销和限速状态 MUST 在多实例间一致；敏感Key及删除操作 SHALL 校验近期重新认证。

#### Scenario: Logout and password recovery
- **WHEN** 用户退出或完成有效密码重置
- **THEN** 相应旧会话失效；密码重置还撤销原API Key并提示插件重新配置，不关闭已有有效匿名分享

#### Scenario: Cross-site request or preview access
- **WHEN** 外部站点伪造账号写入，或原型尝试获取账号会话
- **THEN** 写入被拒绝且会话不泄露；攻击不改变项目、Key或密码

### Requirement: Account-owned project management
网站 SHALL 提供自有项目列表、重命名、详情、分享状态/版本/反馈概览、用量、进入评审、结束分享和删除项目。项目 MUST 绑定稳定账号与projectId而非昵称、本地路径或项目名，服务端 MUST 对全部相关数据和操作执行归属校验。一个项目 SHALL 最多有一个活动分享。

#### Scenario: Project isolation between accounts
- **WHEN** 乙账号替换projectId/shareId访问甲的项目、成员、资源、事件或写入
- **THEN** 服务拒绝且不泄露甲的数据，乙不能因重名项目或Key拥有相同权限名而越权

#### Scenario: End sharing and share again
- **WHEN** 发起人结束项目分享后再次明确分享
- **THEN** 远程设计稿、评论及历史按原生命周期清理，项目目录保留，新分享使用新shareId且不自动导入旧共享评论

#### Scenario: Delete a project
- **WHEN** 发起人明确确认删除自有项目
- **THEN** 先关停活动分享，再可恢复地清理其资源和正文，显示实际清理状态，不删除其他项目或本地已同步内容

### Requirement: Account-wide revocable API Key settings
已验证账号 SHALL 仅输入名称即可创建账号级 API Key。Key SHALL 覆盖该账号现有和后续创建的所有自有项目及固定插件项目操作，撤销前无固定到期日。网站 SHALL 显示名称、前缀、状态和最近使用时间并允许撤销。完整值 MUST 仅创建成功时展示一次，后续不可读取。Key MUST 不具有账号安全管理、签发 Key、后台运营或人工验收权限。

#### Scenario: Create a Key and use it across owned projects
- **WHEN** 已验证用户用名称创建 Key 并访问该账号的两个项目，其中一个在 Key 创建之后发布
- **THEN** 项目操作按账号归属校验，两项目均可使用，无需配置子范围或到期日；完整值仅首次展示

#### Scenario: Use a Key outside its account or operation boundary
- **WHEN** Key 访问其他账号的项目、操作账号安全设置、运维后台或发起人工验收，或者 Key 已被撤销
- **THEN** 服务端拒绝相应操作，撤销的凭证不可继续同步；其他有效凭证及匿名评审继续按各自规则工作

### Requirement: Authenticated hosting resource allocation
创建项目/分享、候选上传及发布 MUST 验证已验证账号、有效会话或Key、所属项目、操作权限、配额及分享存活。客户端自造的分享管理凭证、匿名邀请或成员凭证 MUST 不能独立创建托管资源或上传发布。短期派生授权 MUST 绑定项目、用途及父账号会话或 Key，并受自身有效期及父授权撤销约束，不得成为绕过账号鉴权的长期万能凭证。

#### Scenario: Direct anonymous creation or upload
- **WHEN** 调用方绕过插件，直接以新造管理凭证、公开邀请或普通成员身份创建空间或上传版本
- **THEN** 服务端拒绝且不分配空间/资源，不依赖界面隐藏或插件地址固化作为上传鉴权

#### Scenario: Key revoked during an upload
- **WHEN** 候选部分上传后Key被撤销，再继续上传或提交发布
- **THEN** 后续操作被拒绝，旧活动版本不变，候选及预留可按生命周期清理，持有旧派生凭证不能继续发布

### Requirement: Visible account quotas and atomic accounting
服务 SHALL 按当前有效会员套餐为账号配置最大未删除项目数与托管存储字节上限，控制台展示已用、预留、限制与口径；项目数 SHALL 包括成功上传及已结束但未删除项目。容量 SHALL 包含保留设计历史、候选、待清理资源和评审持久状态，内部备份及无正文删除账本 SHALL 使用单独有界运维策略。具体额度 MUST 由部署策略明确，不将100MB视为已确认默认。原单文件/单版本/评审状态限额 SHALL 继续生效。项目详情 SHALL 只展示当前版本、历史版本及两者合计；该合计与账号总用量分别标识。

#### Scenario: Concurrent allocation and retries
- **WHEN** 同账号用不同Key/项目并发创建或预留上传，并发生重试/中断
- **THEN** 原子校验账号额度，不越限、不重复扣减，过期预留可恢复释放，实际删除前不提前释放存储字节

#### Scenario: Publish exceeds available storage
- **WHEN** 新版本会超过账号容量或已有资源仍在清理
- **THEN** 明确返回用量/限制及可处理原因，保留旧活动版本，不静默删除当前版或缩短历史；结束/清理仍可执行

### Requirement: First upload creates a project atomically
已验证账号的用户 SHALL 可使用有效的账号级 Key 直接首次上传。服务 SHALL 在首次发布原子预留项目及容量并绑定稳定 projectId，幂等重试不重复建项目，失败可恢复释放预留。网站 MUST 不提供旧分享认领、手动创建空项目或插件连接设置页。

#### Scenario: First publication without a pre-created project
- **WHEN** 已验证用户在本地用有效授权首次发布且套餐有可用额度
- **THEN** 服务原子创建自有项目与分享，控制台显示成功上传项目，重试复用原身份

#### Scenario: Concurrent first uploads at the membership limit
- **WHEN** 多个首次上传竞争最后一个项目名额或上传失败重试
- **THEN** 不越限、不重复创建；失败预留可恢复清理，旧项目和评论保持

### Requirement: Membership subscriptions and entitlements
系统 SHALL 提供免费与付费套餐、月年订阅、有效期及项目和容量权益。用户 SHALL 在确认前看到本次价格、购买周期、生效方式及续费方式。支持自动续费的部署 SHALL 经用户明确确认后按授权周期自动续费，显示下一期扣款金额并支持关闭及重新开启。关闭续费 SHALL 阻止尚未发起的下一期自动扣款，并保留已核验的已付权益。采用手动续费的部署 SHALL 在每个新账期由用户主动下单和付款，明确告知到期规则并禁用自动扣款入口和任务。系统 MUST 不保存完整支付卡数据。价格、币种、额度和支付方 SHALL 可配置。

#### Scenario: Membership expires above free quota
- **WHEN** 订阅到期回免费套餐且现有项目超过额度
- **THEN** 用户可查看、评审、同步和清理现有项目，新增分配受限且既有数据保留

#### Scenario: Confirm and restore automatic renewal
- **WHEN** 支持自动续费的部署中，用户首次订阅或重新开启续费并确认扣款条件
- **THEN** 续费按已同意金额和周期授权，条件变化须重新获同意，实际权益仅按已核验订单生效

#### Scenario: Close renewal around the charge boundary
- **WHEN** 用户关闭续费与下一期扣款并发
- **THEN** 尚未发起的扣款被阻止，已提交支付方的订单按核验结果结算；同一账期至多一笔有效扣款，原已付权益不受影响

#### Scenario: Automatic renewal fails
- **WHEN** 自动续费扣款未获成功确认
- **THEN** 会员可查看失败及更新付款方式的入口，当前已付期内权益保留；到期仍无已付后续账期则按免费权益处理

#### Scenario: Renew a membership manually
- **WHEN** 手动续费部署中的付费会员到期，并主动提交新购买订单
- **THEN** 服务用新订单核验付款并发放新账期，会员页面解释手动续费方式，既有订单保持独立可查

### Requirement: Verified idempotent subscription orders
系统 SHALL 保存账号所有的订单与成交套餐快照，仅在服务端核验支付签名/来源、金额币种、归属及有效状态后原子生效权益。回调 SHALL 按事件和订单幂等，重复、乱序和浏览器伪造成功 MUST 不重复扣款或加权益。用户 MUST 不能查询他人订单。提供方、价格和退款/注销记录保留策略 SHALL 在上线前审核，设计阶段 MUST 不执行真实交易。

#### Scenario: Payment is pending or failed
- **WHEN** 订单待付款、支付确认中、失败或浏览器单独报告成功
- **THEN** 权益不提前增加，用户看到可恢复状态及同一订单，不盲目生成重复付款

#### Scenario: Duplicate payment confirmation
- **WHEN** 服务收到有效付款的重复或乱序通知
- **THEN** 仅一次应用对应成交权益，已取消或失败状态不覆盖已核验付款，账号订单隔离保持

### Requirement: Verified refunds for paid subscription orders
订单所有者 SHALL 可在其已核验付款的当前付费账期内提交全额原路退款申请。未来或已结束账期的订单 MUST 不接受申请。审核 SHALL 使用提交时记录的订单归属及账期资格。独立运维身份 SHALL 记录审核、拒绝原因或发起退款的操作及结果，客户可查询本人申请及处理状态。审核通过、支付方处理中或退款失败 MUST 不提前撤回权益。只有支付方核验成功后 SHALL 撤回该订单对应权益，并在影响当前订阅时关闭对应自动续费。其他已付订单及既有项目、设计、历史和评审 MUST 保留；超额仅限制新增分配。退款申请、发起和回调 SHALL 可幂等重试。

#### Scenario: Apply for a refund and review it
- **WHEN** 用户对符合政策的本人已付订单提交退款原因，运维同意或拒绝
- **THEN** 用户看到可追溯状态，拒绝时看到原因，批准后等待支付方确认；未支付或他人订单不能申请

#### Scenario: Verify repeated and out-of-order refund events
- **WHEN** 同一退款被重复发起或收到失败、成功、重复和乱序通知
- **THEN** 至多一次有效退款，成功只在核验后应用且迟到失败不改写最终成功；未获成功确认时保留权益

#### Scenario: Refund an order while another paid period exists
- **WHEN** 已核验退款的订单与另一个已付周期同属订阅
- **THEN** 只撤回被退款订单的权益，保留其他已付权益，并按退款后的有效权益判断新增分配

### Requirement: Separate operations administrator identities
商业运营后台 SHALL 使用与普通用户分离的运维身份及受保护会话，仅由站点外受控流程初始化与恢复。后台 MUST 不提供普通账号转管理员、代登录或插件Key访问；敏感写入 SHALL 校验近期认证/CSRF，撤销即时生效。

#### Scenario: Attempt to promote a customer
- **WHEN** 管理员或普通用户尝试通过网站/API将普通账号设为管理员
- **THEN** 不存在此业务操作且拒绝提权，注册、资料和Key字段不能赋予平台权限

#### Scenario: Unauthorized operations access
- **WHEN** 匿名用户、普通账号或任意插件Key直接请求后台
- **THEN** 拒绝且不泄露商业或客户数据，撤销的运维会话同样失效

### Requirement: Privacy-minimal commercial operations
后台 SHALL 提供会员转化/订阅/订单汇总、脱敏业务账号、套餐、订阅、订单和运营审计。后台及导出、查询、错误、日志 MUST 不提供具体项目/分享的名称或ID/链接、设计/版本/评论/参与者，亦不得查询或管理用户API Key及其前缀、范围和使用元数据。后台 MUST 不提供普通账号角色修改、具体项目治理或代用户操作；用户自行管理项目和Key。

#### Scenario: Inspect a customer subscription
- **WHEN** 运维按业务账号ID查询订阅
- **THEN** 仅返回脱敏邮箱、套餐、订阅时间和订单，不提供项目、评论、Key或个人设备信息下钻入口

#### Scenario: Probe removed privacy-sensitive endpoints
- **WHEN** 有效管理员尝试查询用户项目/分享/Key或改变其Key
- **THEN** API拒绝且无元数据泄漏，菜单隐藏之外仍有真实权限负向测试

### Requirement: Versioned plan operations and commercial audit
套餐 SHALL 包含有界项目/容量、价格币种和周期，修改发布 SHALL 校验输入、并发版本、原因及近期认证；已付订阅和订单 SHALL 保留成交快照，不能静默减权益。订单后台 MUST 不代读支付账户、手工伪造支付成功或未经核验加权益。运营审计 SHALL 仅记录运维身份、商业目标、安全字段、原因和结果，正常后台不可篡改/删除；内部清理 SHALL 继续原幂等生命周期，无项目级后台浏览器。

#### Scenario: Change a membership plan
- **WHEN** 管理员发布套餐或两人并发编辑
- **THEN** 新订单使用新快照，旧订阅权益保持，陈旧修改明确冲突而非覆盖

#### Scenario: Audit a subscription operation
- **WHEN** 运维查询套餐发布、订单核查或退款处理记录
- **THEN** 可定位真实运维身份、商业对象与结果，不含任何项目、Key、设计或评论标识及正文

### Requirement: Interactive review example on the official website

官网首页 SHALL 在主操作下方为登录和未登录用户提供「不确定是什么？点击立即体验。」文字链接，并在桌面与手机上打开同一个正式评审工作区。示例 SHALL 使用独立的预览来源加载随官网发布的原型，并复用正式工作区的页面导航、状态和设备切换、原型预览及评审交互。示例工作区工具栏 SHALL 仅提供与评审相关的控件。

#### Scenario: Try the prototype and leave example feedback

- **WHEN** 访客点击官网首页的体验链接，并在工作区切换预览和评论模式
- **THEN** 预览模式允许操作原型按钮，评论模式允许取名、选择元素并添加评论，访客还可以回复评论并验收可用的示例修改结果

### Requirement: Isolated website example sessions

公开示例数据 SHALL 可重复加载。访客填写的名称、评论、回复和验收结果 MUST 仅保存在当前打开的示例页面内。示例服务端 MUST 仅提供对初始数据和预览资源的读取，演示操作 MUST 与会员账号、真实项目和托管评审记录隔离。

#### Scenario: Reload or open the example in another tab

- **WHEN** 访客修改示例评审后刷新页面、打开新标签页或把示例链接发给其他人
- **THEN** 新打开的页面加载相同的初始示例，无需注册，其他页面和真实评审记录保持独立

#### Scenario: Send a write request directly to the example endpoint

- **WHEN** 调用方尝试向示例数据接口提交评论或其他写入请求
- **THEN** 服务拒绝该请求，公开示例的初始数据保持完整
