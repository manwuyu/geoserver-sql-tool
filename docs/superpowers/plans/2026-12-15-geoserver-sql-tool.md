# GeoServer SQL 桌面工具 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `2` 目录实现 Windows 优先的 Tauri 2 桌面工具，管理 GeoServer 环境，安全地备份完整 Feature Type JSON，编辑 SQL View 并通过 REST/WFS 验证。

**Architecture:** React + TypeScript + Vite 提供单窗口工作台；TypeScript 领域服务负责环境校验、Virtual Table 定位、完整 JSON 的单字段修改、备份与流程编排；Rust Tauri 命令用 reqwest 执行受限的 GET/PUT，绕开 WebView CORS 并避免凭据进入前端请求日志。环境非秘密字段保存在本机 localStorage；密码只在当前进程内存中，完整环境导出使用 PBKDF2 + AES-GCM 加密。

**Tech Stack:** Tauri 2, React, TypeScript, Vite, Vitest, Rust, reqwest, Tauri dialog/fs plugins, Web Crypto.

---

## 文件职责

- `src-tauri/src/lib.rs`：Tauri 启动及注册网络命令。
- `src-tauri/src/geoserver.rs`：HTTP(S) GET/PUT 命令，Basic Auth、超时、状态与正文返回。
- `src/lib/model.ts`：环境、GeoServer Feature Type 和 Virtual Table 类型。
- `src/lib/config.ts`：默认测试环境、输入校验、REST/WFS URL。
- `src/lib/feature-type.ts`：完整 JSON 目标 Virtual Table 唯一定位和 SQL-only 修改。
- `src/lib/http.ts`：调用 Tauri 命令的类型化适配器。
- `src/lib/backup.ts`：JSON 原始备份、after/verify 文件、加密环境导入导出。
- `src/lib/workflow.ts`：读取→备份→编辑→PUT→GET 验证流程；失败状态保持安全。
- `src/lib/profiles.ts`：非秘密环境配置本机持久化与备份导入导出。
- `src/components/EnvironmentPanel.tsx`：环境选择、字段编辑、密码输入与连接操作。
- `src/components/SqlEditor.tsx`：SQL 编辑器、参数展示、差异预览及时间格式辅助。
- `src/components/VerificationPanel.tsx`：REST 结果及主动 WFS 验证。
- `src/App.tsx`、`src/styles.css`：步骤工作台、流程状态及桌面响应式布局。
- `src-tauri/capabilities/default.json`：限制 file/dialog 权限到应用数据目录和用户选择文件。
- `docs/README.md`：开发、运行、备份、HTTP 内网凭据限制和操作说明。

## Task 1：建立 Tauri + React 项目壳

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig*.json`, `index.html`, `src/main.tsx`
- Create: `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`
- Test: `src/App.test.tsx`

- [ ] 创建 Vite React TypeScript 项目，设置 npm scripts：`dev`、`build`、`lint`、`test`、`tauri`。
- [ ] 加入 Vitest、Testing Library、ESLint 与 React Tauri API 依赖。
- [ ] 初始化 Tauri 2 Windows 桌面配置，产品名 `GeoServer SQL 工具`，identifier `com.vortex.geoserversql`，启用 NSIS/MSI bundle。
- [ ] 先写启动 UI 测试：主标题“GeoServer SQL 更新工具”、默认选中“测试环境”、密码字段默认隐藏。
- [ ] 运行 `npm test -- --run src/App.test.tsx` 确认失败，再完成最小启动页面并确认测试通过。

## Task 2：实现配置、SQL JSON 变更和加密环境备份

**Files:**
- Create: `src/lib/model.ts`, `src/lib/config.ts`, `src/lib/feature-type.ts`, `src/lib/profiles.ts`, `src/lib/backup.ts`
- Test: `src/lib/config.test.ts`, `src/lib/feature-type.test.ts`, `src/lib/backup.test.ts`

- [ ] 写 RED 测试：给定默认配置，Feature Type REST URL 等于 `http://192.168.1.244:8090/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes/zhsw_gate_station_mirror.json`；拒绝非 HTTP(S)、空字段和 URL 用户信息。
- [ ] 写 RED 测试：仅修改与 FT 同名的唯一 `JDBC_VIRTUAL_TABLE` 的 `sql`；保留输入对象其余字段和数组；0/2 个匹配项时抛错；SQL 使用 `%param%` 时参数必须定义。
- [ ] 写 RED 测试：非秘密环境字段可 JSON 往返；加密备份错误口令不能解密；相同口令能恢复字段与密码；salt/IV 每次随机；普通环境导出不含密码。
- [ ] 实现上述纯函数与 AES-GCM + PBKDF2（至少 310,000 次迭代）；环境密码不写入 localStorage。
- [ ] 执行 `npm test -- --run src/lib/config.test.ts src/lib/feature-type.test.ts src/lib/backup.test.ts` 并确认通过。

