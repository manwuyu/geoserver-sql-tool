import type { GeoServerRequest, GeoServerResponse } from './model'

const MAX_ENTRIES = 100
const MAX_RESPONSE_CHARS = 64 * 1024
const MAX_COPY_BODY_CHARS = 512 * 1024

export interface NetworkEntry {
  id: number
  startedAt: number
  durationMs: number
  method: GeoServerRequest['method']
  url: string
  username: string
  status?: number
  requestBody?: string
  responseBody?: string
  responseTruncated?: boolean
  copyBodyUnavailable?: boolean
  error?: string
}

const entries: NetworkEntry[] = []
const listeners = new Set<() => void>()
let nextId = 1

function notify(): void { listeners.forEach((listener) => listener()) }

export function subscribeNetworkLog(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readNetworkLog(): NetworkEntry[] { return [...entries] }

export function clearNetworkLog(): void {
  entries.splice(0, entries.length)
  notify()
}

function shorten(value: string | undefined, limit: number): { value?: string; truncated: boolean } {
  if (value == null) return { truncated: false }
  return value.length > limit ? { value: value.slice(0, limit), truncated: true } : { value, truncated: false }
}

export function appendNetworkEntry(request: GeoServerRequest, result: GeoServerResponse | Error, startedAt: number, durationMs: number): void {
  const isError = result instanceof Error
  const response = isError ? undefined : result
  const responsePreview = shorten(response?.body, MAX_RESPONSE_CHARS)
  entries.unshift({
    id: nextId++, startedAt, durationMs, method: request.method, url: request.url,
    username: request.username, status: response?.status,
    requestBody: request.body?.length && request.body.length <= MAX_COPY_BODY_CHARS ? request.body : undefined,
    copyBodyUnavailable: Boolean(request.body && request.body.length > MAX_COPY_BODY_CHARS),
    responseBody: responsePreview.value, responseTruncated: responsePreview.truncated,
    error: isError ? result.message : undefined,
  })
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES
  notify()
}

function shellQuote(value: string): string { return `'${value.replace(/'/g, `'"'"'`)}'` }

export function buildCurlCommand(entry: NetworkEntry): string {
  const lines = [
    `GS_USER=${shellQuote(entry.username)}`,
    "read -rsp 'GeoServer password: ' GS_PASSWORD; printf '\\n'",
    [
      `curl -sS -u "$GS_USER:$GS_PASSWORD" -X ${shellQuote(entry.method)} \\`,
      `  ${shellQuote(entry.url)}`,
    ].join('\n'),
  ]
  if (entry.requestBody) {
    if (entry.copyBodyUnavailable) throw new Error('请求正文超过 2 MiB，当前版本不复制超大请求正文。')
    let delimiter = 'GEOSERVER_REQUEST_JSON'
    while (entry.requestBody.split(/\r?\n/).includes(delimiter)) delimiter += '_END'
    lines[2] = [
      `curl -sS -u "$GS_USER:$GS_PASSWORD" -X ${shellQuote(entry.method)} \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  --data-binary @- ${shellQuote(entry.url)} <<'${delimiter}'`,
      entry.requestBody,
      delimiter,
    ].join('\n')
  } else if (entry.copyBodyUnavailable) {
    throw new Error('请求正文超过 2 MiB，当前版本不复制超大请求正文。')
  }
  lines.push('unset GS_PASSWORD')
  return lines.join('\n')
}
