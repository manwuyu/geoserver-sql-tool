import { defaultProfile } from './config'
import type { EnvironmentProfile } from './model'

export const PROFILE_STORAGE_KEY = 'geoserver-sql-tool:profiles:v1'

export function loadProfiles(storage: Storage = localStorage): EnvironmentProfile[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PROFILE_STORAGE_KEY) ?? 'null')
    if (Array.isArray(parsed) && parsed.length && parsed.every(isProfile)) return parsed
  } catch {
    // 配置损坏时回到安全的默认环境，不让启动失败。
  }
  return [structuredClone(defaultProfile)]
}

export function saveProfiles(profiles: EnvironmentProfile[], storage: Storage = localStorage): void {
  storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles))
}

export function createPlainProfileExport(profiles: EnvironmentProfile[]): string {
  return JSON.stringify({ format: 'geoserver-environments', version: 1, profiles }, null, 2)
}

export function parsePlainProfileImport(text: string): EnvironmentProfile[] {
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || !('profiles' in parsed) || !Array.isArray(parsed.profiles) || !parsed.profiles.every(isProfile)) {
    throw new Error('环境备份格式无效。')
  }
  return parsed.profiles
}

function isProfile(value: unknown): value is EnvironmentProfile {
  if (!value || typeof value !== 'object') return false
  return ['id', 'name', 'baseUrl', 'username', 'workspace', 'store', 'featureType']
    .every((key) => typeof (value as Record<string, unknown>)[key] === 'string')
}
