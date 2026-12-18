import { describe, expect, it, vi } from 'vitest'
import { defaultProfile } from './config'
import type { GeoServerFeatureType, GeoServerRequest, GeoServerResponse, WorkflowPorts } from './model'
import { listFeatureTypes, readFeatureType, reloadGeoServer, updateFeatureType } from './workflow'

function featureType(sql = 'select id, geom from stations'): GeoServerFeatureType {
  return {
    featureType: {
      name: defaultProfile.featureType,
      nativeName: 'stations',
      srs: 'EPSG:4490',
      metadata: { entry: [{
        '@key': 'JDBC_VIRTUAL_TABLE',
        virtualTable: { name: defaultProfile.featureType, sql, geometry: 'geom', parameter: [{ name: 'tenantId' }] },
      }] },
    },
    layer: { enabled: true },
  }
}

function makePorts(responses: Array<{ status: number; body: string } | Error>) {
  const request = vi.fn(async (_input: GeoServerRequest): Promise<GeoServerResponse> => {
    void _input
    const next = responses.shift()
    if (next instanceof Error) throw next
    if (!next) throw new Error('No mock response')
    return next
  })
  const writeBackup = vi.fn(async (fileName: string) => `C:/app/backups/${fileName}`)
  return { ports: { request, writeBackup } satisfies WorkflowPorts, request, writeBackup }
}

