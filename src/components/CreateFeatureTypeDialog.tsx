import { useEffect, useMemo, useState } from 'react'
import { buildFeatureTypesCollectionUrl } from '../lib/config'
import { listSqlViewSources, prepareSqlViewDraft, type SqlViewSource } from '../lib/create-feature-type'
import { cloneSqlViewAsNew, findVirtualTable } from '../lib/feature-type'
import type { EnvironmentProfile, WorkflowSnapshot } from '../lib/model'

interface Props { profile: EnvironmentProfile; password: string; onClose(): void; onLoadDraft(snapshot: WorkflowSnapshot): void }

export default function CreateFeatureTypeDialog({ profile, password, onClose, onLoadDraft }: Props) {
  const [sources, setSources] = useState<SqlViewSource[]>([])
  const [sourceName, setSourceName] = useState('')
  const [sourceQuery, setSourceQuery] = useState('')
  const [sourceOpen, setSourceOpen] = useState(false)
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    void listSqlViewSources(profile, password).then((items) => {
      if (!active) return
      setSources(items)
      setSourceName(items[0]?.name ?? '')
      setSourceQuery(items[0]?.name ?? '')
      if (!items.length) setError('当前数据存储中没有可用的 SQL View。')
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : '读取 SQL View 列表失败。') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [password, profile])

  const source = sourceQuery === sourceName ? sources.find((item) => item.name === sourceName) : undefined
  const sourceQueryLower = sourceQuery.trim().toLocaleLowerCase()
  const sourceOptions = sources.filter((item) => item.name.toLocaleLowerCase().includes(sourceQueryLower)).slice(0, 100)
  useEffect(() => {
    if (source) setName(`${source.name}_copy`)
  }, [source])
  const draft = useMemo(() => {
    if (!source) return null
    try {
      const sql = findVirtualTable(source.data, source.name).sql
      return cloneSqlViewAsNew(source.data, source.name, name, sql)
    } catch (cause) { return cause instanceof Error ? cause.message : '副本配置校验失败。' }
  }, [name, source])

  async function loadDraft() {
    if (!source || !draft || typeof draft === 'string') {
      setError(typeof draft === 'string' ? draft : '请选择源 SQL View 并填写有效的新图层名称。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const snapshot = await prepareSqlViewDraft(profile, source.name, name, password)
      onLoadDraft(snapshot)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '载入 SQL View 副本失败。') }
    finally { setBusy(false) }
  }

  const targetUrl = name.trim()
    ? `${profile.baseUrl.trim().replace(/\/+$/, '')}/rest/workspaces/${encodeURIComponent(profile.workspace.trim())}/datastores/${encodeURIComponent(profile.store.trim())}/featuretypes/${encodeURIComponent(name.trim())}.json`
    : ''

  return <div className="modal-backdrop" role="presentation"><section className="create-view-dialog clone-dialog" role="dialog" aria-modal="true" aria-labelledby="create-view-title">
    <header className="create-view-heading"><div><p className="eyebrow">GEO SERVER OPERATIONS</p><h2 id="create-view-title">新增图层：复制 SQL View</h2><p>选择现有 SQL View，克隆完整配置并载入主编辑器。此步骤不会写入 GeoServer。</p></div><button type="button" className="button quiet" onClick={onClose} disabled={busy}>关闭</button></header>
    {loading ? <p role="status">正在读取当前数据存储的 SQL View…</p> : <>
      <div className="create-view-target"><span>当前环境 · {profile.name}</span><strong>{profile.workspace} / {profile.store}</strong><span>创建集合</span><code>{buildFeatureTypesCollectionUrl(profile)}</code></div>
      <div className="clone-fields">
        <div className="field clone-source-field"><span>参考 SQL View</span><div className="clone-source-combobox">
          <input aria-label="参考 SQL View" role="combobox" aria-autocomplete="list" aria-expanded={sourceOpen} aria-controls="sql-view-source-options" value={sourceQuery} placeholder="搜索 SQL View 名称" onFocus={() => setSourceOpen(true)} onChange={(event) => { setSourceQuery(event.target.value); setSourceOpen(true); setPreview(false) }} onBlur={() => window.setTimeout(() => setSourceOpen(false), 120)} onKeyDown={(event) => { if (event.key === 'Escape') setSourceOpen(false); if (event.key === 'Enter' && sourceOptions[0]) { event.preventDefault(); setSourceName(sourceOptions[0].name); setSourceQuery(sourceOptions[0].name); setSourceOpen(false); setPreview(false) } }} />
          {sourceOpen && <div id="sql-view-source-options" className="clone-source-options" role="listbox" aria-label="SQL View 搜索结果">{sourceOptions.length ? sourceOptions.map((item) => <button key={item.name} type="button" role="option" aria-selected={item.name === sourceName} onMouseDown={(event) => event.preventDefault()} onClick={() => { setSourceName(item.name); setSourceQuery(item.name); setSourceOpen(false); setPreview(false) }}>{item.name}</button>) : <p>没有匹配的 SQL View</p>}</div>}
        </div></div>
        <label className="field"><span>新 Feature Type 名称</span><input aria-label="新 Feature Type 名称" value={name} onChange={(event) => { setName(event.target.value); setPreview(false) }} placeholder="例如 zhsw_new_mirror" /></label>
      </div>
      <div className="clone-summary"><strong>会复制完整配置</strong><span>SQL、SQL View 参数、keyColumn、几何定义、attributes 和其他元数据会保留；只把图层和 Virtual Table 名称改为新名称。</span>{targetUrl && <><span>目标资源</span><code>{targetUrl}</code></>}</div>
      {error && <p className="create-view-error" role="alert">{error}</p>}
      {typeof draft === 'string' && <p className="create-view-error" role="alert">{draft}</p>}
      {preview && draft && typeof draft !== 'string' && <section className="create-json-preview"><h3>完整副本 JSON（本地草稿）</h3><pre>{JSON.stringify(draft, null, 2)}</pre></section>}
      <footer className="create-view-actions"><button className="button quiet" type="button" disabled={!draft || typeof draft === 'string'} onClick={() => setPreview((value) => !value)}>{preview ? '收起 JSON 预览' : '预览完整副本'}</button><button className="button primary" type="button" disabled={busy || loading || !source || !draft || typeof draft === 'string'} onClick={() => void loadDraft()}>{busy ? '正在备份并载入…' : '备份并载入编辑器'}</button></footer>
      <p className="create-view-note">载入时会重新读取并备份源配置、检查新名称冲突。修改完成后，使用主编辑器的提交按钮首次 POST 创建图层。</p>
    </>}
  </section></div>
}
