import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import EnvironmentPanel from './components/EnvironmentPanel'
import SqlEditor from './components/SqlEditor'
import VerificationPanel from './components/VerificationPanel'
import { buildWfsUrl, defaultProfile, validateProfile } from './lib/config'
import {
  decryptEnvironmentBackup,
  encryptEnvironmentBackup,
  writeTextBackup,
} from './lib/backup'
import { replaceSql, virtualTableGeometryLabel } from './lib/feature-type'
import { requestGeoServer } from './lib/http'
import type { EnvironmentProfile, GeoServerResponse, WorkflowSnapshot } from './lib/model'
import {
  createPlainProfileExport,
  loadProfiles,
  parsePlainProfileImport,
  saveProfiles,
} from './lib/profiles'
import { readFeatureType, updateFeatureType } from './lib/workflow'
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
  const [tenantId, setTenantId] = useState('')
  const [wfsResult, setWfsResult] = useState<{ status: number; body: string; url: string }>()
  const [encryptedDialog, setEncryptedDialog] = useState<EncryptedDialogMode>(null)
  const [encryptedPassphrase, setEncryptedPassphrase] = useState('')
  const [pendingEncryptedImport, setPendingEncryptedImport] = useState('')
  const [datePreview, setDatePreview] = useState('')
  const [removeOrderBy, setRemoveOrderBy] = useState(false)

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
      replaceSql(snapshot.original, profile.featureType, sql)
      return ''
    } catch (error) {
      return error instanceof Error ? error.message : 'SQL 参数检查失败。'
    }
  }, [profile.featureType, snapshot, sql])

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
      setNotice(`已读取完整配置并完成原始备份：${loaded.beforePath}`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '读取失败。')
    } finally {
      setBusy(false)
    }
  }

  function checkSql() {
    if (!snapshot) return
    try {
      replaceSql(snapshot.original, profile.featureType, sql)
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
    setNotice('已保存修改后完整 JSON，正在 PUT 并重新 GET 验证…')
    try {
      const result = await updateFeatureType(snapshot, sql, password)
      setNotice(`服务器 SQL 已验证一致。修改后备份：${result.afterPath}；验证备份：${result.verifyPath}${result.reconciledAfterUncertainPut ? '（PUT 响应中断，通过 GET 确认服务器已更新）' : ''}`)
      setChecked(false)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'GeoServer 更新或验证失败。')
    } finally {
      setBusy(false)
    }
  }

  async function runWfsCheck() {
    if (!password || !tenantId.trim()) {
      setNotice('WFS 验证需要 GeoServer 密码和 tenantId。')
      return
    }
    let url: string
    try {
      url = buildWfsUrl(profile, tenantId, 1)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'WFS 请求参数无效。')
      return
    }
    setBusy(true)
    setWfsResult(undefined)
    setNotice('正在请求 WFS GeoJSON…')
    try {
      const response = await requestGeoServer({ method: 'GET', url, username: profile.username, password })
      const okay = response.status >= 200 && response.status < 300 && isFeatureCollectionResponse(response.body)
      if (!okay) {
        const evidenceName = `${profile.featureType}.${stamp()}.wfs-error.txt`
        let evidence = ''
        try { evidence = await writeTextBackup(evidenceName, response.body) } catch { /* 保留响应到界面；备份目录不可写时报告路径失败。 */ }
        setWfsResult(responseToView(response, url))
        setNotice(`WFS 返回非成功状态或非 GeoJSON 响应（HTTP ${response.status}）。${evidence ? `响应已保存：${evidence}` : '错误响应备份失败，请检查备份目录。'}`)
      } else {
        const evidence = await writeTextBackup(`${profile.featureType}.${stamp()}.wfs.json`, response.body)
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
      </header>

      <EnvironmentPanel
        profiles={profiles} selectedId={profile.id} password={password} busy={busy}
        onSelect={selectProfile} onChange={updateProfile}
        onPassword={(value) => setPasswords((current) => ({ ...current, [profile.id]: value }))}
        onAdd={addProfile} onRemove={removeProfile} onRead={() => void readConfiguration()} onSave={() => void saveEnvironment()}
        onExportPlain={() => void exportPlainProfiles()} onImportPlain={() => void importPlainProfiles()}
        onExportEncrypted={() => { setEncryptedPassphrase(''); setEncryptedDialog('export') }}
        onImportEncrypted={() => void startEncryptedImport()}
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
          <div><span className="summary-label">Feature Type</span><strong>{snapshot.profile.featureType}</strong></div>
          <div><span className="summary-label">SQL View</span><strong>{snapshot.virtualTable.name}</strong></div>
          <div><span className="summary-label">几何字段</span><strong>{virtualTableGeometryLabel(snapshot.virtualTable)}</strong></div>
          <div className="backup-path"><span className="backup-path-heading"><span className="summary-label">原始完整 JSON 备份</span><button className="button quiet" type="button" onClick={() => void openBackupDirectory()}>打开备份目录</button></span><code>{snapshot.beforePath}</code></div>
        </section>

        <SqlEditor
          sql={sql} originalSql={snapshot.sql} virtualTable={snapshot.virtualTable}
          error={sqlError || (checked ? parameterError : '')} checked={checked} busy={busy}
          onChange={(value) => { setSql(value); setChecked(false); setSqlError('') }}
          onCheck={checkSql} onPut={() => setConfirmPut(true)}
          onRestore={() => { setSql(snapshot.sql); setChecked(false); setSqlError(''); setNotice('已恢复为本次读取的原始 SQL。') }}
          onImport={() => void importSql()} onExport={() => void exportSql()}
          onDatePreview={() => { setDatePreview(dateFormatPreview(sql)); setRemoveOrderBy(false) }}
        />

        <VerificationPanel tenantId={tenantId} busy={busy} result={wfsResult} onTenantId={setTenantId} onRun={() => void runWfsCheck()} />
      </> : <section className="empty-workspace">
        <div className="empty-glyph" aria-hidden="true">{busy ? '…' : '↗'}</div>
        <h2>{busy ? '正在连接 GeoServer' : '先读取完整配置，再开始编辑'}</h2>
        <p>工具会先 GET 完整 Feature Type JSON 并写入本机备份。备份成功后才开放 SQL 编辑。</p>
      </section>}

      <footer className="app-footer"><span>仅更新目标 JDBC Virtual Table 的 SQL 字段</span><span>不会自动 reload 或 reset GeoServer</span></footer>

      {confirmPut && snapshot && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <p className="eyebrow">请确认写入目标</p><h2 id="confirm-title">PUT 完整 Feature Type 配置？</h2>
        <p>将把 SQL View 修改写入 GeoServer。原始完整 JSON 和修改后完整 JSON 都已备份。</p>
        <dl><div><dt>环境</dt><dd>{profile.name}</dd></div><div><dt>工作区 / 数据存储</dt><dd>{profile.workspace} / {profile.store}</dd></div><div><dt>Feature Type</dt><dd>{profile.featureType}</dd></div><div><dt>REST 地址</dt><dd>{snapshot.featureTypeUrl}</dd></div></dl>
        <div className="modal-actions"><button className="button quiet" type="button" onClick={() => setConfirmPut(false)}>返回检查</button><button className="button danger" type="button" disabled={busy} onClick={() => void applyUpdate()}>确认 PUT 并验证</button></div>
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
    </main>
  )
}

export default App
