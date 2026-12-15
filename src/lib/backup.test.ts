import { beforeEach, describe, expect, it, vi } from 'vitest'

const files = vi.hoisted(() => ({
  content: new Map<string, string>(),
  appDataDir: vi.fn(async () => 'C:/app-data'),
  join: vi.fn(async (...parts: string[]) => parts.join('/')),
  mkdir: vi.fn(async () => undefined),
  readTextFile: vi.fn(async (path: string) => {
    const content = files.content.get(path)
    if (content === undefined) throw new Error('file missing')
    return content
  }),
  writeTextFile: vi.fn(async (path: string, content: string) => { files.content.set(path, content) }),
}))

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: files.appDataDir, join: files.join }))
vi.mock('@tauri-apps/plugin-fs', () => ({ mkdir: files.mkdir, readTextFile: files.readTextFile, writeTextFile: files.writeTextFile }))

import { decryptEnvironmentBackup, encryptEnvironmentBackup, makeBackupPaths, readJsonBackup, writeJsonBackup } from './backup'
import { defaultProfile } from './config'
import { createPlainProfileExport, loadProfiles, PROFILE_STORAGE_KEY, saveProfiles } from './profiles'

describe('environment and GeoServer backups', () => {
  beforeEach(() => localStorage.clear())

  it('persists environment fields but never stores the password in localStorage exports', () => {
    const profiles = [structuredClone(defaultProfile)]
    saveProfiles(profiles)
    expect(loadProfiles()).toEqual(profiles)
    expect(localStorage.getItem(PROFILE_STORAGE_KEY)).not.toContain('password')
    expect(createPlainProfileExport(profiles)).not.toContain('geoServerPassword')
  })

  it('encrypts and restores a profile credential, rejecting a wrong passphrase', async () => {
    const encrypted = await encryptEnvironmentBackup(defaultProfile, 'secret-server-password', 'a-long-local-backup-passphrase')
    expect(encrypted).not.toContain('secret-server-password')
    expect(encrypted).not.toContain(defaultProfile.featureType)
    await expect(decryptEnvironmentBackup(encrypted, 'wrong-local-passphrase'))
      .rejects.toThrow(/无法解密/)
    await expect(decryptEnvironmentBackup(encrypted, 'a-long-local-backup-passphrase'))
      .resolves.toEqual({ profile: defaultProfile, geoServerPassword: 'secret-server-password' })
  })

  it('uses a fresh salt and IV and creates distinct timestamped backup file names', async () => {
    const first = JSON.parse(await encryptEnvironmentBackup(defaultProfile, 'password', 'another-long-backup-passphrase'))
    const second = JSON.parse(await encryptEnvironmentBackup(defaultProfile, 'password', 'another-long-backup-passphrase'))
    expect(first.salt).not.toBe(second.salt)
    expect(first.iv).not.toBe(second.iv)
    const paths = makeBackupPaths(defaultProfile.featureType, new Date('2026-12-15T00:00:00.000Z'))
    expect(paths.beforePath).toMatch(/\.before\.json$/)
    expect(paths.afterPath).toMatch(/\.after\.json$/)
    expect(paths.verifyPath).toMatch(/\.verify\.json$/)
  })

  it('reads back a JSON backup and rejects an unreadable or corrupted backup', async () => {
    files.content.clear()
    const value = { featureType: { name: defaultProfile.featureType } }
    const path = await writeJsonBackup('before.json', value)
    await expect(readJsonBackup(path)).resolves.toEqual(value)

    files.readTextFile.mockImplementationOnce(async () => '{broken')
    await expect(writeJsonBackup('broken.json', value)).rejects.toThrow()
  })
})
