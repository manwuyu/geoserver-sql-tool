import { invoke } from '@tauri-apps/api/core'
import type { GeoServerRequest, GeoServerResponse } from './model'

export async function requestGeoServer(input: GeoServerRequest): Promise<GeoServerResponse> {
  return invoke<GeoServerResponse>('geoserver_request', { ...input })
}
