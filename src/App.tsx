import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import EnvironmentPanel from './components/EnvironmentPanel'
import SqlEditor from './components/SqlEditor'
import VerificationPanel from './components/VerificationPanel'
import CreateFeatureTypeDialog from './components/CreateFeatureTypeDialog'
import NetworkPanel from './components/NetworkPanel'
import { buildWfsUrl, defaultProfile, validateProfile } from './lib/config'
import {
  decryptEnvironmentBackup,
  encryptEnvironmentBackup,
  writeTextBackup,
} from './lib/backup'
import { replaceSql, virtualTableGeometryLabel, virtualTableParameters } from './lib/feature-type'
import { requestGeoServer } from './lib/http'
import type { EnvironmentProfile, GeoServerResponse, JdbcParameter, WorkflowSnapshot } from './lib/model'
import {
  createPlainProfileExport,
  loadProfiles,
  parsePlainProfileImport,
  saveProfiles,
} from './lib/profiles'
import { listFeatureTypes, readFeatureType, reloadGeoServer, updateFeatureType } from './lib/workflow'
import { isFeatureCollectionResponse } from './lib/wfs'
import './styles.css'

type EncryptedDialogMode = 'export' | 'import' | null

function createProfileId(): string {
  return `env-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function dateFormatPreview(sql: string): string {
  let preview = sql
  for (const field of ['create_time', 'update_time']) {
    const lineItem = new RegExp(`(^|\\n)([\\t ]*)${field}(?=\\s*,?\\s*(?:--.*)?$)`, 'gm')
    preview = preview.replace(lineItem, `$1$2DATE_FORMAT(${field}, '%Y-%m-%d %H:%i:%s') AS ${field}`)
  }
  return preview
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function App() {
  const [profiles, setProfiles] = useState<EnvironmentProfile[]>(() => loadProfiles())
  const [selectedId, setSelectedId] = useState(() => profiles[0]?.id ?? defaultProfile.id)
  const [passwords, setPasswords] = useState<Record<string, string>>({})
  const [snapshot, setSnapshot] = useState<WorkflowSnapshot | null>(null)
  const [sql, setSql] = useState('')
  const [checked, setChecked] = useState(false)
  const [sqlError, setSqlError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('尚未读取完整配置。')
  const [confirmPut, setConfirmPut] = useState(false)
  const [reloadAfterPut, setReloadAfterPut] = useState(false)
  const [updateResult, setUpdateResult] = useState<{ kind: 'success' | 'failure' | 'warning'; title: string; message: string } | null>(null)
  const [advertised, setAdvertised] = useState(true)
  const [keyColumn, setKeyColumn] = useState('')
  const [geometryName, setGeometryName] = useState('')
  const [geometryType, setGeometryType] = useState('')
  const [geometrySrid, setGeometrySrid] = useState('')
  const [sqlParameters, setSqlParameters] = useState<JdbcParameter[]>([])
  const [parametersDirty, setParametersDirty] = useState(false)
  const [metadataDirty, setMetadataDirty] = useState(false)
  const [tenantId, setTenantId] = useState('')
  const [wfsResult, setWfsResult] = useState<{ status: number; body: string; url: string }>()
  const [encryptedDialog, setEncryptedDialog] = useState<EncryptedDialogMode>(null)
  const [encryptedPassphrase, setEncryptedPassphrase] = useState('')
  const [pendingEncryptedImport, setPendingEncryptedImport] = useState('')
  const [datePreview, setDatePreview] = useState('')
  const [removeOrderBy, setRemoveOrderBy] = useState(false)
  const [showCreateFeatureType, setShowCreateFeatureType] = useState(false)

  const profile = profiles.find((item) => item.id === selectedId) ?? profiles[0] ?? defaultProfile
  const password = passwords[profile.id] ?? ''

  useEffect(() => saveProfiles(profiles), [profiles])

  useEffect(() => {
    let active = true
    void invoke<string | null>('load_environment_password', {
      environmentId: profile.id, baseUrl: profile.baseUrl, username: profile.username,
    }).then((saved) => {
      if (active && typeof saved === 'string') {
        // 不覆盖用户在加载期间输入的密码，也不跨环境套用凭据。
        setPasswords((current) => profile.id in current ? current : { ...current, [profile.id]: saved })
      }
    }).catch(() => { /* 未保存或当前平台不支持时，仍可手动输入并使用应用。 */ })
    return () => { active = false }
  }, [profile.id, profile.baseUrl, profile.username])

  async function saveEnvironment() {
    try {
      validateProfile(profile)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '环境配置无效。')
      return
    }
    setBusy(true)
    try {
      saveProfiles(profiles)
      await invoke('save_environment_password', {
        environmentId: profile.id, baseUrl: profile.baseUrl, username: profile.username, password,
      })
      setNotice(`环境“${profile.name}”已保存；密码已在 Windows 本机加密，下次打开会自动恢复。`)
    } catch {
      setNotice('环境参数已保留，但密码加密保存失败。请检查本机数据目录权限；当前平台需支持 Windows DPAPI。')
    } finally {
      setBusy(false)
    }
  }

  const parameterError = useMemo(() => {
    if (!snapshot || !sql.trim()) return sql.trim() ? '' : 'SQL 不能为空。'
    try {
      replaceSql(snapshot.original, snapshot.profile.featureType, sql, {
        advertised,
        keyColumn,
        geometry: { name: geometryName.trim(), type: geometryType, srid: Number(geometrySrid) },
        parameters: sqlParameters,
      })
      return ''
    } catch (error) {
      return error instanceof Error ? error.message : 'SQL 参数检查失败。'
    }
  }, [advertised, geometryName, geometrySrid, geometryType, keyColumn, snapshot, sql, sqlParameters])

  const hasChanges = Boolean(snapshot && (snapshot.isNewFeatureType || sql !== snapshot.sql || parametersDirty || metadataDirty))

  function updateProfile(updated: EnvironmentProfile) {
    setProfiles((current) => current.map((item) => item.id === updated.id ? updated : item))
    if (updated.baseUrl !== profile.baseUrl || updated.username !== profile.username) {
      setPasswords((current) => {
        const remaining = { ...current }
        delete remaining[updated.id]
        return remaining
      })
    }
    if (snapshot && updated.id === profile.id && (
      updated.baseUrl !== profile.baseUrl || updated.workspace !== profile.workspace ||
      updated.store !== profile.store || updated.featureType !== profile.featureType || updated.username !== profile.username
    )) {
      setSnapshot(null)
      setChecked(false)
      setNotice('连接目标已修改，请重新读取完整配置并备份。')
    }
  }

  function addProfile() {
    const added = { ...defaultProfile, id: createProfileId(), name: '新建环境' }
    setProfiles((current) => [...current, added])
    setSelectedId(added.id)
    setSnapshot(null)
    setChecked(false)
    setNotice('新环境已添加，请填写连接参数。')
  }

  function removeProfile() {
    if (profiles.length <= 1) return
    const remaining = profiles.filter((item) => item.id !== profile.id)
    setProfiles(remaining)
    setSelectedId(remaining[0].id)
    setSnapshot(null)
    setChecked(false)
    setNotice('环境已删除。')
  }

  function selectProfile(id: string) {
    if (id === selectedId) return
    setSelectedId(id)
    setSnapshot(null)
    setChecked(false)
    setSqlError('')
    setNotice('已切换环境。请重新读取并备份该环境的 Feature Type。')
  }

  async function readConfiguration() {
    if (!password) {
      setNotice('请先输入 GeoServer 密码。')
      return
    }
    setBusy(true)
    setNotice('正在读取 Feature Type 并写入原始备份…')
    setSnapshot(null)
    setChecked(false)
    try {
      const loaded = await readFeatureType(profile, password)
      setSnapshot(loaded)
      setSql(loaded.sql)
      setAdvertised(typeof loaded.original.featureType.advertised === 'boolean' ? loaded.original.featureType.advertised : true)
      setKeyColumn(loaded.virtualTable.keyColumn ?? '')
      setSqlParameters(virtualTableParameters(loaded.virtualTable).map((parameter) => ({
        ...parameter,
      })))
      setParametersDirty(false)
      setMetadataDirty(false)
      const geometry = loaded.virtualTable.geometry
      const firstGeometry = Array.isArray(geometry) ? geometry[0] : geometry
      const binding = loaded.original.featureType.attributes?.attribute
      const attributes = binding ? (Array.isArray(binding) ? binding : [binding]) : []
      const geometryAttribute = attributes.find((attribute) => attribute?.name === (typeof firstGeometry === 'object' ? firstGeometry?.name : firstGeometry))
      const inferredType = geometryAttribute?.binding?.split('.').at(-1) ?? ''
      const inferredSrid = loaded.original.featureType.srs?.match(/(?:EPSG:)?(\d+)$/)?.[1] ?? ''
      if (firstGeometry && typeof firstGeometry === 'object') {
        setGeometryName(firstGeometry.name ?? '')
        setGeometryType(firstGeometry.type ?? inferredType)
        setGeometrySrid(String(firstGeometry.srid ?? inferredSrid))
      } else {
        setGeometryName(typeof firstGeometry === 'string' ? firstGeometry : '')
        setGeometryType(inferredType)
        setGeometrySrid(inferredSrid)
      }
      setProfiles((current) => current.map((item) => item.id === profile.id
        ? { ...item, featureTypes: [...new Set([...(item.featureTypes ?? []), item.featureType.trim()])] }
        : item))
      setUpdateResult(null)
      setNotice(`已读取完整配置并完成原始备份：${loaded.beforePath}`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '读取失败。')
    } finally {
      setBusy(false)
    }
  }

  function loadSnapshotIntoEditor(loaded: WorkflowSnapshot) {
    setSnapshot(loaded)
    setSql(loaded.sql)
    setAdvertised(typeof loaded.original.featureType.advertised === 'boolean' ? loaded.original.featureType.advertised : true)
    setKeyColumn(loaded.virtualTable.keyColumn ?? '')
    setSqlParameters(virtualTableParameters(loaded.virtualTable).map((parameter) => ({ ...parameter })))
    setParametersDirty(false)
    setMetadataDirty(false)
    const geometry = loaded.virtualTable.geometry
    const firstGeometry = Array.isArray(geometry) ? geometry[0] : geometry
    const values = loaded.original.featureType.attributes?.attribute
    const attributes = values ? (Array.isArray(values) ? values : [values]) : []
    const geometryAttribute = attributes.find((attribute) => attribute?.name === (typeof firstGeometry === 'object' ? firstGeometry?.name : firstGeometry))
    const inferredType = geometryAttribute?.binding?.split('.').at(-1) ?? ''
    const inferredSrid = loaded.original.featureType.srs?.match(/(?:EPSG:)?(\d+)$/)?.[1] ?? ''
    if (firstGeometry && typeof firstGeometry === 'object') {
      setGeometryName(firstGeometry.name ?? '')
      setGeometryType(firstGeometry.type ?? inferredType)
      setGeometrySrid(String(firstGeometry.srid ?? inferredSrid))
    } else {
      setGeometryName(typeof firstGeometry === 'string' ? firstGeometry : '')
      setGeometryType(inferredType)
      setGeometrySrid(inferredSrid)
    }
    setProfiles((current) => current.map((item) => item.id === loaded.profile.id
      ? { ...item, featureType: loaded.profile.featureType, featureTypes: [...new Set([...(item.featureTypes ?? []), loaded.profile.featureType.trim()])] }
      : item))
    setChecked(false)
    setSqlError('')
    setWfsResult(undefined)
  }

  async function loadFeatureTypes() {
    if (!password) {
      setNotice('请先输入 GeoServer 密码。')
      return
    }
    setBusy(true)
    setNotice('正在读取 GeoServer 全局图层列表…')
    try {
      const names = await listFeatureTypes(profile, password)
      setProfiles((current) => current.map((item) => item.id === profile.id
        ? { ...item, featureTypes: [...new Set([...(item.featureTypes ?? []), ...names])] }
        : item))
      setNotice(`已读取 ${names.length} 个“${profile.workspace}”工作区图层，可在 Feature Type 中模糊搜索。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '读取图层列表失败。')
    } finally {
      setBusy(false)
    }
  }

  function checkSql() {
    if (!snapshot) return
    try {
      replaceSql(snapshot.original, snapshot.profile.featureType, sql, {
        advertised,
        keyColumn,
        geometry: { name: geometryName.trim(), type: geometryType, srid: Number(geometrySrid) },
        parameters: sqlParameters,
      })
      setChecked(true)
      setSqlError('')
      setNotice('SQL 检查通过。更新前会展示目标和完整 JSON。')
    } catch (error) {
      setChecked(false)
      const message = error instanceof Error ? error.message : 'SQL 检查失败。'
      setSqlError(message)
      setNotice(message)
    }
  }

  async function applyUpdate() {
    if (!snapshot || !checked || parameterError) return
    setBusy(true)
    setConfirmPut(false)
    setUpdateResult(null)
      setNotice(snapshot.isNewFeatureType ? '新 Feature Type 创建并重新 GET 验证完成。' : '服务器配置已更新并重新读取验证。')
    try {
      const result = await updateFeatureType(snapshot, sql, password, undefined, {
        advertised,
        keyColumn,
        geometry: { name: geometryName.trim(), type: geometryType, srid: Number(geometrySrid) },
        parameters: sqlParameters,
      })
      let reloadMessage = '未执行 GeoServer 刷新。'
      let kind: 'success' | 'warning' = 'success'
      if (reloadAfterPut) {
        try {
          const reloadStatus = await reloadGeoServer(snapshot.isNewFeatureType ? snapshot.profile : profile, password)
          reloadMessage = `GeoServer 刷新成功（HTTP ${reloadStatus}）。`
        } catch (reloadError) {
          kind = 'warning'
          reloadMessage = `配置更新及 GET 核验成功，但 GeoServer 刷新失败：${reloadError instanceof Error ? reloadError.message : '未知错误'}`
        }
      }
      setUpdateResult({
        kind,
        title: kind === 'success' ? (result.method === 'POST' ? '新图层创建成功' : '配置更新成功') : '配置已写入，但刷新失败',
        message: `${result.method} HTTP ${result.putStatus}；重新 GET 核验 HTTP ${result.verifyStatus}，SQL、参数、keyColumn、geometry 和属性 binding 一致。${reloadMessage}最终配置备份：${result.afterPath}；验证备份：${result.verifyPath}${result.reconciledAfterUncertainPut ? `（${result.method} 响应中断，通过 GET 确认已写入）` : ''}`,
      })
      setNotice(snapshot.isNewFeatureType ? 'New Feature Type created and verified.' : 'GeoServer configuration updated and verified.')
      setChecked(false)
      if (snapshot.isNewFeatureType) {
        try {
          const loaded = await readFeatureType(snapshot.profile, password)
          loadSnapshotIntoEditor(loaded)
          setNotice(`新图层已 POST 创建并载入编辑器，配置备份：${loaded.beforePath}`)
        } catch (reloadError) {
          setSnapshot(null)
          setNotice(`新图层已创建并通过 GET 核验，但载入编辑器失败：${reloadError instanceof Error ? reloadError.message : '请手动重新读取该图层'}`)
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GeoServer 更新或验证失败。'
      setUpdateResult({ kind: 'failure', title: '配置更新失败或未能确认', message })
      setNotice(message)
    } finally {
      setBusy(false)
    }
  }

  async function runWfsCheck() {
    const targetProfile = snapshot?.profile ?? profile
    if (!password || !tenantId.trim()) {
      setNotice('WFS 验证需要 GeoServer 密码和 tenantId。')
      return
    }
    let url: string
    try {
      url = buildWfsUrl(targetProfile, tenantId, 1)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'WFS 请求参数无效。')
      return
    }
    setBusy(true)
    setWfsResult(undefined)
    setNotice('正在请求 WFS GeoJSON…')
    try {
      const response = await requestGeoServer({ method: 'GET', url, username: targetProfile.username, password })
      const okay = response.status >= 200 && response.status < 300 && isFeatureCollectionResponse(response.body)
      if (!okay) {
        const evidenceName = `${targetProfile.featureType}.${stamp()}.wfs-error.txt`
        let evidence = ''
        try { evidence = await writeTextBackup(evidenceName, response.body) } catch { /* 保留响应到界面；备份目录不可写时报告路径失败。 */ }
        setWfsResult(responseToView(response, url))
        setNotice(`WFS 返回非成功状态或非 GeoJSON 响应（HTTP ${response.status}）。${evidence ? `响应已保存：${evidence}` : '错误响应备份失败，请检查备份目录。'}`)
      } else {
        const evidence = await writeTextBackup(`${targetProfile.featureType}.${stamp()}.wfs.json`, response.body)
        setWfsResult(responseToView(response, url))
        setNotice(`WFS 返回有效 JSON（HTTP ${response.status}）。响应备份：${evidence}`)
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'WFS 请求失败。请检查网络后重新读取配置确认状态。')
    } finally {
      setBusy(false)
    }
  }

  function responseToView(response: GeoServerResponse, url: string) {
    return { status: response.status, body: response.body, url }
  }

  async function openBackupDirectory() {
    try {
      await invoke('open_backup_directory')
    } catch {
      setNotice('无法打开备份目录。请检查应用数据目录权限。')
    }
  }

  async function exportPlainProfiles() {
    try {
      const path = await save({ defaultPath: 'geoserver-environments.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (!path) return
      await writeTextFile(path, createPlainProfileExport(profiles))
      setNotice(`环境参数已导出（不含密码）：${path}`)
    } catch {
      setNotice('环境参数导出失败。')
    }
  }

  async function importPlainProfiles() {
    try {
      const path = await open({ multiple: false, filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (typeof path !== 'string') return
      const imported = parsePlainProfileImport(await readTextFile(path))
      const additions = imported.map((item) => ({ ...item, id: createProfileId(), name: `${item.name}（导入）` }))
      setProfiles((current) => [...current, ...additions])
      setNotice(`已导入 ${additions.length} 个环境参数，密码需要重新输入。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '环境参数导入失败。')
    }
  }

  async function startEncryptedImport() {
    try {
      const path = await open({ multiple: false, filters: [{ name: '加密环境备份', extensions: ['gse'] }] })
      if (typeof path !== 'string') return
      setPendingEncryptedImport(await readTextFile(path))
      setEncryptedPassphrase('')
      setEncryptedDialog('import')
    } catch {
      setNotice('无法读取加密环境备份。')
    }
  }

  async function completeEncryptedBackup() {
    if (encryptedPassphrase.length < 12) {
      setNotice('加密备份口令至少需要 12 个字符。')
      return
    }
    try {
      if (encryptedDialog === 'export') {
        if (!password) throw new Error('请先输入 GeoServer 密码。')
        const contents = await encryptEnvironmentBackup(profile, password, encryptedPassphrase)
        const path = await save({ defaultPath: `${profile.name}.gse`, filters: [{ name: '加密环境备份', extensions: ['gse'] }] })
        if (!path) return
        await writeTextFile(path, contents)
        setNotice(`加密环境备份已保存：${path}`)
      } else if (encryptedDialog === 'import') {
        const imported = await decryptEnvironmentBackup(pendingEncryptedImport, encryptedPassphrase)
        const restored = { ...imported.profile, id: createProfileId(), name: `${imported.profile.name}（恢复）` }
        setProfiles((current) => [...current, restored])
        setSelectedId(restored.id)
        setPasswords((current) => ({ ...current, [restored.id]: imported.geoServerPassword }))
        setSnapshot(null)
        setNotice('加密环境已恢复到当前会话；密码不会保存到普通配置文件。')
      }
      setEncryptedDialog(null)
      setEncryptedPassphrase('')
      setPendingEncryptedImport('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '加密环境备份处理失败。')
    }
  }

  async function importSql() {
    try {
      const path = await open({ multiple: false, filters: [{ name: 'SQL', extensions: ['sql', 'txt'] }] })
      if (typeof path !== 'string') return
      setSql(await readTextFile(path))
      setChecked(false)
      setSqlError('')
      setNotice(`已载入 SQL 文件：${path}`)
    } catch {
      setNotice('SQL 文件读取失败。')
    }
  }

  async function exportSql() {
    try {
      const path = await save({ defaultPath: `${profile.featureType}.sql`, filters: [{ name: 'SQL', extensions: ['sql'] }] })
      if (!path) return
      await writeTextFile(path, sql)
      setNotice(`SQL 已导出：${path}`)
    } catch {
      setNotice('SQL 导出失败。')
    }
  }

  const steps = [
    { number: 1, name: '读取与备份', done: Boolean(snapshot) },
    { number: 2, name: '编辑 SQL', done: Boolean(snapshot && sql !== snapshot.sql) },
    { number: 3, name: '检查并更新', done: checked },
    { number: 4, name: '验证', done: notice.includes('服务器 SQL 已验证一致') },
  ]

  return (
    <main className="app-shell">
      <header className="app-header">
        <a className="brand-mark" href="#top" aria-label="回到顶部">GS</a>
        <div><p className="eyebrow">GEO SERVER OPERATIONS</p><h1>GeoServer SQL 更新工具</h1></div>
        <div className="header-status"><span className={`status-indicator ${snapshot ? 'connected' : ''}`} />{snapshot ? '已读取并备份' : '等待连接'}</div>
        <NetworkPanel />
      </header>

      <div className="create-feature-type-launch"><button className="button primary" type="button" disabled={!password || busy} onClick={() => setShowCreateFeatureType(true)}>新增 SQL View</button></div>
      <EnvironmentPanel
        profiles={profiles} selectedId={profile.id} password={password} busy={busy}
        onSelect={selectProfile} onChange={updateProfile}
        onPassword={(value) => setPasswords((current) => ({ ...current, [profile.id]: value }))}
        onAdd={addProfile} onRemove={removeProfile} onRead={() => void readConfiguration()} onSave={() => void saveEnvironment()}
        onExportPlain={() => void exportPlainProfiles()} onImportPlain={() => void importPlainProfiles()}
        onExportEncrypted={() => { setEncryptedPassphrase(''); setEncryptedDialog('export') }}
        onImportEncrypted={() => void startEncryptedImport()}
        onLoadFeatureTypes={() => void loadFeatureTypes()}
      />

      {notice && <p className="global-notice" role="status" aria-live="polite">{notice}</p>}
      <nav className="stepper" aria-label="更新步骤">
        {steps.map((step, index) => <div className={`step ${step.done ? 'step-done' : snapshot && index === 1 ? 'step-current' : ''}`} key={step.number}>
          <span className="step-number">{step.done ? '✓' : String(step.number).padStart(2, '0')}</span><span>{step.name}</span>
          {index < steps.length - 1 && <span className="step-connector" aria-hidden="true" />}
        </div>)}
      </nav>

      {snapshot ? <>
        <section className="read-summary" aria-label="已读取的 Feature Type 配置">
          <div><span className="summary-label">Feature Type</span><strong>{snapshot.profile.featureType}{snapshot.isNewFeatureType ? ' (draft)' : ''}</strong></div>
          <div><span className="summary-label">SQL View</span><strong>{snapshot.virtualTable.name}</strong></div>
          <div><span className="summary-label">几何字段</span><strong>{virtualTableGeometryLabel(snapshot.virtualTable)}</strong></div>
          <div className="backup-path"><span className="backup-path-heading"><span className="summary-label">原始完整 JSON 备份</span><button className="button quiet" type="button" onClick={() => void openBackupDirectory()}>打开备份目录</button></span><code>{snapshot.beforePath}</code></div>
        </section>

        <SqlEditor
          sql={sql} originalSql={snapshot.sql} virtualTable={snapshot.virtualTable}
          parameters={sqlParameters} hasChanges={hasChanges}
          error={sqlError || (checked ? parameterError : '')} checked={checked} busy={busy}
          onChange={(value) => { setSql(value); setChecked(false); setSqlError('') }}
          onParametersChange={(value) => { setSqlParameters(value); setParametersDirty(true); setChecked(false); setSqlError('') }}
          onCheck={checkSql} onPut={() => setConfirmPut(true)} submitLabel={snapshot.isNewFeatureType ? 'POST ????' : undefined}
          onRestore={() => { setSql(snapshot.sql); setChecked(false); setSqlError(''); setNotice('已恢复为本次读取的原始 SQL。') }}
          onImport={() => void importSql()} onExport={() => void exportSql()}
          onDatePreview={() => { setDatePreview(dateFormatPreview(sql)); setRemoveOrderBy(false) }}
          advertised={advertised} onAdvertisedChange={(value) => { setAdvertised(value); setMetadataDirty(true); setChecked(false) }}
          keyColumn={keyColumn} onKeyColumnChange={(value) => { setKeyColumn(value); setMetadataDirty(true); setChecked(false) }}
          geometryName={geometryName} onGeometryNameChange={(value) => { setGeometryName(value); setMetadataDirty(true); setChecked(false) }}
          geometryType={geometryType} onGeometryTypeChange={(value) => { setGeometryType(value); setMetadataDirty(true); setChecked(false) }}
          geometrySrid={geometrySrid} onGeometrySridChange={(value) => { setGeometrySrid(value); setMetadataDirty(true); setChecked(false) }}
        />

        <VerificationPanel tenantId={tenantId} busy={busy} result={wfsResult} onTenantId={setTenantId} onRun={() => void runWfsCheck()} />
      </> : <section className="empty-workspace">
        <div className="empty-glyph" aria-hidden="true">{busy ? '…' : '↗'}</div>
        <h2>{busy ? '正在连接 GeoServer' : '先读取完整配置，再开始编辑'}</h2>
        <p>工具会先 GET 完整 Feature Type JSON 并写入本机备份。备份成功后才开放 SQL 编辑。</p>
      </section>}

      <footer className="app-footer"><span>更新 SQL、advertised 和 geometry 字段</span><span>GeoServer 刷新仅按确认框中的勾选执行</span></footer>

      {updateResult && <section className={`update-result update-result-${updateResult.kind}`} role="alert" aria-label="配置更新结果" aria-live="assertive">
        <div className="update-result-heading"><strong>{updateResult.title}</strong><button className="button quiet" type="button" onClick={() => setUpdateResult(null)}>关闭</button></div>
        <p>{updateResult.message}</p>
      </section>}

      {confirmPut && snapshot && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <p className="eyebrow">{snapshot.isNewFeatureType ? '?????????' : '???????'}</p><h2 id="confirm-title">{snapshot.isNewFeatureType ? 'POST ???? Feature Type ???' : 'PUT ?? Feature Type ???'}</h2>
        <p>{snapshot.isNewFeatureType ? 'Create the new SQL View from the final edited JSON. The source and final JSON backups are ready.' : 'Update the existing SQL View with the complete edited JSON. The original and final JSON backups are ready.'}</p>
        {!snapshot.isNewFeatureType && <label className="checkbox-row reload-choice"><input aria-label="更新后刷新 GeoServer" type="checkbox" checked={reloadAfterPut} onChange={(event) => setReloadAfterPut(event.target.checked)} />更新成功并重新 GET 验证后，调用 GeoServer REST 刷新配置（/rest/reload）</label>}
        <dl><div><dt>环境</dt><dd>{snapshot.profile.name}</dd></div><div><dt>工作区 / 数据存储</dt><dd>{snapshot.profile.workspace} / {snapshot.profile.store}</dd></div><div><dt>Feature Type</dt><dd>{snapshot.profile.featureType}</dd></div><div><dt>REST 地址</dt><dd>{snapshot.featureTypeUrl}</dd></div></dl>
        <div className="modal-actions"><button className="button quiet" type="button" onClick={() => setConfirmPut(false)}>返回检查</button><button className="button danger" type="button" disabled={busy} onClick={() => void applyUpdate()}>{snapshot.isNewFeatureType ? '确认 POST 创建并验证' : '确认 PUT 并验证'}</button></div>
      </section></div>}

      {datePreview !== '' && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog date-dialog" role="dialog" aria-modal="true" aria-labelledby="date-preview-title">
        <p className="eyebrow">只预览，不会自动写入</p><h2 id="date-preview-title">时间字段格式辅助</h2>
        <p>请核对预览 SQL，再决定是否应用到编辑器。</p>
        <label className="checkbox-row"><input type="checkbox" checked={removeOrderBy} onChange={(event) => setRemoveOrderBy(event.target.checked)} />同时删除 <code>ORDER BY update_time DESC</code></label>
        <pre>{removeOrderBy ? datePreview.replace(/\s+ORDER\s+BY\s+update_time\s+DESC\s*;?\s*$/i, '') : datePreview}</pre>
        <div className="modal-actions"><button className="button quiet" type="button" onClick={() => setDatePreview('')}>取消</button><button className="button primary" type="button" onClick={() => { setSql(removeOrderBy ? datePreview.replace(/\s+ORDER\s+BY\s+update_time\s+DESC\s*;?\s*$/i, '') : datePreview); setChecked(false); setSqlError(''); setDatePreview(''); setNotice('时间格式 SQL 已应用到编辑器，请重新检查。') }}>应用预览</button></div>
      </section></div>}

      {encryptedDialog && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog secret-dialog" role="dialog" aria-modal="true" aria-labelledby="secret-title">
        <p className="eyebrow">凭据只写入加密文件</p><h2 id="secret-title">{encryptedDialog === 'export' ? '加密备份当前环境' : '解锁加密环境备份'}</h2>
        <p>使用 AES-256-GCM 加密；请记住这条口令，忘记后无法恢复密码。</p>
        <label className="field"><span>备份口令（至少 12 个字符）</span><input autoFocus type="password" value={encryptedPassphrase} onChange={(event) => setEncryptedPassphrase(event.target.value)} /></label>
        <div className="modal-actions"><button className="button quiet" type="button" onClick={() => setEncryptedDialog(null)}>取消</button><button className="button primary" type="button" onClick={() => void completeEncryptedBackup()}>{encryptedDialog === 'export' ? '加密并导出' : '解密并导入'}</button></div>
      </section></div>}
      {showCreateFeatureType && <CreateFeatureTypeDialog profile={profile} password={password} onClose={() => setShowCreateFeatureType(false)} onLoadDraft={(loaded) => { loadSnapshotIntoEditor(loaded); setShowCreateFeatureType(false); setNotice(`Loaded a full copy of ${loaded.sourceFeatureType} into the editor. Backup: ${loaded.beforePath}. The new layer has not been sent to GeoServer.`) }} />}
    </main>
  )
}

export default App
