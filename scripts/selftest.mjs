/**
 * Self-test for dsh-plugin-baidumap.
 *
 *   node scripts/selftest.mjs            # offline checks; live check when AK present
 *   node scripts/selftest.mjs --live     # force live MCP call (fails without AK)
 *   node scripts/selftest.mjs --profile D:/DSH/profiles/desktop  # also verify profile install
 *
 * Checks:
 *   1. plugin module imports and apply(ctx) registers 12 tools + prompt section
 *   2. (with AK) tools/list against https://mcp.map.baidu.com/mcp
 *   3. (with AK) map_geocode live call
 *   4. (with --profile) package.json bundles/dependency + node_modules resolution
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const args = process.argv.slice(2)
const live = args.includes('--live')
const profileIdx = args.indexOf('--profile')
const profileDir = profileIdx >= 0 ? args[profileIdx + 1] : undefined

const PKG = 'dsh-plugin-baidumap'
const EXPECTED_ID = 'tool-baidumap'
const EXPECTED_TOOLS = 12

let failed = 0

async function run() {
  console.log('== plugin mount')
  const mod = await import(pathToFileURL(join(import.meta.dirname, '..', 'lib', 'index.js')).href)
  assert.equal(mod.name, EXPECTED_ID)
  const registered = []
  const sections = []
  mod.apply({
    tools: { register: (def) => registered.push(def) },
    get: (key) => (key === 'systemPrompt' ? { section: (s) => sections.push(s) } : undefined),
  })
  assert.equal(registered.length, EXPECTED_TOOLS)
  assert.equal(sections.length, 1)
  console.log(`  PASS  apply(ctx) mounts ${EXPECTED_ID} with ${registered.length} tools + prompt section`)

  let hasAk = false
  try {
    mod.resolveConfig()
    hasAk = true
  } catch {
    hasAk = false
  }
  console.log(`  INFO  AK ${hasAk ? 'found (env or credentials.json)' : 'not configured'}`)

  if (live || hasAk) {
    console.log('== live MCP')
    try {
      const client = new mod.BaiduMapsMcpClient(mod.resolveConfig())
      const tools = await client.listTools()
      assert.ok(tools.length > 0, 'tools/list returned nothing')
      console.log(`  PASS  tools/list -> ${tools.length} upstream tools: ${tools.map((t) => t.name).join(', ')}`)
      const geo = await client.callTool('map_geocode', { address: '上海市徐汇区漕宝路261号' })
      assert.ok(geo.text.length > 0)
      console.log(`  PASS  map_geocode: ${geo.text.replace(/\s+/g, ' ').slice(0, 200)}`)
    } catch (error) {
      failed += 1
      console.log(`  FAIL  ${error.message}`)
    }
  } else if (live) {
    failed += 1
    console.log('  FAIL  --live given but no AK configured')
  }

  if (profileDir) {
    console.log(`== profile install: ${profileDir}`)
    try {
      const manifest = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
      const bundles = manifest.dsh?.profile?.bundles ?? []
      assert.ok(bundles.includes(PKG), `未在 dsh.profile.bundles 中找到 ${PKG}`)
      assert.ok(manifest.dependencies?.[PKG], `dependencies 中缺少 ${PKG}`)
      const require = createRequire(pathToFileURL(join(profileDir, 'package.json')).href)
      const resolved = require.resolve(PKG)
      console.log(`  PASS  resolves to ${resolved}`)
      const profileMod = await import(pathToFileURL(resolved).href)
      assert.equal(profileMod.name, EXPECTED_ID)
      console.log('  PASS  imported from profile node_modules')
    } catch (error) {
      failed += 1
      console.log(`  FAIL  ${error.message}`)
    }
  }
}

run().catch((error) => {
  failed += 1
  console.log(`FAIL  ${error.stack || error.message}`)
}).finally(() => {
  process.exit(failed > 0 ? 1 : 0)
})
