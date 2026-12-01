# Spec Delta

## MODIFIED Requirements

### Requirement: Component state overview per device
组件 SHALL 按设备展示所有已声明状态示例，MUST 不要求通过组件状态菜单逐个进入；每个示例 MUST 可独立交互和评论。为当前设备声明总览入口的组件 SHALL 用一个 iframe 按清单顺序同时呈现该设备的全部适用示例。未声明总览入口的组件和历史版本 SHALL 继续使用原有示例入口。评论 MUST 保留组件、设备、示例和版本身份，评论标记及元素定位 MUST 在对应示例内解析。

#### Scenario: Compare button states
- **WHEN** 用户选择按钮组件及移动设备
- **THEN** 同页展示其已声明的默认、禁用和加载示例，评论能定位到具体状态示例

#### Scenario: Render all applicable states in one iframe
- **WHEN** 用户打开已接入总览的组件，并在桌面和手机设备之间切换
- **THEN** 每次为所选设备使用且只加载一个预览 iframe，按清单顺序展示全部适用示例，省略该设备未声明的组合

#### Scenario: Distinguish comments on repeated elements
- **WHEN** 两个示例内有相同的元素标识，用户给其中一个元素添加评论并在当前版本或原版本定位
- **THEN** 评论关联所选示例，同名元素的另一示例不会出现该评论标记或被定位

#### Scenario: Open a version with individual example entries
- **WHEN** 用户打开当前设备未声明总览入口的项目或历史版本
- **THEN** 工作区按该版本的各示例入口显示全部适用示例，保存的评论仍能定位到对应示例
