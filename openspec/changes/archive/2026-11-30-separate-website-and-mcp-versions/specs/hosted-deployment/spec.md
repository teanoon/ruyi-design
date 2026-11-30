# Spec Delta

## ADDED Requirements

### Requirement: Independent website and MCP release versions

官网的发布版本 SHALL 独立于 MCP、CLI 和 npm 包版本。官网构建 SHALL 提供可从页面核对的版本，官网版本标签 MUST 不触发 npm 发布。

#### Scenario: Build a website-only change

- **WHEN** 维护者提升官网版本并构建网站
- **THEN** 构建页面显示新的官网版本，MCP 握手和 CLI 继续报告各自所用的 npm 包版本

#### Scenario: Tag a website version

- **WHEN** 维护者推送官网的 `web-vVERSION` 标签
- **THEN** npm 发布工作流不触发
