import type { GeoServerFeatureType, JdbcVirtualTable } from './model'

type MetadataEntry = NonNullable<GeoServerFeatureType['featureType']['metadata']>['entry'] extends (infer Entry)[] | undefined ? Entry : never

function entriesOf(data: GeoServerFeatureType): MetadataEntry[] {
  const entry = data.featureType?.metadata?.entry
  if (!entry) return []
  return Array.isArray(entry) ? entry : [entry as MetadataEntry]
}

export function findVirtualTable(data: GeoServerFeatureType, featureTypeName: string): JdbcVirtualTable {
  if (!data || typeof data !== 'object' || !data.featureType || typeof data.featureType !== 'object') {
    throw new Error('GeoServer 响应缺少 featureType 对象。')
  }
  if (data.featureType.name !== featureTypeName) {
    throw new Error(`GeoServer 返回的 Feature Type「${data.featureType.name ?? '未知'}」与目标「${featureTypeName}」不一致。`)
  }

  const matches = entriesOf(data).filter((entry) =>
    entry?.['@key'] === 'JDBC_VIRTUAL_TABLE' && entry.virtualTable?.name === featureTypeName,
  )
  if (matches.length === 0) throw new Error(`没有找到名称为「${featureTypeName}」的 JDBC Virtual Table。`)
  if (matches.length > 1) throw new Error(`找到多个名称为「${featureTypeName}」的 JDBC Virtual Table，已阻止修改。`)

  const table = matches[0].virtualTable
  if (!table || typeof table.sql !== 'string') throw new Error('目标 JDBC Virtual Table 缺少 SQL 文本。')
  return table
}

function validateParameters(sql: string, table: JdbcVirtualTable): void {
  const used = new Set(Array.from(sql.matchAll(/%([A-Za-z_][A-Za-z0-9_]*)%/g), (match) => match[1]))
  const defined = new Set((table.parameter ?? []).map((parameter) => parameter.name).filter((name): name is string => Boolean(name)))
  const missing = [...used].filter((name) => !defined.has(name))
  if (missing.length) throw new Error(`SQL 使用了未定义的 Virtual Table 参数：${missing.join(', ')}`)
}

export function replaceSql(data: GeoServerFeatureType, featureTypeName: string, sql: string): GeoServerFeatureType {
  if (!sql.trim()) throw new Error('SQL 不能为空。')
  const changed = structuredClone(data)
  const table = findVirtualTable(changed, featureTypeName)
  validateParameters(sql, table)
  table.sql = sql
  return changed
}
