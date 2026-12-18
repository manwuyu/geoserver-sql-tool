import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }))

import { requestGeoServer } from './http'
import { buildCurlCommand, clearNetworkLog, readNetworkLog } from './network-log'

beforeEach(() => { clearNetworkLog(); vi.clearAllMocks() })
afterEach(clearNetworkLog)

describe('requestGeoServer network inspection', () => {
  it('records request and response while keeping the password out of the log and Bash command', async () => {
    invokeMock.mockResolvedValue({ status: 200, body: '{"ok":true}' })
    const input = { method: 'GET' as const, url: 'https://geo.test/geoserver/rest/layers.json', username: 'vortex', password: 'secret-password' }
    await requestGeoServer(input)
    const entry = readNetworkLog()[0]
    expect(entry).toMatchObject({ method: 'GET', url: input.url, status: 200, responseBody: '{"ok":true}' })
    expect(entry).not.toHaveProperty('password')
    expect(buildCurlCommand(entry)).not.toContain('secret-password')
  })

  it('records connection failures for inspection', async () => {
    invokeMock.mockRejectedValue(new Error('connection timed out'))
    await expect(requestGeoServer({ method: 'POST', url: 'https://geo.test/rest/workspaces/a/datastores/b/featuretypes.json', username: 'vortex', password: 'secret' }))
      .rejects.toThrow('connection timed out')
    expect(readNetworkLog()[0]).toMatchObject({ status: undefined, error: 'connection timed out', method: 'POST' })
  })
})
