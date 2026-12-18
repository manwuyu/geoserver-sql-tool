import { invoke } from '@tauri-apps/api/core'
import type { GeoServerRequest, GeoServerResponse } from './model'
import { appendNetworkEntry } from './network-log'

export async function requestGeoServer(input: GeoServerRequest): Promise<GeoServerResponse> {
  const startedAt = Date.now()
  try {
    const response = await invoke<GeoServerResponse>('geoserver_request', { ...input })
    appendNetworkEntry(input, response, startedAt, Date.now() - startedAt)
    return response
  } catch (error) {
    appendNetworkEntry(input, error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'GeoServer request failed'), startedAt, Date.now() - startedAt)
    throw error
  }
}
