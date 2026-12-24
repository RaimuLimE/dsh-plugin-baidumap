/**
 * Minimal MCP Streamable-HTTP client for Baidu Maps MCP Server.
 *
 * Zero runtime dependencies: uses only Node's built-in `fetch` (>= 22).
 *
 * Endpoint (Streamable HTTP): https://mcp.map.baidu.com/mcp?ak=<AK>
 * Endpoint (SSE, legacy):     https://mcp.map.baidu.com/sse?ak=<AK>
 * Docs:                       https://lbsyun.baidu.com/docs/ai?title=mcpserver/quickstart
 *
 * The client performs the MCP `initialize` handshake lazily (the server may
 * issue an `Mcp-Session-Id` header which is echoed back on later requests),
 * and falls back to stateless JSON-RPC if the handshake is rejected.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_ENDPOINT = 'https://mcp.map.baidu.com/mcp'
export const DEFAULT_TIMEOUT_MS = 30000
const PROTOCOL_VERSION = '2025-03-26'

const HERE = dirname(fileURLToPath(import.meta.url))
const CREDENTIALS_PATH = join(HERE, '..', 'credentials.json')

/**
 * Resolve endpoint / AK / timeout.
 * Priority: explicit override (from the host credentials service) > environment variable > plugin-local credentials.json.
 * Never hardcodes a key in source.
 * @param {string} [apiKeyOverride] AK resolved by the host (credentials service)
 * @returns {{endpoint: string, apiKey: string, timeoutMs: number}}
 */
export function resolveConfig(apiKeyOverride = '') {
  let apiKey = (typeof apiKeyOverride === 'string' && apiKeyOverride.trim()) || ''
  if (!apiKey) {
    apiKey =
      process.env.BAIDU_MAPS_API_KEY ||
      process.env.BAIDU_MAP_API_KEY ||
      process.env.BAIDUMAP_AK ||
      ''
  }
  if (!apiKey) {
    try {
      const creds = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf8'))
      apiKey = creds.apiKey || creds.ak || creds.api_key || ''
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw new Error(`BaiduMap: 无法读取 credentials.json: ${error.message}`)
      }
    }
  }
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    throw new Error(
      'BaiduMap: 缺少百度地图 AK。请在 Harness 的「设置 → 百度地图」里粘贴 AK 并保存，' +
      '或设置环境变量 BAIDU_MAPS_API_KEY，或在插件根目录创建 credentials.json: {"apiKey": "..."}。' +
      'AK 可在 https://lbsyun.baidu.com/apiconsole/key 创建（服务端应用，勾选 MCP）。',
    )
  }
  const trimmed = apiKey.trim()
  let endpoint = (process.env.BAIDU_MAPS_MCP_URL || '').trim()
  if (!endpoint) endpoint = `${DEFAULT_ENDPOINT}?ak=${encodeURIComponent(trimmed)}`
  const parsed = Number(process.env.BAIDU_MAPS_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS
  return { endpoint, apiKey: trimmed, timeoutMs }
}

/**
 * Accept both plain JSON and SSE-framed JSON-RPC responses.
 * @param {string} text raw response body
 * @param {string} contentType response content-type
 * @returns {object} JSON-RPC message
 */
export function parseRpcPayload(text, contentType = '') {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) throw new Error('BaiduMap 返回了空响应')
  const isSse =
    contentType.includes('text/event-stream') ||
    trimmed.startsWith('event:') ||
    trimmed.startsWith('data:')
  if (!isSse) return JSON.parse(trimmed)

  const frames = []
  let data = []
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) data.push(line.slice(5).trim())
    else if (line === '' && data.length > 0) {
      frames.push(data.join('\n'))
      data = []
    }
  }
  if (data.length > 0) frames.push(data.join('\n'))
  for (const frame of frames) {
    if (!frame || frame === '[DONE]') continue
    try {
      const parsed = JSON.parse(frame)
      if (parsed.result !== undefined || parsed.error !== undefined) return parsed
    } catch {
      // keep scanning; SSE may carry keep-alive frames
    }
  }
  throw new Error('BaiduMap SSE 响应中未找到 JSON-RPC 结果')
}

