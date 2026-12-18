export interface EnvironmentProfile {
  id: string
  name: string
  baseUrl: string
  username: string
  workspace: string
  store: string
  featureType: string
  featureTypes?: string[]
}

export interface GeoServerResponse {
  status: number
  body: string
}

export interface JdbcGeometry {
  name?: string
  type?: string
  srid?: number | string
  [key: string]: unknown
}

export interface JdbcParameter {
  name?: string
  defaultValue?: string
  regexp?: string
  regexpValidator?: string
  [key: string]: unknown
}

export interface JdbcVirtualTable {
  name: string
  sql: string
  keyColumn?: string
  geometry?: string | JdbcGeometry | JdbcGeometry[]
  parameter?: JdbcParameter | JdbcParameter[]
  parameters?: {
    parameter?: JdbcParameter | JdbcParameter[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface GeoServerFeatureType {
  featureType: {
    name: string
    nativeName?: string
    srs?: string
    metadata?: {
      entry?: Array<{ '@key'?: string; virtualTable?: JdbcVirtualTable; [key: string]: unknown }>
      [key: string]: unknown
    }
    attributes?: {
      attribute?: Array<{ name?: string; binding?: string; [key: string]: unknown }> | { name?: string; binding?: string; [key: string]: unknown }
      [key: string]: unknown
    }
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface WorkflowSnapshot {
  profile: EnvironmentProfile
  featureTypeUrl: string
  backupPaths: {
    beforePath: string
    afterPath: string
    verifyPath: string
  }
  beforePath: string
  original: GeoServerFeatureType
  sql: string
  virtualTable: JdbcVirtualTable
  isNewFeatureType?: boolean
  sourceFeatureType?: string
  draftPath?: string
}

export interface GeoServerRequest {
  method: 'GET' | 'PUT' | 'POST'
  url: string
  username: string
  password: string
  body?: string
}

export interface WorkflowPorts {
  request(input: GeoServerRequest): Promise<GeoServerResponse>
  writeBackup(fileName: string, value: unknown): Promise<string>
}
