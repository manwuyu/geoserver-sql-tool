import { describe, expect, it } from 'vitest'
import { buildFeatureTypeUrl, buildLayersUrl, buildWfsUrl, defaultProfile, validateProfile } from './config'

describe('GeoServer environment configuration', () => {
  it('builds the Feature Type REST URL from the default test profile', () => {
    expect(buildFeatureTypeUrl(defaultProfile)).toBe(
      'http://192.168.1.244:8090/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes/zhsw_gate_station_mirror.json',
    )
  })

  it('builds the global layers REST URL from the environment base URL', () => {
    expect(buildLayersUrl(defaultProfile)).toBe('http://192.168.1.244:8090/geoserver/rest/layers.json')
  })

  it('rejects non-HTTP schemes, embedded URL credentials, and missing path fields', () => {
    expect(() => validateProfile({ ...defaultProfile, baseUrl: 'file:///tmp/server' })).toThrow(/HTTP/)
    expect(() => validateProfile({ ...defaultProfile, baseUrl: 'https://user:pass@example.test/geoserver' })).toThrow(/凭据/)
    expect(() => validateProfile({ ...defaultProfile, featureType: '' })).toThrow(/Feature Type/)
  })

  it('builds a WFS GetFeature URL with encoded query values', () => {
    expect(buildWfsUrl(defaultProfile, 'tenant 1', 1)).toContain(
      'http://192.168.1.244:8090/geoserver/zhsw/wms?service=WFS',
    )
    expect(buildWfsUrl(defaultProfile, 'tenant 1', 1)).toContain('viewparams=tenantId%3Atenant+1')
  })
})
