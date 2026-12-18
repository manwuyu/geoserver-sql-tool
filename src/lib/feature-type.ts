import type { GeoServerFeatureType, JdbcGeometry, JdbcParameter, JdbcVirtualTable } from './model'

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

export function isSqlView(data: GeoServerFeatureType): boolean {
  const featureTypeName = data?.featureType?.name
  if (!featureTypeName) return false
  try {
    findVirtualTable(data, featureTypeName)
    return true
  } catch {
    return false
  }
}

export function cloneSqlViewAsNew(
  source: GeoServerFeatureType,
  sourceName: string,
  newName: string,
  sql: string,
  options: { parameters?: JdbcParameter[]; keyColumn?: string; geometry?: JdbcGeometry; attributes?: NonNullable<GeoServerFeatureType['featureType']['attributes']>['attribute'] } = {},
): GeoServerFeatureType {
  const normalizedName = newName.trim()
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(normalizedName)) {
    throw new Error('新图层名称只能包含英文字母、数字、下划线、点和短横线，且不能以符号开头。')
  }
  if (!sql.trim()) throw new Error('SQL 不能为空。')
  const cloned = structuredClone(source)
  const featureType = cloned.featureType
  if (featureType.name !== sourceName) throw new Error('源配置名称与选择的 Feature Type 不一致。')
  const table = findVirtualTable(cloned, sourceName)
  featureType.name = normalizedName
  featureType.nativeName = normalizedName
  featureType.title = normalizedName
  table.name = normalizedName
  table.sql = sql
  if (options.parameters) writeVirtualTableParameters(table, options.parameters)
  if (options.keyColumn !== undefined) table.keyColumn = options.keyColumn.trim()
  if (options.geometry) {
    const current = Array.isArray(table.geometry) ? table.geometry[0] : table.geometry
    const existing = current && typeof current === 'object' ? current : {}
    table.geometry = { ...structuredClone(existing), ...structuredClone(options.geometry), srid: Number(options.geometry.srid) }
  }
  if (options.attributes !== undefined) featureType.attributes = { ...featureType.attributes, attribute: structuredClone(options.attributes) }
  if (featureType.attributes?.attribute) validateAttributes(featureType.attributes.attribute)
  validateParameters(sql, virtualTableParameters(table))
  if (!table.keyColumn?.trim()) throw new Error('keyColumn 不能为空。')
  if (options.geometry && (!options.geometry.name?.trim() || !options.geometry.type?.trim() || !Number.isInteger(Number(options.geometry.srid)) || Number(options.geometry.srid) <= 0)) {
    throw new Error('几何字段名称、类型和正整数 SRID 都必须填写。')
  }
  return cloned
}

export function validateAttributes(value: unknown): void {
  if (!value) throw new Error('attributes 至少需要一个字段。')
  const attributes = Array.isArray(value) ? value : [value]
  if (attributes.length === 0) throw new Error('attributes 至少需要一个字段。')
  const records = attributes as { name?: string; binding?: string }[]
  const names = records.map((attribute) => attribute?.name?.trim() ?? '')
  if (names.some((name) => !name)) throw new Error('attributes 字段名称不能为空。')
  if (new Set(names).size !== names.length) throw new Error('attributes 字段名称不能重复。')
  if (records.some((attribute) => !attribute.binding?.trim())) throw new Error('每个 attributes 字段都必须填写 Java binding。')
}

/** GeoServer 单个元素可能返回对象，多个元素返回数组；只在读取时适配，不改备份对象。 */
export function virtualTableParameters(table: JdbcVirtualTable): JdbcParameter[] {
  // GeoServer REST 常见格式为 parameters.parameter；同时兼容旧版或已有配置中的 parameter。
  const value = table.parameters?.parameter ?? table.parameter
  if (!value) return []
  return (Array.isArray(value) ? value : [value]).filter((item) => item && typeof item === 'object')
}

export function virtualTableGeometryLabel(table: JdbcVirtualTable): string {
  const value = table.geometry
  if (typeof value === 'string') return value || '未指定'
  const geometries = Array.isArray(value) ? value : value ? [value] : []
  return geometries.map((geometry) => {
    if (!geometry || typeof geometry !== 'object') return ''
    return [geometry.name, geometry.type, geometry.srid == null ? '' : `SRID ${geometry.srid}`]
      .filter((part) => typeof part === 'string' && part.length > 0).join(' · ')
  }).filter(Boolean).join('；') || '未指定'
}

