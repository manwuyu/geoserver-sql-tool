import { afterEach, describe, expect, it } from 'vitest'
import { appendNetworkEntry, buildCurlCommand, clearNetworkLog, readNetworkLog } from './network-log'

afterEach(clearNetworkLog)

describe('in-memory GeoServer Network log', () => {
  it('copies a request as Bash curl without embedding credentials', () => {
    appendNetworkEntry({
      method: 'PUT', url: 'http://geo.test/rest/featuretypes/view.json', username: "vortex'user", password: 'secret-value', body: '{"sql":"select 1"}',
    }, { status: 200, body: '{}' }, 100, 12)
    const entry = readNetworkLog()[0]
    const command = buildCurlCommand(entry)
    expect(command).toContain("GS_USER='vortex'\"'\"'user'")
    expect(command).toContain('read -rsp')
    expect(command).toContain('--data-binary @-')
    expect(command.split('\n').some((line) => line.endsWith('\\ '))).toBe(false)
    expect(command).toContain('{"sql":"select 1"}')
    expect(command).not.toContain('secret-value')
    expect(entry).not.toHaveProperty('password')
  })

  it('shows request errors and truncates oversized response previews', () => {
    appendNetworkEntry({ method: 'GET', url: 'https://geo.test/rest', username: 'vortex', password: 'pw' }, { status: 500, body: 'x'.repeat(70 * 1024) }, 100, 20)
    const entry = readNetworkLog()[0]
    expect(entry.status).toBe(500)
    expect(entry.responseBody).toHaveLength(64 * 1024)
    expect(entry.responseTruncated).toBe(true)
  })

  it('caps request history and omits oversized bodies from copyable records', () => {
    appendNetworkEntry({ method: 'POST', url: 'https://geo.test/rest', username: 'vortex', password: 'pw', body: 'x'.repeat(513 * 1024) }, new Error('timeout'), 100, 20)
    const entry = readNetworkLog()[0]
    expect(entry.copyBodyUnavailable).toBe(true)
    expect(() => buildCurlCommand(entry)).toThrow(/2 MiB/)
    for (let index = 0; index < 105; index++) {
      appendNetworkEntry({ method: 'GET', url: `https://geo.test/rest/${index}`, username: 'vortex', password: 'pw' }, { status: 200, body: '' }, index, 1)
    }
    expect(readNetworkLog()).toHaveLength(100)
  })
})
