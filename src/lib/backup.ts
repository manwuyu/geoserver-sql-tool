import { appDataDir, join } from '@tauri-apps/api/path'
import { mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import type { EnvironmentProfile, GeoServerFeatureType } from './model'

const BACKUP_FOLDER = 'GeoServer SQL 工具/backups'
const PBKDF2_ITERATIONS = 310_000

interface EncryptedEnvironmentBackup {
  format: 'geoserver-encrypted-environment'
  version: 1
  kdf: 'PBKDF2-SHA-256'
  iterations: number
  cipher: 'AES-256-GCM'
  salt: string
  iv: string
  ciphertext: string
}

export interface BackupPaths {
  beforePath: string
  afterPath: string
  verifyPath: string
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

async function deriveKey(passphrase: string, salt: Uint8Array, usages: KeyUsage[]): Promise<CryptoKey> {
  const input = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    input,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  )
}

export async function encryptEnvironmentBackup(profile: EnvironmentProfile, geoServerPassword: string, passphrase: string): Promise<string> {
  if (passphrase.length < 12) throw new Error('加密备份口令至少需要 12 个字符。')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ['encrypt'])
  const payload = JSON.stringify({ profile, geoServerPassword })
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(payload))
  const envelope: EncryptedEnvironmentBackup = {
    format: 'geoserver-encrypted-environment', version: 1, kdf: 'PBKDF2-SHA-256',
    iterations: PBKDF2_ITERATIONS, cipher: 'AES-256-GCM', salt: toBase64(salt), iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  }
  return JSON.stringify(envelope, null, 2)
}

export async function decryptEnvironmentBackup(text: string, passphrase: string): Promise<{ profile: EnvironmentProfile; geoServerPassword: string }> {
  const envelope = JSON.parse(text) as EncryptedEnvironmentBackup
  if (envelope.format !== 'geoserver-encrypted-environment' || envelope.version !== 1 || envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA-256' || envelope.iterations !== PBKDF2_ITERATIONS) {
    throw new Error('加密环境备份格式或算法版本不受支持。')
  }
  try {
    const key = await deriveKey(passphrase, fromBase64(envelope.salt), ['decrypt'])
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) }, key, fromBase64(envelope.ciphertext))
    const decoded = JSON.parse(new TextDecoder().decode(plaintext)) as { profile: EnvironmentProfile; geoServerPassword: string }
    if (!isProfile(decoded.profile) || typeof decoded.geoServerPassword !== 'string') throw new Error('环境备份内容无效。')
    return decoded
  } catch {
    throw new Error('无法解密环境备份。请检查备份口令和文件完整性。')
  }
}

export async function writeJsonBackup(fileName: string, value: unknown): Promise<string> {
  const serialized = JSON.stringify(value, null, 2)
  if (serialized === undefined) throw new Error('备份内容无法转换为 JSON。')
  const path = await writeTextBackup(fileName, `${serialized}\n`)
  // 写完立即回读，确保这份备份可解析，避免出现“显示备份成功但文件不可用”。
  const written = await readTextFile(path)
  const parsed: unknown = JSON.parse(written)
  if (JSON.stringify(parsed) !== JSON.stringify(value)) throw new Error('备份文件回读内容与原始对象不一致。')
  return path
}

export async function writeTextBackup(fileName: string, content: string): Promise<string> {
  const root = await appDataDir()
  const folder = await join(root, BACKUP_FOLDER)
  await mkdir(folder, { recursive: true })
  const path = await join(folder, fileName)
  await writeTextFile(path, content)
  return path
}

export async function readJsonBackup(path: string): Promise<GeoServerFeatureType> {
  const content = await readTextFile(path)
  const parsed: unknown = JSON.parse(content)
  if (!parsed || typeof parsed !== 'object' || !('featureType' in parsed)) throw new Error('备份中缺少 featureType 对象。')
  return parsed as GeoServerFeatureType
}

export function makeBackupPaths(featureType: string, now = new Date()): BackupPaths {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const safeName = featureType.replace(/[^a-zA-Z0-9_-]/g, '_')
  return {
    beforePath: `${safeName}.${stamp}.before.json`,
    afterPath: `${safeName}.${stamp}.after.json`,
    verifyPath: `${safeName}.${stamp}.verify.json`,
  }
}

function isProfile(value: unknown): value is EnvironmentProfile {
  if (!value || typeof value !== 'object') return false
  return ['id', 'name', 'baseUrl', 'username', 'workspace', 'store', 'featureType']
    .every((key) => typeof (value as Record<string, unknown>)[key] === 'string')
}
