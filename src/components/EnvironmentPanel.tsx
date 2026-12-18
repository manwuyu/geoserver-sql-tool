import { useState } from 'react'
import type { EnvironmentProfile } from '../lib/model'

interface Props {
  profiles: EnvironmentProfile[]
  selectedId: string
  password: string
  busy: boolean
  onSelect(id: string): void
  onChange(profile: EnvironmentProfile): void
  onPassword(value: string): void
  onAdd(): void
  onRemove(): void
  onRead(): void
  onSave(): void
  onExportPlain(): void
  onImportPlain(): void
  onExportEncrypted(): void
  onImportEncrypted(): void
  onLoadFeatureTypes(): void
}

export default function EnvironmentPanel(props: Props) {
  const profile = props.profiles.find((item) => item.id === props.selectedId) ?? props.profiles[0]
  const [showPassword, setShowPassword] = useState(false)
  const [featureTypeOpen, setFeatureTypeOpen] = useState(false)
  if (!profile) return null

  const featureTypeQuery = profile.featureType.trim().toLocaleLowerCase()
  const featureTypeOptions = (profile.featureTypes ?? [])
    .filter((name) => name.toLocaleLowerCase().includes(featureTypeQuery))
    .slice(0, 100)

  function update(key: keyof EnvironmentProfile, value: string) {
    props.onChange({ ...profile, [key]: value })
  }

  return (
    <section className="environment-panel" aria-labelledby="environment-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">连接目标</p>
          <h2 id="environment-title">GeoServer 环境</h2>
        </div>
        <div className="profile-actions">
          <label className="sr-only" htmlFor="environment-select">环境</label>
          <select id="environment-select" aria-label="环境" value={profile.id} onChange={(event) => props.onSelect(event.target.value)}>
            {props.profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <button className="button quiet" type="button" onClick={props.onAdd}>新增环境</button>
          <button className="button secondary" type="button" disabled={props.busy} onClick={props.onSave}>保存环境</button>
          <button className="button quiet" type="button" disabled={props.profiles.length <= 1} onClick={props.onRemove}>删除</button>
        </div>
      </div>

      <div className="environment-fields">
        <label className="field field-wide"><span>环境名称</span><input value={profile.name} onChange={(event) => update('name', event.target.value)} /></label>
        <label className="field field-wide"><span>GeoServer 地址</span><input spellCheck={false} value={profile.baseUrl} onChange={(event) => update('baseUrl', event.target.value)} /></label>
        <label className="field"><span>工作区</span><input value={profile.workspace} onChange={(event) => update('workspace', event.target.value)} /></label>
        <label className="field"><span>数据存储</span><input value={profile.store} onChange={(event) => update('store', event.target.value)} /></label>
        <div className="field field-wide feature-type-field"><span>Feature Type</span><div className="feature-type-control"><div className="feature-type-combobox"><input aria-label="Feature Type" role="combobox" list={`feature-types-${profile.id}`} aria-expanded={featureTypeOpen} aria-controls={`feature-type-options-${profile.id}`} spellCheck={false} value={profile.featureType} onFocus={() => setFeatureTypeOpen(true)} onChange={(event) => { update('featureType', event.target.value); setFeatureTypeOpen(true) }} onBlur={() => { window.setTimeout(() => setFeatureTypeOpen(false), 120); const value = profile.featureType.trim(); if (value && !profile.featureTypes?.includes(value)) props.onChange({ ...profile, featureTypes: [...(profile.featureTypes ?? []), value] }) }} /><datalist id={`feature-types-${profile.id}`}>{[...new Set([profile.featureType, ...(profile.featureTypes ?? [])])].map((name) => <option key={name} value={name} />)}</datalist>{featureTypeOpen && featureTypeOptions.length > 0 && <div id={`feature-type-options-${profile.id}`} className="feature-type-options" role="listbox" aria-label="Feature Type 搜索结果">{featureTypeOptions.map((name) => <button type="button" role="option" aria-selected={name === profile.featureType} key={name} onMouseDown={(event) => event.preventDefault()} onClick={() => { props.onChange({ ...profile, featureType: name }); setFeatureTypeOpen(false) }}>{name}</button>)}</div>}</div><button className="button quiet feature-type-refresh" type="button" disabled={props.busy} onClick={props.onLoadFeatureTypes}>刷新图层列表</button></div></div>
        <label className="field"><span>用户名</span><input autoComplete="username" value={profile.username} onChange={(event) => update('username', event.target.value)} /></label>
        <label className="field"><span>GeoServer 密码</span><span className="password-control"><input aria-label="GeoServer 密码" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={props.password} onChange={(event) => props.onPassword(event.target.value)} /><button type="button" className="reveal-button" aria-label={showPassword ? '隐藏密码' : '显示密码'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? '隐藏' : '显示'}</button></span></label>
      </div>

      <p className="security-note"><span aria-hidden="true">!</span> 点击“保存环境”可在 Windows 本机加密记住密码；HTTP 内网连接不加密，敏感环境建议配置 HTTPS。</p>
      <div className="environment-footer">
        <div className="backup-actions" aria-label="环境备份">
          <button className="button quiet" type="button" onClick={props.onExportPlain}>导出环境参数</button>
          <button className="button quiet" type="button" onClick={props.onImportPlain}>导入环境参数</button>
          <button className="button quiet" type="button" onClick={props.onExportEncrypted}>加密备份（含密码）</button>
          <button className="button quiet" type="button" onClick={props.onImportEncrypted}>导入加密备份</button>
        </div>
        <button className="button primary" type="button" disabled={props.busy} onClick={props.onRead}>读取完整配置并备份</button>
      </div>
    </section>
  )
}
