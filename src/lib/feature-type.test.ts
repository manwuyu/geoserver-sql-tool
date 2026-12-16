import { describe, expect, it } from 'vitest'
import { findVirtualTable, replaceSql } from './feature-type'
import { defaultProfile } from './config'
import type { GeoServerFeatureType } from './model'

type Entry = NonNullable<NonNullable<GeoServerFeatureType['featureType']['metadata']>['entry']>[number]

function sample(entries?: Entry[]): GeoServerFeatureType {
  return {
    featureType: {
      name: defaultProfile.featureType,
      srs: 'EPSG:4490',
      enabled: true,
      metadata: {
        entry: entries ?? [{
          '@key': 'JDBC_VIRTUAL_TABLE',
          virtualTable: {
            name: defaultProfile.featureType,
            sql: 'select id, geom from gate_station',
            geometry: 'geom',
            parameter: [{ name: 'tenantId', defaultValue: '', regexp: '^[0-9a-f]+$' }],
          },
        }],
      },
    },
    layer: { name: 'untouched-layer-reference' },
  }
}

describe('GeoServer SQL View configuration', () => {
  it('changes only the SQL field on the matching JDBC Virtual Table without mutating the backup', () => {
    const original = sample()
    const changed = replaceSql(original, defaultProfile.featureType, 'select id, geom from gate_station where tenant_id = %tenantId%')

    expect(findVirtualTable(changed, defaultProfile.featureType).sql).toContain('%tenantId%')
    expect(findVirtualTable(original, defaultProfile.featureType).sql).toBe('select id, geom from gate_station')
    expect(changed.featureType.srs).toBe(original.featureType.srs)
    expect(changed.featureType.metadata?.entry?.[0].virtualTable?.geometry).toBe('geom')
    expect(changed.layer).toEqual(original.layer)
  })

  it('rejects missing and duplicate target Virtual Tables', () => {
    expect(() => findVirtualTable(sample([]), defaultProfile.featureType)).toThrow(/没有找到/)
    expect(() => findVirtualTable(sample([
      { '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'a' } },
      { '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'b' } },
    ]), defaultProfile.featureType)).toThrow(/多个/)
  })

  it('rejects SQL placeholders without matching Virtual Table parameters', () => {
    expect(() => replaceSql(sample(), defaultProfile.featureType, 'select %missing%'))
      .toThrow(/missing/)
  })

  it('accepts a single parameter object and preserves native geometry metadata during SQL-only changes', () => {
    const original = sample()
    const table = findVirtualTable(original, defaultProfile.featureType)
    Object.assign(table, {
      geometry: { name: 'geom', type: 'Point', srid: 4490 },
      parameter: { name: 'tenantId', defaultValue: 'test' },
    })
    const changed = replaceSql(original, defaultProfile.featureType, 'select id from stations where tenant = %tenantId%')
    const changedTable = findVirtualTable(changed, defaultProfile.featureType)
    expect(changedTable.geometry).toEqual(table.geometry)
    expect(changedTable.parameter).toEqual(table.parameter)
    expect(table.sql).toBe('select id, geom from gate_station')
  })

  it('supports a single metadata entry object returned by older GeoServer versions', () => {
    const data = sample([{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'select 1' } }])
    const changed = replaceSql(data, defaultProfile.featureType, 'select 2')
    expect(findVirtualTable(changed, defaultProfile.featureType).sql).toBe('select 2')
  })
})
