# 新增 GeoServer SQL View 图层设计

**日期：** 2026-12-17  
**状态：** 已实现并打包  
**范围：** 当前环境配置中的 workspace 和 datastore

## 目标

在现有 GeoServer SQL 更新工具中增加 SQL View 图层创建流程。用户选择同一 workspace/datastore 中已发布的 SQL View 作为模板，编辑新名称、SQL、Virtual Table 参数、几何定义和 attributes，检查并预览完整配置后，通过 GeoServer REST 创建并验证新图层。

## 方案选择

1. **从头构造配置：** 字段最少，但容易遗漏 GeoServer 必需的元数据。
2. **复制完整 SQL View 配置（推荐）：** GET 已存在的配置，完整保留未知字段和元数据，只修改明确编辑的名称、SQL、参数、几何和 attributes。
3. **只允许改名称和 SQL：** 实现简单，但 SQL 字段变化时无法安全维护 attributes 和参数。

采用方案 2，因其与“复制现有配置后调整”的 GeoServer REST 工作方式一致，并可保留版本相关字段。

## 用户流程

1. 用户在新增向导中选择当前 workspace/datastore 内的源 Feature Type。列表来自 datastore 的 Feature Type REST 端点，并通过配置中存在 `JDBC_VIRTUAL_TABLE` 的完整 GET 结果筛选 SQL View。
2. 用户输入新名称。名称必须符合 GeoServer 名称约束；新名称与现有名称重复时禁止继续。
3. 工具 GET 源图层完整 JSON，在本地写入带时间戳的源配置备份。读取失败、非 JSON、源不是 JDBC SQL View 或备份失败时停止。
4. 工具复制源对象，更新 `featureType.name`、`nativeName`、`title`、Virtual Table `name`，保留其余字段。
5. 用户编辑 SQL、参数、keyColumn、geometry 与 attributes。parameters 和 attributes 使用可编辑表格；属性行可新增、删除和修改名称、binding，行内其他字段元数据随复制对象保留。
6. 创建前验证名称唯一性、SQL 非空、SQL `%parameter%` 占位符有对应参数、参数名称无重复、正则表达式有效、几何名称/类型/SRID 有效、attributes 名称唯一且 binding 完整。工具不尝试解析任意 SQL 推断字段；创建后通过 WFS 描述结果核验 attributes 是否都已发布。
7. 工具生成完整 JSON，保存 `after` 备份并展示目标 URL、源/新名称、SQL 差异和完整 JSON 预览。用户显式确认后 POST 至 `/rest/workspaces/{WS}/datastores/{STORE}/featuretypes.json`。
8. POST 成功后重新 GET 新 Feature Type JSON，确认名称、SQL、参数、几何及 attributes 与提交对象一致；保存 verify 备份。
9. 调用 WFS `DescribeFeatureType` 核验已发布字段。随后尝试 `GetFeature`，最多返回一条，使用参数默认值生成 viewparams。必需参数没有默认值时跳过该请求并清楚说明；验证失败显示状态和脱敏响应，不回滚已创建图层。
10. 若 POST 网络错误或超时，先 GET 新名称判断创建是否已成功。若已创建则按实际配置进入验证；若确认不存在则报告创建失败；若状态仍无法确认则停止并提示人工查询，绝不自动重发 POST。

## 安全与行为边界

- Rust 客户端仅允许 POST 到当前 base URL 下精确的 workspace/datastore `featuretypes.json` 创建端点，reload POST 既有权限保持不变；不得提供通用任意 POST。
- POST body 必须是有效 JSON，并包含匹配新名称的完整 `featureType` 对象及 JDBC Virtual Table。
- 创建属于有副作用的操作，必须先备份、展示目标和完整预览、再次确认。
- 不自动设置样式，不自动删除或覆盖已有 Feature Type，不自动 reload。
- 不记录密码、Authorization header 或敏感 SQL 请求头。
- 全局 `/rest/layers.json` 仅用于已发布 layer 名称，不能准确限定 datastore，因此新增向导使用 datastore Feature Types REST 端点，并以配置 GET 识别 SQL View。

## 验收条件

1. 只能从当前 workspace/datastore 的 SQL View 列表选模板。
2. 源完整 JSON 成功备份后才能编辑和创建；未知字段及原有元数据保留。
3. 重名、非法名称、无效 JSON、无 SQL View、参数缺失/重复、geometry 或 attributes 校验失败时禁止 POST。
4. 完整 JSON 预览、after 备份和显式确认发生在 POST 之前。
5. Rust POST 白名单只允许 reload 与预期 Feature Type 创建路径，且正确发送 JSON body。
6. POST 后 REST GET 可确认创建内容，WFS DescribeFeatureType 可验证字段；GetFeature 使用参数默认值且最多取一条。
7. POST 超时不会盲目重试；先按新名称 GET 核验。
8. Windows 前端构建、自动化测试、lint 与 Tauri Windows 打包通过；输出 0.1.6 的安装包。

