## MODIFIED Requirements

### Requirement: Human verification of results
AI SHALL 可逐条回复、请求澄清、记录未处理原因或提交修改结果；AI 完成修改后评论 MUST 进入待复核，只有用户确认才标记解决；若固定输入后收到用户追加回复，该评论 SHALL 在发布后保留为下一轮待处理，MUST 不覆盖或遗漏追加内容。

托管共享模式下，本要求按讨论内各项需求分别执行：提出者可验收自己的需求，发起人可代为验收但 MUST 记录真实操作者；其他参与者和 AI MUST 不能代验收。验收 SHALL 绑定具体处理结果与版本，一项需求解决不得改变他人需求状态。

#### Scenario: User rejects a claimed fix
- **WHEN** 用户复核后认为修改未解决问题
- **THEN** 评论保持或恢复未解决状态，并可形成新批次，历史修改结果仍可追溯

#### Scenario: Independent hosted acceptance
- **WHEN** 甲乙在同一讨论分别提出需求且甲确认自己的修复
- **THEN** 仅甲的需求完成，乙的需求保持原状态，操作记录绑定甲身份与修复版本

### Requirement: Deleted target context and original-version comparison
对于已发布且明确记录为删除的修改，工作区 SHALL 定位到代理记录的、唯一匹配的保留父容器并显示“此处已删除”，MUST 不因普通查找失败就推断删除。原评论目标及版本 MUST 保持不变。元素评论 SHALL 可查看评论保存时的不可变原版本并返回最新版本；“查看原版本” SHALL 仅在评论保存版本与最新发布版本不同时显示，作为定位后的文字按钮。点击后 SHALL 在同一画布切换到保存时的对象/状态/设备并定位原锚点；顶部 SHALL 显示“正在查看评论原版本 · 只读”和“返回最新版本”。原版本视图 MUST 不能被新发布自动替换，也不用于新建元素评论；右侧讨论及未保存输入 SHALL 保留。返回最新版本 SHALL 重新定位同一评论的当前元素，明确删除时使用已记录父容器，失败时保留原上下文并说明原因；查看和返回 MUST 不改变评论状态、当前发布指针或评审会话。

托管模式仅对尚在远程保留期内的历史资源提供上述原版本画布能力；原始资源过期 SHALL 保留进行中需求、尚在验收版本保留期内的归档需求及其处理记录，明确显示历史已过期并保持当前讨论和草稿，不以最新版本冒充原版本。纯本地模式上述行为 MUST 不变。

#### Scenario: Inspect a deleted element
- **WHEN** 用户定位带删除位置记录的评论
- **THEN** 当前版本高亮保留父容器并标注删除，父容器不存在或歧义则明确提示失败，不使用旧坐标代替

#### Scenario: Compare with the original version
- **WHEN** 用户点击查看原版本，再返回最新版本
- **THEN** 原版本展示删除前内容和原锚点，最新版本展示当前内容，评论和当前发布指针均不改变

#### Scenario: Show an original-version action only when useful
- **WHEN** 用户查看评论卡片
- **THEN** 只有评论保存版本与最新发布版本不同才显示查看原版本，位置在定位之后，不使用弹窗或并排画布

#### Scenario: Keep discussion while viewing the original
- **WHEN** 用户有未保存回复并打开评论原版本，再返回最新版本
- **THEN** 原版本画布只读且顶部返回入口明确，右侧讨论与输入不丢失，返回时重新定位当前元素或明确的删除父容器，不因版本切换改变评论状态

#### Scenario: Expired remote original revision
- **WHEN** 用户查看的托管评论原版本资源已按策略清理
- **THEN** 显示历史已过期，保留评论原版本身份与草稿，不加载错误版本

### Requirement: Resolved feedback archive

纯本地模式下，用户确认解决后，评论 SHALL 从当前反馈列表及当前计数中移出，并集中显示在默认未选中的已归档标签页中。显式存档可将无活动批次的已保存进行中评论移入已归档。归档 MUST 保留正文、处理线程、定位、原版本对照及重新打开能力；当同一元素已有另一条进行中讨论时，重新打开受同一元素规则约束。归档或确认解决 SHALL 保持用户当前选择的标签页，不自动跳转到已归档。

托管模式 SHALL 按需求归属分别确认与归档，讨论内有他人未解决需求时不得将其一并移出当前列表；远程原版本对照受已公布历史保留策略约束，资源过期须明确提示。归档需求 SHALL 随验收绑定的处理结果版本保留，版本过期时清理该需求及其专属记录；进行中需求和其他仍有效的归档需求 MUST 不受影响。

#### Scenario: Confirm and archive a fix

- **WHEN** 在纯本地模式中，用户确认某条待复核评论已解决
- **THEN** 该评论进入已归档分组，当前列表和计数不再包含它，其余未解决评论保持可见

#### Scenario: Reopen archived feedback

- **WHEN** 在纯本地模式中，用户在已归档分组中重新打开评论，且同一元素没有另一条进行中讨论
- **THEN** 评论返回当前列表的待处理状态，保留原处理历史，并等待用户下一次主动要求更新