## Task 3：实现 Rust REST 客户端、文件备份与工作流

**Files:**
- Create: `src-tauri/src/geoserver.rs`, `src/lib/http.ts`, `src/lib/workflow.ts`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json`
- Test: `src/lib/workflow.test.ts`

- [ ] 写 RED 测试：GET JSON 在 HTTP 状态独立返回时备份纯 JSON；备份写入失败不允许进入编辑或 PUT。
- [ ] 写 RED 测试：PUT 使用经 SQL-only 修改的完整对象；PUT 2xx 后重新 GET 并验证 SQL 一致；PUT 超时后先 GET 判定，不自动重发。
- [ ] 写 RED 测试：非 2xx、非 JSON、目标 Feature Type 错误、SQL View 不唯一、缺失参数定义时均禁用 PUT。
- [ ] 实现 Rust 命令，只接受 GET/PUT 和 HTTP(S) URL，使用 15 秒超时，不输出认证头或密码；响应分别返回状态码与正文。
- [ ] 实现 app data 下带时间戳的 before/after/verify JSON；HTTP 状态另行保存到工作流结果，不追加进 JSON 文件。
- [ ] 配置 dialog/fs 最小权限，只允许应用数据目录读写及用户通过对话框选择的备份文件。
- [ ] 运行 `cargo test --manifest-path src-tauri/Cargo.toml` 与 `npm test -- --run src/lib/workflow.test.ts`。

## Task 4：完成环境、SQL 编辑与验证 UI

**Files:**
- Create: `src/components/EnvironmentPanel.tsx`, `src/components/SqlEditor.tsx`, `src/components/VerificationPanel.tsx`
- Modify: `src/App.tsx`, `src/styles.css`
- Test: `src/App.test.tsx`

- [ ] 写 UI 测试：可新增/切换“测试环境”，字段可编辑，密码遮蔽；明文配置导出不含密码；加密导入/导出可用。
- [ ] 写 UI 测试：点击“读取完整配置并备份”后依序显示已备份 SQL；保存的备份路径与 URL 可见。
- [ ] 写 UI 测试：修改 SQL 后展示 diff 和参数校验；未检查或校验失败时 PUT 按钮不可用；目标环境确认弹窗在 PUT 前出现。
- [ ] 写 UI 测试：PUT 失败显示阶段和 HTTP 状态但脱敏凭据；GET 验证一致后显示成功；WFS 验证由用户主动触发。
- [ ] 实现单窗口四步工作台；编辑器支持导入/导出 SQL、恢复本次 GET SQL、预览并确认 DATE_FORMAT 辅助变更。
- [ ] 运行 `npm test -- --run src/App.test.tsx`。

## Task 5：打包、本机验证与文档

**Files:**
- Create: `docs/README.md`
- Modify: `package.json`、`src-tauri/tauri.conf.json`（若打包配置尚需补齐）
- Test: 全量 Vitest、ESLint、Vite build、Cargo test/check、本地 mock HTTP 集成检查

- [ ] 配置本地 mock GeoServer fixture：测试 GET 完整 Feature Type JSON、写 before、PUT body 保留原 JSON、GET verify 一致及 WFS 错误显示；测试只运行于 loopback，不调用用户内网地址。
- [ ] 执行 `npm test`、`npm run lint`、`npm run build`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- [ ] 使用本机 MSVC/Rust 环境运行 `npm run tauri build -- --bundles nsis`；若工具链阻挡，交付开发运行命令并报告真实原因，不用旧产物冒充。
- [ ] 编写中文 README：首次运行、环境编辑、普通/加密备份、SQL 更新、恢复备份、WFS 验证、内网 HTTP 凭据明文传输限制。
- [ ] 检查 `git diff --check`、无密码/Authorization 日志、生成包名与安装包哈希；提交完整实现分支。

## 设计覆盖检查

- 环境输入与环境切换：Task 2、Task 4。
- 密码运行期内存与加密备份：Task 2、Task 4。
- GET 完整 JSON、独立 HTTP 状态、自动 before 备份：Task 3。
- 仅编辑目标 SQL 字段与参数校验：Task 2、Task 3、Task 4。
- SQL diff、显式 PUT 确认、PUT 后 GET：Task 3、Task 4。
- WFS GeoJSON 主动验证：Task 4、Task 5。
- 不自动 reload/reset、网络不确定时不重发：Task 3、Task 4。
- 运行、打包与安全说明：Task 5。