describe('safe GeoServer configuration workflow', () => {
  it('loads global layers and returns names in the selected workspace', async () => {
    const { ports, request } = makePorts([{
      status: 200,
      body: JSON.stringify({ layers: { layer: [
        { name: 'zhsw:gate_station' },
        { name: 'other:roads' },
        { name: 'zhsw:water' },
        { name: 'zhsw:gate_station' },
      ] } }),
    }])
    const names = await listFeatureTypes(defaultProfile, 'session-password', ports)

    expect(request).toHaveBeenCalledWith({
      method: 'GET',
      url: 'http://192.168.1.244:8090/geoserver/rest/layers.json',
      username: 'vortex',
      password: 'session-password',
    })
    expect(names).toEqual(['gate_station', 'water'])
  })

  it('reports malformed or failed global layer responses', async () => {
    const failed = makePorts([{ status: 503, body: 'unavailable' }])
    await expect(listFeatureTypes(defaultProfile, 'session-password', failed.ports)).rejects.toThrow(/HTTP 503/)
    const malformed = makePorts([{ status: 200, body: JSON.stringify({ layers: {} }) }])
    await expect(listFeatureTypes(defaultProfile, 'session-password', malformed.ports)).rejects.toThrow(/layers.layer/)
  })
  it('GETs and backs up the full JSON before exposing the SQL View', async () => {
    const original = featureType()
    const { ports, request, writeBackup } = makePorts([{ status: 200, body: JSON.stringify(original) }])
    const result = await readFeatureType(defaultProfile, 'session-password', ports, new Date('2026-12-15T00:00:00.000Z'))

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', username: 'vortex', password: 'session-password' }))
    expect(writeBackup).toHaveBeenCalledWith(expect.stringMatching(/\.before\.json$/), original)
    expect(result.sql).toBe('select id, geom from stations')
    expect(result.beforePath).toContain('.before.json')
  })

  it('does not return an editable snapshot when the backup write fails', async () => {
    const { ports, request, writeBackup } = makePorts([{ status: 200, body: JSON.stringify(featureType()) }])
    writeBackup.mockRejectedValueOnce(new Error('disk full'))

    await expect(readFeatureType(defaultProfile, 'session-password', ports)).rejects.toThrow(/备份失败/)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('PUTs the complete changed object, then GETs and verifies the SQL', async () => {
    const original = featureType()
    const changedSql = 'select id, geom from stations where tenant_id = %tenantId%'
    const { ports, request, writeBackup } = makePorts([
      { status: 200, body: JSON.stringify(original) },
      { status: 200, body: '' },
      { status: 200, body: JSON.stringify(featureType(changedSql)) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)
    const result = await updateFeatureType(snapshot, changedSql, 'session-password', ports)

    expect(request.mock.calls.map(([input]) => input.method)).toEqual(['GET', 'PUT', 'GET'])
    const putBody = JSON.parse(request.mock.calls[1][0].body ?? '{}') as GeoServerFeatureType
    expect(putBody.featureType.srs).toBe(original.featureType.srs)
    expect(putBody.layer).toEqual(original.layer)
    expect(putBody.featureType.metadata?.entry?.[0].virtualTable?.sql).toBe(changedSql)
    expect(result.putStatus).toBe(200)
    expect(result.verifyStatus).toBe(200)
    expect(writeBackup).toHaveBeenCalledWith(expect.stringMatching(/\.after\.json$/), putBody)
    expect(result.verified).toBe(true)
  })

  it('POSTs a renamed draft only after the final SQL is edited, then GETs the created resource', async () => {
    const original = featureType('select id, geom from stations where tenant_id = %tenantId%')
    original.featureType.name = 'new_view'
    original.featureType.nativeName = 'new_view'
    original.featureType.title = 'new_view'
    original.featureType.metadata!.entry![0].virtualTable!.name = 'new_view'
    const snapshot = {
      profile: { ...defaultProfile, featureType: 'new_view' },
      featureTypeUrl: 'http://192.168.1.244:8090/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes/new_view.json',
      backupPaths: { beforePath: 'new.before.json', afterPath: 'new.after.json', verifyPath: 'new.verify.json' },
      beforePath: 'source.before.json', original, sql: 'select id, geom from stations',
      virtualTable: original.featureType.metadata!.entry![0].virtualTable!, isNewFeatureType: true,
    }
    const { ports, request } = makePorts([
      { status: 200, body: JSON.stringify({ featureTypes: { featureType: [{ name: 'source_view' }] } }) },
      { status: 201, body: '' },
      { status: 200, body: JSON.stringify(original) },
    ])
    const result = await updateFeatureType(snapshot, 'select id, geom from stations where tenant_id = %tenantId%', 'session-password', ports)
    expect(request.mock.calls.map(([input]) => input.method)).toEqual(['GET', 'POST', 'GET'])
    expect(request.mock.calls[0][0].url).toContain('/datastores/zhsw_gis/featuretypes.json')
    expect(request.mock.calls[1][0].url).toBe(request.mock.calls[0][0].url)
    expect(JSON.parse(request.mock.calls[1][0].body ?? '{}').featureType.name).toBe('new_view')
    expect(result.method).toBe('POST')
  })

  it('PUTs keyColumn, geometry, advertised, and geometry binding from the fetched JSON, then verifies all of them', async () => {
    const original = featureType()
    const virtualTable = original.featureType.metadata?.entry?.[0].virtualTable
    if (!virtualTable) throw new Error('test fixture is missing virtualTable')
    virtualTable.keyColumn = 'old_id'
    virtualTable.geometry = { name: 'location', type: 'Geometry', srid: 4490 }
    original.featureType.advertised = true
    original.featureType.attributes = { attribute: [
      { name: 'id', binding: 'java.lang.Long' },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.Geometry', minOccurs: 0 },
      { name: 'create_time', binding: 'java.util.Date' },
    ] }
    const expected = structuredClone(original)
    const options = { advertised: false, keyColumn: 'id', geometry: { name: 'geo_location', type: 'Point', srid: 4326 } }
    const expectedTable = expected.featureType.metadata?.entry?.[0].virtualTable
    if (!expectedTable) throw new Error('test fixture is missing virtualTable')
    expectedTable.keyColumn = 'id'
    expectedTable.geometry = options.geometry
    expected.featureType.advertised = false
    expected.featureType.attributes!.attribute = [
      { name: 'id', binding: 'java.lang.Long' },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.Point', minOccurs: 0 },
      { name: 'create_time', binding: 'java.util.Date' },
    ]
    const { ports, request } = makePorts([
      { status: 200, body: JSON.stringify(original) },
      { status: 200, body: '' },
      { status: 200, body: JSON.stringify(expected) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)
    await updateFeatureType(snapshot, snapshot.sql, 'session-password', ports, options)

    const putBody = JSON.parse(request.mock.calls[1][0].body ?? '{}') as GeoServerFeatureType
    expect(putBody).toEqual(expected)
    expect(request.mock.calls.map(([input]) => input.method)).toEqual(['GET', 'PUT', 'GET'])
  })

  it('PUTs edited SQL view parameter defaults and regex, then verifies the returned parameter definition', async () => {
    const original = featureType()
    const table = original.featureType.metadata?.entry?.[0].virtualTable
    if (!table) throw new Error('test fixture is missing virtualTable')
    delete table.parameter
    table.parameters = {
      parameter: [{ name: 'tenantId', defaultValue: 'old', regexpValidator: '^old$' }],
    }
    const expected = structuredClone(original)
    const expectedTable = expected.featureType.metadata?.entry?.[0].virtualTable
    if (!expectedTable?.parameters) throw new Error('test fixture is missing parameters')
    expectedTable.parameters.parameter = [{
      name: 'tenantId', defaultValue: '589fc491f6ec44d09d9c43851c416c8f', regexpValidator: '^[\\w\\d\\s]+$',
    }]
    const options = { parameters: expectedTable.parameters.parameter as { name: string; defaultValue: string; regexpValidator: string }[] }
    const { ports, request } = makePorts([
      { status: 200, body: JSON.stringify(original) },
      { status: 200, body: '' },
      { status: 200, body: JSON.stringify(expected) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)
    const result = await updateFeatureType(snapshot, snapshot.sql, 'session-password', ports, options)

    const putBody = JSON.parse(request.mock.calls[1][0].body ?? '{}') as GeoServerFeatureType
    expect(putBody.featureType.metadata?.entry?.[0].virtualTable?.parameters).toEqual(expectedTable.parameters)
    expect(result.verified).toBe(true)
  })

  it('reports success only when GET confirms the geometry binding', async () => {
    const original = featureType()
    const options = { keyColumn: 'id', geometry: { name: 'geo_location', type: 'Point', srid: 4326 } }
    const { ports } = makePorts([
      { status: 200, body: JSON.stringify(original) },
      { status: 200, body: '' },
      { status: 200, body: JSON.stringify(original) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)

    await expect(updateFeatureType(snapshot, snapshot.sql, 'session-password', ports, options)).rejects.toThrow(/SQL 或元数据与提交内容不一致/)
  })

  it('reconciles an uncertain PUT by GET and never repeats the write', async () => {
    const changedSql = 'select id, geom from stations where tenant_id = %tenantId%'
    const uncertainPut = new Error('超时，服务器状态可能未知')
    const { ports, request } = makePorts([
      { status: 200, body: JSON.stringify(featureType()) },
      uncertainPut,
      { status: 200, body: JSON.stringify(featureType(changedSql)) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)
    const result = await updateFeatureType(snapshot, changedSql, 'session-password', ports)

    expect(request.mock.calls.filter(([input]) => input.method === 'PUT')).toHaveLength(1)
    expect(result.reconciledAfterUncertainPut).toBe(true)
  })

  it('refuses non-success GET and never issues PUT', async () => {
    const { ports, request } = makePorts([{ status: 401, body: 'unauthorized' }])
    await expect(readFeatureType(defaultProfile, 'wrong-password', ports)).rejects.toThrow(/HTTP 401/)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each([
    { status: 200, body: '<html>login</html>' },
    { status: 200, body: JSON.stringify({ featureType: { name: 'another_feature' } }) },
  ])('rejects invalid JSON or a mismatched Feature Type before backing up', async (response) => {
    const { ports, request, writeBackup } = makePorts([response])
    await expect(readFeatureType(defaultProfile, 'session-password', ports)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
    expect(writeBackup).not.toHaveBeenCalled()
  })

  it('does not PUT when the after JSON backup cannot be written', async () => {
    const { ports, request, writeBackup } = makePorts([
      { status: 200, body: JSON.stringify(featureType()) },
    ])
    const snapshot = await readFeatureType(defaultProfile, 'session-password', ports)
    writeBackup.mockRejectedValueOnce(new Error('disk full'))

    await expect(updateFeatureType(snapshot, 'select id from stations', 'session-password', ports)).rejects.toThrow(/未发送 PUT/)
    expect(request.mock.calls.map(([input]) => input.method)).toEqual(['GET'])
  })

  it('reloads GeoServer only when the explicit reload action is invoked', async () => {
    const { ports, request } = makePorts([{ status: 200, body: '' }])
    await reloadGeoServer(defaultProfile, 'session-password', ports)

    expect(request).toHaveBeenCalledWith({
      method: 'POST',
      url: 'http://192.168.1.244:8090/geoserver/rest/reload',
      username: 'vortex',
      password: 'session-password',
    })
  })

  it('reports a failed GeoServer reload with its HTTP status', async () => {
    const { ports } = makePorts([{ status: 403, body: 'denied' }])
    await expect(reloadGeoServer(defaultProfile, 'session-password', ports)).rejects.toThrow(/HTTP 403/)
  })
})
