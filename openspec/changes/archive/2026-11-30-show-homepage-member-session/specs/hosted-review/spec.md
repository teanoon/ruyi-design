# Spec Delta

## ADDED Requirements

### Requirement: Member session on the official homepage

官网首页 SHALL 根据会员会话显示适用的操作入口，并在桌面和手机均可使用。

#### Scenario: Return to the homepage while signed in

- **WHEN** 会员持有有效会话并访问官网首页
- **THEN** 页眉右侧仅显示「开始使用」，首屏主按钮显示「进入工作区」，二者均进入会员工作区

#### Scenario: Open the homepage without a valid member session

- **WHEN** 首页没有可确认的有效会员会话，包括退出、会话失效或请求失败
- **THEN** 首页仍可访问，页眉显示「登录」和「开始使用」，开始使用与首屏主按钮进入注册
