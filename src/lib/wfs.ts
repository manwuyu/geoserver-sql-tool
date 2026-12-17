/** WFS 验证要求返回 GeoJSON FeatureCollection，而不只是任意 JSON 对象。 */
export function isFeatureCollectionResponse(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body)
    return Boolean(
      parsed &&
      typeof parsed === 'object' &&
      'type' in parsed && parsed.type === 'FeatureCollection' &&
      'features' in parsed && Array.isArray(parsed.features),
    )
  } catch {
    return false
  }
}
