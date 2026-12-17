import { describe, expect, it } from 'vitest'
import { isFeatureCollectionResponse } from './wfs'

describe('WFS GeoJSON validation', () => {
  it('accepts a FeatureCollection with a features array', () => {
    expect(isFeatureCollectionResponse('{"type":"FeatureCollection","features":[]}')).toBe(true)
  })

  it.each([
    '{"type":"ExceptionReport","features":[]}',
    '{"message":"WFS failed"}',
    '{"type":"FeatureCollection","features":{}}',
    '<html>error</html>',
  ])('rejects non-FeatureCollection response %s', (body) => {
    expect(isFeatureCollectionResponse(body)).toBe(false)
  })
})
