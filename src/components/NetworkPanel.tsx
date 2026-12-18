import { useEffect, useMemo, useState } from 'react'
import { buildCurlCommand, clearNetworkLog, readNetworkLog, subscribeNetworkLog, type NetworkEntry } from '../lib/network-log'
import './network.css'

function formatBody(value: string | undefined): string {
  if (!value) return '(empty)'
  try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
}

function displayTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour12: false })
}

export default function NetworkPanel() {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<NetworkEntry[]>(readNetworkLog)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [filter, setFilter] = useState('')
  const [failuresOnly, setFailuresOnly] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => subscribeNetworkLog(() => setEntries(readNetworkLog())), [])

  const visibleEntries = useMemo(() => entries.filter((entry) => {
    if (failuresOnly && !entry.error && (entry.status ?? 0) < 400) return false
    const needle = filter.trim().toLowerCase()
    return !needle || `${entry.method} ${entry.url} ${entry.status ?? ''}`.toLowerCase().includes(needle)
  }), [entries, failuresOnly, filter])
  const selected = visibleEntries.find((entry) => entry.id === selectedId) ?? visibleEntries[0]

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      setNotice(`${label}已复制到剪贴板。`)
    } catch {
      setNotice('剪贴板写入失败，请检查 WebView 的剪贴板权限。')
    }
  }

  return <>
    <button className="button quiet network-launch" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="network-panel">
      Network <span className="network-count">{entries.length}</span>
    </button>
    {open && <aside id="network-panel" className="network-panel" aria-label="Network 请求检查器">
      <header className="network-panel-header"><div><p className="eyebrow">GEO SERVER REQUESTS</p><h2>Network</h2><p>仅保存在当前运行会话；最多保留最近 100 条请求。</p></div><button className="button quiet" type="button" onClick={() => { clearNetworkLog(); setSelectedId(null); setNotice('请求记录已清空。') }}>清空</button><button className="button quiet" type="button" aria-label="关闭 Network 面板" onClick={() => setOpen(false)}>关闭</button></header>
      <div className="network-toolbar"><input aria-label="筛选网络请求" placeholder="按 URL 或方法筛选" value={filter} onChange={(event) => setFilter(event.target.value)} /><label><input type="checkbox" checked={failuresOnly} onChange={(event) => setFailuresOnly(event.target.checked)} />仅显示失败</label></div>
      <div className="network-content">
        <nav className="network-request-list" aria-label="请求列表">
          {visibleEntries.length === 0 ? <p className="network-empty">没有匹配的请求。</p> : visibleEntries.map((entry) => <button type="button" className={`network-request-row ${selected?.id === entry.id ? 'selected' : ''}`} key={entry.id} onClick={() => setSelectedId(entry.id)}>
            <span className={`network-method method-${entry.method.toLowerCase()}`}>{entry.method}</span><span className="network-request-summary"><strong>{entry.url.split('/').at(-1)?.split('?')[0] || entry.url}</strong><small>{entry.url}</small></span><span className={`network-status ${(entry.error || (entry.status ?? 0) >= 400) ? 'failed' : 'success'}`}>{entry.status ?? 'ERR'}</span><time>{entry.durationMs} ms</time>
          </button>)}
        </nav>
        {selected && <section className="network-details" aria-label="请求详情">
          <div className="network-detail-title"><div><span className={`network-method method-${selected.method.toLowerCase()}`}>{selected.method}</span><strong>{selected.status ?? selected.error ?? 'Request'}</strong><span>{displayTime(selected.startedAt)} · {selected.durationMs} ms</span></div><div className="network-detail-actions"><button className="button quiet" type="button" onClick={() => void copy(selected.url, '请求 URL')}>复制 URL</button><button className="button primary" type="button" onClick={() => { try { void copy(buildCurlCommand(selected), 'Bash/curl 命令') } catch (error) { setNotice(error instanceof Error ? error.message : '无法生成 Bash 命令。') } }}>复制 Bash/curl</button></div></div>
          {notice && <p className="network-notice" role="status">{notice}</p>}
          {selected.error && <p className="network-error">{selected.error}</p>}
          {selected.copyBodyUnavailable && <p className="network-error">请求正文超过 2 MiB，未保留在 Network 记录中，因此不能复制完整命令。</p>}
          <details open><summary>Headers / 请求信息</summary><dl><div><dt>Request URL</dt><dd><code>{selected.url}</code></dd></div><div><dt>Request Method</dt><dd>{selected.method}</dd></div><div><dt>Status Code</dt><dd>{selected.status ?? '无响应'}</dd></div><div><dt>Authorization</dt><dd>Basic Auth（密码已隐藏；Bash 命令会在终端提示输入）</dd></div></dl></details>
          {selected.requestBody && <details><summary>Request Payload</summary><pre>{formatBody(selected.requestBody)}</pre></details>}
          <details><summary>Response {selected.responseTruncated ? '(显示前 64 KiB)' : ''}</summary><pre>{formatBody(selected.responseBody)}</pre></details>
          <p className="network-privacy-note">请求记录只驻留内存，关闭应用后清除。响应正文最多保留 64 KiB；复制命令不包含密码。</p>
        </section>}
      </div>
    </aside>}
  </>
}