#### Scenario: Partially resolved hosted discussion
- **WHEN** 同一讨论内一项需求已验收而另一项仍未解决
- **THEN** 已验收需求可归档，未解决需求仍在当前列表，讨论历史保留

### Requirement: Single discussion per element

纯本地模式下，同一对象、状态、设备及组件示例下的同一元素 SHALL 复用进行中的讨论，跨版本保持评论原身份；双方具有稳定 reviewId 时 SHALL 按 reviewId 匹配，否则按完整 selector 匹配。父子/祖先元素 MUST 不视为同一元素，不同状态或设备及不同页面的组件实例 MUST 不自动合并。元素选择 SHALL 只匹配进行中讨论：可编辑的待处理评论原位编辑，其余进行中状态只打开已有讨论。没有进行中讨论时 SHALL 打开进行中标签页中的新建评论框，包括同一元素存在已解决或已归档记录的情况。界面 MUST 不提供绕过进行中讨论的新建入口或多评论选择入口。后端 MUST 在同一元素已有进行中讨论时拒绝创建或重开另一条讨论，保留原记录，并返回现有讨论的身份。

托管模式 SHALL 跨版本复用同一元素讨论，包括该讨论存在已归档需求的情况，但允许其他成员在该讨论内提出独立归属需求，并编辑自己的消息；MUST 不自动打开或编辑他人的原文。新增需求不创建第二条元素讨论，每项需求独立处理、验收。

#### Scenario: Comment between already commented ancestors and descendants

- **WHEN** 在纯本地模式中，父元素和子元素已有评论，用户选择中间另一个元素
- **THEN** 该元素可创建自己的评论，不误选父子已有评论

#### Scenario: Reuse existing feedback including resolved feedback

- **WHEN** 在纯本地模式中，用户再次选择已有待处理、已纳入更新、待澄清或待复核评论的同一元素，该元素也可能有已解决历史
- **THEN** 工作区复用进行中讨论并按其状态提供编辑或查看，已有的已解决历史仍可在归档中打开

#### Scenario: Create feedback after a discussion is resolved or archived

- **WHEN** 在纯本地模式中，用户选择同一元素，且该元素仅有已解决或已归档评论
- **THEN** 工作区显示进行中标签页和空白评论框；保存后生成独立记录，旧评论及其线程和历史仍可从已归档打开

#### Scenario: Concurrent creation on the same element

- **WHEN** 在纯本地模式中，多个浏览器同时为同一元素创建评论
- **THEN** 最多创建一条进行中讨论，其余请求明确提示已有评论并提供其身份，工作区保留未保存输入，原正文及线程不被覆盖

#### Scenario: Concurrent creation and reopening on the same element

- **WHEN** 在纯本地模式中，一个请求创建评论，另一个请求同时尝试为同一元素重开归档讨论
- **THEN** 最多一个请求创建或重开进行中讨论，另一请求收到进行中讨论的身份，未保存输入及原正文和线程保留

#### Scenario: Retain pre-existing duplicate history

- **WHEN** 在纯本地模式中，加载升级前同元素多条评论
- **THEN** 记录均保留并可在各自列表查看；默认选择创建顺序最新的未解决评论，若均已解决则打开新建评论框，旧记录不自动合并或删除

#### Scenario: Different authors share one element discussion
- **WHEN** 乙选择已有甲需求的同一元素并提出自己的需求
- **THEN** 复用原讨论并创建乙所有的需求，不编辑甲原文或生成重复讨论

### Requirement: Expanded state-specific feedback actions
评论卡片 SHALL 全部展开当前适用操作，不使用更多/溢出菜单，常态下只显示适用操作，状态操作等待确认时允许暂时禁用同卡片的写入操作。操作 SHALL 按定位、查看原版本（适用时）、编辑/回复、处理结果的顺序排列；定位仅在存在元素锚点时显示。排队或处理中批次优先于评论自身状态，卡片 SHALL 仅提供定位、适用的原版本和回复。无活动批次时，纯本地进行中的已保存评论 SHALL 提供存档。未纳入过更新的新 draft SHALL 显示定位、编辑、删除；具有重开恢复信息的 draft SHALL 显示定位、回复、编辑、撤销重新打开；其他已有批次历史但无重开恢复信息的 draft SHALL 显示定位、回复、编辑，不显示删除或撤销重新打开；submitted SHALL 显示定位、回复；needs_clarification SHALL 显示定位、回复；awaiting_review SHALL 显示定位、回复、确认解决、重新打开；resolved（确认或归档）SHALL 显示定位、回复、重新打开。纯本地评论卡片 MUST 不显示新增评论或无需处理按钮；已归档列表与读取历史能力 SHALL 保留。确认解决 SHALL 在待复核时突出显示，删除 SHALL 使用危险文字样式。

托管模式状态操作 SHALL 再受内容作者与需求验收权限约束，所有有效成员保留回复能力；归档由需求验收触发。发起人代操作须留痕，冻结输入保护优先。讨论内 SHALL 提供明确的提出自己需求入口，该入口不创建同元素独立讨论；定位后的原版本操作受远程历史可用性约束，已过期时明确解释。两种模式共用元素讨论布局时，定位和原版本入口集中在对应讨论头部，其余适用操作继续显示在评论或需求上。

