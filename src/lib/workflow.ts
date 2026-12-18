import { buildFeatureTypeUrl, buildFeatureTypesCollectionUrl, buildLayersUrl } from './config'
import { makeBackupPaths, writeJsonBackup } from './backup'
import { findVirtualTable, replaceSql, virtualTableParameters } from './feature-type'
import { requestGeoServer } from './http'
import type { EnvironmentProfile, GeoServerFeatureType, GeoServerResponse, WorkflowPorts, WorkflowSnapshot } from './model'

const defaultPorts: WorkflowPorts = { request: requestGeoServer, writeBackup: writeJsonBackup }

function parseFeatureType(body: string): GeoServerFeatureType {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('GeoServer 响应不是有效 JSON，已阻止后续修改。')
  }
  if (!parsed || typeof parsed !== 'object' || !('featureType' in parsed)) {
    throw new Error('GeoServer JSON 响应缺少完整 featureType 对象。')
  }
  return parsed as GeoServerFeatureType
}

function requireSuccess(status: number, stage: string): void {
  if (status < 200 || status >= 300) throw new Error(`${stage}失败：GeoServer 返回 HTTP ${status}。`)
}

function parseLayerNames(body: string, workspace: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('GeoServer 图层列表响应不是有效 JSON。')
  }
  const layers = (parsed as { layers?: { layer?: unknown } } | null)?.layers?.layer
  if (!layers) throw new Error('GeoServer 图层列表缺少 layers.layer。')
  const items = Array.isArray(layers) ? layers : [layers]
  const prefix = `${workspace.trim()}:`
  const names = items
    .map((item) => (item && typeof item === 'object' && 'name' in item ? (item as { name?: unknown }).name : undefined))
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim())
    .filter((name) => name.startsWith(prefix))
    .map((name) => name.slice(prefix.length))
    .filter(Boolean)
  return [...new Set(names)].sort((left, right) => left.localeCompare(right))
}

export async function listFeatureTypes(
  profile: EnvironmentProfile,
  password: string,
  ports: WorkflowPorts = defaultPorts,
): Promise<string[]> {
  const response = await ports.request({ method: 'GET', url: buildLayersUrl(profile), username: profile.username, password })
  requireSuccess(response.status, '读取 GeoServer 图层列表')
  return parseLayerNames(response.body, profile.workspace)
}

export async function readFeatureType(
  profile: EnvironmentProfile,
  password: string,
  ports: WorkflowPorts = defaultPorts,
  now = new Date(),
): Promise<WorkflowSnapshot> {
  const featureTypeUrl = buildFeatureTypeUrl(profile)
  const response = await ports.request({ method: 'GET', url: featureTypeUrl, username: profile.username, password })
  requireSuccess(response.status, '读取 Feature Type')
  const original = parseFeatureType(response.body)
  if (original.featureType.name !== profile.featureType) {
    throw new Error(`GeoServer 返回的 Feature Type「${original.featureType.name ?? '未知'}」与目标「${profile.featureType}」不一致。`)
  }

  const backupPaths = makeBackupPaths(profile.featureType, now)
  let beforePath: string
  try {
    beforePath = await ports.writeBackup(backupPaths.beforePath, original)
  } catch {
    throw new Error('原始配置备份失败，未开放 SQL 编辑或更新。请检查备份目录权限和磁盘空间。')
  }

  const virtualTable = findVirtualTable(original, profile.featureType)
  return { profile: structuredClone(profile), featureTypeUrl, backupPaths, beforePath, original, sql: virtualTable.sql, virtualTable }
}

export interface UpdateResult {
  verified: true
  method: 'PUT' | 'POST'
  reconciledAfterUncertainPut: boolean
  putStatus: number
  verifyStatus: number
  afterPath: string
  verifyPath: string
  featureTypeUrl: string
}

function matchesRequestedUpdate(actual: GeoServerFeatureType, expected: GeoServerFeatureType, featureTypeName: string, options: NonNullable<Parameters<typeof replaceSql>[3]>): boolean {
  const actualTable = findVirtualTable(actual, featureTypeName)
  const expectedTable = findVirtualTable(expected, featureTypeName)
  const stableJson = (value: unknown): string => JSON.stringify(value, (_key, current) => {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return current
    return Object.fromEntries(Object.entries(current).sort(([left], [right]) => left.localeCompare(right)))
  })
  if (actualTable.sql !== expectedTable.sql) return false
  if (stableJson(virtualTableParameters(actualTable)) !== stableJson(virtualTableParameters(expectedTable))) return false
  if (options.keyColumn !== undefined && actualTable.keyColumn !== expectedTable.keyColumn) return false
  if (options.geometry && stableJson(actualTable.geometry) !== stableJson(expectedTable.geometry)) return false
  if (options.advertised !== undefined && actual.featureType.advertised !== expected.featureType.advertised) return false
  if (options.geometry) {
    const name = options.geometry.name?.trim()
    const getBinding = (data: GeoServerFeatureType) => {
      const value = data.featureType.attributes?.attribute
      const attributes = value ? (Array.isArray(value) ? value : [value]) : []
      return attributes.find((attribute) => attribute?.name === name)?.binding
    }
    if (getBinding(actual) !== getBinding(expected)) return false
  }
  return true
}

