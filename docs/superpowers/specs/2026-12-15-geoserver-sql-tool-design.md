# GeoServer SQL 更新工具需求与界面设计

**日期：** 2026-12-15  
**状态：** 设计稿，待用户评审  
**目标目录：** `C:\Users\Admin\Documents\ChatGPT\2`（与现有 `1` 并列）  
**首选方案：** 独立 Windows 桌面图形工具

## 目标

构建一个用于 GeoServer REST API 的桌面工具，帮助用户选择环境、读取完整 Feature Type JSON、备份原配置、编辑 SQL View、PUT 完整配置，并通过 REST 与 WFS 检查更新结果。

工具不得把 GeoServer Wicket 页面当 REST API 使用。更新 SQL 时，必须从原始完整 JSON 中只替换目标 JDBC Virtual Table 的 SQL 字段。

## 用户与使用情境

使用者负责维护 GeoServer 中的 SQL View，在测试环境调整查询后，需要可靠地保存原配置、更新服务器并确认 WFS 仍能返回预期数据。服务器有多个环境，连接参数会变化；当前默认环境命名为“测试环境”。

## 环境与凭据

每份环境配置包含以下可编辑字段：

- 环境显示名，默认“测试环境”。
- `GS_BASE`，默认 `http://192.168.1.244:8090/geoserver`。
- GeoServer 用户名，默认 `vortex`。
- `GS_PASSWORD`。
- `WS`，默认 `zhsw`。
- `STORE`，默认 `zhsw_gis`。
- `FT`，默认 `zhsw_gate_station_mirror`。

`GS_AUTH` 根据用户名和密码运行时生成，不单独要求用户输入拼接后的认证串；密码控件默认隐藏字符。请求构造不得把认证信息写入日志或错误提示。

环境列表及非秘密字段保存在本机的应用数据目录。GeoServer 密码只保留在当前运行会话内存中，不落入普通配置文件。普通 JSON 环境导出文件不含密码；提供一个独立的加密环境备份导出/导入操作，使用用户临时输入的备份口令保护完整环境配置（包括密码），避免凭据以明文落盘。导入加密备份后，密码只填入当前会话。GeoServer 原始响应备份与环境配置备份分开管理。

## 核心流程

1. 用户选择或编辑“测试环境”，点击“读取配置”。
2. 工具根据环境参数构造：
   `{GS_BASE}/rest/workspaces/{WS}/datastores/{STORE}/featuretypes/{FT}.json`。
3. 工具发起认证 GET，要求 HTTP 成功、响应是有效 JSON，且包含预期的 `featureType`。HTTP 状态单独保存，不写进 JSON 响应文件，避免 `HTTP=200` 等状态文本破坏 JSON。
4. 把 GET 返回的完整对象原样保存到带时间戳的 `{FT}.before.json` 备份，并校验备份可重新解析。
5. 从 `featureType.metadata.entry` 找到 `@key=JDBC_VIRTUAL_TABLE` 且 `virtualTable.name=FT` 的条目。展示其 SQL、名称、geometry 和 parameters。
6. 用户编辑 SQL。允许导出 SQL 文件、从文件载入、撤销到本次读取的原始 SQL。
7. 更新前检查：原始对象仍在内存；目标 Virtual Table 唯一且名称匹配；参数占位符能在 Virtual Table parameters 中找到对应定义；生成的 after JSON 可解析。展示 SQL 差异及目标 URL。
8. 用户确认后，将完整 after JSON 通过认证 PUT 至同一 Feature Type REST URL。
9. 只有服务端返回成功状态才继续。随后重新 GET 完整配置，核对服务器上的 SQL 与提交内容相等；保存 after 和 verify JSON。
10. 可选执行 WFS GeoJSON 检查，支持输入 `tenantId`、最大要素数等参数；默认按提供的流程请求 `{GS_BASE}/{WS}/wms?service=WFS&version=1.0.0&request=GetFeature&outputFormat=application%2Fjson&typeName={WS}:{FT}&viewparams=tenantId:{TENANT}&maxFeatures=1&startIndex=0`。展示请求 URL、HTTP 状态和响应。失败时保留证据文件。
11. 不自动调用 `/rest/reset` 或 `/rest/reload`。只有用户明确触发且确认时才考虑后续新增的缓存维护功能。

若 GET 失败、JSON 不完整、目标 SQL View 不唯一、校验失败或备份写入失败，禁用 PUT。PUT 失败时保留原始备份与响应状态；若请求超时导致结果不确定，先重新 GET 核实服务器状态，禁止盲目重复写入。

## 界面结构

主界面使用单窗口工作台。顶部环境选择和连接配置始终可见；中间使用四个步骤，按流程逐步解锁。

