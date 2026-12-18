import { buildFeatureTypeUrl, buildFeatureTypesCollectionUrl } from './config'
import { makeBackupPaths, writeJsonBackup } from './backup'
import { cloneSqlViewAsNew, isSqlView } from './feature-type'
import { requestGeoServer } from './http'
import type { EnvironmentProfile, GeoServerFeatureType, WorkflowPorts, WorkflowSnapshot } from './model'

const ports: WorkflowPorts = { request: requestGeoServer, writeBackup: writeJsonBackup }

function requireSuccess(status: number, stage: string): void {
  if (status < 200 || status >= 300) throw new Error(`${stage}失败：GeoServer 返回 HTTP ${status}。`)
}

function parseFeatureType(body: string): GeoServerFeatureType {
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { throw new Error('GeoServer 返回的 Feature Type 不是有效 JSON。') }
  if (!parsed || typeof parsed !== 'object' || !('featureType' in parsed)) throw new Error('GeoServer 响应缺少完整 featureType 对象。')
  return parsed as GeoServerFeatureType
}

function responseNames(body: string): string[] {
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { throw new Error('GeoServer Feature Type 列表不是有效 JSON。') }
  const value = (parsed as { featureTypes?: { featureType?: unknown } })?.featureTypes?.featureType
  if (!value) return []
  return (Array.isArray(value) ? value : [value]).flatMap((item) => {
    if (!item || typeof item !== 'object' || !('name' in item) || typeof item.name !== 'string') return []
    return [item.name.includes(':') ? item.name.split(':').at(-1)! : item.name]
  })
}

export interface SqlViewSource { name: string; data: GeoServerFeatureType }

export async function listSqlViewSources(profile: EnvironmentProfile, password: string, io: WorkflowPorts = ports): Promise<SqlViewSource[]> {
  const list = await io.request({ method: 'GET', url: buildFeatureTypesCollectionUrl(profile), username: profile.username, password })
  requireSuccess(list.status, '读取当前数据存储的 Feature Type 列表')
  const names = responseNames(list.body)
  const results: SqlViewSource[] = []
  for (const name of names) {
    const response = await io.request({ method: 'GET', url: buildFeatureTypeUrl({ ...profile, featureType: name }), username: profile.username, password })
    if (response.status === 404) continue
    requireSuccess(response.status, `读取 Feature Type ${name}`)
    const data = parseFeatureType(response.body)
    if (isSqlView(data)) results.push({ name, data })
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * 读取源 SQL View、备份完整源配置，并生成一个只改名称的本地草稿。
 * 此阶段不向 GeoServer POST，避免把仍使用源 SQL 的图层提前发布。
 */
export async function prepareSqlViewDraft(
  profile: EnvironmentProfile,
  sourceName: string,
  newName: string,
  password: string,
  io: WorkflowPorts = ports,
  now = new Date(),
): Promise<WorkflowSnapshot> {
  const normalizedName = newName.trim()
  const collectionUrl = buildFeatureTypesCollectionUrl(profile)
  const credentials = { username: profile.username, password }
  const list = await io.request({ method: 'GET', url: collectionUrl, ...credentials })
  requireSuccess(list.status, '检查新图层名称')
  if (responseNames(list.body).includes(normalizedName)) throw new Error(`Feature Type「${normalizedName}」已存在，已停止创建。`)

  const sourceUrl = buildFeatureTypeUrl({ ...profile, featureType: sourceName })
  const sourceResponse = await io.request({ method: 'GET', url: sourceUrl, ...credentials })
  requireSuccess(sourceResponse.status, '读取源 SQL View')
  const source = parseFeatureType(sourceResponse.body)
  if (!isSqlView(source)) throw new Error(`源 Feature Type「${sourceName}」不是 JDBC SQL View。`)
  const sourceTable = source.featureType.metadata?.entry
  const originalName = source.featureType.name
  if (originalName !== sourceName) throw new Error('GeoServer 返回的源配置名称与选择项不一致。')
  const table = sourceTable && (Array.isArray(sourceTable) ? sourceTable : [sourceTable])
    .find((entry) => entry?.['@key'] === 'JDBC_VIRTUAL_TABLE' && entry.virtualTable?.name === sourceName)?.virtualTable
  if (!table?.sql) throw new Error(`源 SQL View「${sourceName}」缺少 SQL。`)

  const cloned = cloneSqlViewAsNew(source, sourceName, normalizedName, table.sql)
  const backupPaths = makeBackupPaths(normalizedName, now)
  const sourceBackupName = makeBackupPaths(`${sourceName}.source`, now).beforePath
  const draftPathName = backupPaths.afterPath.replace(/\.after\.json$/, '.draft.json')
  let beforePath: string
  let draftPath: string
  try {
    beforePath = await io.writeBackup(sourceBackupName, source)
    draftPath = await io.writeBackup(draftPathName, cloned)
  } catch {
    throw new Error('源配置或本地草稿备份失败，未加载到编辑器；请检查备份目录权限和磁盘空间。')
  }
  const targetProfile = { ...profile, featureType: normalizedName }
  const virtualTableEntry = targetProfile.featureType
  const clonedEntries = cloned.featureType.metadata?.entry
  const clonedEntryList = clonedEntries ? (Array.isArray(clonedEntries) ? clonedEntries : [clonedEntries]) : []
  const clonedTable = clonedEntryList
    .find((entry) => entry?.['@key'] === 'JDBC_VIRTUAL_TABLE' && entry.virtualTable?.name === virtualTableEntry)?.virtualTable
  if (!clonedTable) throw new Error('生成的草稿中找不到目标 JDBC Virtual Table。')

  return {
    profile: targetProfile,
    featureTypeUrl: buildFeatureTypeUrl(targetProfile),
    backupPaths,
    beforePath,
    original: cloned,
    sql: clonedTable.sql,
    virtualTable: clonedTable,
    isNewFeatureType: true,
    sourceFeatureType: sourceName,
    draftPath,
  }
}
