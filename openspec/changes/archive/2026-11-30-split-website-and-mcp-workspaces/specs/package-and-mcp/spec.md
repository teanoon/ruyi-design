# Spec Delta

## ADDED Requirements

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
