# 批准稿与实现差异评审

入口为 report.html，依赖同目录 data.js、images、evidence、structure 与 live。报告仅保存在本工作区，没有上传到外部网关。设计稿仍通过原设计工作区交付，本文件是评审报告。

基准：907ae691-22f8-4ca9-a805-2942b6ed771f。实现：ruyi-hosted:20261113-archive-pagination-v2，kind-local/ruyi-local。27 状态、54 组对照、108 张成对截图，加 4 张未替换数据的真实项目截图。20 个状态需调整，7 个状态条件通过/复核；状态数量不是独立缺陷数。

受控对照使用部署原始 JS/CSS，逐字节核对构建产物；API、SSE 和原型业务画布为视觉 fixture，工具界面 DOM/CSS 没有修改。不是后端 E2E。现有 MinIO 受 507 空间保护，本轮没有创建真实分享、改写评论、结束分享或代验收。真实项目只读检查前后均为 51 条评论，水位不变。

生成：

1. NODE_EXTRA_CA_CERTS=/tmp/ruyi-local/gateway-ca.crt node scripts/capture-approved-parity.mjs
2. node scripts/build-approved-parity-report.mjs
3. python3 -m http.server 8765 --bind 0.0.0.0 --directory artifacts/approved-parity-20261113

verification.json 记录全部 54 组图片加载、导航、检索、筛选、缩放、红框及手机无溢出验证；live-verification.json 记录真实项目只读检查。preview-*.png 是报告自身的预览截图。
