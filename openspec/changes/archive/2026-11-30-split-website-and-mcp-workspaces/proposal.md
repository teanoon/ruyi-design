# Proposal

## Why

目前官网和 MCP 由仓库根目录的同一构建产出，GitHub Actions 发布 npm 时也会编译官网，打包范围包含分享服务端代码和服务端依赖。两者已有独立版本，需要对应的构建和发布边界。

## What Changes

- 使用 npm Workspaces，在同一仓库拆分官网与托管分享服务、MCP 客户端和内部共享模块。
- GitHub Actions 的 npm 发布流程仅编译 MCP 子项目及其所需共享代码，只上传 MCP 安装包和发布清单。
- MCP 安装包保留本地评审和官方分享客户端，官网、分享服务端及运营工具由官网子项目单独构建和部署。
- 沿用官网与 MCP 的独立版本、标签和现有公开 API。仓库可见性、现有线上数据和服务地址维持现状。

## Capabilities

### Modified Capabilities

- `package-and-mcp` 增加 MCP 独立构建和 npm 产物边界。
- `hosted-deployment` 增加官网与托管分享服务的独立构建边界。

## Impact

涉及目录结构、依赖、锁文件、编译和资产构建、npm 发布脚本、GitHub Actions、FC 与 Helm 镜像流程及回归测试。
