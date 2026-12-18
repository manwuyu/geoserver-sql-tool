import type { EnvironmentProfile } from './model'

export const defaultProfile: EnvironmentProfile = {
  id: 'test',
  name: '测试环境',
  baseUrl: 'http://192.168.1.244:8090/geoserver',
  username: 'vortex',
  workspace: 'zhsw',
  store: 'zhsw_gis',
  featureType: 'zhsw_gate_station_mirror',
}

const segmentPattern = /^[^/?#]+$/

export function validateProfile(profile: EnvironmentProfile): void {
  if (!profile.name.trim()) throw new Error('环境名称不能为空。')

  let base: URL
  try {
    base = new URL(profile.baseUrl.trim())
  } catch {
    throw new Error('GeoServer 地址必须是有效的 HTTP 或 HTTPS URL。')
  }

  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new Error('GeoServer 地址只支持 HTTP 或 HTTPS。')
  }
  if (base.username || base.password) throw new Error('请把账号密码填写在凭据栏，不要嵌入 GeoServer 地址。')
  if (base.search || base.hash) throw new Error('GeoServer 地址不能包含查询参数或片段。')
  if (!profile.username.trim()) throw new Error('GeoServer 用户名不能为空。')

  const pathValues = [profile.workspace, profile.store, profile.featureType]
  if (pathValues.some((value) => !value.trim() || !segmentPattern.test(value.trim()))) {
    throw new Error('工作区、数据存储和 Feature Type 必须填写有效名称。')
  }
}

function cleanBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function buildFeatureTypeUrl(profile: EnvironmentProfile): string {
  validateProfile(profile)
  const workspace = encodeURIComponent(profile.workspace.trim())
  const store = encodeURIComponent(profile.store.trim())
  const featureType = encodeURIComponent(profile.featureType.trim())
  return `${cleanBaseUrl(profile.baseUrl)}/rest/workspaces/${workspace}/datastores/${store}/featuretypes/${featureType}.json`
}

export function buildFeatureTypesCollectionUrl(profile: EnvironmentProfile): string {
  validateProfile(profile)
  const workspace = encodeURIComponent(profile.workspace.trim())
  const store = encodeURIComponent(profile.store.trim())
  return `${cleanBaseUrl(profile.baseUrl)}/rest/workspaces/${workspace}/datastores/${store}/featuretypes.json`
}

export function buildDescribeFeatureTypeUrl(profile: EnvironmentProfile): string {
  validateProfile(profile)
  const url = new URL(`${encodeURIComponent(profile.workspace.trim())}/wfs`, `${cleanBaseUrl(profile.baseUrl)}/`)
  url.search = new URLSearchParams({
    service: 'WFS', version: '1.0.0', request: 'DescribeFeatureType',
    typeName: `${profile.workspace}:${profile.featureType}`,
  }).toString()
  return url.toString()
}

export function buildDefaultFeatureCheckUrl(profile: EnvironmentProfile, parameters: { name?: string; defaultValue?: string }[]): string | null {
  validateProfile(profile)
  if (parameters.some((parameter) => parameter.defaultValue == null || parameter.defaultValue === '')) return null
  const viewparams = parameters.map(({ name, defaultValue }) => `${name}:${defaultValue}`).join(';')
  const url = new URL(`${encodeURIComponent(profile.workspace.trim())}/wms`, `${cleanBaseUrl(profile.baseUrl)}/`)
  url.search = new URLSearchParams({
    service: 'WFS', version: '1.0.0', request: 'GetFeature', outputFormat: 'application/json',
    typeName: `${profile.workspace}:${profile.featureType}`, maxFeatures: '1', startIndex: '0',
    ...(viewparams ? { viewparams } : {}),
  }).toString()
  return url.toString()
}

export function buildLayersUrl(profile: EnvironmentProfile): string {
  validateProfile(profile)
  return `${cleanBaseUrl(profile.baseUrl)}/rest/layers.json`
}

export function buildWfsUrl(profile: EnvironmentProfile, tenantId: string, maxFeatures = 1): string {
  validateProfile(profile)
  if (!tenantId.trim()) throw new Error('请输入 tenantId 后再运行 WFS 验证。')
  if (!Number.isInteger(maxFeatures) || maxFeatures < 1 || maxFeatures > 100) {
    throw new Error('最大要素数必须是 1 到 100 之间的整数。')
  }

  const base = `${cleanBaseUrl(profile.baseUrl)}/`
  const url = new URL(`${encodeURIComponent(profile.workspace.trim())}/wms`, base)
  url.search = new URLSearchParams({
    service: 'WFS',
    version: '1.0.0',
    request: 'GetFeature',
    outputFormat: 'application/json',
    typeName: `${profile.workspace}:${profile.featureType}`,
    viewparams: `tenantId:${tenantId.trim()}`,
    maxFeatures: String(maxFeatures),
    startIndex: '0',
  }).toString()
  return url.toString()
}
