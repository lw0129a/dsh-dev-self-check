// 交付自检 — client half（浏览器模块加载器 bundle）。
//
// 侧边栏每个会话行的「⋯」菜单里加一项「交付自检」，点开弹窗：弹窗里有本会话
// 的开关和说明。开关状态由宿主半的 /__dev-self-check/state 路由读写，宿主据此
// 决定是否把 D1–D12 注入系统提示词。
window.__ModuleLoader__.load({
  id: '@local/dsh-dev-self-check',
  factory(require) {
    const React = require('react')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const Button = primitives.Button
    const MenuItemButton = primitives.MenuItemButton
    const Modal = primitives.Modal
    const h = React.createElement

    const MENU_SLOT = 'sidebar.workspaces.session.menu.item'
    const OVERLAY_SLOT = 'shell.overlay'
    const MENU_ID = 'dev-self-check.menu'
    const DIALOG_ID = 'dev-self-check.dialog'
    const NS = 'dev-self-check'
    const ENDPOINT = '/__dev-self-check/state'

    const GATES = [
      'D1 责任转嫁',
      'D2 半途交付',
      'D3 最优步隐藏',
      'D4 伪阻断提问',
      'D5 尾巴豁免',
      'D6 自主闭环',
      'D7 活干到底',
      'D8 工程严谨',
      'D9 可靠验证',
      'D10 沟通准确',
      'D11 语言后门',
      'D12 加载时机',
    ]

    // 菜单项 → 弹窗的请求存储。菜单点完会关掉，弹窗挂在 overlay 槽位上，
    // 所以两边靠这个模块级 store 通信，不用 props 透传。
    const listeners = new Set()
    let request = null
    function setRequest(next) {
      request = next
      for (const listener of listeners) {
        try {
          listener()
        } catch {
          // 单个订阅者出错不影响其他订阅者。
        }
      }
    }
    function useRequest() {
      const [value, setValue] = React.useState(request)
      React.useEffect(() => {
        const listener = () => setValue(request)
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }, [])
      return value
    }

    // 对勾 + 门槛线：对勾表示「本轮通过」，线是必须跨过的交付门槛。
    // 两个形状，14px 下也不会糊成一团。
    function GateIcon(props) {
      const size = props?.size ?? 14
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M4.5 8.4 7.2 11.2 11.8 5.9', strokeWidth: 1.6 }),
        h('path', { d: 'M5.6 13.7h4.8', strokeWidth: 1.3, opacity: 0.55 }),
      )
    }

    // 原生 checkbox + CSS 画开关，不依赖 primitives 是否提供 Switch。
    function ensureCss() {
      if (typeof document === 'undefined' || document.getElementById('dsc-style') !== null) return
      const style = document.createElement('style')
      style.id = 'dsc-style'
      style.textContent = `
.dsc-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0}
.dsc-label{font-size:13px;font-weight:600;color:var(--dsw-alias-text-primary,#1f2328)}
.dsc-state{font-size:12px;line-height:1.6;color:var(--dsw-alias-text-secondary,#57606a)}
.dsc-gates{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:4px 8px;font-size:11px;color:var(--dsw-alias-text-secondary,#57606a)}
.dsc-gates li{background:var(--dsw-alias-surface-muted,#f6f8fa);border-radius:4px;padding:2px 6px}
.dsc-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-toggle{display:inline-flex;align-items:center;cursor:pointer}
.dsc-toggle input{position:absolute;opacity:0;width:0;height:0}
.dsc-track{position:relative;width:36px;height:20px;border-radius:10px;background:var(--dsw-alias-surface-muted,#d0d7de);transition:background .15s}
.dsc-toggle input:checked+.dsc-track{background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsc-thumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}
.dsc-toggle input:checked+.dsc-track .dsc-thumb{transform:translateX(16px)}
.dsc-toggle input:disabled+.dsc-track{opacity:.5;cursor:not-allowed}
`
      document.head.appendChild(style)
    }

    function Toggle(props) {
      return h(
        'label',
        { className: 'dsc-toggle' },
        h('input', {
          type: 'checkbox',
          checked: props.checked === true,
          disabled: props.disabled === true,
          onChange: props.onChange,
        }),
        h('span', { className: 'dsc-track' }, h('span', { className: 'dsc-thumb' })),
      )
    }

    function MenuItem(props) {
      const openMenuState = props.useMenuOpenState
      const menu = typeof openMenuState === 'function' ? openMenuState() : undefined
      const closeMenu = menu && typeof menu[1] === 'function' ? menu[1] : null
      const select = () => {
        if (closeMenu !== null) closeMenu(false)
        setRequest({ sessionId: props.sessionId })
      }
      return h(MenuItemButton, { icon: h(GateIcon, { size: 14 }), onSelect: select }, '交付自检')
    }

    function Dialog(props) {
      const sessionId = props.sessionId
      const [enabled, setEnabled] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')

      React.useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        let cancelled = false
        fetch(`${ENDPOINT}?sessionId=${encodeURIComponent(sessionId)}`, { credentials: 'same-origin' })
          .then((res) => res.json())
          .then((body) => {
            if (!cancelled) setEnabled(body?.enabled === true)
          })
          .catch(() => {
            if (!cancelled) setError('读取开关状态失败')
          })
        return () => {
          cancelled = true
        }
      }, [sessionId])

      const toggle = () => {
        if (busy || enabled === null || typeof sessionId !== 'string' || sessionId === '') return
        setBusy(true)
        setError('')
        fetch(ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, enabled: !enabled }),
        })
          .then((res) => res.json())
          .then((body) => {
            if (body?.ok === true) setEnabled(body.enabled === true)
            else setError('切换失败')
          })
          .catch(() => setError('切换失败'))
          .finally(() => setBusy(false))
      }

      const state =
        enabled === null
          ? '读取中…'
          : enabled
            ? '已开启：本会话每次交付前执行 D1–D12 自检'
            : '已关闭：本会话不执行自检流程'

      return h(
        Modal,
        {
          open: true,
          onClose: props.onClose,
          title: '交付自检',
          closeLabel: '关闭',
          description: '交付前逐项核对 D1–D12，命中项回到对应步骤整改，再贴自检快照。',
          footer: [
            h(
              Button,
              { key: 'close', variant: 'outline', size: 'sm', onClick: props.onClose },
              '关闭',
            ),
          ],
        },
        [
          h(
            'div',
            { key: 'switch', className: 'dsc-row' },
            h(
              'div',
              null,
              h('div', { className: 'dsc-label' }, '本会话启用'),
              h('div', { className: 'dsc-state' }, state),
            ),
            h(Toggle, { checked: enabled === true, disabled: busy || enabled === null, onChange: toggle }),
          ),
          error === '' ? null : h('div', { key: 'error', className: 'dsc-error' }, error),
          h(
            'div',
            { key: 'gates', style: { borderTop: '1px solid var(--dsw-alias-border-subtle,#d8dee4)', paddingTop: 10 } },
            h('div', { className: 'dsc-label', style: { marginBottom: 6 } }, '自检清单'),
            h('ul', { className: 'dsc-gates' }, GATES.map((name) => h('li', { key: name }, name))),
          ),
        ],
      )
    }

    function DialogHost() {
      const current = useRequest()
      if (current === null) return null
      return h(Dialog, { sessionId: current.sessionId, onClose: () => setRequest(null) })
    }

    return {
      name: '@local/dsh-dev-self-check',
      inject: ['slots'],
      apply(ctx) {
        // 客户端插件抛错会拖垮整个 web 启动，激活保持 best-effort。
        try {
          ensureCss()
          ctx.slots.inject(MENU_SLOT, () =>
            ctx.slots.register(
              {
                name: MENU_SLOT,
                id: MENU_ID,
                // 内置行在 100/200/300/400/450，201 是「会话守则」；202 紧跟其后。
                order: 202,
                locale: NS,
                inject: (standard, hookContext) => ({
                  hooks: {
                    menuOpenState: () =>
                      typeof hookContext === 'function' ? hookContext : () => [false, () => {}],
                  },
                }),
              },
              MenuItem,
            ),
          )
          ctx.slots.inject(OVERLAY_SLOT, () =>
            ctx.slots.register({ name: OVERLAY_SLOT, id: DIALOG_ID, order: 100, locale: NS }, DialogHost),
          )
        } catch (error) {
          try {
            console.warn('[dev-self-check] client activation failed', error)
          } catch {}
        }
      },
    }
  },
})
