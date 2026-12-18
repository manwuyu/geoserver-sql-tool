import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NetworkPanel from './NetworkPanel'
import { appendNetworkEntry, clearNetworkLog } from '../lib/network-log'

afterEach(() => { cleanup(); clearNetworkLog() })

describe('NetworkPanel', () => {
  it('shows request details and copies a credential-safe Bash command', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    appendNetworkEntry({ method: 'GET', url: 'https://geo.test/geoserver/rest/layers.json', username: 'vortex', password: 'keep-secret' }, { status: 200, body: '{"layers":[]}' }, Date.now(), 9)
    render(<NetworkPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Network 1' }))
    expect((await screen.findAllByText('https://geo.test/geoserver/rest/layers.json')).length).toBeGreaterThan(1)
    expect(screen.getByText('Basic Auth（密码已隐藏；Bash 命令会在终端提示输入）')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '复制 Bash/curl' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
    expect(writeText.mock.calls[0][0]).not.toContain('keep-secret')
    expect(writeText.mock.calls[0][0]).toContain('curl -sS')
  })
})
