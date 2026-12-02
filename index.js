/**
 * 交付自检（D1–D12）— host half of the bundle.
 *
 * 在本会话开启后，把 D1–D12 十二道反模式审计规则注入系统提示词，
 * 让模型在每回合开发/改码收尾时输出「自检快照」；默认关闭，按会话独立开关。
 *
 * 开关命令：/dev-self-check on | off | status（只作用于当前会话）。
 * 状态落盘：$DSH_HOME/plugin-data/dsh-dev-self-check/state.json（按 sessionId 为 key）。
 *
 * @module @local/dsh-dev-self-check
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const name = 'dev-self-check'

/** commands 与 systemPrompt 均由 dsh-base 提供；缺失时插件保持非激活而非抛错。 */
export const inject = ['commands', 'systemPrompt']

const SECTION_NAME = 'dev-self-check:gate'
/** 排在 ponytail（5500）之后、结构化输出/交付段落之前。 */
const SECTION_ORDER = 5600
const STATE_DIR = 'plugin-data/dsh-dev-self-check'
const STATE_FILE = 'state.json'
const HINT = 'on | off | status'
/** 客户端菜单项读写本会话开关的 HTTP 路由（与 client.js 的 ENDPOINT 一致）。 */
const ROUTE_PATH = '/__dev-self-check/state'
const MAX_BODY = 8 * 1024

/** 规则全文读自本包 rules.md，缺文件时注入空文本而非让整段装配抛错。 */
let RULESET = ''
try {
  RULESET = readFileSync(new URL('./rules.md', import.meta.url), 'utf8')
} catch {
  /* rules.md 缺失：自检注入空文本，命令仍可用。 */
}

/**
 * 关闭时注入的一句反向指令。关闭态若什么都不注入，模型容易沿用本对话里
 * 早先的自检格式继续贴快照，形成「开关关着、流程照跑」的不匹配；这一句
 * 把关闭态也钉成确定行为，代价约 30 token/轮。
 */
const OFF_NOTE = '本会话未启用「交付自检」：不要执行 D1–D12 自检流程，也不要输出自检快照。'

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function statePath() {
  return join(dshHome(), STATE_DIR, STATE_FILE)
}

/** 内存副本：进程内只读一次盘。每轮装配系统提示词都会问一次开关，不能每次都同步读文件。 */
let cache = null

/** 读每会话开关表；不可读回退为空表（= 全关）。返回副本，调用方可随意改。 */
function readState() {
  if (cache === null) {
    try {
      const parsed = JSON.parse(readFileSync(statePath(), 'utf8'))
      cache = parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      cache = {}
    }
  }
  return { ...cache }
}

/** 状态表条目上限：超出时按 updatedAt 丢最老的，避免状态文件无限增长。 */
const MAX_ENTRIES = 500

/** 落盘；写失败只损失本次选择，不阻断命令返回。 */
function writeState(state) {
  const keys = Object.keys(state)
  if (keys.length > MAX_ENTRIES) {
    keys.sort((a, b) => String(state[a]?.updatedAt ?? '').localeCompare(String(state[b]?.updatedAt ?? '')))
    for (const key of keys.slice(0, keys.length - MAX_ENTRIES)) delete state[key]
  }
  cache = state
  try {
    mkdirSync(dirname(statePath()), { recursive: true })
    writeFileSync(statePath(), JSON.stringify(state, null, 2))
  } catch {
    /* 不可写的 home 不值得让开关失败。 */
  }
}

/** 关掉即删键：文件只留「开着」的会话，天然不会越攒越多。 */
function setEnabled(sessionId, enabled) {
  const state = readState()
  if (enabled) state[sessionId] = { enabled: true, updatedAt: new Date().toISOString() }
  else delete state[sessionId]
  writeState(state)
  return enabled
}

