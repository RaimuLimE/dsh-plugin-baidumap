/**
 * dsh-plugin-baidumap — the Cordis plugin.
 *
 * Exposes the Baidu Maps MCP Server tools to a DeepSeek Harness agent as
 * `bdm_*` tools. Host-only, zero runtime dependencies (Node built-ins only).
 *
 * Upstream docs: https://lbsyun.baidu.com/docs/ai?title=mcpserver/quickstart
 * Endpoint:      https://mcp.map.baidu.com/mcp?ak=<AK>  (Streamable HTTP)
 * Auth:          AK in the query string. Resolution order:
 *                1) Harness credentials store (Settings → 百度地图, ref BAIDU_MAPS_API_KEY)
 *                2) environment variable BAIDU_MAPS_API_KEY (also resolved through the credentials service)
 *                3) plugin-local credentials.json
 *
 * Optional environment overrides:
 *   BAIDU_MAPS_API_KEY      Baidu Maps AK
 *   BAIDU_MAPS_MCP_URL      override the full MCP endpoint (e.g. .../sse?ak=...)
 *   BAIDU_MAPS_TIMEOUT_MS   per-call timeout (default 30000)
 */
import { BaiduMapsMcpClient, resolveConfig } from './mcp.js'
import { defineTool } from './tool.js'

export const name = 'tool-baidumap'

/** `tools` is the only required service; credentials and the prompt registry are optional. */
export const inject = ['tools']

const AK_REFS = ['BAIDU_MAPS_API_KEY', 'BAIDU_MAP_API_KEY', 'BAIDUMAP_AK']

/**
 * Resolve runtime config, preferring the Harness credentials service so a value
 * saved from the Settings page takes effect on the next call without a restart.
 * @param {object} ctx host context
 * @returns {Promise<{endpoint: string, apiKey: string, timeoutMs: number}>}
 */
async function resolveRuntimeConfig(ctx) {
  const credentials = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  if (credentials && typeof credentials.resolve === 'function') {
    for (const ref of AK_REFS) {
      try {
        const resolved = await credentials.resolve(ref)
        if (resolved && typeof resolved.value === 'string' && resolved.value.trim()) {
          return resolveConfig(resolved.value)
        }
      } catch {
        // try the next reference / fall through to the legacy sources
      }
    }
  }
  return resolveConfig()
}

const PROMPT_SECTION_ORDER = 122
const MAX_TEXT_CHARS = 16000

const MODEL_TRANSIT = ['driving', 'walking', 'riding', 'transit']
const MODEL_SIMPLE = ['driving', 'walking', 'riding']
const LATLNG_DESC = '纬经度坐标，格式 "lat,lng"（纬度在前，百度 BD09 坐标系）。'

/**
 * Static tool catalogue: dsh-facing name -> upstream MCP tool + JSON Schema.
 * Parameter names are kept identical to the upstream inputSchema on purpose.
 * @type {Array<{dshName: string, mcpName: string, description: string, parameters: object}>}
 */
