window.__ModuleLoader__.load({
  id: 'dsh-plugin-baidumap',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React
    const REF = 'BAIDU_MAPS_API_KEY'

    function errText(error) {
      return String((error && (error.message || error.remoteMessage || error.code)) || error || '未知错误')
    }

    function createSection(ctx) {
      function credentialsApi() {
        try {
          const remote = typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote
          return remote && remote.credentials ? remote.credentials : undefined
        } catch (_error) {
          return undefined
        }
      }

      return function BaiduMapSettingsSection() {
        const [status, setStatus] = useState({ phase: 'loading', configured: false, source: '', writable: true })
        const [value, setValue] = useState('')
        const [reveal, setReveal] = useState(false)
        const [busy, setBusy] = useState(false)
        const [message, setMessage] = useState(null)

        const refresh = useCallback(async () => {
          const api = credentialsApi()
          if (!api || typeof api.describe !== 'function') {
            setStatus({ phase: 'error', configured: false, source: '', writable: false })
            setMessage({ kind: 'error', text: '无法访问凭据服务（remote.credentials 不可用）。' })
            return
          }
          try {
            const result = await api.describe([REF])
            const info = result && result[REF] ? result[REF] : { configured: false, writable: true }
            setStatus({ phase: 'ready', configured: !!info.configured, source: info.source || '', writable: info.writable !== false })
          } catch (error) {
            setStatus({ phase: 'error', configured: false, source: '', writable: false })
            setMessage({ kind: 'error', text: '读取状态失败：' + errText(error) })
          }
        }, [])

        useEffect(() => { refresh() }, [refresh])

        const lookLikeBaiduAk = (ak) => /^[A-Za-z0-9]{16,40}$/.test(ak)

        const save = async () => {
          const ak = value.trim()
          if (!ak) {
            setMessage({ kind: 'error', text: '请先粘贴 AK，再点保存。' })
            return
          }
          if (/^sk-/i.test(ak) || !lookLikeBaiduAk(ak)) {
            setMessage({ kind: 'error', text: '这串看起来不像百度地图 AK：百度地图 AK 通常是 32 位字母数字（不带 sk- 前缀）。请到控制台「应用列表」→ 对应应用的「AK」处复制。' })
            return
          }
          const api = credentialsApi()
          if (!api || typeof api.set !== 'function') {
            setMessage({ kind: 'error', text: '无法访问凭据服务（remote.credentials 不可用）。' })
            return
          }
          setBusy(true)
          setMessage(null)
          try {
            await api.set(REF, ak)
            setValue('')
            setReveal(false)
            setMessage({ kind: 'ok', text: '已保存到本机凭据库，立即生效，无需重启。' })
            await refresh()
          } catch (error) {
            setMessage({ kind: 'error', text: '保存失败：' + errText(error) })
          } finally {
            setBusy(false)
          }
        }

        const clear = async () => {
          const api = credentialsApi()
          if (!api || typeof api.unset !== 'function') {
            setMessage({ kind: 'error', text: '无法访问凭据服务（remote.credentials 不可用）。' })
            return
          }
          setBusy(true)
          setMessage(null)
          try {
            await api.unset(REF)
            setMessage({ kind: 'ok', text: '已清除本机保存的 AK。' })
            await refresh()
          } catch (error) {
            setMessage({ kind: 'error', text: '清除失败：' + errText(error) })
          } finally {
            setBusy(false)
          }
        }

        const inputStyle = {
          flex: 1,
          minWidth: 0,
          padding: '8px 10px',
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l2, #d0d0d0)',
          background: 'var(--dsw-alias-bg-layer-2, transparent)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: 13,
          fontFamily: 'inherit',
          outline: 'none',
        }
        const btnStyle = (primary) => ({
          padding: '8px 14px',
          borderRadius: 8,
          border: primary ? '1px solid transparent' : '1px solid var(--dsw-alias-border-l2, #d0d0d0)',
          background: primary ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'transparent',
          color: primary ? '#fff' : 'var(--dsw-alias-label-primary)',
          fontSize: 13,
          cursor: busy ? 'not-allowed' : 'pointer',
          opacity: busy ? 0.6 : 1,
          whiteSpace: 'nowrap',
        })

        return h('div', { style: { padding: '8px 4px', maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 12, color: 'var(--dsw-alias-label-primary)' } },
          h('div', { style: { fontSize: 18, fontWeight: 600 } }, '百度地图 AK'),
          h('div', { style: { fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' } },
            '给 bdm_* 工具（地理编码、路线规划、地点检索）用的百度地图开放平台 AK。',
            '请在 ',
            h('a', { href: 'https://lbsyun.baidu.com/apiconsole/key', target: '_blank', rel: 'noreferrer', style: { color: 'var(--dsw-alias-brand-primary)' } }, '百度地图开放平台控制台'),
            ' 创建「服务端应用」，并勾选 MCP 服务。',
            'AK 只保存在本机凭据库，不会进入对话或配置文件。'
          ),
          h('div', { style: { fontSize: 13 } },
            '当前状态：',
            status.phase === 'loading'
              ? '读取中…'
              : status.configured
                ? h('span', { style: { color: 'var(--dsw-alias-state-success-primary, #1a9b5b)', fontWeight: 600 } }, '已配置' + (status.source ? '（来源：' + status.source + '）' : ''))
                : h('span', { style: { color: 'var(--dsw-alias-state-warn-primary, #c07a00)', fontWeight: 600 } }, '未配置')
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('input', {
              type: reveal ? 'text' : 'password',
              value,
              placeholder: '粘贴你的百度地图 AK',
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => setValue(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter' && !busy) save() },
              style: inputStyle,
            }),
            h('button', { type: 'button', style: btnStyle(false), onClick: () => setReveal((v) => !v) }, reveal ? '隐藏' : '显示'),
            h('button', { type: 'button', style: btnStyle(true), disabled: busy, onClick: save }, busy ? '保存中…' : '保存'),
            h('button', { type: 'button', style: btnStyle(false), disabled: busy || !status.configured, onClick: clear }, '清除')
          ),
          message
            ? h('div', {
                style: {
                  fontSize: 13,
                  color: message.kind === 'error' ? 'var(--dsw-alias-state-error-primary, #d33)' : 'var(--dsw-alias-state-success-primary, #1a9b5b)',
                },
              }, message.text)
            : null,
          h('div', { style: { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' } },
            '保存后下一次调用 bdm_* 工具时自动使用新 AK。若提示 401/403，请检查 AK 是否勾选了 MCP 服务。'
          )
        )
      }
    }

    return {
      inject: ['slots', 'remote', 'remote.credentials'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        const Section = createSection(ctx)
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'baidumap', order: 36, label: '百度地图' },
          Section,
        ))
      },
    }
  },
})
