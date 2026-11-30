# Proposal

## Why

官网和 MCP 可以独立更新。两者共用版本号会把官网修复记成 npm 包升级，也让维护者难以核对正式网站实际部署了哪个构建结果。

## What Changes

- 官网使用独立版本文件和 Git 标签，新构建可从页面确认对应版本。
- MCP、CLI 和 npm 继续读取 npm 包版本，保留现有发布入口。

## Capabilities

### Modified Capabilities

- `hosted-deployment` 增加官网与 MCP 的独立版本规则。

## Impact

涉及官网构建、部署计划和发布文档。
