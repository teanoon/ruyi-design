# Spec Delta

## ADDED Requirements

### Requirement: Independently build the website and hosted sharing service

官网、会员与运营页面以及分享服务端 SHALL 作为一个独立子项目构建和部署。其容器 SHALL 使用官网子项目的构建结果，继续支持现有 FC 与本地 Helm 的应用、迁移和维护入口。

#### Scenario: Build the hosted service from a clean checkout

- **WHEN** 维护者只构建官网子项目及其共享依赖
- **THEN** 生成可用于 FC 与 Helm 的官网服务容器，容器使用官网版本并能启动、通过就绪检查及运行维护入口

#### Scenario: Connect the MCP package to the independently built service

- **WHEN** 用户以现有 API Key 从 MCP 客户端上传并分享原型
- **THEN** 官网服务继续按现有协议处理请求，分享及预览沿用原来的访问路径
