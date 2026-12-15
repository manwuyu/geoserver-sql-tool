interface Props {
  tenantId: string
  busy: boolean
  result?: { status: number; body: string; url: string }
  onTenantId(value: string): void
  onRun(): void
}

export default function VerificationPanel(props: Props) {
  return (
    <section className="verification-panel" aria-labelledby="verification-title">
      <div className="panel-heading">
        <div><p className="eyebrow">步骤 4 · 主动运行</p><h2 id="verification-title">WFS GeoJSON 验证</h2></div>
        <span className="optional-tag">可选</span>
      </div>
      <div className="wfs-controls">
        <label className="field"><span>tenantId</span><input value={props.tenantId} onChange={(event) => props.onTenantId(event.target.value)} placeholder="输入租户 ID" /></label>
        <button className="button secondary" type="button" disabled={props.busy || !props.tenantId.trim()} onClick={props.onRun}>运行 WFS 检查</button>
      </div>
      {props.result && <div className="wfs-result" aria-live="polite">
        <div className="result-status"><span>HTTP {props.result.status}</span><code>GET</code></div>
        <p className="request-url">{props.result.url}</p>
        <pre>{props.result.body}</pre>
      </div>}
    </section>
  )
}
