# anonymous-team-review Specification

## Purpose

允许持有分享链接的成员无需注册账号即可参与评审，通过浏览器保存的匿名身份区分内容归属，并让每个人验收自己提出的需求，同时保留发起人管理和可追溯代操作能力。

## Requirements

### Requirement: Browser-persisted anonymous identity
访问者 SHALL 无需账号即可查看原型，填写名字后评论和回复；浏览器 SHALL 保存稳定匿名身份。授权 MUST 依据身份凭证而非名字，允许重名和改名；换浏览器或清理身份后 MUST 明确无法自动恢复旧内容所有权。

#### Scenario: Same name does not grant ownership
- **WHEN** 两个浏览器选择相同名字
- **THEN** 二者拥有独立身份，无法编辑对方内容或验收对方需求

#### Scenario: Return and rename
- **WHEN** 成员使用同一浏览器再次访问并修改昵称
- **THEN** 原身份与内容权限保留，历史操作仍可追溯

### Requirement: Participant ownership and owner override
所有有效参与者 SHALL 能查看、评论、回复，只能编辑自己的内容并验收自己的需求。发起人 SHALL 有最高管理权限，包括撤销邀请、移除成员和代操作；服务 MUST 记录实际操作者，且任何身份均不能改写冻结批次输入。

#### Scenario: Enforce ownership beyond interface
- **WHEN** 成员直接请求修改他人内容或确认他人需求
- **THEN** 服务端拒绝该操作；发起人执行相同允许的代操作时记录真实身份和被代理对象

#### Scenario: Revoke a participant
- **WHEN** 发起人移除成员
- **THEN** 该成员既有凭证不能继续读取、写入或订阅，历史署名保留；界面明确公开链接不保证阻止其用新浏览器重新加入

### Requirement: Independent requests within one discussion
同一元素 SHALL 保留一条讨论，讨论内 SHALL 支持分别归属于各提出者的需求与普通回复。成员验收自己的需求 MUST 不解决其他人的需求，AI MUST 不代替成员验收；验收 SHALL 绑定实际查看的处理结果与版本。

#### Scenario: Two requests on one button
- **WHEN** 甲要求改文案、乙要求增大点击区域，甲验收文案修复
- **THEN** 乙的需求继续保持自己的待处理或待复核状态，元素讨论身份不变

#### Scenario: Acceptance precedes a newer result
- **WHEN** 已验收需求后来产生新的处理结果
- **THEN** 旧验收记录保留但不自动批准新结果或整版设计


### Requirement: Account and anonymous participant identity separation
发起人账号 SHALL 决定项目管理和资源权限。持有效官网会话及指定分享访问权的评审者 SHALL 自动取得该分享内稳定的账号评审身份，无需再次取名；匿名参与者 SHALL 继续凭稳定浏览器身份查看、评论、回复和验收自己的需求。当前评审者的评论与回复署名 SHALL 显示「你」，权限继续由身份凭证决定。登录账号、相同昵称/邮箱 MUST 不自动冒领匿名历史评论。发起人代操作 SHALL 保留真实账号和会话/Key来源审计，批次处理授权 MUST 不替代人工验收。

#### Scenario: Account login does not claim another participant
- **WHEN** 访客登录账号或修改昵称，与既有匿名作者同名
- **THEN** 不获得该作者的编辑/验收权限，原独立身份和需求归属保持

#### Scenario: Open an allowed share with an active account session
- **WHEN** 已登录账号在另一浏览器打开有权访问的邀请链接
- **THEN** 复用该账号在此分享的评审身份，无需再次取名；评审权限不扩大为项目管理，同名匿名记录不发生转移

#### Scenario: Account session ends or the reviewer is removed
- **WHEN** 账号会话退出、失效或该账号的评审身份被移除
- **THEN** 旧账号授权不能继续写入，匿名入口仍按邀请规则可用；自动加入不能复活已移除的账号身份

#### Scenario: Anonymous review while owner is logged out
- **WHEN** 发起人退出网站或撤销插件Key但未结束分享
- **THEN** 持有效邀请/成员身份的评审者仍可正常评审，账号退出不等于结束分享


### Requirement: Membership operations preserve anonymous review
会员订阅和商业后台 MUST 不赋予运维读取设计/评论或代用户验收的能力；套餐到期、退款与用户退出 SHALL 不关闭既有匿名评审。运维 MUST 不成为owner或participant。

#### Scenario: Subscriber expires during review
- **WHEN** 发起人订阅到期、订单退款或后台查看商业订单
- **THEN** 原评审和匿名作者/验收保持，后台无法访问评审内容或项目元数据
