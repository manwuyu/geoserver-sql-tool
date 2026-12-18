import type { JdbcVirtualTable } from '../lib/model'
import { useState } from 'react'
import { virtualTableGeometryLabel } from '../lib/feature-type'
import type { JdbcParameter } from '../lib/model'

interface Props {
  sql: string
  originalSql: string
  virtualTable: JdbcVirtualTable
  parameters: JdbcParameter[]
  error: string
  checked: boolean
  busy: boolean
  hasChanges: boolean
  onChange(sql: string): void
  onCheck(): void
  onPut(): void
  submitLabel?: string
  onRestore(): void
  onImport(): void
  onExport(): void
  onDatePreview(): void
  advertised: boolean
  onAdvertisedChange(value: boolean): void
  keyColumn: string
  onKeyColumnChange(value: string): void
  geometryName: string
  onGeometryNameChange(value: string): void
  geometryType: string
  onGeometryTypeChange(value: string): void
  geometrySrid: string
  onGeometrySridChange(value: string): void
  onParametersChange(parameters: JdbcParameter[]): void
}

export default function SqlEditor(props: Props) {
  const [selectedParameters, setSelectedParameters] = useState<number[]>([])
  const parameters = props.parameters
  const changed = props.hasChanges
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
      </div>

      <section className="sql-parameters" aria-labelledby="sql-parameters-title">
        <div className="sql-parameters-heading">
          <div><h3 id="sql-parameters-title">SQL 视图的参数</h3><span>SQL 中的 %参数名% 必须在此定义</span></div>
          <div className="sql-parameter-actions">
            <button className="button quiet" type="button" disabled={props.busy} onClick={() => props.onParametersChange([...parameters, { name: '', defaultValue: '', regexpValidator: '' }])}>添加参数</button>
            <button className="button quiet" type="button" disabled={props.busy || selectedParameters.length === 0} onClick={() => { props.onParametersChange(parameters.filter((_parameter, index) => !selectedParameters.includes(index))); setSelectedParameters([]) }}>删除所选</button>
          </div>
        </div>
        <div className="sql-parameter-table" role="table" aria-label="SQL 视图参数列表">
          <div className="sql-parameter-row sql-parameter-header" role="row"><span role="columnheader">选择</span><span role="columnheader">名称</span><span role="columnheader">默认值</span><span role="columnheader">验证的正则表达式</span></div>
          {parameters.map((parameter, index) => <div className="sql-parameter-row" role="row" key={`${parameter.name ?? 'parameter'}-${index}`}>
            <label className="parameter-select" role="cell"><input type="checkbox" aria-label={`选择参数 ${parameter.name || index + 1}`} checked={selectedParameters.includes(index)} onChange={(event) => setSelectedParameters((selected) => event.target.checked ? [...selected, index] : selected.filter((item) => item !== index))} /></label>
            <div className="parameter-name-cell" role="cell"><label className="sr-only" htmlFor={`parameter-name-${index}`}>参数名称 {index + 1}</label>
              <input id={`parameter-name-${index}`} aria-label={`参数名称 ${index + 1}`} value={parameter.name ?? ''} placeholder="例如 tenantId" onChange={(event) => props.onParametersChange(parameters.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
              {parameter.name && <code>{`%${parameter.name}%`}</code>}
            </div>
            <label className="sr-only" htmlFor={`parameter-default-${index}`}>参数默认值 {index + 1}</label>
            <input id={`parameter-default-${index}`} role="cell" aria-label={`参数默认值 ${index + 1}`} value={parameter.defaultValue ?? ''} placeholder="请输入默认值" onChange={(event) => props.onParametersChange(parameters.map((item, itemIndex) => itemIndex === index ? { ...item, defaultValue: event.target.value } : item))} />
            <label className="sr-only" htmlFor={`parameter-regexp-${index}`}>参数正则表达式 {index + 1}</label>
            <input id={`parameter-regexp-${index}`} role="cell" aria-label={`参数正则表达式 ${index + 1}`} value={typeof parameter.regexpValidator === 'string' ? parameter.regexpValidator : typeof parameter.regexp === 'string' ? parameter.regexp : ''} placeholder="例如 ^[\\w\\d\\s]+$" onChange={(event) => props.onParametersChange(parameters.map((item, itemIndex) => {
              if (itemIndex !== index) return item
              if (typeof item.regexpValidator === 'string') return { ...item, regexpValidator: event.target.value }
              if (typeof item.regexp === 'string') return { ...item, regexp: event.target.value }
              return { ...item, regexpValidator: event.target.value }
            }))} />
          </div>)}
          {parameters.length === 0 && <p className="sql-parameters-empty">还没有参数。SQL 使用 %参数名% 时，请先添加对应定义。</p>}
        </div>
      </section>

      <section className="feature-metadata-fields" aria-label="Feature Type 元数据">
        <div className="metadata-heading">
          <div><strong>图层属性</strong><span>从当前配置读取，可按需调整</span></div>
          <label className="metadata-publish"><input aria-label="advertised 对外发布" type="checkbox" checked={props.advertised} onChange={(event) => props.onAdvertisedChange(event.target.checked)} /><span>对外发布</span></label>
        </div>
        <div className="metadata-grid">
          <label className="field"><span>主键字段 <code>keyColumn</code></span><input aria-label="keyColumn" value={props.keyColumn} onChange={(event) => props.onKeyColumnChange(event.target.value)} placeholder="例如 id" /></label>
          <label className="field"><span>几何字段名</span><input aria-label="geo_location 几何字段名" value={props.geometryName} onChange={(event) => props.onGeometryNameChange(event.target.value)} placeholder="例如 geo_location" /></label>
          <label className="field"><span>几何类型</span><select aria-label="geo_location 类型" value={props.geometryType} onChange={(event) => props.onGeometryTypeChange(event.target.value)}><option value="">请选择类型</option>{['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'Geometry'].map((type) => <option key={type}>{type}</option>)}</select></label>
          <label className="field"><span>坐标系 <code>SRID</code></span><input aria-label="geo_location SRID" inputMode="numeric" value={props.geometrySrid} onChange={(event) => props.onGeometrySridChange(event.target.value.replace(/\D/g, ''))} placeholder="例如 4326" /></label>
        </div>
      </section>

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
          <button className="button danger" type="button" disabled={!canPut} onClick={props.onPut}>{props.submitLabel ?? 'PUT 完整配置'}</button>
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
