import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readFeatureType: vi.fn(),
  updateFeatureType: vi.fn(),
  reloadGeoServer: vi.fn(),
  listFeatureTypes: vi.fn(),
  save: vi.fn(),
  open: vi.fn(),
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  invoke: vi.fn(),
}))

vi.mock('./lib/workflow', () => ({
  readFeatureType: mocks.readFeatureType,
  updateFeatureType: mocks.updateFeatureType,
  reloadGeoServer: mocks.reloadGeoServer,
  listFeatureTypes: mocks.listFeatureTypes,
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
  original: { featureType: { name: defaultProfile.featureType, srs: 'EPSG:4490', attributes: { attribute: [{ name: 'geo_location', binding: 'org.locationtech.jts.geom.Point' }] }, metadata: { entry: [{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: { name: defaultProfile.featureType, sql: 'select id from stations', keyColumn: 'id', geometry: { name: 'geo_location', type: 'Point', srid: 4490 }, parameter: [{ name: 'tenantId' }] } }] } } },
  sql: 'select id from stations',
  virtualTable: { name: defaultProfile.featureType, sql: 'select id from stations', keyColumn: 'id', geometry: { name: 'geo_location', type: 'Point', srid: 4490 }, parameter: [{ name: 'tenantId' }] },
}

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mocks.invoke.mockResolvedValue(null)
  mocks.readFeatureType.mockResolvedValue(snapshot)
mocks.updateFeatureType.mockResolvedValue({ verified: true, reconciledAfterUncertainPut: false, putStatus: 200, verifyStatus: 200, afterPath: 'C:/backups/a.after.json', verifyPath: 'C:/backups/a.verify.json', featureTypeUrl: snapshot.featureTypeUrl })
  mocks.reloadGeoServer.mockResolvedValue(200)
  mocks.listFeatureTypes.mockResolvedValue(['zhsw_gate_station_mirror', 'zhsw_water_mirror'])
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

  it('refreshes the global layer list and selects a fuzzy matched Feature Type', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '刷新图层列表' }))
    await waitFor(() => expect(mocks.listFeatureTypes).toHaveBeenCalledWith(defaultProfile, 'session-password'))
    const featureType = screen.getByLabelText('Feature Type')
    await user.clear(featureType)
    await user.type(featureType, 'water')
    expect(screen.getByRole('option', { name: 'zhsw_water_mirror' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'zhsw_water_mirror' }))
    expect(featureType).toHaveValue('zhsw_water_mirror')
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
    expect(screen.getByLabelText('更新后刷新 GeoServer')).not.toBeChecked()
    expect(mocks.updateFeatureType).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '确认 PUT 并验证' }))

    await waitFor(() => expect(mocks.updateFeatureType).toHaveBeenCalledOnce())
    expect(await screen.findByRole('alert', { name: '配置更新结果' })).toHaveTextContent('成功')
    expect(screen.getByRole('alert', { name: '配置更新结果' })).toHaveTextContent('keyColumn、geometry 和属性 binding 一致')
  })

  it('updates Feature Type metadata and optionally calls the GeoServer reload endpoint', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    await screen.findByRole('textbox', { name: 'SQL 查询' })

    expect(screen.getByLabelText('Feature Type')).toHaveAttribute('list')
    expect(screen.getByLabelText('advertised 对外发布')).toBeChecked()
    expect(screen.getByLabelText('keyColumn')).toHaveValue('id')
    await user.selectOptions(screen.getByLabelText('geo_location 类型'), 'Point')
    await user.clear(screen.getByLabelText('geo_location SRID'))
    await user.type(screen.getByLabelText('geo_location SRID'), '4490')
    fireEvent.change(screen.getByRole('textbox', { name: 'SQL 查询' }), { target: { value: 'select id from stations where id > 1' } })
    await user.click(screen.getByRole('button', { name: '检查修改' }))
    await user.click(screen.getByRole('button', { name: 'PUT 完整配置' }))
    await user.click(screen.getByLabelText('更新后刷新 GeoServer'))
    await user.click(screen.getByRole('button', { name: '确认 PUT 并验证' }))

    await waitFor(() => expect(mocks.updateFeatureType).toHaveBeenCalledWith(
      snapshot, 'select id from stations where id > 1', 'session-password', undefined, {
        advertised: true, keyColumn: 'id', geometry: { name: 'geo_location', type: 'Point', srid: 4490 },
        parameters: [{ name: 'tenantId' }],
      },
    ))
    expect(mocks.reloadGeoServer).toHaveBeenCalledWith(expect.objectContaining({
      ...defaultProfile, featureTypes: [defaultProfile.featureType],
    }), 'session-password')
    expect(await screen.findByRole('alert', { name: '配置更新结果' })).toHaveTextContent('GeoServer 刷新成功')
  })

  it('shows a prominent failure result when PUT verification fails', async () => {
    mocks.updateFeatureType.mockRejectedValueOnce(new Error('重新读取验证失败：HTTP 503'))
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    await screen.findByRole('textbox', { name: 'SQL 查询' })
    fireEvent.change(screen.getByRole('textbox', { name: 'SQL 查询' }), { target: { value: 'select id from stations where id > 1' } })
    await user.click(screen.getByRole('button', { name: '检查修改' }))
    await user.click(screen.getByRole('button', { name: 'PUT 完整配置' }))
    await user.click(screen.getByRole('button', { name: '确认 PUT 并验证' }))
    expect(await screen.findByRole('alert', { name: '配置更新结果' })).toHaveTextContent('失败')
    expect(screen.getByRole('alert', { name: '配置更新结果' })).toHaveTextContent('HTTP 503')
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

  it('shows parameters.parameter with its default value and regexp validator', async () => {
    const loaded = structuredClone(snapshot)
    const table = loaded.virtualTable
    delete table.parameter
    table.parameters = {
      parameter: [{ name: 'tenantId', defaultValue: '589fc491f6ec44d09d9c43851c416c8f', regexpValidator: '^[\\w\\d\\s]+$' }],
    }
    mocks.readFeatureType.mockResolvedValue(loaded)
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'mock-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))

    const parameter = await screen.findByText('%tenantId%')
    expect(parameter).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'SQL 视图的参数' })).toBeInTheDocument()
    expect(screen.getByLabelText('参数默认值 1')).toHaveValue('589fc491f6ec44d09d9c43851c416c8f')
    expect(screen.getByLabelText('参数正则表达式 1')).toHaveValue('^[\\w\\d\\s]+$')
  })

  it('allows editing a SQL view parameter default and regexp before PUT', async () => {
    const loaded = structuredClone(snapshot)
    delete loaded.virtualTable.parameter
    loaded.virtualTable.parameters = {
      parameter: [{ name: 'tenantId', defaultValue: 'old-default', regexpValidator: '^old$', vendorSetting: 'keep' }],
    }
    mocks.readFeatureType.mockResolvedValue(loaded)
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))

    expect(await screen.findByLabelText('参数默认值 1')).toHaveValue('old-default')
    expect(screen.getByLabelText('参数正则表达式 1')).toHaveValue('^old$')
    await user.clear(screen.getByLabelText('参数默认值 1'))
    await user.type(screen.getByLabelText('参数默认值 1'), '589fc491f6ec44d09d9c43851c416c8f')
    await user.clear(screen.getByLabelText('参数正则表达式 1'))
    fireEvent.change(screen.getByLabelText('参数正则表达式 1'), { target: { value: '^[\\w\\d\\s]+$' } })
    await user.click(screen.getByRole('button', { name: '检查修改' }))
    await user.click(screen.getByRole('button', { name: 'PUT 完整配置' }))
    await user.click(screen.getByRole('button', { name: '确认 PUT 并验证' }))

    await waitFor(() => expect(mocks.updateFeatureType).toHaveBeenCalledWith(
      loaded, loaded.sql, 'session-password', undefined, expect.objectContaining({
        parameters: [{ name: 'tenantId', defaultValue: '589fc491f6ec44d09d9c43851c416c8f', regexpValidator: '^[\\w\\d\\s]+$', vendorSetting: 'keep' }],
      }),
    ))
  })

  it('adds and removes SQL view parameters from the list', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByLabelText('GeoServer 密码'), 'session-password')
    await user.click(screen.getByRole('button', { name: '读取完整配置并备份' }))
    await screen.findByRole('table', { name: 'SQL 视图参数列表' })
    await user.click(screen.getByRole('button', { name: '添加参数' }))
    expect(screen.getByLabelText('参数名称 2')).toBeInTheDocument()
    await user.click(screen.getByLabelText('选择参数 tenantId'))
    await user.click(screen.getByRole('button', { name: '删除所选' }))
    await user.click(screen.getByLabelText('选择参数 1'))
    await user.click(screen.getByRole('button', { name: '删除所选' }))
    expect(screen.getByText(/还没有参数/)).toBeInTheDocument()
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

  it('remembers a newly entered Feature Type for the next search', async () => {
    const user = userEvent.setup()
    render(<App />)
    const field = screen.getByLabelText('Feature Type')
    await user.clear(field)
    await user.type(field, 'zhsw_new_station')
    await user.tab()
    await waitFor(() => expect(localStorage.getItem('geoserver-sql-tool:profiles:v1')).toContain('zhsw_new_station'))
    expect(document.querySelector('datalist option[value="zhsw_new_station"]')).not.toBeNull()
  })
})
