// 开发自检自检插件的独立自检：不依赖 DSH 运行时，纯 node 即可跑。
// 覆盖：默认关 / 按会话开 / status / 另一会话隔离 / 关 / 未知参数 / 无会话。
import assert from 'node:assert'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'dsh-dev-self-check-'))
process.env.DSH_HOME = dir

const mod = await import(new URL('./index.js', import.meta.url).href)

let section = null
let command = null
let route = null
let routeSub = null
const ctx = {
  logger: { warn() {} },
  systemPrompt: { section: (s) => { section = s } },
  commands: { register: (d) => { command = d } },
  inject: (deps, fn) => {
    const sub = {
      get: (key) => (key === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: (factory) => factory(),
      webServer: { register: (spec) => { route = spec } },
    }
    routeSub = sub
    fn(sub)
  },
}

mod.apply(ctx, {})

assert.ok(section, 'systemPrompt section 已注册')
assert.strictEqual(section.name, 'dev-self-check:gate')
assert.ok(command, 'command 已注册')
assert.strictEqual(command.name, 'dev-self-check')

const agent = { session: { id: 'session-test-1' } }

// 默认关
const OFF_NOTE = '本会话未启用「交付自检」：不要执行 D1–D12 自检流程，也不要输出自检快照。'
const offText = section.text({ agent })
assert.strictEqual(offText, OFF_NOTE, '关闭态注入反向指令，不是空串')
assert.ok(!offText.includes('D1 责任转嫁'), '关闭态不得夹带自检规则')
assert.ok(/不要执行/.test(offText), '关闭态明确禁止跑流程')

// 开
let r = command.handler({ agent, rawInput: 'on' })
assert.strictEqual(r.kind, 'success', 'on 返回 success')
const onText = section.text({ agent })
assert.ok(onText.includes('自检快照'), '开启后注入规则文本')
assert.ok(onText.includes('D12'), '规则含 D12')

// status
r = command.handler({ agent, rawInput: 'status' })
assert.strictEqual(r.kind, 'success')
assert.ok(r.text.includes('on'), 'status 报 on')

// 另一会话隔离
assert.strictEqual(section.text({ agent: { session: { id: 'session-other' } } }), OFF_NOTE, '另一会话仍关')

// 关
r = command.handler({ agent, rawInput: 'off' })
assert.strictEqual(r.kind, 'success')
assert.strictEqual(section.text({ agent }), OFF_NOTE, '关闭后回到反向指令')
assert.deepStrictEqual(Object.keys(mod.__test.readState()), [], '关闭即删键，状态文件只留开着的会话')

// 未知参数
r = command.handler({ agent, rawInput: 'bogus' })
assert.strictEqual(r.kind, 'error', '未知参数报 error')

// 无会话
r = command.handler({ rawInput: 'on' })
assert.strictEqual(r.kind, 'error', '无会话报 error')

// 空参数 → status
r = command.handler({ agent, rawInput: '' })
assert.strictEqual(r.kind, 'success', '空参数返回 status')

// --- 会话菜单状态路由 ---
assert.ok(route, 'webServer 路由已注册')
assert.strictEqual(route.path, '/__dev-self-check/state')

function fakeReq(method, url, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = {}
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(body))
    req.emit('end')
  })
  return req
}
function fakeRes() {
  const res = { status: 0, payload: null }
  res.writeHead = (status) => { res.status = status }
  res.end = (text) => { res.payload = text }
  return res
}

let res = fakeRes()
await mod.__test.handleStateRequest(routeSub, fakeReq('GET', '/__dev-self-check/state?sessionId=session-test-1'), res)
assert.strictEqual(res.status, 200, 'GET 200')
assert.strictEqual(JSON.parse(res.payload).enabled, false, '路由读默认关')

res = fakeRes()
await mod.__test.handleStateRequest(routeSub, fakeReq('POST', '/__dev-self-check/state', JSON.stringify({ sessionId: 'session-test-1', enabled: true })), res)
assert.strictEqual(res.status, 200, 'POST 200')
assert.strictEqual(JSON.parse(res.payload).enabled, true, 'POST 开启')

res = fakeRes()
await mod.__test.handleStateRequest(routeSub, fakeReq('GET', '/__dev-self-check/state?sessionId=session-test-1'), res)
assert.strictEqual(JSON.parse(res.payload).enabled, true, '路由读回开启')

// 无 sessionId / 错误方法
res = fakeRes()
await mod.__test.handleStateRequest(routeSub, fakeReq('GET', '/__dev-self-check/state'), res)
assert.strictEqual(res.status, 400, '缺 sessionId 报 400')

res = fakeRes()
await mod.__test.handleStateRequest(routeSub, fakeReq('DELETE', '/__dev-self-check/state'), res)
assert.strictEqual(res.status, 405, '非 GET/POST 报 405')

// 客户端 bundle 的注册 id 必须等于包名，否则 loader 报 "loaded without registering <id>"
const pkgName = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).name
const clientSrc = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
const regId = /load\(\s*\{\s*id:\s*'([^']+)'/.exec(clientSrc)?.[1]
assert.strictEqual(regId, pkgName, 'client bundle 注册 id 必须等于包名')

rmSync(dir, { recursive: true, force: true })
console.log('selfcheck: ok')
