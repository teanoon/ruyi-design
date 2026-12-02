# Spec Delta

## ADDED Requirements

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
