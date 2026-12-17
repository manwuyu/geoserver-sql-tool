import { describe, expect, it, vi } from 'vitest'
import { defaultProfile } from './config'
import type { GeoServerFeatureType, GeoServerRequest, GeoServerResponse, WorkflowPorts } from './model'
import { readFeatureType, updateFeatureType } from './workflow'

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
    expect(writeBackup).toHaveBeenCalledWith(expect.stringMatching(/\.after\.json$/), putBody)
    expect(result.verified).toBe(true)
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
})
