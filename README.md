# dsh-plugin-baidumap

DeepSeek Harness 的百度地图 MCP 工具插件，把百度地图 MCP Server（Streamable HTTP）封装成 `bdm_*` 工具，供 Agent 查询地理编码、地点检索、路线规划、天气、路况等。

零运行时依赖（只用 Node 22 内置 `fetch`）。

## 工具

| DSH 工具 | 上游 MCP 工具 | 用途 |
| --- | --- | --- |
| `bdm_geocode` | `map_geocode` | 地址 → 百度经纬度 |
| `bdm_reverse_geocode` | `map_reverse_geocode` | 经纬度 → 地址/行政区/周边 POI |
| `bdm_search_places` | `map_search_places` | 地点检索（城市内 / 圆形周边） |
| `bdm_place_details` | `map_place_details` | POI 详情（评分、营业时间等） |
| `bdm_directions` | `map_directions` | 路线规划：driving / walking / riding / **transit（公交地铁）** |
| `bdm_directions_matrix` | `map_directions_matrix` | 批量算路（driving / walking / riding） |
| `bdm_weather` | `map_weather` | 实时天气 + 未来 5 天预报 |
| `bdm_ip_location` | `map_ip_location` | IP 定位 |
| `bdm_road_traffic` | `map_road_traffic` | 实时路况 |
| `bdm_poi_extract` | `map_poi_extract` | 从文本提取 POI（需高级权限） |
| `bdm_list_tools` | `tools/list` | 列出上游工具与参数（排查用） |
| `bdm_call` | 任意 | 通用透传：`{name, arguments}` |

坐标统一为百度 BD09，字符串格式 `"lat,lng"`（纬度在前）。`map_weather` 的 `location` 例外：`"lng,lat"`。

## 配置 AK

1. 在 [百度地图开放平台控制台](https://lbsyun.baidu.com/apiconsole/key) 创建**服务端**应用，获取 AK；
2. 为该 AK 勾选 **MCP** 服务（Streamable HTTP / SSE），否则调用会 403；
3. **推荐：** 打开 Harness 的「设置 → 百度地图」，把 AK 粘贴进输入框点「保存」。AK 存在本机凭据库（`BAIDU_MAPS_API_KEY` 引用），不会出现在对话、日志或配置文件中，保存后下一次调用即生效，无需重启。
4. 也可以走传统方式：
   - 环境变量 `BAIDU_MAPS_API_KEY`（或 `BAIDU_MAP_API_KEY`）
   - 插件根目录 `credentials.json`：`{"apiKey": "你的AK"}`

优先级：Harness 凭据库（含环境变量）> 插件根目录 `credentials.json`。

可选环境变量：`BAIDU_MAPS_MCP_URL`（覆盖完整端点，如 SSE 地址）、`BAIDU_MAPS_TIMEOUT_MS`（默认 30000）。

## 安装到 profile

```bash
git clone https://github.com/RaimuLimE/dsh-plugin-baidumap.git
```

在 profile 的 `package.json` 的 `dependencies` 加入（路径换成你本机克隆后的目录）：

```json
"dsh-plugin-baidumap": "link:D:/path/to/dsh-plugin-baidumap"
```

并在 `dsh.profile.bundles` 加入 `"dsh-plugin-baidumap"`，然后在该 profile 目录执行 `pnpm install`，重启 DSH。

也可以直接用 DeepSeek Harness 的 `plugin_manager` 工具安装本地包目录。

插件包含 Host 端（`lib/index.js`，注册 `bdm_*` 工具）和 Client 端（`client.js`，在「设置」里注册一个「百度地图」页面，用来填 AK）。

## 设置页

安装并重启后，打开 Harness **设置 → 百度地图**：

- 密码框粘贴 AK → 保存（立即生效，无需重启）
- 可切换显示/隐藏；可清除已保存的 AK
- 状态显示「已配置（来源：…）/ 未配置」
- 不是 32 位字母数字（或 `sk-` 开头）的串会被识别并提示

AK 存在 Harness 凭据库，通过 `ctx.remote.credentials` 写入、`ctx.credentials.resolve('BAIDU_MAPS_API_KEY')` 读取，不会出现在对话、日志或配置文件里。

## 目录结构

```
lib/index.js        Host 插件：注册 12 个 bdm_* 工具 + system prompt
lib/mcp.js          MCP Streamable-HTTP 客户端（initialize / tools/list / tools/call）
lib/tool.js         defineTool 辅助
client.js           Client 端：设置页「百度地图」
cordis.patch.yml    Bundle patch（插入 tool-baidumap 行）
locale/*.json       插件管理页的中英文标题/描述
icon.svg            插件图标
scripts/selftest.mjs  离线/在线自检
```

## 自检

```bash
node scripts/selftest.mjs
node scripts/selftest.mjs --live --profile D:/DSH/profiles/desktop
```

## 端点

- Streamable HTTP（推荐）：`https://mcp.map.baidu.com/mcp?ak=<AK>`
- SSE：`https://mcp.map.baidu.com/sse?ak=<AK>`

文档：<https://lbsyun.baidu.com/docs/ai?title=mcpserver/quickstart>
