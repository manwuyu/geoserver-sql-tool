import { describe, expect, it } from 'vitest'
import { findVirtualTable, replaceSql, virtualTableParameters } from './feature-type'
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

  it('reads the GeoServer parameters.parameter wrapper, validates SQL placeholders, and preserves definitions', () => {
    const original = sample()
    const table = findVirtualTable(original, defaultProfile.featureType)
    delete table.parameter
    table.parameters = {
      parameter: [{
        name: 'tenantId', defaultValue: '589fc491f6ec44d09d9c43851c416c8f',
        regexpValidator: '^[\\w\\d\\s]+$', custom: { retained: true },
      }],
    }

    expect(virtualTableParameters(table)).toEqual(table.parameters.parameter)
    const changed = replaceSql(original, defaultProfile.featureType, "select id from stations where tenant_id = '%tenantId%'")
    const changedTable = findVirtualTable(changed, defaultProfile.featureType)
    expect(changedTable.parameters).toEqual(table.parameters)
    expect(() => replaceSql(original, defaultProfile.featureType, 'select %missing%')).toThrow(/missing/)
  })

  it('updates parameter defaults and regexp validators in-place while preserving the complete parameter JSON', () => {
    const original = sample()
    const table = findVirtualTable(original, defaultProfile.featureType)
    table.parameters = {
      vendorExtension: { keep: true },
      parameter: [{
        name: 'tenantId', defaultValue: 'old', regexpValidator: '^old$', vendorField: 42,
      }],
    }
    const parameters = [
      { name: 'tenantId', defaultValue: '589fc491f6ec44d09d9c43851c416c8f', regexpValidator: '^[\\w\\d\\s]+$', vendorField: 42 },
      { name: 'regionId', defaultValue: 'north', regexpValidator: '^[a-z]+$' },
    ]

    const changed = replaceSql(original, defaultProfile.featureType, "select id from stations where tenant_id = '%tenantId%'", { parameters })
    const changedTable = findVirtualTable(changed, defaultProfile.featureType)

    expect(changedTable.parameters).toEqual({ vendorExtension: { keep: true }, parameter: parameters })
    expect(changedTable.parameter).toEqual(parameters)
    expect(findVirtualTable(original, defaultProfile.featureType).parameters?.parameter).toEqual([
      { name: 'tenantId', defaultValue: 'old', regexpValidator: '^old$', vendorField: 42 },
    ])
  })

  it('supports updating the legacy parameter property without replacing unrelated Virtual Table fields', () => {
    const original = sample()
    const updatedParameters = [{ name: 'tenantId', defaultValue: 'new', regexpValidator: '^new$' }]
    const changed = replaceSql(original, defaultProfile.featureType, 'select %tenantId%', { parameters: updatedParameters })
    const table = findVirtualTable(changed, defaultProfile.featureType)

    expect(table.parameter).toEqual(updatedParameters)
    expect(table.parameters).toBeUndefined()
    expect(table.geometry).toBe('geom')
  })

  it('rejects blank, duplicate, or invalid parameter names before PUT', () => {
    const original = sample()
    expect(() => replaceSql(original, defaultProfile.featureType, 'select 1', {
      parameters: [{ name: '', defaultValue: '', regexpValidator: '' }],
    })).toThrow(/参数名称不能为空/)
    expect(() => replaceSql(original, defaultProfile.featureType, 'select 1', {
      parameters: [{ name: 'tenantId' }, { name: 'tenantId' }],
    })).toThrow(/重复/)
    expect(() => replaceSql(original, defaultProfile.featureType, 'select 1', {
      parameters: [{ name: 'tenant-id' }],
    })).toThrow(/参数名称格式/)
  })

  it('updates advertised and geo_location geometry metadata together with SQL', () => {
    const original = sample()
    const changed = replaceSql(original, defaultProfile.featureType, 'select id, geom from gate_station', {
      advertised: false,
      geometry: { name: 'geo_location', type: 'Point', srid: 4490 },
    })
    const table = findVirtualTable(changed, defaultProfile.featureType)

    expect(changed.featureType.advertised).toBe(false)
    expect(table.geometry).toEqual({ name: 'geo_location', type: 'Point', srid: 4490 })
    expect(original.featureType.advertised).toBeUndefined()
    expect(findVirtualTable(original, defaultProfile.featureType).geometry).toBe('geom')
    expect(changed.layer).toEqual(original.layer)
  })

  it('updates keyColumn and geometry attribute binding while preserving the full fetched JSON', () => {
    const original = sample()
    const featureType = original.featureType as GeoServerFeatureType['featureType'] & { attributes: { attribute: Array<Record<string, unknown>> } }
    featureType.attributes = { attribute: [
      { name: 'id', binding: 'java.lang.Long', minOccurs: 0, maxOccurs: 1 },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.Geometry', minOccurs: 0, maxOccurs: 1 },
      { name: 'create_time', binding: 'java.util.Date', minOccurs: 0, maxOccurs: 1 },
    ] }
    const table = findVirtualTable(original, defaultProfile.featureType)
    table.keyColumn = 'old_id'
    const changed = replaceSql(original, defaultProfile.featureType, 'select id, geo_location from stations', {
      keyColumn: 'id',
      geometry: { name: 'geo_location', type: 'Point', srid: 4326 },
    })

    const changedTable = findVirtualTable(changed, defaultProfile.featureType)
    expect(changedTable.keyColumn).toBe('id')
    expect(changedTable.geometry).toEqual({ name: 'geo_location', type: 'Point', srid: 4326 })
    expect(changed.featureType.attributes?.attribute).toEqual([
      { name: 'id', binding: 'java.lang.Long', minOccurs: 0, maxOccurs: 1 },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.Point', minOccurs: 0, maxOccurs: 1 },
      { name: 'create_time', binding: 'java.util.Date', minOccurs: 0, maxOccurs: 1 },
    ])
    expect(findVirtualTable(original, defaultProfile.featureType).keyColumn).toBe('old_id')
  })

  it('adds the selected geometry attribute when it is missing and accepts a single attribute object', () => {
    const original = sample()
    original.featureType.attributes = { attribute: { name: 'id', binding: 'java.lang.Long' } }
    const changed = replaceSql(original, defaultProfile.featureType, 'select id, geo_location from stations', {
      keyColumn: 'id',
      geometry: { name: 'geo_location', type: 'MultiPolygon', srid: 4490 },
    })

    expect(changed.featureType.attributes?.attribute).toEqual([
      { name: 'id', binding: 'java.lang.Long' },
      { name: 'geo_location', binding: 'org.locationtech.jts.geom.MultiPolygon' },
    ])
  })

  it('preserves additional geometry properties and secondary geometry definitions from the fetched JSON', () => {
    const original = sample()
    const table = findVirtualTable(original, defaultProfile.featureType)
    table.geometry = [
      { name: 'location', type: 'Point', srid: 4490, customMetadata: { source: 'database' } },
      { name: 'boundary', type: 'MultiPolygon', srid: 4490 },
    ]
    const changed = replaceSql(original, defaultProfile.featureType, 'select * from stations', {
      geometry: { name: 'geo_location', type: 'Point', srid: 4326 },
    })

    expect(findVirtualTable(changed, defaultProfile.featureType).geometry).toEqual([
      { name: 'geo_location', type: 'Point', srid: 4326, customMetadata: { source: 'database' } },
      { name: 'boundary', type: 'MultiPolygon', srid: 4490 },
    ])
  })

  it('rejects missing key column, geometry name, and non-positive SRID', () => {
    expect(() => replaceSql(sample(), defaultProfile.featureType, 'select 1', { keyColumn: ' ' })).toThrow(/keyColumn/)
    expect(() => replaceSql(sample(), defaultProfile.featureType, 'select 1', { geometry: { name: ' ', type: 'Point', srid: 4326 } })).toThrow(/几何字段名/)
    expect(() => replaceSql(sample(), defaultProfile.featureType, 'select 1', { geometry: { name: 'geo_location', type: 'Point', srid: 0 } })).toThrow(/SRID/)
  })

  it('supports a single metadata entry object returned by older GeoServer versions', () => {
    const data = sample([{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'select 1' } }])
    const changed = replaceSql(data, defaultProfile.featureType, 'select 2')
    expect(findVirtualTable(changed, defaultProfile.featureType).sql).toBe('select 2')
  })
})
