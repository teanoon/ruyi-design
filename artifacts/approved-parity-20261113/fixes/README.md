# 首轮修复复审

入口 report.html。原始初审报告仍保留在 ../report.html；每组可跳回修复前同场景，并展开旧截图。

批准版本仍为 907ae691-22f8-4ca9-a805-2942b6ed771f；当前实现为 ruyi-hosted:20261113-member-profile，Helm revision 22，kind-local/ruyi-local。本轮第24场景（本人详情）及受影响成员列表共4组重新采集；其余50组沿用 review-alignment-v2 的未受影响证据。每组保留 implementationImage/bundles/reused 元数据，报告明确标注，不将旧截图冒充新版。candidate=false。

已修复：通用 440px 弹窗及分区、取名与创建全宽按钮、分享行内辅助操作、历史整行入口与真实来源摘要、手机工具栏及 55px 评论标题区、139.2px 首卡、结构化本地讨论/署名回复、正确的回复占位文案和单需求重开说明。初始化提前点击归档筛选的异常由确定性延迟响应测试验证修复。

仍需用户复核：字号、边框和部分留白；旧规范明确提供的删除、重新打开和纯本地回复语义继续保留，报告单列能力兼容差异，不声称像素级完全一致，也没有自动验收。报告是受控视觉比较，另附原项目未替换数据的只读截图；51 条评论及水位不变。

生成：
RUYI_COMPARISON_OUT=artifacts/approved-parity-20261113/fixes NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node scripts/capture-approved-parity.mjs
RUYI_REVIEW_PHASE=fixes RUYI_COMPARISON_OUT=artifacts/approved-parity-20261113/fixes node scripts/build-approved-parity-report.mjs

verification.json 记录全部 54 组图片和报告交互校验。API/SSE 视觉 fixture 不能作为新建分享、上传或清理的后端验收证据。

第24场景修正：旧报告误选他人（以安），本轮改为与设计相同的本人（小满）。实际本人头像先展示完整详情，提供“修改我的名字”，点击才进入改名表单；头像、姓名与角色的排列和弹窗440×305.78125px与批准稿相同。tests/browser/member-profile.mjs 验证自己可改名、他人不提供改名入口、身份ID不变及手机无溢出，使用临时项目和隔离API响应，不写真实用户身份。