export const TOOL_SPECS = [
  {
    dshName: 'bdm_geocode',
    mcpName: 'map_geocode',
    description: '地理编码：把地址/地点名解析为百度经纬度坐标。地址越完整越准。返回 location（lat/lng）。',
    parameters: {
      address: { type: 'string', required: true, description: '地址信息，如 "上海市徐汇区漕宝路261号"。' },
      is_china: { type: 'boolean', description: '地址是否在中国大陆以外地区，默认 true。' },
    },
  },
  {
    dshName: 'bdm_reverse_geocode',
    mcpName: 'map_reverse_geocode',
    description: '逆地理编码：根据经纬度获取地址描述、行政区划、道路与周边 POI。',
    parameters: {
      latitude: { type: 'number', required: true, description: '纬度。' },
      longitude: { type: 'number', required: true, description: '经度。' },
    },
  },
  {
    dshName: 'bdm_search_places',
    mcpName: 'map_search_places',
    description: '地点检索：按关键词/类型检索城市内或圆形区域内的 POI（如漫展场馆、商场）。',
    parameters: {
      query: { type: 'string', description: '检索关键词，多个用英文逗号隔开，如 "国家会展中心"。' },
      tag: { type: 'string', description: '类型偏好，如 "美食" 或 "美食,酒店"。' },
      region: { type: 'string', description: '行政区划，城市名或城市 code，如 "上海市" 或 "上海"。' },
      location: { type: 'string', description: '圆形检索中心点，格式 "lat,lng"。' },
      radius: { type: 'number', description: '圆形检索半径（米）。' },
      is_china: { type: 'boolean', description: '是否在中国大陆以外地区，默认 true。' },
    },
  },
  {
    dshName: 'bdm_place_details',
    mcpName: 'map_place_details',
    description: '地点详情：按 POI 的 uid 查询评分、营业时间、地址、坐标等详情。',
    parameters: {
      uid: { type: 'string', required: true, description: 'POI 的唯一标识（来自地点检索结果）。' },
      is_china: { type: 'boolean', description: '是否在中国大陆以外地区，默认 true。' },
    },
  },
  {
    dshName: 'bdm_directions',
    mcpName: 'map_directions',
    description: '路线规划：起终点可传地址名或 "lat,lng"，支持驾车/步行/骑行/公交（model="transit"）。返回 steps、distance、duration 等。查公交换乘务必用 transit。',
    parameters: {
      origin: { type: 'string', required: true, description: '起点位置名称或 "lat,lng"。' },
      destination: { type: 'string', required: true, description: '终点位置名称或 "lat,lng"。' },
      model: { type: 'string', enum: MODEL_TRANSIT, description: '出行类型：driving（默认）/ walking / riding / transit（公交地铁）。' },
      is_china: { type: 'boolean', description: '是否在中国大陆以外地区，默认 true。' },
    },
  },
  {
    dshName: 'bdm_directions_matrix',
    mcpName: 'map_directions_matrix',
    description: '批量算路：多起点多终点计算距离与耗时，支持 driving/walking/riding（不支持公交）。',
    parameters: {
      origins: { type: 'string', required: true, description: '起点纬经度列表，格式 "lat,lng|lat,lng"。' },
      destinations: { type: 'string', required: true, description: '终点纬经度列表，格式 "lat,lng|lat,lng"。' },
      model: { type: 'string', enum: MODEL_SIMPLE, description: '算路类型：driving（默认）/ walking / riding。' },
    },
  },
  {
    dshName: 'bdm_weather',
    mcpName: 'map_weather',
    description: '天气查询：按行政区划编码或经纬度查询实时天气与未来 5 天预报。',
    parameters: {
      district_id: { type: 'string', description: '行政区划编码（adcode），如 "310104"。' },
      location: { type: 'string', description: '经纬度坐标，格式 "lng,lat"（注意经度在前）。' },
      is_china: { type: 'boolean', description: '是否在中国大陆以外地区，默认 true。' },
    },
  },
  {
    dshName: 'bdm_ip_location',
    mcpName: 'map_ip_location',
    description: 'IP 定位：根据 IP（或本机 IP）获取所在城市与城市中心坐标。',
    parameters: {
      ip: { type: 'string', description: '可选。要定位的 IP 地址，留空则定位本机 IP。' },
    },
  },
  {
    dshName: 'bdm_road_traffic',
    mcpName: 'map_road_traffic',
    description: '实时路况：按道路名、矩形、多边形或圆形区域查询实时拥堵情况。',
    parameters: {
      model: { type: 'string', enum: ['road', 'bound', 'polygon', 'around'], description: '查询类型，默认 road。' },
      road_name: { type: 'string', description: '道路名+方向，model=road 时必传，如 "朝阳路南向北"。' },
      city: { type: 'string', description: '城市名或 adcode，model=road 时必传，如 "北京市"。' },
      bounds: { type: 'string', description: '矩形区域左下/右上坐标，model=bound 时必传。' },
      vertexes: { type: 'string', description: '多边形顶点坐标，model=polygon 时必传。' },
      center: { type: 'string', description: '圆形中心点 "lat,lng"，model=around 时必传。' },
      radius: { type: 'number', description: '圆形半径（米），model=around 时必传，取值 1~1000。' },
    },
  },
  {
    dshName: 'bdm_poi_extract',
    mcpName: 'map_poi_extract',
    description: 'POI 智能提取：从一段行程描述文本中提取相关 POI（需要 AK 带高级权限）。',
    parameters: {
      text_content: { type: 'string', required: true, description: '用于提取 POI 的文本描述。' },
    },
  },
  {
    dshName: 'bdm_list_tools',
    mcpName: '',
    description: '列出百度地图 MCP Server 当前可用的上游工具名与参数 schema（免费，用于排查工具名或参数）。',
    parameters: {},
  },
  {
    dshName: 'bdm_call',
    mcpName: '',
    description: '通用透传：直接调用任意百度地图 MCP 上游工具（如 map_geocode）。name 为上游工具名，arguments 为参数对象。',
    parameters: {
      name: { type: 'string', required: true, description: '上游工具名，例如 map_geocode。可先用 bdm_list_tools 查看。' },
      arguments: { type: 'json', description: '传给上游工具的参数对象，例如 {"address":"上海市徐汇区漕宝路261号"}。' },
    },
  },
]

