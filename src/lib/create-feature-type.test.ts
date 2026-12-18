import { describe, expect, it, vi } from 'vitest'
import { defaultProfile } from './config'
import { listSqlViewSources, prepareSqlViewDraft } from './create-feature-type'
import type { GeoServerFeatureType, GeoServerResponse, WorkflowPorts } from './model'

function sample(name = 'source_view'): GeoServerFeatureType {
  return { featureType: {
    name, nativeName: name, title: name, srs: 'EPSG:4326',
    attributes: { attribute: [
      { name: 'id', binding: 'java.lang.Long', minOccurs: 0, maxOccurs: 1, nillable: true },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.Point' },
    ] },
    metadata: { entry: [{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: {
      name, sql: 'select id, location as geo_location from stations where tenant_id = \'%tenantId%\'', keyColumn: 'id',
      geometry: { name: 'geo_location', type: 'Point', srid: 4326 },
      parameters: { parameter: [{ name: 'tenantId', defaultValue: 'tenant-1', regexpValidator: '^[\\w-]+$' }] },
      custom: { keep: true },
    } }] }, otherMetadata: { preserve: ['x'] },
  } }
}

function makePorts(responses: GeoServerResponse[], writes: unknown[] = []): WorkflowPorts {
  return {
    request: vi.fn(async () => responses.shift() ?? { status: 500, body: '' }),
    writeBackup: vi.fn(async (fileName, value) => { writes.push({ fileName, value }); return `backup/${fileName}` }),
  }
}

describe('SQL View clone draft workflow', () => {
  it('lists only SQL Views within the active datastore', async () => {
    const port = makePorts([
      { status: 200, body: JSON.stringify({ featureTypes: { featureType: [{ name: 'source_view' }, { name: 'plain_table' }] } }) },
      { status: 200, body: JSON.stringify(sample()) },
      { status: 200, body: JSON.stringify({ featureType: { name: 'plain_table', attributes: {} } }) },
    ])
    const result = await listSqlViewSources(defaultProfile, 'pw', port)
    expect(result.map((item) => item.name)).toEqual(['source_view'])
    expect(port.request).toHaveBeenNthCalledWith(1, expect.objectContaining({
      url: 'http://192.168.1.244:8090/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json',
    }))
  })

  it('backs up source JSON and loads a complete locally renamed draft without POST', async () => {
    const original = sample()
    const port = makePorts([
      { status: 200, body: JSON.stringify({ featureTypes: { featureType: [{ name: 'source_view' }] } }) },
      { status: 200, body: JSON.stringify(original) },
    ], [])
    const result = await prepareSqlViewDraft(defaultProfile, 'source_view', 'new_view', 'pw', port)
    expect(result.isNewFeatureType).toBe(true)
    expect(result.profile.featureType).toBe('new_view')
    expect(result.original.featureType.name).toBe('new_view')
    expect(result.original.featureType.nativeName).toBe('new_view')
    expect(result.original.featureType.title).toBe('new_view')
    expect(result.virtualTable.name).toBe('new_view')
    expect(result.virtualTable.sql).toBe(original.featureType.metadata?.entry?.[0].virtualTable?.sql)
    expect(result.original.featureType.otherMetadata).toEqual({ preserve: ['x'] })
    expect(original.featureType.name).toBe('source_view')
    expect(vi.mocked(port.request).mock.calls.map(([input]) => input.method)).toEqual(['GET', 'GET'])
    expect(vi.mocked(port.request).mock.calls.some(([input]) => input.method === 'POST')).toBe(false)
    expect(port.writeBackup).toHaveBeenCalledTimes(2)
  })

  it('rejects an existing target or backup failure before loading the draft', async () => {
    const conflict = makePorts([{ status: 200, body: JSON.stringify({ featureTypes: { featureType: [{ name: 'new_view' }] } }) }])
    await expect(prepareSqlViewDraft(defaultProfile, 'source_view', 'new_view', 'pw', conflict)).rejects.toThrow(/已存在/)
    expect(conflict.request).toHaveBeenCalledTimes(1)

    const failure = makePorts([
      { status: 200, body: JSON.stringify({ featureTypes: { featureType: [] } }) },
      { status: 200, body: JSON.stringify(sample()) },
    ])
    vi.mocked(failure.writeBackup).mockRejectedValueOnce(new Error('disk full'))
    await expect(prepareSqlViewDraft(defaultProfile, 'source_view', 'new_view', 'pw', failure)).rejects.toThrow(/备份失败/)
  })
})