export async function updateFeatureType(
  snapshot: WorkflowSnapshot,
  sql: string,
  password: string,
  ports: WorkflowPorts = defaultPorts,
  options: NonNullable<Parameters<typeof replaceSql>[3]> = {},
): Promise<UpdateResult> {
  const after = replaceSql(snapshot.original, snapshot.profile.featureType, sql, options)
  let afterPath: string
  try {
    afterPath = await ports.writeBackup(snapshot.backupPaths.afterPath, after)
  } catch {
    throw new Error('修改后完整 JSON 备份失败，未发送 PUT。请检查备份目录权限和磁盘空间。')
  }

  const credentials = { username: snapshot.profile.username, password }
  const method = snapshot.isNewFeatureType ? 'POST' as const : 'PUT' as const
  const writeUrl = snapshot.isNewFeatureType ? buildFeatureTypesCollectionUrl(snapshot.profile) : snapshot.featureTypeUrl
  if (snapshot.isNewFeatureType) {
    const list = await ports.request({ method: 'GET', url: writeUrl, ...credentials })
    requireSuccess(list.status, '提交前再次检查新图层名称')
    const parsed = JSON.parse(list.body) as { featureTypes?: { featureType?: { name?: string } | { name?: string }[] } }
    const listed = parsed.featureTypes?.featureType
    const names = (listed ? (Array.isArray(listed) ? listed : [listed]) : []).map((item) => item.name?.split(':').at(-1) ?? '')
    if (names.includes(snapshot.profile.featureType)) throw new Error(`Feature Type「${snapshot.profile.featureType}」已存在，未发送 POST。`)
  }
  let reconciledAfterUncertainPut = false
  let reconciledResponse: GeoServerResponse | undefined
  let putStatus: number | undefined
  try {
    const put = await ports.request({
      method, url: writeUrl, ...credentials, body: JSON.stringify(after),
    })
    putStatus = put.status
    requireSuccess(put.status, method === 'POST' ? '创建 Feature Type' : '更新 Feature Type')
  } catch (putError) {
    // 网络错误无法说明服务器是否已接收写入，因此只 GET 核对，从不自动重发。
    const httpStatus = putError instanceof Error ? Number(putError.message.match(/HTTP (\d+)/)?.[1]) : NaN
    if (httpStatus >= 400 && httpStatus < 500) throw putError
    let current: GeoServerFeatureType
    try {
      const check = await ports.request({ method: 'GET', url: snapshot.featureTypeUrl, ...credentials })
      requireSuccess(check.status, `核实不确定的 ${method}`)
      current = parseFeatureType(check.body)
      reconciledResponse = check
    } catch {
      throw new Error(`${method} 结果暂时无法确认，自动重新读取也失败。源配置与最终 JSON 备份已保留；请先手动读取状态，不要盲目重发。`)
    }
    if (!matchesRequestedUpdate(current, after, snapshot.profile.featureType, options)) {
      throw new Error(`${method} 结果不确定，重新读取发现服务器配置与提交内容不一致。已禁止自动重发；请检查服务器状态后再决定。`)
    }
    reconciledAfterUncertainPut = true
  }

  const verified = reconciledResponse ?? await ports.request({ method: 'GET', url: snapshot.featureTypeUrl, ...credentials })
  requireSuccess(verified.status, '重新读取验证')
  const verifiedData = parseFeatureType(verified.body)
  if (!matchesRequestedUpdate(verifiedData, after, snapshot.profile.featureType, options)) {
    throw new Error(`服务器返回成功，但重新读取的 SQL 或元数据与提交内容不一致。请不要继续重复 ${method}。`)
  }
  putStatus ??= 0

  let verifyPath: string
  try {
    verifyPath = await ports.writeBackup(snapshot.backupPaths.verifyPath, verifiedData)
  } catch {
    throw new Error('服务器 SQL 和元数据已验证一致，但 verify 备份写入失败。原始与修改后备份仍保留。')
  }
  return {
    verified: true, method, reconciledAfterUncertainPut, putStatus, verifyStatus: verified.status,
    afterPath, verifyPath, featureTypeUrl: snapshot.featureTypeUrl,
  }
}

export async function reloadGeoServer(
  profile: EnvironmentProfile,
  password: string,
  ports: WorkflowPorts = defaultPorts,
): Promise<number> {
  const url = `${profile.baseUrl.trim().replace(/\/+$/, '')}/rest/reload`
  const response = await ports.request({ method: 'POST', url, username: profile.username, password })
  requireSuccess(response.status, '刷新 GeoServer')
  return response.status
}