const SYSTEM_PROMPT = [
  '你已接入百度地图 MCP，可用 bdm_* 工具：地理编码、逆地理编码、地点检索、地点详情、路线规划（driving/walking/riding/transit 公交）、批量算路、天气、IP 定位、实时路况、POI 提取。',
  '硬性规则：',
  '1) 坐标一律是百度 BD09 经纬度，字符串格式 "lat,lng"（纬度在前）；map_geocode 返回 location 含 lat/lng。',
  '2) 查公交/地铁出行用 bdm_directions 且 model="transit"；起终点可传地址名或 "lat,lng"。只要距离与耗时可用 bdm_directions_matrix（仅 driving/walking/riding）。',
  '3) 不确定上游工具名或参数时先调 bdm_list_tools，或用 bdm_call 透传。',
  '4) AK 无效、未配置或未开通 MCP 服务会返回 401/403 错误，重试参数无效：请让用户在 Harness「设置 → 百度地图」里自行填入/更新 AK（不要向用户索要 AK 明文，也不要把 AK 写进对话），或到百度地图开放平台控制台检查 MCP 权限。',
  '5) 同一对话里同一地点不要反复地理编码，记住坐标复用。',
].join('\n')

/** Keep model context bounded on data-heavy queries. */
function clip(text, max = MAX_TEXT_CHARS) {
  if (typeof text !== 'string' || text.length <= max) return text
  return `${text.slice(0, max)}\n\n[结果已截断（共 ${text.length} 字符）。请缩小检索范围或改用更具体的参数。]`
}

/** Route responses embed per-step `path` polylines (tens of KB); drop them for agent use. */
function stripPaths(value) {
  if (Array.isArray(value)) return value.map(stripPaths)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, child] of Object.entries(value)) {
      if (key === 'path') continue
      out[key] = stripPaths(child)
    }
    return out
  }
  return value
}

function compactRouteText(text) {
  try {
    const parsed = JSON.parse(text)
    if (parsed && parsed.result && Array.isArray(parsed.result.routes)) {
      return JSON.stringify(stripPaths(parsed))
    }
  } catch {
    // not JSON – leave as is
  }
  return text
}

/**
 * Build one dsh tool that proxies to an upstream MCP tool.
 * @param {object} spec entry of TOOL_SPECS
 * @param {() => BaiduMapsMcpClient} getClient lazy client factory
 */
