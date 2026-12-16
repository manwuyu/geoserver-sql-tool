import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readFeatureType: vi.fn(),
  updateFeatureType: vi.fn(),
  save: vi.fn(),
  open: vi.fn(),
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  invoke: vi.fn(),
}))

vi.mock('./lib/workflow', () => ({
  readFeatureType: mocks.readFeatureType,
  updateFeatureType: mocks.updateFeatureType,
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: mocks.save, open: mocks.open }))
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: mocks.readTextFile, writeTextFile: mocks.writeTextFile }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))

import App from './App'
import { defaultProfile } from './lib/config'
import type { WorkflowSnapshot } from './lib/model'

const snapshot: WorkflowSnapshot = {
  profile: defaultProfile,
  featureTypeUrl: 'http://192.168.1.244:8090/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes/zhsw_gate_station_mirror.json',
  backupPaths: { beforePath: 'a.before.json', afterPath: 'a.after.json', verifyPath: 'a.verify.json' },
  beforePath: 'C:/backups/a.before.json',
  original: { featureType: { name: defaultProfile.featureType, metadata: { entry: [{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'select id from stations', parameter: [{ name: 'tenantId' }] } }] } } },
  sql: 'select id from stations',
  virtualTable: { name: defaultProfile.featureType, sql: 'select id from stations', parameter: [{ name: 'tenantId' }] },
}

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mocks.invoke.mockResolvedValue(null)
  mocks.readFeatureType.mockResolvedValue(snapshot)
  mocks.updateFeatureType.mockResolvedValue({ verified: true, reconciledAfterUncertainPut: false, afterPath: 'C:/backups/a.after.json', verifyPath: 'C:/backups/a.verify.json', featureTypeUrl: snapshot.featureTypeUrl })
})

describe('GeoServer SQL workbench', () => {
  it('saves an environment credential through the native encrypted store and restores it on restart', async () => {
    const user = userEvent.setup()
    const first = render(<App />)
    expect(screen.getByLabelText('GeoServer 地址')).toHaveValue('http://192.168.1.244:8090/geoserver')
    await user.type(screen.getByLabelText('GeoServer 密码'), 'saved-local-password')
    await user.click(screen.getByRole('button', { name: '保存环境' }))
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('save_environment_password', {
      environmentId: 'test', baseUrl: defaultProfile.baseUrl, username: 'vortex', password: 'saved-local-password',
    }))
    expect(localStorage.getItem('geoserver-sql-tool:profiles:v1')).not.toContain('saved-local-password')
    first.unmount()
    mocks.invoke.mockImplementation(async (command: string) => command === 'load_environment_password' ? 'saved-local-password' : null)
    render(<App />)
    await waitFor(() => expect(screen.getByLabelText('GeoServer 密码')).toHaveValue('saved-local-password'))
  })

  it('starts in the test environment with the password hidden', () => {
    render(<App />)

    expect(screen.getByRole('heading', { name: 'GeoServer SQL 更新工具' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '环境' })).toHaveValue('test')
    expect(screen.getByLabelText('GeoServer 密码')).toHaveAttribute('type', 'password')
    expect(screen.getByRole('button', { name: '读取完整配置并备份' })).toBeInTheDocument()
  })

  it('requires review and target confirmation before PUT, then reports verification', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    await waitFor(() => expect(mocks.readFeatureType).toHaveBeenCalledWith(defaultProfile, 'session-password'))
    expect(await screen.findAllByText(/a\.before\.json/)).toHaveLength(2)

    const editor = screen.getByRole('textbox', { name: 'SQL 查询' })
    fireEvent.change(editor, { target: { value: 'select id from stations where tenant_id = %tenantId%' } })
    expect(screen.getByRole('button', { name: 'PUT 完整配置' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '检查修改' }))
    await user.click(screen.getByRole('button', { name: 'PUT 完整配置' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('测试环境')
    expect(mocks.updateFeatureType).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '确认 PUT 并验证' }))

    await waitFor(() => expect(mocks.updateFeatureType).toHaveBeenCalledOnce())
    expect(await screen.findByText(/服务器 SQL 已验证一致/)).toBeInTheDocument()
  })

  it('allows an environment to be added and selected without persisting a password', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '新增环境' }))
    const name = screen.getByLabelText('环境名称')
    await user.clear(name)
    await user.type(name, '预发布')
    expect((screen.getByRole('combobox', { name: '环境' }) as HTMLSelectElement).value).not.toBe('test')
    await user.type(screen.getByLabelText('GeoServer 密码'), 'never-store-this')
    expect(localStorage.getItem('geoserver-sql-tool:profiles:v1')).not.toContain('never-store-this')
    await user.click(screen.getByRole('button', { name: '新增环境' }))
    expect(screen.getByLabelText('GeoServer 密码')).toHaveValue('')
  })

  it('offers a button to open the automatic backup directory', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    await screen.findByRole('button', { name: '打开备份目录' })
    await user.click(screen.getByRole('button', { name: '打开备份目录' }))
    expect(mocks.invoke).toHaveBeenCalledWith('open_backup_directory')
  })

  it('renders GeoServer object geometry and a single parameter after reading configuration', async () => {
    const loaded = structuredClone(snapshot)
    loaded.virtualTable = {
      ...loaded.virtualTable,
      geometry: { name: 'geom', type: 'Point', srid: 4490 },
      parameter: { name: 'tenantId', defaultValue: 'test' },
    } as unknown as WorkflowSnapshot['virtualTable']
    mocks.readFeatureType.mockResolvedValue(loaded)
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'mock-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    expect(await screen.findByRole('textbox', { name: 'SQL 查询' })).toHaveValue(loaded.sql)
    expect(screen.getAllByText(/geom/).length).toBeGreaterThan(0)
    expect(screen.getByText('%tenantId%')).toBeInTheDocument()
  })

  it('clears the loaded snapshot when switching environments', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    expect(await screen.findByRole('textbox', { name: 'SQL 查询' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新增环境' }))
    expect(screen.queryByRole('textbox', { name: 'SQL 查询' })).not.toBeInTheDocument()
  })
})