function validateParameters(sql: string, parameters: JdbcParameter[]): void {
  const names = parameters.map((parameter) => parameter.name?.trim() ?? '')
  if (names.some((name) => !name)) throw new Error('SQL 视图参数名称不能为空。')
  if (names.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))) {
    throw new Error('SQL 视图参数名称格式无效；请使用字母、数字和下划线，并以字母或下划线开头。')
  }
  if (new Set(names).size !== names.length) throw new Error('SQL 视图参数名称重复。')
  const used = new Set(Array.from(sql.matchAll(/%([A-Za-z_][A-Za-z0-9_]*)%/g), (match) => match[1]))
  const defined = new Set(names)
  const missing = [...used].filter((name) => !defined.has(name))
  if (missing.length) throw new Error(`SQL 使用了未定义的 Virtual Table 参数：${missing.join(', ')}`)
  parameters.forEach((parameter) => {
    const validator = parameter.regexpValidator ?? parameter.regexp
    if (validator) {
      try { new RegExp(validator) } catch { throw new Error(`参数「${parameter.name}」的验证正则表达式无效。`) }
    }
  })
}

export interface FeatureTypeUpdateOptions {
  advertised?: boolean
  keyColumn?: string
  geometry?: JdbcGeometry
  parameters?: JdbcParameter[]
}

function preserveParameterShape(current: JdbcParameter | JdbcParameter[] | undefined, parameters: JdbcParameter[]): JdbcParameter | JdbcParameter[] {
  if (Array.isArray(current)) return structuredClone(parameters)
  if (current && parameters.length === 1) return structuredClone(parameters[0])
  return structuredClone(parameters)
}

function writeVirtualTableParameters(table: JdbcVirtualTable, parameters: JdbcParameter[]): void {
  if (table.parameters) {
    const current = table.parameters.parameter
    table.parameters = {
      ...table.parameters,
      parameter: preserveParameterShape(current, parameters),
    }
    if (table.parameter !== undefined) table.parameter = preserveParameterShape(table.parameter, parameters)
  } else if (table.parameter !== undefined) {
    table.parameter = preserveParameterShape(table.parameter, parameters)
  } else {
    table.parameters = { parameter: structuredClone(parameters) }
  }
}

const GEOMETRY_BINDINGS: Record<string, string> = {
  Point: 'org.locationtech.jts.geom.Point',
  LineString: 'org.locationtech.jts.geom.LineString',
  Polygon: 'org.locationtech.jts.geom.Polygon',
  MultiPoint: 'org.locationtech.jts.geom.MultiPoint',
  MultiLineString: 'org.locationtech.jts.geom.MultiLineString',
  MultiPolygon: 'org.locationtech.jts.geom.MultiPolygon',
  Geometry: 'org.locationtech.jts.geom.Geometry',
}

function updateGeometryAttribute(data: GeoServerFeatureType, geometry: JdbcGeometry): void {
  const name = geometry.name?.trim()
  const binding = geometry.type ? GEOMETRY_BINDINGS[geometry.type] : undefined
  if (!name) throw new Error('几何字段名不能为空。')
  if (!binding) throw new Error('几何类型无效，请选择受支持的类型。')

  const featureType = data.featureType
  const attributes = featureType.attributes ?? (featureType.attributes = {})
  const current = attributes.attribute
  const list = current ? (Array.isArray(current) ? current : [current]) : []
  const index = list.findIndex((attribute) => attribute?.name === name)
  if (index >= 0) {
    list[index] = { ...list[index], binding }
  } else {
    list.push({ name, binding })
  }
  attributes.attribute = list
}

export function replaceSql(
  data: GeoServerFeatureType,
  featureTypeName: string,
  sql: string,
  options: FeatureTypeUpdateOptions = {},
): GeoServerFeatureType {
  if (!sql.trim()) throw new Error('SQL 不能为空。')
  const changed = structuredClone(data)
  const table = findVirtualTable(changed, featureTypeName)
  const parameters = options.parameters ? structuredClone(options.parameters) : virtualTableParameters(table)
  validateParameters(sql, parameters)
  table.sql = sql
  if (options.parameters) writeVirtualTableParameters(table, parameters)
  if (options.keyColumn !== undefined) {
    const keyColumn = options.keyColumn.trim()
    if (!keyColumn) throw new Error('keyColumn 不能为空。')
    table.keyColumn = keyColumn
  }
  if (options.geometry) {
    const existingGeometry = table.geometry
    const baseGeometry = Array.isArray(existingGeometry)
      ? existingGeometry[0]
      : existingGeometry && typeof existingGeometry === 'object' ? existingGeometry : {}
    const geometry = { ...structuredClone(baseGeometry), ...structuredClone(options.geometry) }
    const srid = Number(geometry.srid)
    if (!Number.isInteger(srid) || srid <= 0) throw new Error('SRID 必须是正整数。')
    geometry.name = geometry.name?.trim()
    geometry.srid = srid
    table.geometry = Array.isArray(existingGeometry)
      ? [geometry, ...structuredClone(existingGeometry.slice(1))]
      : geometry
    updateGeometryAttribute(changed, geometry)
  }
  if (options.advertised !== undefined) changed.featureType.advertised = options.advertised
  return changed
}
