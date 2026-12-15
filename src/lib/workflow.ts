import { buildFeatureTypeUrl } from './config'
import { makeBackupPaths, writeJsonBackup } from './backup'
import { findVirtualTable, replaceSql } from './feature-type'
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
  reconciledAfterUncertainPut: boolean
  afterPath: string
  verifyPath: string
  featureTypeUrl: string
}

export async function updateFeatureType(
  snapshot: WorkflowSnapshot,
  sql: string,
  password: string,
  ports: WorkflowPorts = defaultPorts,
): Promise<UpdateResult> {
  const after = replaceSql(snapshot.original, snapshot.profile.featureType, sql)
  const afterSql = findVirtualTable(after, snapshot.profile.featureType).sql
  let afterPath: string
  try {
    afterPath = await ports.writeBackup(snapshot.backupPaths.afterPath, after)
  } catch {
    throw new Error('修改后完整 JSON 备份失败，未发送 PUT。请检查备份目录权限和磁盘空间。')
  }

  const credentials = { username: snapshot.profile.username, password }
  let reconciledAfterUncertainPut = false
  let reconciledResponse: GeoServerResponse | undefined
  try {
    const put = await ports.request({
      method: 'PUT', url: snapshot.featureTypeUrl, ...credentials, body: JSON.stringify(after),
    })
    requireSuccess(put.status, '更新 Feature Type')
  } catch (putError) {
    // 网络错误无法说明服务器是否已接收 PUT，因此只 GET 核对，从不自动重发。
    if (putError instanceof Error && putError.message.includes('HTTP ')) throw putError
    let current: GeoServerFeatureType
    try {
      const check = await ports.request({ method: 'GET', url: snapshot.featureTypeUrl, ...credentials })
      requireSuccess(check.status, '核实不确定的 PUT')
      current = parseFeatureType(check.body)
      reconciledResponse = check
    } catch {
      throw new Error('PUT 结果暂时无法确认，自动重新读取也失败。原始与修改后备份已保留；请先手动重新读取，不要盲目重发。')
    }
    if (findVirtualTable(current, snapshot.profile.featureType).sql !== afterSql) {
      throw new Error('PUT 结果不确定，重新读取发现服务器仍是旧 SQL。已禁止自动重发；请检查服务器状态后再决定。')
    }
    reconciledAfterUncertainPut = true
  }

  const verified = reconciledResponse ?? await ports.request({ method: 'GET', url: snapshot.featureTypeUrl, ...credentials })
  requireSuccess(verified.status, '重新读取验证')
  const verifiedData = parseFeatureType(verified.body)
  const verifiedSql = findVirtualTable(verifiedData, snapshot.profile.featureType).sql
  if (verifiedSql !== afterSql) throw new Error('服务器返回成功，但重新读取的 SQL 与提交内容不一致。请不要继续重复 PUT。')

  let verifyPath: string
  try {
    verifyPath = await ports.writeBackup(snapshot.backupPaths.verifyPath, verifiedData)
  } catch {
    throw new Error('服务器 SQL 已验证一致，但 verify 备份写入失败。原始与修改后备份仍保留。')
  }
  return { verified: true, reconciledAfterUncertainPut, afterPath, verifyPath, featureTypeUrl: snapshot.featureTypeUrl }
}
