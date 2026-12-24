import { apply } from '../lib/index.js'
const registered = {}
apply({
  tools: { register: (d) => { registered[d.name] = d } },
  get: (key) => key === 'credentials'
    ? { resolve: async (ref) => ref === 'BAIDU_MAPS_API_KEY' ? { value: 'FAKE_TEST_AK', source: 'test' } : undefined }
    : undefined,
})
try {
  const r = await registered.bdm_geocode.execute({ address: '上海市徐汇区漕宝路261号' })
  console.log('RESULT:', r.slice(0, 300))
} catch (e) {
  console.log('THREW:', e.message.slice(0, 300))
}