#### Scenario: Review a proposed fix
- **WHEN** 用户在纯本地模式查看不在活动批次内的待复核评论
- **THEN** 所有适用操作展开，显示确认解决和重新打开，同时提供存档，不显示无需处理；保存回复仍按既有规则自动重开

#### Scenario: Protect an active processing input
- **WHEN** 某评论处于排队或处理中批次，无论其自身状态是什么
- **THEN** 卡片只显示定位、适用的原版本及回复；编辑、删除、重开和撤销重开均不可用，直接请求也不得修改该固定输入

#### Scenario: Hosted actions respect ownership
- **WHEN** 乙浏览甲的待复核需求
- **THEN** 可回复或在同讨论提出自己的需求，不提供编辑甲原文或代甲验收；直接越权请求也被拒绝

### Requirement: User follow-up replies reopen feedback

纯本地模式下，用户保存非空追加回复后，不在排队或处理中批次内的评论 SHALL 自动恢复待处理状态，并显示在进行中列表，保留原文、定位、处理结果与线程。同一元素已有另一条进行中讨论时，对归档评论的回复及显式重开 SHALL 返回进行中讨论的身份，归档评论的状态和线程保持原样。工作区 MUST 保留未保存的回复，并提供主动进入该进行中讨论的入口。追加回复 MUST 不自动发起 AI 或新批次。排队或处理中收到的追加回复 MUST 保留原固定输入与当前处理状态；该批次发布后 SHALL 将追加内容保留为下一轮待处理，继续等待用户主动要求更新。

托管模式追加回复 SHALL 关联明确需求并保留作者身份；普通讨论回复 MUST 不批量重开其他已验收需求。针对某需求保存修改意见时仅重新打开对应需求并保留其历史及冻结输入约束，仍不唤醒 AI。

#### Scenario: Reply to a reviewed or archived comment

- **WHEN** 在纯本地模式中，用户给待复核或已归档评论保存追加回复，评论没有排队或处理中的批次，且同一元素没有另一条进行中讨论阻止归档评论重开
- **THEN** 评论自动重新打开并在进行中可见，无需用户额外点击重新打开；原文、结果及历史保留，不自动创建处理批次

#### Scenario: Reply after a processing snapshot was fixed

- **WHEN** 在纯本地模式中，用户在该评论所在批次排队或处理期间保存追加回复
- **THEN** 原固定输入保持不变；发布本批次后，该评论携带追加内容保持待处理，可由下一次用户更新请求纳入新批次

#### Scenario: Prevent a second active discussion from archived feedback

- **WHEN** 在纯本地模式中，用户回复或重新打开归档评论，而同一元素已有另一条进行中讨论
- **THEN** 归档评论保持归档，线程及历史保留；界面提示已有进行中讨论并提供进入入口，回复草稿仍可用，只有用户再次主动提交才写入该讨论

#### Scenario: Reply without reopening unrelated accepted requests
- **WHEN** 乙在元素讨论追加普通回复而甲的独立需求已验收
- **THEN** 保留回复和甲的验收；仅明确针对某需求的修改意见按该需求重开

## ADDED Requirements

### Requirement: Stable expanded discussion list
团队讨论列表 SHALL 按稳定的创建顺序始终展开当前页内筛选匹配的讨论与评论。创建下一条评论、选择另一条评论或点击画布定位标记 MUST 不将所选讨论移到列表顶部，也不因选择变化折叠其他匹配评论。讨论编号 SHALL 与画布标记保持对应。

#### Scenario: Create a second element comment
- **WHEN** 用户保存元素甲的评论后选择元素乙并创建评论
- **THEN** 甲的评论继续在原位置展开，乙在其稳定位置显示，不替换甲

#### Scenario: Select an existing discussion
- **WHEN** 用户选择列表中的评论或画布讨论标记
- **THEN** 界面定位并高亮对应讨论，列表顺序保持不变，其他匹配评论继续展开

#### Scenario: Earlier save finishes after a new selection
- **WHEN** 甲的保存响应尚未返回，用户已选择乙并输入新草稿
- **THEN** 甲的响应只确认甲的保存，不关闭、清空或改写乙的输入，失败时保留未保存内容供恢复

### Requirement: Archive discussion pagination
归档列表 SHALL 按元素讨论分页，每页 20 个讨论，讨论内需求和回复 MUST 不拆页；每页全部展开，顺序与编号在翻页和选择后保持稳定。翻页 SHALL 保留未保存的回复草稿，页数减少时 SHALL 回退到有效页。

#### Scenario: Browse archived discussions
- **WHEN** 归档列表有 47 个讨论
- **THEN** 三页依次显示 20、20、7 个讨论，无重复、遗漏或拆分，首尾页按钮正确禁用

#### Scenario: Select an archived marker on another page
- **WHEN** 用户从画布选择不在当前归档页的讨论
- **THEN** 跳转对应页并高亮目标，保持全局顺序和编号，切页前的未保存回复可恢复