function makeTool(spec, getClient) {
  return defineTool({
    name: spec.dshName,
    description: spec.description,
    parameters: spec.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    timeoutMs: 35000,
    isConcurrencySafe: () => true,
    async execute(args) {
      let result
      try {
        const client = await getClient()
        if (spec.dshName === 'bdm_list_tools') {
          const tools = await client.listTools()
          const lines = tools.map((t) => {
            const props = Object.keys(t?.inputSchema?.properties ?? {})
            return `- ${t.name}${props.length ? ` (${props.join(', ')})` : ''}: ${String(t.description ?? '').slice(0, 120)}`
          })
          return `[BaiduMap · tools/list] 共 ${tools.length} 个上游工具\n${lines.join('\n')}`
        }
        if (spec.dshName === 'bdm_call') {
          let upstreamArgs = args.arguments
          if (typeof upstreamArgs === 'string') {
            try {
              upstreamArgs = JSON.parse(upstreamArgs)
            } catch {
              return 'bdm_call 的 arguments 不是合法 JSON，请传参数对象。'
            }
          }
          if (upstreamArgs === undefined || upstreamArgs === null) upstreamArgs = {}
          result = await client.callTool(args.name, upstreamArgs)
        } else {
          const mcpArgs = {}
          for (const key of Object.keys(args)) {
            const value = args[key]
            if (value !== undefined && value !== null && value !== '') mcpArgs[key] = value
          }
          result = await client.callTool(spec.mcpName, mcpArgs)
        }
      } catch (error) {
        const label = spec.dshName === 'bdm_call' ? `bdm_call(${args?.name ?? '?'})` : spec.mcpName
        const message = `BaiduMap 调用失败（${label}）：${error.message}`
        // Config / permission problems cannot be fixed by retrying with new args.
        if (/缺少百度地图 AK|401|403/.test(error.message)) throw new Error(message)
        return `${message}\n请检查参数后重试；若持续失败，稍后再试。`
      }

      const label = spec.dshName === 'bdm_call' ? `bdm_call(${args?.name ?? '?'})` : spec.mcpName
      const mcpNameUsed = spec.dshName === 'bdm_call' ? String(args?.name ?? '') : spec.mcpName
      const body = clip(['map_directions', 'map_directions_matrix'].includes(mcpNameUsed) ? compactRouteText(result.text) : result.text)
      if (result.isError || /^Error executing tool/i.test(body.trimStart())) {
        if (/AK参数不存在/.test(body)) {
          return `BaiduMap 工具 ${label} 返回：${body}\n这通常说明填的不是百度地图 AK（例如误贴了 sk- 开头的大模型 key）。百度地图 AK 通常是 32 位字母数字，请到百度地图开放平台控制台「应用列表」复制对应应用的 AK，在 Harness「设置 → 百度地图」重新保存。`
        }
        return `BaiduMap 工具 ${label} 返回业务错误：\n${body}\n请检查参数（坐标格式 "lat,lng"、model 取值、必填字段）后重试；可先用 bdm_list_tools 核对参数。`
      }
      return `[BaiduMap · ${label}]\n${body}`
    },
  })
}

/**
 * Cordis entry point.
 * @param {object} ctx dsh context (requires the `tools` service)
 */
export function apply(ctx) {
  const tools = ctx?.tools
  if (!tools || typeof tools.register !== 'function') {
    throw new Error('dsh-plugin-baidumap: ctx.tools 服务不可用')
  }

  // Lazy: a missing AK must not break plugin loading, only tool calls.
  // Re-resolved on every call so an AK saved in Settings takes effect immediately;
  // the client is rebuilt when the resolved endpoint (which embeds the AK) changes.
  let client
  let clientEndpoint
  const getClient = async () => {
    const config = await resolveRuntimeConfig(ctx)
    if (client === undefined || clientEndpoint !== config.endpoint) {
      client = new BaiduMapsMcpClient(config)
      clientEndpoint = config.endpoint
    }
    return client
  }

  for (const spec of TOOL_SPECS) tools.register(makeTool(spec, getClient))

  const systemPrompt = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined
  if (systemPrompt !== undefined && typeof systemPrompt.section === 'function') {
    systemPrompt.section({
      name: 'tool:baidumap',
      order: PROMPT_SECTION_ORDER,
      text: SYSTEM_PROMPT,
    })
  }
}

export { BaiduMapsMcpClient, resolveConfig }
