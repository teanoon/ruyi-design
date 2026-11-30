# Design

官网版本来自 `config/website.json`。构建将该版本写入官网 HTML 的 `ruyi-website-version` 元标签，部署计划则标明当前源码版本。FC 的函数版本和镜像摘要继续用于追踪实际部署。

MCP、CLI 和 npm 共用 `package.json` 与 `package-lock.json` 的版本，维持 `0.7.0`。官网以首页变更的 `0.7.1` 为独立起点，使用 `web-vVERSION` 标签。npm 保留 `vVERSION` 标签和原发布入口。