/** 本会话是否开启自检（缺省 = 关）。 */
function enabledFor(state, sessionId) {
  return state[sessionId]?.enabled === true
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * 客户端会话菜单的读写端点：
 *   GET  ?sessionId=<id>        → { ok, enabled }
 *   POST { sessionId, enabled } → 落盘并回 { ok, enabled }
 * 精确路由会盖过未鉴权的 SPA 回退，所以这里自己校验连接授权。
 */
async function handleStateRequest(ctx, req, res) {
  let connection
  try {
    connection = ctx.get('connection')
  } catch {
    connection = undefined
  }
  if (connection === null || connection === undefined || typeof connection.requestRejection !== 'function') {
    sendJson(res, 401, { ok: false, error: 'unauthorized' })
    return
  }
  try {
    const rejection = connection.requestRejection({ headers: req.headers })
    if (rejection !== undefined && rejection !== null) {
      sendJson(res, typeof rejection === 'number' ? rejection : 403, { ok: false, error: 'unauthorized' })
      return
    }
  } catch {
    sendJson(res, 403, { ok: false, error: 'unauthorized' })
    return
  }

  let url
  try {
    url = new URL(req.url ?? ROUTE_PATH, 'http://localhost')
  } catch {
    sendJson(res, 400, { ok: false, error: 'bad request url' })
    return
  }

  if (req.method === 'GET') {
    const sessionId = url.searchParams.get('sessionId') ?? ''
    if (sessionId === '') {
      sendJson(res, 400, { ok: false, error: 'sessionId is required' })
      return
    }
    sendJson(res, 200, { ok: true, sessionId, enabled: enabledFor(readState(), sessionId) })
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method not allowed' })
    return
  }

  let payload
  try {
    payload = JSON.parse(await readBody(req))
  } catch {
    sendJson(res, 400, { ok: false, error: 'bad json body' })
    return
  }
  const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
  if (sessionId === '') {
    sendJson(res, 400, { ok: false, error: 'sessionId is required' })
    return
  }
  const enabled = payload?.enabled === true
  setEnabled(sessionId, enabled)
  sendJson(res, 200, { ok: true, sessionId, enabled })
}

export function apply(ctx, config) {
  if (RULESET === '') ctx.logger?.warn?.('dev-self-check: rules.md 未读到，自检将注入空文本')

  // 每次装配按当前会话实时判定，开关下一轮即生效，无需重注册。
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    text: (context) => {
      try {
        const agent = context?.agent
        const sessionId = agent?.session?.id ?? agent?.id
        const state = readState()
        return enabledFor(state, typeof sessionId === 'string' ? sessionId : '') ? RULESET : OFF_NOTE
      } catch {
        /* 读状态失败按关闭处理：宁可不跑流程，也不跑一个状态不明的流程。 */
        return OFF_NOTE
      }
    },
  })

  const status = (enabled, withHint) => {
    const parts = [`dev-self-check: ${enabled ? 'on' : 'off'}`]
    if (withHint) parts.push(HINT)
    return parts.join(' — ')
  }

  ctx.commands.register({
    definitionId: '@local/dsh-dev-self-check',
    name: 'dev-self-check',
    description: '开关本会话的交付自检（D1–D12 逐项核对，输出自检快照）',
    input: { hint: `[${HINT}]` },
    handler: (invocation) => {
      const agent = invocation?.agent
      const sessionId = agent?.session?.id ?? agent?.id
      if (typeof sessionId !== 'string' || sessionId === '') {
        return { kind: 'error', text: 'dev-self-check: 无法识别当前会话，自检未改动' }
      }
      const requested = String(invocation?.rawInput ?? '').trim().toLowerCase()
      const enabled = enabledFor(readState(), sessionId)
      if (requested === '') return { kind: 'success', text: status(enabled, true) }
      if (requested === 'status') return { kind: 'success', text: status(enabled, false) }
      if (requested === 'on') {
        setEnabled(sessionId, true)
        return { kind: 'success', text: 'dev-self-check: 本会话已开启（on）' }
      }
      if (requested === 'off') {
        setEnabled(sessionId, false)
        return { kind: 'success', text: 'dev-self-check: 本会话已关闭（off）' }
      }
      return { kind: 'error', text: `dev-self-check: 未知参数 "${requested}" — ${HINT}` }
    },
  })

  // 客户端会话菜单的开关端点；webServer 缺失时只是没有菜单入口，命令仍可用。
  try {
    ctx.inject(['webServer'], (sub) => {
      sub.effect(
        () =>
          sub.webServer.register({
            kind: 'exact',
            path: ROUTE_PATH,
            handler: (req, res) => {
              void handleStateRequest(sub, req, res)
            },
          }),
        'dev-self-check: state route',
      )
    })
  } catch (error) {
    ctx.logger?.warn?.(`dev-self-check: state route unavailable: ${String(error?.message ?? error)}`)
  }
}

/** 暴露纯函数给 selfcheck.mjs 直接测试，不依赖 DSH 运行时。 */
export const __test = { handleStateRequest, readState, writeState, setEnabled, enabledFor }
