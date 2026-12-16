import type { JdbcVirtualTable } from '../lib/model'
import { virtualTableGeometryLabel, virtualTableParameters } from '../lib/feature-type'

interface Props {
  sql: string
  originalSql: string
  virtualTable: JdbcVirtualTable
  error: string
  checked: boolean
  busy: boolean
  onChange(sql: string): void
  onCheck(): void
  onPut(): void
  onRestore(): void
  onImport(): void
  onExport(): void
  onDatePreview(): void
}

export default function SqlEditor(props: Props) {
  const parameters = virtualTableParameters(props.virtualTable)
  const changed = props.sql !== props.originalSql
  const canPut = props.checked && changed && !props.error && !props.busy
  return (
    <section className="sql-panel" aria-labelledby="sql-title">
      <div className="panel-heading sql-heading">
        <div>
          <p className="eyebrow">步骤 2 · 仅修改 SQL 字段</p>
          <h2 id="sql-title">编辑 SQL View</h2>
        </div>
        <span className="sql-view-name">{props.virtualTable.name}</span>
      </div>

      <div className="sql-meta">
        <span>几何字段 <strong>{virtualTableGeometryLabel(props.virtualTable)}</strong></span>
        <span>参数 {parameters.length}</span>
        <div className="parameter-list" aria-label="Virtual Table 参数">
          {parameters.map((parameter, index) => <code key={parameter.name ?? index}>{`%${parameter.name ?? '未命名'}%`}</code>)}
          {!parameters.length && <span>无</span>}
        </div>
      </div>

      <label className="sr-only" htmlFor="sql-query">SQL 查询</label>
      <textarea id="sql-query" aria-label="SQL 查询" className="sql-editor" spellCheck={false} value={props.sql} onChange={(event) => props.onChange(event.target.value)} />
      <div className="sql-tools">
        <div>
          <button className="button quiet" type="button" onClick={props.onRestore}>恢复本次读取 SQL</button>
          <button className="button quiet" type="button" onClick={props.onImport}>载入 SQL</button>
          <button className="button quiet" type="button" onClick={props.onExport}>导出 SQL</button>
          <button className="button quiet" type="button" onClick={props.onDatePreview}>时间字段格式辅助</button>
        </div>
        <div>
          <button className="button secondary" type="button" disabled={!changed || props.busy} onClick={props.onCheck}>检查修改</button>
          <button className="button danger" type="button" disabled={!canPut} onClick={props.onPut}>PUT 完整配置</button>
        </div>
      </div>

      <div className={`validation-state ${props.error ? 'state-error' : props.checked ? 'state-valid' : 'state-idle'}`} role="status">
        <span className="state-dot" aria-hidden="true" />
        {props.error || (props.checked ? 'SQL 参数检查通过，可以查看差异并确认更新。' : changed ? '修改尚未检查；检查通过后才能更新。' : '尚未修改 SQL。')}
      </div>

      {changed && <div className="diff-panel" aria-label="SQL 修改对比">
        <div><span className="diff-label">原 SQL</span><pre>{props.originalSql}</pre></div>
        <div><span className="diff-label">新 SQL</span><pre>{props.sql}</pre></div>
      </div>}
    </section>
  )
}
