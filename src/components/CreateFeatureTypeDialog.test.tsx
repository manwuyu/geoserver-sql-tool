import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CreateFeatureTypeDialog from './CreateFeatureTypeDialog'
import { defaultProfile } from '../lib/config'

const source = { name: 'source_view', data: { featureType: {
  name: 'source_view', nativeName: 'source_view',
  metadata: { entry: [{ '@key': 'JDBC_VIRTUAL_TABLE', virtualTable: {
    name: 'source_view', sql: 'select id from source', keyColumn: 'id',
    geometry: { name: 'geo_location', type: 'Point', srid: 4326 },
  } }] },
} } }

vi.mock('../lib/create-feature-type', () => ({
  listSqlViewSources: vi.fn(async () => [source]),
  prepareSqlViewDraft: vi.fn(async () => ({ isNewFeatureType: true })),
}))

afterEach(cleanup)

describe('CreateFeatureTypeDialog', () => {
  it('filters source SQL Views by name and uses the matching option', async () => {
    const user = userEvent.setup()
    render(<CreateFeatureTypeDialog profile={defaultProfile} password="pw" onClose={vi.fn()} onLoadDraft={vi.fn()} />)
    await waitFor(() => expect(screen.getByLabelText('参考 SQL View')).toHaveValue('source_view'))
    const sourceField = screen.getByRole('combobox', { name: '参考 SQL View' })
    await user.clear(sourceField)
    await user.type(sourceField, 'source')
    expect(screen.getByRole('option', { name: 'source_view' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'source_view' }))
    expect(sourceField).toHaveValue('source_view')
    expect(sourceField).toHaveAttribute('aria-expanded', 'false')
  })

  it('previews a renamed full copy and loads it into the editor without creating it', async () => {
    const user = userEvent.setup()
    const onLoadDraft = vi.fn()
    render(<CreateFeatureTypeDialog profile={defaultProfile} password="pw" onClose={vi.fn()} onLoadDraft={onLoadDraft} />)
    await waitFor(() => expect(screen.getByLabelText('新 Feature Type 名称')).toHaveValue('source_view_copy'))
    await user.clear(screen.getByLabelText('新 Feature Type 名称'))
    await user.type(screen.getByLabelText('新 Feature Type 名称'), 'target_view')
    await user.click(screen.getByRole('button', { name: '预览完整副本' }))
    expect(await screen.findByText('完整副本 JSON（本地草稿）')).toBeInTheDocument()
    expect(screen.getByText(/"name": "target_view"/)).toBeInTheDocument()
    const load = screen.getByRole('button', { name: '备份并载入编辑器' })
    expect(load).toBeEnabled()
    await user.click(load)
    expect(onLoadDraft).toHaveBeenCalledOnce()
  })
})
