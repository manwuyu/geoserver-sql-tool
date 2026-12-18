# GeoServer SQL 更新工具

Windows 优先的 Tauri 2 桌面工具，用于备份 GeoServer Feature Type 完整 JSON、编辑目标 JDBC Virtual Table 的 SQL，并通过 REST 和 WFS 验证。

## 开发与运行

需要 Node.js 22、Rust 1.94+。Windows 还需要 C++ Build Tools（MSVC）和 WebView2；macOS 需要 Xcode Command Line Tools。

```powershell
npm install
npm run tauri dev
```

前端单独开发时运行 `npm run dev`。生产构建和 Windows 安装包：

```powershell
npm test
npm run lint
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --bundles nsis
```

NSIS 安装程序生成在 `src-tauri/target/release/bundle/nsis/`；MSI 可用 `npm run tauri build -- --bundles msi` 生成。

如果本机已经安装 NSIS，但 Tauri 仍尝试联网下载，可在当前 PowerShell 显式设置其路径后构建：

```powershell
$env:NSIS_PATH = 'C:\Program Files (x86)\NSIS'
npm run tauri build -- --bundles nsis
```

安装 Rust 后若旧终端找不到 Cargo，请重新打开终端，或在当前终端执行 `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"`。

## macOS 本地构建

在 Mac 解压源码后，安装 Node.js 22、Rust stable 和 Xcode Command Line Tools：

```sh
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup update stable
npm install
npm test
npm run build
npm run tauri build -- --bundles app,dmg
```

`.app` 与 `.dmg` 位于 `src-tauri/target/release/bundle/` 对应子目录。首次本地开发可用 `npm run tauri dev`。此构建不包含 Developer ID 签名和公证；若要分发给其他 Mac，需用开发者证书签名并完成 Apple notarization。macOS 原生构建必须在 Mac 上执行。

## 使用流程

### Network 请求检查器

主窗口的 Network 面板记录本次运行中的 GeoServer REST/WFS 请求，显示请求方法、URL、HTTP 状态、耗时，以及请求和响应正文。记录仅保存在内存中，最多保留 100 条；响应预览最多 64 KiB。请求正文超过 512 KiB 时不保存在日志里。

选择请求后可以复制 URL 或 Bash/curl 命令。复制的命令不会包含 GeoServer 密码，而是在终端运行时提示输入。请求正文最多 512 KiB 才能生成完整复制命令；面板会提示超限情况。

### 新增 SQL View

点击“新增 SQL View”，工具会从当前 workspace/datastore 的 Feature Type 集合中逐个读取完整配置，只显示包含 `JDBC_VIRTUAL_TABLE` 的源 SQL View。选择源图层并输入新名称后，先预览完整副本；确认载入时，工具重新 GET 并备份源 JSON，同时保存重命名后的本地草稿。此时不向 GeoServer 创建图层。

草稿会载入主 SQL 编辑器，完整保留源图层的 Virtual Table 参数、`keyColumn`、几何、attributes 和其他元数据，仅把 Feature Type、nativeName、title 和 Virtual Table 名称改为新名称。用户在主编辑器修改 SQL 和相关选项，检查后确认时，工具备份最终 JSON，并首次 POST 到 datastore 的 `featuretypes.json` 集合；随后重新 GET 核对配置并请求 WFS `DescribeFeatureType`。若所有参数都有默认值，还会尝试一次最多返回 1 条记录的 `GetFeature`。

若 POST 连接超时，工具会 GET 新图层名称核对服务器状态，不会自动重复 POST。已创建但字段或要素验证失败时，工具保留备份并显示具体结果，不会自动删除图层。首版不设置样式或自动 reload。

1. 选择或编辑环境，填写 GeoServer 密码。
2. 点击“刷新图层列表”可 GET `/rest/layers.json`，工具按当前 workspace 过滤并支持 Feature Type 名称模糊搜索；选中名称后再点击“读取完整配置并备份”。只有完整 GET、目标 Feature Type 校验和 before JSON 备份回读成功后，才会开放 SQL 编辑。
3. 检查 SQL、SQL 视图参数、`keyColumn`、几何字段名/类型/SRID 和 `advertised`。参数列表从完整 JSON 的 `virtualTable.parameters.parameter` 读取（同时兼容旧格式 `virtualTable.parameter`），可以新增、编辑名称/默认值/正则表达式，或删除所选项。SQL 使用 `%tenantId%` 时，完整 PUT 会保留并核验对应参数定义。
4. 几何属性的 Java `binding` 会按所选类型同步，时间等其他 attributes 保留原值。确认目标环境后 PUT 完整 Feature Type JSON。工具重新 GET 并核对 SQL、SQL 视图参数、`keyColumn`、geometry、`advertised` 和几何属性 `binding`，保存 after 和 verify JSON。PUT 超时后只会 GET 核实，不会自动重发。
5. 可选地在确认框勾选 GeoServer REST 刷新；只有 PUT 和 GET 核验成功后才调用 `/rest/reload`。也可运行 WFS 检查；响应必须是带 `features` 数组的 GeoJSON FeatureCollection。WFS 错误响应会保存为证据文件。

备份目录位于 Tauri 应用数据目录下的 `GeoServer SQL 工具/backups`，可从主界面的“打开备份目录”按钮访问。

## 环境与凭据

默认环境为“测试环境”：`http://192.168.1.244:8090/geoserver`、用户名 `vortex`、工作区 `zhsw`、存储 `zhsw_gis`、Feature Type `zhsw_gate_station_mirror`。非秘密字段自动保存在本机。点击“保存环境”后，Windows 使用 DPAPI 以当前用户密钥加密保存密码，下次打开自动恢复；修改服务器地址或用户名后不会套用旧凭据。密码文件位于应用数据目录的 `credentials/`，复制到其他机器或 Windows 用户后不能解密。其他平台目前仍使用会话密码及加密环境导入导出。

普通 JSON 导入/导出仅含非秘密字段；跨机器迁移完整环境可使用 PBKDF2-SHA-256（310,000 轮）和 AES-256-GCM 加密后导入/导出。

HTTP Basic Auth 不加密传输内容。内网 HTTP 仅适用于可信网络；敏感环境请使用 HTTPS。

## 安全边界

- Rust 网络命令仅允许 HTTP(S) GET/PUT、用户触发的 `/rest/reload` POST，以及 workspace/datastore 下 `featuretypes.json` 的完整 SQL View JSON POST。创建 POST 会校验 body 结构；请求 15 秒超时，响应正文最大 10 MB，不将认证信息放入日志或错误消息。
- 更新从已读取的完整 Feature Type JSON 修改目标 JDBC Virtual Table 的 SQL、`keyColumn`、geometry、`advertised` 和对应几何 attribute 的 Java `binding`，并保留其余字段。
- 应用内文件写权限限制在应用数据目录的备份子目录。文件对话框为用户选择的导入/导出文件授予对应操作权限。
- 应用不会自动调用 GeoServer reload 或 reset；reload 需用户在 PUT 确认框中主动勾选。
- 自动化验证使用 mock；请用户自行在界面选择实际环境并显式确认 PUT。
