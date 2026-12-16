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

1. 选择或编辑环境，填写 GeoServer 密码。
2. 点击“读取完整配置并备份”。只有完整 GET、目标 Feature Type 校验和 before JSON 备份回读成功后，才会开放 SQL 编辑。
3. 检查 SQL 和参数，再确认目标环境后 PUT 完整 Feature Type JSON。
4. 工具重新 GET 并核对 SQL，保存 after 和 verify JSON。PUT 超时后只会 GET 核实，不会自动重发。
5. 可选地运行 WFS 检查；响应必须是带 `features` 数组的 GeoJSON FeatureCollection。WFS 错误响应会保存为证据文件。

备份目录位于 Tauri 应用数据目录下的 `GeoServer SQL 工具/backups`，可从主界面的“打开备份目录”按钮访问。

## 环境与凭据

默认环境为“测试环境”：`http://192.168.1.244:8090/geoserver`、用户名 `vortex`、工作区 `zhsw`、存储 `zhsw_gis`、Feature Type `zhsw_gate_station_mirror`。非秘密字段自动保存在本机。点击“保存环境”后，Windows 使用 DPAPI 以当前用户密钥加密保存密码，下次打开自动恢复；修改服务器地址或用户名后不会套用旧凭据。密码文件位于应用数据目录的 `credentials/`，复制到其他机器或 Windows 用户后不能解密。其他平台目前仍使用会话密码及加密环境导入导出。

普通 JSON 导入/导出仅含非秘密字段；跨机器迁移完整环境可使用 PBKDF2-SHA-256（310,000 轮）和 AES-256-GCM 加密后导入/导出。

HTTP Basic Auth 不加密传输内容。内网 HTTP 仅适用于可信网络；敏感环境请使用 HTTPS。

## 安全边界

- Rust 网络命令只允许 HTTP(S) GET/PUT，15 秒超时，响应正文最大 10 MB，不将认证信息放入日志或错误消息。
- SQL 更新从已读取的完整对象只改目标 `JDBC_VIRTUAL_TABLE.virtualTable.sql`。
- 应用内文件写权限限制在应用数据目录的备份子目录。文件对话框为用户选择的导入/导出文件授予对应操作权限。
- 应用不会自动调用 GeoServer reload 或 reset。
- 自动化验证使用 mock；请用户自行在界面选择实际环境并显式确认 PUT。