```text
┌ GeoServer SQL 更新工具 ──────────────────────────────────────────┐
│ 环境 [测试环境 ▾] [新建] [编辑] [导入/导出备份]                  │
│ GeoServer [http://192.168.1.244:8090/geoserver            ]      │
│ 工作区 [zhsw      ] 数据存储 [zhsw_gis                 ]          │
│ Feature Type [zhsw_gate_station_mirror                   ]        │
│ 用户名 [vortex     ] 密码 [••••••••••••] [显示]                  │
│ [读取完整配置并备份]    连接状态：尚未读取                       │
├───────────────────────────────────────────────────────────────────┤
│  1 读取与备份  →  2 编辑 SQL  →  3 检查并更新  →  4 验证         │
├───────────────────────────────────────────────────────────────────┤
│ 已读取：Feature Type / SQL View 名称 / geometry                  │
│ 原始配置：{FT}.before.{时间戳}.json  [打开备份目录]               │
│ 当前 SQL                                                         │
│ ┌───────────────────────────────────────────────────────────────┐ │
│ │ 可编辑、多行、等宽字体；支持撤销、导入 SQL、导出 SQL           │ │
│ └───────────────────────────────────────────────────────────────┘ │
│ 参数检查：通过 / 缺少参数名                                      │
│ [恢复本次读取的 SQL] [比较修改] [PUT 完整配置并验证]              │
└───────────────────────────────────────────────────────────────────┘
```

### 步骤 1：读取与备份

展示目标 REST URL、环境名、响应状态、Feature Type 名称、SQL View 名称，以及自动备份的实际路径。GET 前不允许跳过备份。

### 步骤 2：编辑 SQL

中心区域是 SQL 编辑器；右侧或下方显示 Virtual Table 参数列表。未知参数名以错误状态提示，不允许进入更新。提供“导出 SQL”“载入 SQL”“恢复本次读取 SQL”。

### 步骤 3：检查并更新

提供 before/after 的 SQL 差异视图，并展示完整 REST 目标、环境、Feature Type 与备份路径。PUT 是单独的显式按钮；点击后弹窗要求确认“测试环境 / workspace / store / FT”，防止目标选错。

### 步骤 4：验证

展示 PUT 状态、重新 GET 的一致性结果、GeoJSON 验证结果。WFS 检查由用户主动运行，页面展示可复制的请求 URL 和格式化响应。

## SQL 编辑辅助

默认不自动改写用户 SQL。为降低重复劳动，可提供明确的“时间字段格式转换”辅助操作预览：

```sql
DATE_FORMAT(create_time, '%Y-%m-%d %H:%i:%s') AS create_time,
DATE_FORMAT(update_time, '%Y-%m-%d %H:%i:%s') AS update_time,
```

辅助操作只在用户确认预览后应用。删除 `ORDER BY update_time DESC` 是可选的编辑操作，不由工具静默执行。变更后重新做 Virtual Table 参数检查。

## 视觉与交互原则

- 这是运维工作台，优先可读性与目标确认，不做营销页或装饰性大面积卡片。
- SQL 编辑器是主工作区；REST 目标、环境、备份路径在更新前后始终易于检查。
- 状态用明确文案配合颜色：未读取、已备份、检查失败、等待确认、PUT 成功、验证不一致。
- 写入按钮始终与只读操作视觉区分；危险操作要求二次确认。
- 所有错误显示具体阶段、HTTP 状态及脱敏后的服务端摘要；禁止显示密码或 Authorization header。
- 表单窄屏可用，但第一版定位桌面窗口，不把移动端作为验收目标。

## 非目标

- 不管理 GeoServer 用户、workspace、store 或 layer 的创建删除。
- 不 PUT 手工拼接的局部 JSON。
- 不自动覆盖服务器上的 layer published/default style 等其他配置。
- 不自动 reload GeoServer。
- 第一版不提供通用 REST 客户端。

## 验收条件

1. 可创建、选择、编辑、导出和导入命名环境；默认环境名为“测试环境”。
2. 环境参数恢复后仍正确；密码不写入普通配置文件或普通导出；加密备份可恢复完整配置与凭据，解密后的密码只驻留当前会话。
3. 成功读取 Feature Type 后生成可解析的完整 before JSON 文件；HTTP 错误、非 JSON 或无目标 featureType 时不进入编辑/更新阶段。
4. SQL 编辑只改变匹配的 JDBC_VIRTUAL_TABLE.sql，其他 JSON 字段与数组保持原值。
5. 缺失/不匹配 Virtual Table 或未定义参数时禁止 PUT。
6. PUT 请求体是修改后的完整 JSON，Content-Type 为 application/json，并写到对应 Feature Type REST URL。
7. PUT 后自动 GET 并比较 SQL；结果不一致时明确失败。
8. 可选 WFS GeoJSON 验证显示请求与响应状态；失败时保留响应文件。
9. 密码与认证头不出现在日志、界面错误、普通配置备份中。
10. 未经用户操作不会调用 reload/reset。
11. 关键操作有自动化测试：备份失败阻止 PUT、HTTP 异常处理、完整对象修改、PUT 后验证、凭据脱敏。

## 风险与明确边界

- PUT 修改 GeoServer Feature Type 配置，属于有副作用操作。必须先完整 GET、成功写入备份、展示 SQL diff 和目标环境，并由用户显式确认。
- 网络超时不能证明服务端没有收到 PUT；更新结果不确定时必须通过 GET 判定，不能直接重发。
- GET 响应可能包含其他 Feature Type 元数据；原对象整体保留，仅覆盖目标 SQL 字段。
- Basic Auth 必须只通过 HTTPS 或受信任网络使用。当前测试地址是 HTTP 内网地址；界面应提示传输不加密，不把密码缓存到普通配置文件。
- GeoServer JSON 对象格式可能因版本有差异；解析应允许无关字段原样保留，且对关键目标结构严格校验。

