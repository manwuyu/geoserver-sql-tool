# 新增 SQL View 图层 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有桌面工具中安全创建 GeoServer SQL View，并完成 Windows 安装包。  
**Architecture:** 前端新增独立创建工作流，复用 GeoServer 模型、备份、参数/geometry 校验和 WFS 请求；Rust 端仅开放受限的 JSON POST。超时先 GET 对账，不自动重复创建。  
**Tech Stack:** React 19、TypeScript、Vite、Vitest、Tauri 2、Rust、reqwest。

---

## 文件职责

- `src/lib/model.ts`：创建模板、草稿及创建结果类型。
- `src/lib/feature-type.ts`：源模板复制、名称/SQL/geometry/attributes 构造和字段校验。
- `src/lib/config.ts`：datastore featuretypes collection REST URL 与 WFS 验证 URL。
- 新建 `src/lib/create-feature-type.ts`：读取/备份/预览后 POST、超时对账、REST/WFS 验证工作流。
- `src/lib/*.test.ts`：覆盖数据构造和副作用顺序、失败路径。
- 新建 `src/components/CreateFeatureTypeDialog.tsx`：新增图层表单、attributes/parameters 表格、JSON 预览和确认。
- `src/App.tsx`, `src/styles.css`：接入向导，不改变既有编辑工作流。
- `src-tauri/src/geoserver.rs`：限制 POST 地址和 body 校验；添加本机 HTTP mock Rust 测试。
- `src-tauri/Cargo.toml`, lockfile：如实现需要，仅添加最少依赖。
- `package.json`, `src-tauri/tauri.conf.json`：版本 0.1.6。

## Task 1：URL 与克隆数据构造

- [ ] 写测试验证 collection URL、克隆后同步三个 feature type 名称与 Virtual Table 名称、原对象未变化、未知字段被保留。
- [ ] 实现 SQL View 检测和 `buildFeatureTypesCollectionUrl(profile)`。
- [ ] 写测试验证参数占位符匹配、重复参数、几何 SRID、属性名重复与空值均被拒绝。
- [ ] 实现新图层 JSON 构造函数；deep clone 源对象，只替换明确字段。
- [ ] 运行 `npm test -- --run src/lib/feature-type.test.ts src/lib/config.test.ts`。

## Task 2：新增图层端到端工作流

- [ ] 写工作流测试：源 GET → 原始备份 → after 备份 → POST → verify GET，断言每步 URL、method、完整 body 和顺序。
- [ ] 覆盖源非 SQL View、备份失败、目标重名、HTTP 错误、验证内容不一致。
- [ ] 覆盖 POST 网络错误后 GET 到新对象、GET 不到对象、核验本身失败三种路径，确认没有第二次 POST。
- [ ] 实现源列表筛选、读取/备份、冲突检查、JSON 生成与写备份。
- [ ] 实现 POST 与重读验证；重读对账只在网络错误/超时发生时执行。
- [ ] 实现 WFS DescribeFeatureType 和最多一条 GetFeature 验证；缺省参数值不足时跳过 GetFeature。
- [ ] 运行对应 Vitest 工作流用例。

## Task 3：受限 Rust POST

- [ ] 扩展 Rust mock server 测试覆盖白名单创建 URL、拒绝其他 workspace/store/collection 路径、拒绝非 JSON body、校验 Authorization 与 Content-Type、确认 POST body 完整到达。
- [ ] 修改 `parse_request` 接受 `/rest/workspaces/{workspace}/datastores/{store}/featuretypes.json`，并保留 `/rest/reload` 既有规则。
- [ ] 解析 JSON 并验证 `featureType.name`、`nativeName` 与 JDBC Virtual Table 名称一致。
- [ ] 对 PUT 与 GET 权限和现有行为保持原样。
- [ ] 运行 `cargo test --manifest-path src-tauri/Cargo.toml geoserver`。

## Task 4：创建向导 UI

- [ ] 新增向导组件，加载 collection 中的 Feature Types 并逐个 GET 识别 SQL View。
- [ ] 提供源图层与新名称输入；重复名检查；显示源备份路径。
- [ ] 提供 SQL、keyColumn、参数表、几何字段、attributes 表单。
- [ ] 创建前展示完整 JSON 与目标 URL，要求二次确认。
- [ ] 展示 REST 核验、WFS DescribeFeatureType 和 GetFeature 结果。
- [ ] 增加 UI 测试覆盖打开、校验阻止、取消确认、成功创建、失败/不确定状态。
- [ ] 运行 `npm test -- --run` 与 `npm run lint`。

## Task 5：打包交付

- [ ] 更新 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`Cargo.lock` 和 `tauri.conf.json` 至 0.1.6。
- [ ] 运行 `npm run build`、`npm run lint`、`npm test -- --run`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- [ ] 运行 `npm run tauri build -- --bundles nsis,msi`。
- [ ] 检查 `src-tauri/target/release/bundle/nsis` 与 `msi` 产物文件名、版本、大小和修改时间。
- [ ] 仅在构建全部成功后，将安装包和变更说明放到 `release/0.1.6/`。