function httpError(status, detail) {
  if (status === 401) {
    return new Error('BaiduMap 401：AK 缺失或无效，请检查 AK 与百度地图开放平台控制台')
  }
  if (status === 403) {
    return new Error('BaiduMap 403：AK 无权限或未开通「MCP」服务。请在控制台为该 AK 勾选 MCP（Streamable HTTP / SSE）服务')
  }
  return new Error(`BaiduMap HTTP ${status}: ${String(detail ?? '').slice(0, 300)}`)
}

/** Thin MCP Streamable-HTTP client. */
export class BaiduMapsMcpClient {
  /**
   * @param {{endpoint: string, apiKey: string, timeoutMs: number}} config
   * @param {typeof fetch} fetchImpl injectable for tests
   */
  constructor(config = resolveConfig(), fetchImpl = fetch) {
    this.endpoint = config.endpoint
    this.apiKey = config.apiKey
    this.timeoutMs = config.timeoutMs
    this.fetchImpl = fetchImpl
    this.sessionId = undefined
    this.nextId = 0
    this.initPromise = undefined
  }

  /**
   * Send one JSON-RPC request / notification.
   * @param {string} method
   * @param {object} [params]
   * @param {{notify?: boolean}} [options]
   * @returns {Promise<object|undefined>} the `result` field (undefined for notifications)
   */
  async rpc(method, params, options = {}) {
    const notify = options.notify === true
    const body = { jsonrpc: '2.0', method }
    if (!notify) body.id = ++this.nextId
    if (params !== undefined) body.params = params

    let response
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/event-stream',
          ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new Error(`BaiduMap 请求超时（${this.timeoutMs} ms）`)
      }
      throw new Error(`BaiduMap 网络请求失败: ${error.message}`)
    }

    const session = response.headers?.get?.('mcp-session-id')
    if (session) this.sessionId = session

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw httpError(response.status, detail)
    }
    if (notify || response.status === 202 || response.status === 204) return undefined

    const text = await response.text()
    if (!text.trim()) return undefined
    let payload
    try {
      payload = parseRpcPayload(text, response.headers?.get?.('content-type') || '')
    } catch (error) {
      throw new Error(`BaiduMap 响应解析失败: ${error.message}; 原文=${text.slice(0, 200)}`)
    }
    if (payload.error) {
      throw new Error(`BaiduMap MCP 错误 ${payload.error.code}: ${payload.error.message}`)
    }
    if (payload.result === undefined) {
      throw new Error('BaiduMap 响应缺少 result 字段')
    }
    return payload.result
  }

  /** Lazy MCP handshake; failures fall back to stateless calls. */
  async ensureInitialized() {
    if (this.initPromise) return this.initPromise
    this.initPromise = (async () => {
      try {
        await this.rpc('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'dsh-plugin-baidumap', version: '1.0.0' },
        })
      } catch {
        // Stateless JSON-RPC fallback: many remote MCP servers answer without initialize.
      }
      try {
        await this.rpc('notifications/initialized', undefined, { notify: true })
      } catch {
        // ignore
      }
    })()
    return this.initPromise
  }

  /** Reset session state after the server dropped it. */
  resetSession() {
    this.sessionId = undefined
    this.initPromise = undefined
  }

  /** @returns {Promise<Array<object>>} tool definitions (protocol-level, free) */
  async listTools() {
    await this.ensureInitialized()
    const result = await this.rpc('tools/list', {})
    return Array.isArray(result.tools) ? result.tools : []
  }

  /**
   * @param {string} name upstream MCP tool name (e.g. map_geocode)
   * @param {object} args upstream arguments
   * @returns {Promise<{text: string, isError: boolean, raw: object}>}
   */
  async callTool(name, args = {}) {
    await this.ensureInitialized()
    let result
    try {
      result = await this.rpc('tools/call', { name, arguments: args })
    } catch (error) {
      // Session expired / server restarted: re-initialize once and retry.
      if (/HTTP (400|404)/.test(error.message)) {
        this.resetSession()
        await this.ensureInitialized()
        result = await this.rpc('tools/call', { name, arguments: args })
      } else {
        throw error
      }
    }
    const parts = Array.isArray(result.content) ? result.content : []
    let text = parts
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
    if (!text && result.structuredContent !== undefined) {
      text = JSON.stringify(result.structuredContent)
    }
    if (!text) text = JSON.stringify(result)
    return { text, isError: result.isError === true, raw: result }
  }
}
