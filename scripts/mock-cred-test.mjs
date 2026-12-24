import { apply, resolveConfig } from '../lib/index.js'
const registered = {}
apply({
  tools: { register: (d) => { registered[d.name] = d } },
  get: (key) => {
    if (key === 'credentials') {
      return { resolve: async (ref) => ref === 'BAIDU_MAPS_API_KEY' ? { value: 'FAKE_TEST_AK', source: 'test' } : undefined }
    }
    return undefined
  },
})
const r = await registered.bdm_list_tools.execute({})
console.log('RESULT:', r.slice(0, 200))

