#!/usr/bin/env node
/**
 * smoke.mjs —— 启动后端 → 跑关键接口 → 验证鉴权 + 路由可用性
 *
 * 适用：改了 API 契约 / 鉴权 / 关键路由后跑一次
 *
 * 退出码：
 *   0 = 全部通过
 *   1 = 有 case 失败
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { smokeArticleStream } from './smoke-article-stream.mjs'
import { smokeBrowserModel, smokeCandidates, smokeWritingAgent } from './smoke-candidates.mjs'
import { smokePersonaAgent } from './smoke-persona-agent.mjs'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WEB_ROOT = resolve(__dirname, '..')

const PORT = process.env.SMOKE_PORT || '3000'
const BASE = `http://127.0.0.1:${PORT}`
const SMOKE_AGENT_API_KEY = 'smoke-agent-api-key'
const SMOKE_ALLOWED_ORIGIN = 'https://allowed.example.test'
const SMOKE_DATA_ROOT = mkdtempSync(join(tmpdir(), 'autowriting-smoke-'))
const SMOKE_STATIC_ROOT = join(SMOKE_DATA_ROOT, 'dist')
const SMOKE_INDEX_MARKER = `autowriting-smoke-index-${Date.now()}`
const SMOKE_NOT_FOUND_MARKER = `autowriting-smoke-404-${Date.now()}`

mkdirSync(SMOKE_STATIC_ROOT, { recursive: true })
writeFileSync(
  join(SMOKE_STATIC_ROOT, 'index.html'),
  `<!doctype html><html><body>${SMOKE_INDEX_MARKER}</body></html>`,
)
writeFileSync(
  join(SMOKE_STATIC_ROOT, '404.html'),
  `<!doctype html><html><body>${SMOKE_NOT_FOUND_MARKER}</body></html>`,
)

let serverProc = null
let killed = false

function fail(msg) {
  console.error(`❌ [smoke] ${msg}`)
}

async function waitHealthy(timeoutMs = 30_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/health`)
      if (r.ok) return true
    } catch {
      // 还没起来
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  return false
}

function startServer() {
  console.log(`[smoke] 启动后端 (port ${PORT}) ...`)
  serverProc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: WEB_ROOT,
    env: {
      ...process.env,
      PORT,
      LOG_LEVEL: 'WARN',
      NODE_ENV: 'production',
      DATA_DIR: join(SMOKE_DATA_ROOT, 'data'),
      DRAFTS_DIR: join(SMOKE_DATA_ROOT, 'drafts'),
      LOG_DIR: join(SMOKE_DATA_ROOT, 'logs'),
      STATIC_DIR: SMOKE_STATIC_ROOT,
      AGENT_API_KEY: SMOKE_AGENT_API_KEY,
      OPENROUTER_API_KEY: '',
      YUANBAO_SEARCH_ENABLED: 'false',
      AGENT_USERNAME: 'admin',
      CORS_ALLOWED_ORIGINS: SMOKE_ALLOWED_ORIGIN,
      EXPENSIVE_RATE_LIMIT_MAX: '60',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverProc.stdout.on('data', () => {})
  serverProc.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
  serverProc.on('exit', (code) => {
    if (!killed) fail(`server 异常退出 code=${code}`)
  })
}

function stopServer() {
  if (serverProc && !killed) {
    killed = true
    serverProc.kill('SIGTERM')
  }
  rmSync(SMOKE_DATA_ROOT, { recursive: true, force: true })
}

process.on('SIGINT', stopServer)
process.on('SIGTERM', stopServer)
process.on('exit', stopServer)

async function checkRadarLibrary(authHeaders) {
  const library = await fetch(`${BASE}/api/radar/library?view=ready`, { headers: authHeaders })
  if (!library.ok || !Array.isArray((await library.json()).entries)) throw new Error('选题库返回异常')
  for (const action of ['action', 'research']) {
    const url = `${BASE}/api/radar/library/${action}`
    const unauth = await fetch(url, { method: 'POST' })
    if (unauth.status !== 401) throw new Error('未登录不能操作选题库')
    const invalid = await fetch(url, { method: 'POST', headers: authHeaders, body: JSON.stringify({ userId: 'other' }) })
    if (invalid.status !== 400) throw new Error('拒绝非法选题参数')
    const id = '3a84058f-1305-45da-9910-76f02f80bc35'
    const missing = await fetch(url, { method: 'POST', headers: authHeaders,
      body: JSON.stringify(action === 'research' ? { id } : { ids: [id], view: 'ready', action: 'save' }) })
    if (missing.status !== (action === 'research' ? 404 : 409)) throw new Error(`选题库不能操作未知记录 ${action} status=${missing.status}`)
  }
}

const cases = []

cases.push({
  name: 'DeepSeek 默认关闭且所有入口需要登录',
  run: async () => {
    for (const operation of ['status', 'chat', 'search', 'fetch', 'ocr', 'asr', 'tts']) {
      const response = await fetch(`${BASE}/api/deepseek/${operation}`, { method: operation === 'status' ? 'GET' : 'POST' })
      if (response.status !== 401) throw new Error(`${operation}: expected 401, got ${response.status}`)
    }
    const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })
    const { token: localToken } = await login.json()
    const headers = { Authorization: `Bearer ${localToken}`, 'Content-Type': 'application/json' }
    // 深挖使用独立的高成本限流，先校验鉴权和用户隔离，避免被后续生成测试占满配额。
    await checkRadarLibrary(headers)
    const appStatus = await (await fetch(`${BASE}/api/config/status`)).json()
    if (appStatus.deepseekReady !== false) throw new Error('AI config must report DeepSeek as disabled')
    const status = await fetch(`${BASE}/api/deepseek/status`, { headers })
    const data = await status.json()
    if (data.enabled || data.configured) throw new Error('DeepSeek must stay disabled in smoke')
    const response = await fetch(`${BASE}/api/deepseek/search`, { method: 'POST', headers, body: JSON.stringify({ query: 'smoke', confirmedCost: true }) })
    if (response.status !== 503) throw new Error(`Disabled expected 503, got ${response.status}`)
    const escape = await fetch(`${BASE}/api/materials/${encodeURIComponent('../elsewhere')}/save`, {
      method: 'POST', headers, body: JSON.stringify({ content: 'test' }),
    })
    if (escape.status !== 400) throw new Error(`Invalid article ID expected 400, got ${escape.status}`)
  },
})

cases.push({
  name: 'GET /health 应返回 200',
  run: async () => {
    const r = await fetch(`${BASE}/health`)
    if (!r.ok) throw new Error(`status=${r.status}`)
    if (r.headers.has('x-powered-by') || r.headers.has('server')) throw new Error('响应泄露了服务端技术栈')
    if (r.headers.get('x-frame-options') !== 'SAMEORIGIN') throw new Error('缺少 SAMEORIGIN 点击劫持保护')
    if (r.headers.get('x-content-type-options') !== 'nosniff') throw new Error('缺少 nosniff')
    if (!r.headers.has('content-security-policy-report-only')) throw new Error('缺少 Report-Only CSP')
    if (!r.headers.get('strict-transport-security')?.includes('max-age=31536000')) throw new Error('缺少 HSTS')
  },
})

cases.push({
  name: 'CORS 白名单只允许明确配置的来源',
  run: async () => {
    const allowed = await fetch(`${BASE}/health`, { headers: { Origin: SMOKE_ALLOWED_ORIGIN } })
    if (allowed.headers.get('access-control-allow-origin') !== SMOKE_ALLOWED_ORIGIN) {
      throw new Error('白名单来源未收到正确的 CORS 响应头')
    }

    const denied = await fetch(`${BASE}/health`, { headers: { Origin: 'https://denied.example.test' } })
    if (denied.status !== 403) throw new Error(`非白名单来源期望 403，实际 ${denied.status}`)
    if (denied.headers.has('access-control-allow-origin')) throw new Error('非白名单来源不应收到 CORS 允许头')
  },
})

cases.push({
  name: '普通 JSON 请求超过 1MB 应返回 413',
  run: async () => {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'oversized', password: 'x'.repeat(1024 * 1024) }),
    })
    if (r.status !== 413) throw new Error(`期望 413，实际 ${r.status}`)
    const body = await r.json()
    if (body.error !== '请求内容过大') throw new Error(`错误信息不正确：${JSON.stringify(body)}`)
  },
})

cases.push({
  name: '文章接口应允许超过 1MB 的正文请求',
  run: async () => {
    const r = await fetch(`${BASE}/api/articles/payload-limit-smoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ article: '文'.repeat(1024 * 1024 + 1) }),
    })
    if (r.status === 413) throw new Error('文章接口仍被普通 1MB 上限拦截')
    if (![401, 403].includes(r.status)) throw new Error(`期望鉴权拒绝，实际 ${r.status}`)
  },
})

cases.push({
  name: '今日头条发布应允许超过 1MB 的正文请求',
  run: async () => {
    const r = await fetch(`${BASE}/api/toutiao/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '头条大正文测试', content: '文'.repeat(1024 * 1024 + 1), cookies: '[]' }),
    })
    if (r.status === 413) throw new Error('今日头条发布仍被普通 1MB 上限拦截')
    if (![401, 403].includes(r.status)) throw new Error(`期望鉴权拒绝，实际 ${r.status}`)
  },
})

cases.push({
  name: '非法 JSON 返回安全的 400 响应',
  run: async () => {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
    const text = await r.text()
    if (!text.includes('JSON 格式不正确')) throw new Error(`错误信息不正确：${text}`)
    if (/SyntaxError|server\.ts|node_modules/.test(text)) throw new Error('响应泄露了内部错误信息')
  },
})

cases.push({
  name: '生产模式首页应返回前端 index.html',
  run: async () => {
    const r = await fetch(`${BASE}/`)
    if (!r.ok) throw new Error(`status=${r.status}`)
    const body = await r.text()
    if (!body.includes(SMOKE_INDEX_MARKER)) throw new Error('首页未返回前端构建产物')
  },
})

cases.push({
  name: '旧文章 ID 路由应在 Node 层 301 到语义化地址',
  run: async () => {
    const editor = await fetch(`${BASE}/editor/20260929-SEO_URL?tab=analysis`, { redirect: 'manual' })
    if (editor.status !== 301) throw new Error(`编辑路由期望 301，实际 ${editor.status}`)
    if (editor.headers.get('location') !== '/articles/20260929-SEO_URL/seo-url?tab=analysis') {
      throw new Error(`编辑路由 Location 不正确：${editor.headers.get('location')}`)
    }
    if (editor.headers.get('x-robots-tag') !== 'noindex, nofollow, noarchive') {
      throw new Error('旧编辑路由缺少 X-Robots-Tag')
    }

    const legacyArticle = await fetch(`${BASE}/articles/docker-smoke?tab=analysis`, { redirect: 'manual' })
    if (legacyArticle.status !== 301 || legacyArticle.headers.get('location') !== '/articles/docker-smoke/docker-smoke?tab=analysis') {
      throw new Error('Docker smoke 旧文章 URL 必须 301 到规范 URL 并保留查询参数')
    }
    const canonicalArticle = await fetch(`${BASE}${legacyArticle.headers.get('location')}`, { redirect: 'manual' })
    if (canonicalArticle.status !== 200 || !(await canonicalArticle.text()).includes(SMOKE_INDEX_MARKER)) {
      throw new Error('Docker smoke 规范文章 URL 必须返回 React 页面而不是再次重定向')
    }

    const preview = await fetch(`${BASE}/preview/20260929-%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98?platform=wechat`, { redirect: 'manual' })
    if (preview.status !== 301) throw new Error(`预览路由期望 301，实际 ${preview.status}`)
    if (preview.headers.get('location') !== '/previews/20260929-%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98/%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98?platform=wechat') {
      throw new Error(`预览路由 Location 不正确：${preview.headers.get('location')}`)
    }
  },
})

cases.push({
  name: '生产模式私有前端路由应回退到 index.html 并禁止索引',
  run: async () => {
    for (const path of ['/m/articles/20261231-comic/publish', '/settings', '/articles/20260929-writing/writing-better-urls']) {
      const r = await fetch(`${BASE}${path}`)
      if (!r.ok) throw new Error(`${path} status=${r.status}`)
      if (r.headers.get('x-robots-tag') !== 'noindex, nofollow, noarchive') {
        throw new Error(`${path} 缺少 X-Robots-Tag`)
      }
      if (r.headers.get('cache-control') !== 'no-store') throw new Error(`${path} 缺少 no-store`)
      const body = await r.text()
      if (!body.includes(SMOKE_INDEX_MARKER)) throw new Error(`${path} 未回退到 index.html`)
    }
  },
})

cases.push({
  name: '旧 DeepSeek 页面应跳转到 AI 配置',
  run: async () => {
    for (const path of ['/deepseek', '/deepseek/']) {
      const response = await fetch(`${BASE}${path}`, { redirect: 'manual' })
      if (response.status !== 302 || response.headers.get('location') !== '/settings') {
        throw new Error(`${path} 应返回 302 并跳转到 /settings`)
      }
      if (response.headers.get('cache-control') !== 'no-store' || !response.headers.get('x-robots-tag')?.includes('noindex')) {
        throw new Error(`${path} 跳转响应应禁止缓存和索引`)
      }
    }
  },
})

cases.push({
  name: '生产模式未知页面应返回 HTML 404',
  run: async () => {
    const r = await fetch(`${BASE}/does-not-exist`)
    if (r.status !== 404) throw new Error(`期望 404，实际 ${r.status}`)
    if (r.headers.get('x-robots-tag') !== 'noindex, nofollow, noarchive') {
      throw new Error('404 页面缺少 X-Robots-Tag')
    }
    const contentType = r.headers.get('content-type') || ''
    if (!contentType.includes('text/html')) throw new Error(`响应不是 HTML: ${contentType}`)
    const body = await r.text()
    if (!body.includes(SMOKE_NOT_FOUND_MARKER)) throw new Error('未知页面未返回 404 页面')
  },
})

cases.push({
  name: '已下线的 Canvas 与 Cron 接口应返回 404',
  run: async () => {
    const r1 = await fetch(`${BASE}/api/canvas/generate/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'test' }) })
    if (r1.status !== 404) throw new Error(`canvas status=${r1.status}`)
    const r2 = await fetch(`${BASE}/api/cron/jobs`)
    if (r2.status !== 404) throw new Error(`cron status=${r2.status}`)
  },
})
cases.push({
  name: '未登录不得调用公众号采集',
  run: async () => {
    for (const path of ['wechat-search', 'yuanbao-search']) {
      const r = await fetch(`${BASE}/api/materials/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'tikhub', query: '测试' }),
      })
      if (![401, 403].includes(r.status)) throw new Error(`${path}: status=${r.status}`)
    }
  },
})
cases.push({
  name: '微信图片代理允许图片标签访问但拒绝非白名单地址',
  run: async () => {
    const missingUrl = await fetch(`${BASE}/api/wechat/proxy-img`)
    if (missingUrl.status !== 400) throw new Error(`缺少 URL 时期望 400，实际 ${missingUrl.status}`)

    const unsafeUrl = await fetch(`${BASE}/api/wechat/proxy-img?url=${encodeURIComponent('https://example.com/image.png')}`)
    if (unsafeUrl.status !== 403) throw new Error(`非白名单域名期望 403，实际 ${unsafeUrl.status}`)

    const insecureWechatUrl = await fetch(`${BASE}/api/wechat/proxy-img?url=${encodeURIComponent('http://mmbiz.qpic.cn/image.png')}`)
    if (insecureWechatUrl.status !== 403) throw new Error(`非 HTTPS 微信图片期望 403，实际 ${insecureWechatUrl.status}`)
  },
})
cases.push({
  name: '未知 API 应返回 JSON 404，不得回退前端页面',
  run: async () => {
    const r = await fetch(`${BASE}/api/does-not-exist`)
    if (r.status !== 404) throw new Error(`期望 404，实际 ${r.status}`)
    const contentType = r.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) throw new Error(`响应不是 JSON: ${contentType}`)
    const body = await r.json()
    if (body.error !== '接口不存在') throw new Error(`错误信息不正确：${JSON.stringify(body)}`)
  },
})

cases.push({
  name: '未授权访问 /api/articles 应被拒（401/403）',
  run: async () => {
    const r = await fetch(`${BASE}/api/articles`)
    if (r.headers.get('cache-control') !== 'no-store') throw new Error('API 响应缺少 no-store')
    if (r.headers.get('pragma') !== 'no-cache') throw new Error('API 响应缺少 Pragma: no-cache')
    if (r.status !== 401 && r.status !== 403) {
      throw new Error(`期望 401/403，实际 ${r.status}`)
    }
  },
})

cases.push({
  name: '未授权访问 /api/admin/users 应被拒（401/403）',
  run: async () => {
    const r = await fetch(`${BASE}/api/admin/users`)
    if (r.status !== 401 && r.status !== 403) {
      throw new Error(`期望 401/403，实际 ${r.status}`)
    }
  },
})
cases.push({
  name: '历史公共业务路由现在必须登录',
  run: async () => {
    for (const path of ['/api/images', '/api/prompts/list', '/api/templates', '/api/publish/history', '/api/cover-history', '/api/wechat/status']) {
      const r = await fetch(`${BASE}${path}`)
      if (![401, 403].includes(r.status)) throw new Error(`${path} 期望 401/403，实际 ${r.status}`)
    }
  },
})
cases.push({
  name: '错误 Agent API Key 应被拒绝',
  run: async () => {
    const r = await fetch(`${BASE}/api/agent/status`, {
      headers: { 'X-Agent-API-Key': 'wrong-key' },
    })
    if (r.status !== 401) throw new Error(`期望 401，实际 ${r.status}`)
  },
})
cases.push({
  name: 'Agent API Key 应可发现能力',
  run: async () => {
    const r = await fetch(`${BASE}/api/agent/status`, {
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (!r.ok) throw new Error(`status=${r.status}`)
    const data = await r.json()
    if (data.user?.username !== 'admin') throw new Error('Agent 未绑定到 admin 用户')
    if (!Array.isArray(data.capabilities?.articles)) throw new Error('响应中缺少文章能力')
  },
})
cases.push({
  name: 'Agent API Key 不得访问管理员接口',
  run: async () => {
    const r = await fetch(`${BASE}/api/admin/users`, {
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
  },
})
cases.push({
  name: 'Agent API Key 不得访问白名单外接口',
  run: async () => {
    const r = await fetch(`${BASE}/api/settings`, {
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
  },
})
cases.push({
  name: 'Agent API Key 应可写入和读取文章',
  run: async () => {
    const articleId = `20260805-agent-smoke-${Date.now()}`
    const headers = {
      'Content-Type': 'application/json',
      'X-Agent-API-Key': SMOKE_AGENT_API_KEY,
    }
    const saveResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Agent Smoke',
        task: 'Agent 写作任务',
        materials: 'Agent 写作素材',
      }),
    })
    if (!saveResponse.ok) throw new Error(`保存失败 status=${saveResponse.status}`)

    const readResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (!readResponse.ok) throw new Error(`读取失败 status=${readResponse.status}`)
    const article = await readResponse.json()
    if (article.title !== 'Agent Smoke') throw new Error('Agent 读取内容与写入内容不一致')
    if (article.workflow?.currentStage !== 'brief') throw new Error('新文章应从任务阶段开始')

    const workflowResponse = await fetch(`${BASE}/api/articles/${articleId}/workflow`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ event: 'wechat_draft_opened' }),
    })
    if (!workflowResponse.ok) throw new Error(`记录工作流失败 status=${workflowResponse.status}`)
    const workflow = await workflowResponse.json()
    if (!workflow.wechatDraftOpenedAt) throw new Error('工作流未记录公众号预览时间')

    const pushedResponse = await fetch(`${BASE}/api/articles/${articleId}/workflow`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ event: 'wechat_draft_pushed' }),
    })
    if (pushedResponse.status !== 400) throw new Error(`客户端不应能伪造微信草稿成功 status=${pushedResponse.status}`)

    const metricsResponse = await fetch(`${BASE}/api/articles/workflow-metrics`, {
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (!metricsResponse.ok) throw new Error(`读取工作流指标失败 status=${metricsResponse.status}`)
    const metrics = await metricsResponse.json()
    if (metrics.sampleSize !== 0 || metrics.medianMinutes !== null) throw new Error('未经微信回执的文章不应纳入完成样本')

    const deleteResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'DELETE',
      headers: { 'X-Agent-API-Key': SMOKE_AGENT_API_KEY },
    })
    if (!deleteResponse.ok) throw new Error(`清理失败 status=${deleteResponse.status}`)
  },
})
let token = null
let smokeUserId = null
let adminToken = null
let adminUserId = null
const smokeUser = {
  username: `smoke_${Date.now()}`,
  password: 'smoke_pw_8888',
}
cases.push({
  name: '注册新账号',
  run: async () => {
    const r = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(smokeUser),
    })
    if (!r.ok) {
      const t = await r.text()
      throw new Error(`status=${r.status} body=${t.slice(0, 200)}`)
    }
  },
})
cases.push({
  name: '登录拿 token',
  run: async () => {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(smokeUser),
    })
    if (!r.ok) throw new Error(`status=${r.status}`)
    const j = await r.json()
    token = j.token
    smokeUserId = j.user?.id
    if (!token) throw new Error('响应中没有 token')
    if (!smokeUserId) throw new Error('响应中没有用户 ID')
    const adminLogin = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
    if (!adminLogin.ok) throw new Error(`admin 登录失败 status=${adminLogin.status}`)
    const adminJson = await adminLogin.json()
    adminToken = adminJson.token
    adminUserId = adminJson.user?.id
    if (!adminToken || !adminUserId) throw new Error('admin 登录响应不完整')
  },
})
cases.push({
  name: '平台 AI 配置权限隔离、生图目录发现、免配 Key 生成与免费额度扣减/402 拦截',
  run: async () => {
    const userHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // 1. 普通用户初始额度 + 禁止访问/篡改平台 AI 配置
    const me = await (await fetch(`${BASE}/api/auth/me`, { headers: userHeaders })).json()
    if (!me.user?.quota || me.user.quota.unlimited !== false || me.user.quota.total !== 5 || me.user.quota.used !== 0) {
      throw new Error(`新用户初始试用额度异常：${JSON.stringify(me.user?.quota)}`)
    }
    const forbiddenAdminGet = await fetch(`${BASE}/api/admin/ai-config`, { headers: userHeaders })
    if (forbiddenAdminGet.status !== 403) throw new Error(`普通用户读 /api/admin/ai-config 期望 403，实际 ${forbiddenAdminGet.status}`)
    const forbiddenAdminPut = await fetch(`${BASE}/api/admin/ai-config`, {
      method: 'PUT', headers: userHeaders, body: JSON.stringify({ quota: { defaultTrialArticles: 999 } }),
    })
    if (forbiddenAdminPut.status !== 403) throw new Error(`普通用户写 /api/admin/ai-config 期望 403，实际 ${forbiddenAdminPut.status}`)
    const forbiddenSetting = await fetch(`${BASE}/api/settings`, {
      method: 'POST', headers: userHeaders, body: JSON.stringify({ 'ai-config': { articleApiKey: 'hijack' } }),
    })
    if (forbiddenSetting.status !== 403) throw new Error(`普通用户写 ai-config 期望 403，实际 ${forbiddenSetting.status}`)
    const forbiddenPlatformSetting = await fetch(`${BASE}/api/settings`, {
      method: 'POST', headers: userHeaders, body: JSON.stringify({ platform_ai_config: '{}' }),
    })
    if (forbiddenPlatformSetting.status !== 403) throw new Error(`普通用户写 platform_ai_config 期望 403，实际 ${forbiddenPlatformSetting.status}`)

    // 2. 启动本地 Mock LLM，由 Admin 写入平台 AI 配置并验证密钥脱敏与生图目录
    const mockLlm = createServer((req, res) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}')
        if (parsed.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '# 平台统一试写测试\n\n无需普通用户配置 Key，直接出稿。' }, finish_reason: 'stop' }] })}\n\n`)
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: '{"issues":[]}' }, finish_reason: 'stop' }] }))
      })
    })
    await new Promise(resolve => mockLlm.listen(0, '127.0.0.1', resolve))
    const mockPort = mockLlm.address().port
    try {
      const saveResp = await fetch(`${BASE}/api/admin/ai-config`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
          writing: {
            articleProvider: 'openai-compat',
            articleModel: 'smoke-platform-model',
            articleBaseUrl: `http://127.0.0.1:${mockPort}/v1`,
          },
          image: {
            coverProvider: 'dashscope',
            dashscopeModel: 'wan2.6-t2i',
          },
          secrets: {
            articleApiKey: 'sk-platform-secret-plaintext-9999',
            dashscopeApiKey: 'sk-dashscope-secret-plaintext-8888',
          },
        }),
      })
      if (!saveResp.ok) throw new Error(`Admin 保存平台 AI 配置失败 status=${saveResp.status}`)
      const savedText = await saveResp.text()
      if (savedText.includes('sk-platform-secret-plaintext-9999') || savedText.includes('sk-dashscope-secret-plaintext-8888')) {
        throw new Error('管理后台 AI 配置响应泄露了明文密钥')
      }
      const savedJson = JSON.parse(savedText)
      const secrets = savedJson.config?.secrets || savedJson.secrets
      if (!secrets?.articleApiKey?.configured || !secrets?.dashscopeApiKey?.configured) {
        throw new Error('管理后台未标记密钥已配置')
      }

      // 3. 验证生图目录发现（国内通义万相等已就绪）
      const provResp = await fetch(`${BASE}/api/images/providers`, { headers: userHeaders })
      if (!provResp.ok) throw new Error(`/api/images/providers status=${provResp.status}`)
      const provData = await provResp.json()
      const dash = provData.providers?.find(p => p.id === 'dashscope')
      const flux = provData.providers?.find(p => p.id === 'flux-schnell')
      if (!dash?.ready || !flux) throw new Error(`生图引擎目录异常：${JSON.stringify({ dash, flux })}`)

      // 4. 普通用户不传任何 Key 即可使用平台配置生成候选稿，且带多视角与四维质检
      const articleId = `20261212-quota-${Date.now()}`
      const createCand = await fetch(`${BASE}/api/articles/${articleId}/candidates`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({
          task: '写一篇反常识破局短评',
          materials: '测试素材：无需配置 Key 即可生成',
          platform: 'wechat',
          count: 1,
          explorationPreset: 'contrarian-insight',
        }),
      })
      if (!createCand.ok) throw new Error(`创建候选稿失败 status=${createCand.status}`)
      const [cand] = await createCand.json()
      if (cand.explorationPreset !== 'contrarian-insight') {
        throw new Error(`候选稿未保留视角：${cand.explorationPreset}`)
      }
      const streamResp = await fetch(`${BASE}/api/articles/${articleId}/candidates/${cand.id}/stream`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ aiConfig: {} }),
      })
      const streamText = await streamResp.text()
      if (!streamText.includes('event: done')) {
        throw new Error(`普通用户免配 Key 生成失败：${streamText.slice(0, 300)}`)
      }

      // 5. 成功后试用额度应扣减为 1/5；管理员调低为 1 后再生成返回 402
      const meAfter = await (await fetch(`${BASE}/api/auth/me`, { headers: userHeaders })).json()
      if (meAfter.user?.quota?.used !== 1) {
        throw new Error(`生成后额度未扣减：${JSON.stringify(meAfter.user?.quota)}`)
      }
      const listAfter = await (await fetch(`${BASE}/api/articles/${articleId}/candidates`, { headers: userHeaders })).json()
      if (!listAfter[0]?.qualityReport || typeof listAfter[0].qualityReport.overall !== 'number') {
        throw new Error('完成候选稿缺少四维质量评估报告')
      }
      const patchQuota = await fetch(`${BASE}/api/admin/users/${smokeUserId}/quota`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ articleQuota: 1 }),
      })
      if (!patchQuota.ok) throw new Error(`Admin 调整额度失败 status=${patchQuota.status}`)
      const [cand2] = await (await fetch(`${BASE}/api/articles/${articleId}/candidates`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ task: '超额测试', materials: '素材', platform: 'wechat', count: 1 }),
      })).json()
      const blocked = await fetch(`${BASE}/api/articles/${articleId}/candidates/${cand2.id}/stream`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({}),
      })
      if (blocked.status !== 402) throw new Error(`超出试用额度期望 402，实际 ${blocked.status}`)

      // 清理：清空测试平台配置并恢复普通用户额度
      await fetch(`${BASE}/api/admin/ai-config`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
          image: { coverProvider: 'local' },
          clearSecrets: ['articleApiKey', 'dashscopeApiKey'],
        }),
      })
      await fetch(`${BASE}/api/admin/users/${smokeUserId}/quota`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ articleQuota: 5, resetUsed: true }),
      })
    } finally {
      mockLlm.closeAllConnections()
      await new Promise(resolve => mockLlm.close(resolve))
    }
  },
})
cases.push({
  name: '认证接口应拒绝额外字段',
  run: async () => {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...smokeUser, unexpected: true }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
  },
})
cases.push({
  name: '豆包封面生成缺少凭据时应返回可操作错误',
  run: async () => {
    const r = await fetch(`${BASE}/api/generate-cover`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '豆包封面冒烟测试',
        provider: 'doubao',
        aiConfig: { doubaoApiKey: '', doubaoModel: '' },
      }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
    const body = await r.json()
    if (!String(body.error || '').includes('豆包方舟 API Key 或图片模型未配置')) {
      throw new Error(`错误信息不正确：${JSON.stringify(body)}`)
    }
  },
})
cases.push({
  name: 'OpenRouter 封面缺少浏览器与服务端 Key 时不发起生成',
  run: async () => {
    const r = await fetch(`${BASE}/api/generate-cover`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'OpenRouter 封面冒烟测试',
        provider: 'openrouter',
        aiConfig: { openrouterApiKey: '' },
      }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
    const body = await r.json()
    if (!String(body.error || '').includes('OpenRouter API Key 未配置')) {
      throw new Error(`错误信息不正确：${JSON.stringify(body)}`)
    }
    const invalid = await fetch(`${BASE}/api/generate-cover`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'OpenRouter 封面冒烟测试',
        provider: 'openrouter',
        aiConfig: { openrouterApiKey: 'invalid\nheader' },
      }),
    })
    if (invalid.status !== 400) throw new Error(`非法 Key 期望 400，实际 ${invalid.status}`)
  },
})
cases.push({
  name: '同一用户名连续登录失败应触发限流',
  run: async () => {
    const username = `missing_${Date.now()}`
    for (let attempt = 1; attempt <= 6; attempt++) {
      const r = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'wrong-password' }),
      })
      if (attempt <= 5 && r.status !== 401) throw new Error(`第 ${attempt} 次期望 401，实际 ${r.status}`)
      if (attempt === 6) {
        if (r.status !== 429) throw new Error(`第 6 次期望 429，实际 ${r.status}`)
        if (!r.headers.has('retry-after')) throw new Error('429 响应缺少 Retry-After')
      }
    }
  },
})
cases.push({
  name: '公众号采集应拒绝未知服务商',
  run: async () => {
    const r = await fetch(`${BASE}/api/materials/wechat-search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'unknown', query: '测试' }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
  },
})
cases.push({
  name: '元宝搜索校验关键词且默认关闭',
  run: async () => {
    for (const [query, expected] of [[' '.repeat(10), 400], ['字'.repeat(101), 400], ['测试', 503]]) {
      const r = await fetch(`${BASE}/api/materials/yuanbao-search`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      })
      if (r.status !== expected) throw new Error(`期望 ${expected}，实际 ${r.status}`)
    }
  },
})
cases.push({
  name: '自定义搜索服务不得指向内网地址',
  run: async () => {
    const r = await fetch(`${BASE}/api/materials/search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'test', provider: 'searxng', searxngUrl: 'http://127.0.0.1' }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 status=${r.status}`)
    const body = await r.json()
    if (!body.error?.includes('不允许访问')) throw new Error(`安全拦截信息不正确：${JSON.stringify(body)}`)
  },
})
cases.push({
  name: '账号写作档案应按当前用户读写',
  run: async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const profile = {
      persona: {
        enabled: true,
        accountName: 'Smoke 作者',
        accountInfo: '长期记录本地回归测试',
        personalExperiences: '明确参与过 Smoke 测试',
        historicalArticles: '持续发布工程回归记录',
        speakingStyle: '直接说明证据和结果',
        expertise: '自动化回归',
        values: '不把目标写成结果',
        audienceRelationship: '同行实践者',
        otherNotes: '',
        sourceArticleCount: 2,
        sourceArticleTitles: ['回归测试文章'],
        analyzedAt: '2026-11-04T00:00:00.000Z',
      },
      audience: 'Smoke 读者',
      stance: '区分事实与观点',
      tone: '直接',
      languageStyle: '短句为主，不使用破折号',
      bannedPhrases: ['赋能'],
      preferredStructure: '结论先行',
      anglePreference: '从具体问题切入',
      materialPreference: '优先一手材料',
      defaultPlatforms: ['wechat', 'toutiao'],
      visualStyle: '少装饰',
    }
    const saveResponse = await fetch(`${BASE}/api/creator-profile`, {
      method: 'PUT', headers, body: JSON.stringify(profile),
    })
    if (!saveResponse.ok) throw new Error(`保存失败 status=${saveResponse.status}`)
    const readResponse = await fetch(`${BASE}/api/creator-profile`, { headers })
    if (!readResponse.ok) throw new Error(`读取失败 status=${readResponse.status}`)
    const stored = await readResponse.json()
    if (
      stored.audience !== profile.audience
      || stored.persona.accountName !== profile.persona.accountName
      || stored.languageStyle !== profile.languageStyle
      || stored.anglePreference !== profile.anglePreference
      || stored.materialPreference !== profile.materialPreference
      || stored.defaultPlatforms.length !== 2
    ) {
      throw new Error('写作档案读写内容不一致')
    }
    const overviewResponse = await fetch(`${BASE}/api/creator-profile/assets`, { headers })
    if (!overviewResponse.ok) throw new Error(`写作资产概览读取失败 status=${overviewResponse.status}`)
    const overview = await overviewResponse.json()
    if (overview.summary?.dnaLayersCompleted !== 6 || !Array.isArray(overview.recentConfirmedChoices)) {
      throw new Error('写作资产概览结构不完整')
    }

    const otherUser = { username: `smoke_profile_other_${Date.now()}`, password: 'smoke_pw_9999' }
    await fetch(`${BASE}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser),
    })
    const loginResponse = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser),
    })
    const otherToken = (await loginResponse.json()).token
    const otherProfile = await (await fetch(`${BASE}/api/creator-profile`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    })).json()
    if (otherProfile.audience) throw new Error('写作档案跨用户泄漏')
  },
})
cases.push({
  name: '永久记忆应按当前用户隔离',
  run: async () => {
    const primaryHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const primaryMemory = `primary-memory-${Date.now()}`
    const savePrimary = await fetch(`${BASE}/api/settings/global_memory`, {
      method: 'PUT', headers: primaryHeaders, body: JSON.stringify({ value: primaryMemory }),
    })
    if (!savePrimary.ok) throw new Error(`主账号保存失败 status=${savePrimary.status}`)

    const otherUser = { username: `smoke_memory_other_${Date.now()}`, password: 'smoke_pw_9999' }
    const registerResponse = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser),
    })
    if (!registerResponse.ok) throw new Error(`副账号注册失败 status=${registerResponse.status}`)
    const loginResponse = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser),
    })
    if (!loginResponse.ok) throw new Error(`副账号登录失败 status=${loginResponse.status}`)
    const otherToken = (await loginResponse.json()).token
    const otherHeaders = { Authorization: `Bearer ${otherToken}`, 'Content-Type': 'application/json' }

    const initialOther = await (await fetch(`${BASE}/api/settings/global_memory`, { headers: otherHeaders })).json()
    if (initialOther.value) throw new Error('副账号读取到了主账号永久记忆')
    const allOther = await (await fetch(`${BASE}/api/settings`, { headers: otherHeaders })).json()
    if (allOther.global_memory) throw new Error('批量配置接口泄漏了主账号永久记忆')
    if (Object.keys(allOther).some(key => key.startsWith('global_memory:'))) throw new Error('批量配置接口暴露了私有存储键')

    const forbidden = await fetch(`${BASE}/api/settings/global_memory:${smokeUserId}`, { headers: otherHeaders })
    if (forbidden.status !== 403) throw new Error(`跨用户私有键访问期望 403，实际 ${forbidden.status}`)

    const otherMemory = `other-memory-${Date.now()}`
    const saveOther = await fetch(`${BASE}/api/settings/global_memory`, {
      method: 'PUT', headers: otherHeaders, body: JSON.stringify({ value: otherMemory }),
    })
    if (!saveOther.ok) throw new Error(`副账号保存失败 status=${saveOther.status}`)
    const readPrimary = await (await fetch(`${BASE}/api/settings/global_memory`, { headers: primaryHeaders })).json()
    const readOther = await (await fetch(`${BASE}/api/settings/global_memory`, { headers: otherHeaders })).json()
    if (readPrimary.value !== primaryMemory) throw new Error('副账号写入覆盖了主账号永久记忆')
    if (readOther.value !== otherMemory) throw new Error('副账号未读到自己的永久记忆')
  },
})
cases.push({
  name: '微信数据快照应自动分档并按用户隔离',
  run: async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const snapshot = {
      version: 1,
      source: 'wechat-browser',
      accountName: 'Smoke 公众号',
      collectedAt: new Date().toISOString(),
      period: { start: '2026-08-20', end: '2026-09-18' },
      scope: 'visible-ranking',
      metric: 'period-readers',
      collection: { complete: true, nextOffset: 0 },
      trafficSources: [{ name: '推荐', percent: 50 }],
      dashboard: {
        daily: [{
          date: '2026-09-18',
          readers: 1200,
          sharers: 80,
          collectors: 40,
          sourceReaders: 20,
          publishedArticles: 1,
        }],
      },
      publications: { complete: true, items: [{ id: '9000_1', title: '旧标题', albums: [], shares: 11, likes: 0, wows: 2 }] },
      articles: Array.from({ length: 8 }, (_, index) => ({
        id: `${9000 + index}_1`,
        title: `自动数据 ${index + 1}`,
        publishedAt: '2026-09-01',
        reads: 800 - index * 100,
        shareOfReads: 12.5,
      })),
    }
    const saved = await fetch(`${BASE}/api/wechat-analytics`, {
      method: 'POST', headers, body: JSON.stringify(snapshot),
    })
    if (!saved.ok) throw new Error(`快照保存失败 status=${saved.status}`)
    const relinked = await fetch(`${BASE}/api/wechat-analytics`, {
      method: 'POST', headers, body: JSON.stringify({ ...snapshot, publications: undefined }),
    })
    if (!relinked.ok) throw new Error('旧版快照回写失败')
    const invalidUrl = await fetch(`${BASE}/api/wechat-analytics`, {
      method: 'POST', headers, body: JSON.stringify({ ...snapshot, publications: { complete: true,
        items: [{ ...snapshot.publications.items[0], url: 'https://example.test/private' }] } }),
    })
    if (invalidUrl.status !== 400) throw new Error('发表记录必须只接受公开微信原文链接')
    const otherAccount = await fetch(`${BASE}/api/wechat-analytics`, { headers: { Authorization: `Bearer ${adminToken}` } })
    if (!otherAccount.ok || (await otherAccount.json()).snapshots.some(item => item.accountName === snapshot.accountName)) {
      throw new Error('发表记录未按用户隔离')
    }
    const response = await fetch(`${BASE}/api/wechat-analytics`, { headers })
    if (!response.ok) throw new Error(`快照读取失败 status=${response.status}`)
    const data = await response.json()
    if (
      data.snapshots?.[0]?.articles?.length !== 8
      || data.snapshots[0].collection?.complete !== true
      || data.snapshots[0].publications?.items[0]?.shares !== 11
      || data.snapshots[0].publications?.items[0]?.likes !== 0
      || data.snapshots[0].dashboard?.daily?.[0]?.readers !== 1200
    ) {
      throw new Error('快照列表、看板数据或完整性状态不正确')
    }
    const insights = await (await fetch(`${BASE}/api/articles/production-insights`, { headers })).json()
    if (insights.audienceEvidence?.highAttention?.[0]?.title !== '自动数据 1') {
      throw new Error('自动高关注文章未进入创作反馈')
    }
    const settings = await (await fetch(`${BASE}/api/settings`, { headers })).json()
    if (Object.keys(settings).some(key => key.startsWith('wechat_analytics'))) {
      throw new Error('批量配置接口暴露了微信数据私有键')
    }
    const missingCookie = await fetch(`${BASE}/api/wechat-analytics/collect`, {
      method: 'POST', headers, body: JSON.stringify({ cookies: '[]' }),
    })
    if (missingCookie.status !== 400) throw new Error(`空 Cookie 应被拒绝，实际 ${missingCookie.status}`)
    if ((await missingCookie.text()).includes('slave_sid')) throw new Error('错误响应不得回显 Cookie')
  },
})
cases.push({
  name: '创作反馈接口应返回可解释统计结构',
  run: async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const articleResponse = await fetch(`${BASE}/api/articles/feedback-smoke`, {
      method: 'POST', headers, body: JSON.stringify({
        title: '高表现 Smoke 文章',
        task: '验证作者确认的写作取舍',
        materials: '测试素材只用于隔离环境',
        article: '# 高表现 Smoke 文章\n\n保留这句。\n\n删掉空泛开场。',
      }),
    })
    if (!articleResponse.ok) throw new Error(`文章保存失败 status=${articleResponse.status}`)
    const feedbackResponse = await fetch(`${BASE}/api/articles/feedback-smoke/feedback`, {
      method: 'POST', headers, body: JSON.stringify({
        layer: 'structure',
        note: '删掉空泛开场，直接进入问题。',
        retainedExpressions: ['保留这句。'],
      }),
    })
    if (!feedbackResponse.ok) throw new Error(`写作取舍保存失败 status=${feedbackResponse.status}`)
    const workflow = await feedbackResponse.json()
    if (workflow.feedback?.layer !== 'structure') throw new Error('写作取舍没有保存六层分类')
    const scoreResponse = await fetch(`${BASE}/api/scores/feedback-smoke`, {
      method: 'POST', headers, body: JSON.stringify({ title: '高表现 Smoke 文章', platform: 'wechat', views: 12000, composite: 88 }),
    })
    if (!scoreResponse.ok) throw new Error(`评分保存失败 status=${scoreResponse.status}`)
    const response = await fetch(`${BASE}/api/articles/production-insights`, {
      headers,
    })
    if (!response.ok) throw new Error(`status=${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data.topArticles) || typeof data.patterns !== 'object' || data.topArticles[0]?.title !== '高表现 Smoke 文章') {
      throw new Error('创作反馈结构不完整')
    }
    if (data.creatorExperiences?.[0]?.layer !== 'structure') throw new Error('创作反馈没有返回六层分类')
    await fetch(`${BASE}/api/scores/feedback-smoke/wechat`, { method: 'DELETE', headers })
    await fetch(`${BASE}/api/articles/feedback-smoke`, { method: 'DELETE', headers })
  },
})
cases.push({
  name: '用 token 访问 /api/articles 应通过',
  run: async () => {
    const r = await fetch(`${BASE}/api/articles`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!r.ok) throw new Error(`status=${r.status}`)
  },
})
cases.push({
  name: 'RAG 候选接口应接受任务与素材组合查询',
  run: async () => {
    const r = await fetch(`${BASE}/api/rag/candidates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: '固定写作模板',
        materials: '本篇文章独有的主题素材',
        topK: 8,
      }),
    })
    if (!r.ok) throw new Error(`status=${r.status}`)
    const body = await r.json()
    if (!Array.isArray(body.candidates)) throw new Error('响应中缺少 candidates 数组')
  },
})
cases.push({
  name: '小红书发布必须登录，缺少平台 Cookie 时不创建发布记录',
  run: async () => {
    const anonymous = await fetch(`${BASE}/api/xiaohongshu/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentType: 'article', title: 'smoke', content: 'smoke' }),
    })
    if (anonymous.status !== 401) throw new Error(`未登录期望 401，实际 ${anonymous.status}`)
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const before = await (await fetch(`${BASE}/api/xiaohongshu/records`, { headers })).json()
    const missingCookie = await fetch(`${BASE}/api/xiaohongshu/publish`, {
      method: 'POST', headers,
      body: JSON.stringify({ contentType: 'article', title: 'smoke', content: 'smoke' }),
    })
    const body = await missingCookie.json()
    if (missingCookie.status !== 401 || !String(body.error).includes('Cookie')) {
      throw new Error(`平台凭据错误响应不正确：${JSON.stringify(body)}`)
    }
    const after = await (await fetch(`${BASE}/api/xiaohongshu/records`, { headers })).json()
    if (!Array.isArray(after.records) || JSON.stringify(before.records) !== JSON.stringify(after.records)) {
      throw new Error('校验失败的请求不应创建发布记录')
    }
  },
})
cases.push({
  name: '独立 HTML 图片草稿必须归属已有文章',
  run: async () => {
    const r = await fetch(`${BASE}/api/wechat/draft`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Wx-AppId': 'smoke-app', 'X-Wx-AppSecret': 'smoke-fixture' },
      body: JSON.stringify({ articleId: '20261231-missing-html-board', title: '海报', sourceArticle: '', templateId: 'h5-custom', content: '<section class="wx-sheet-draft"><img src="/api/images/uploads/missing.png"></section>' }),
    })
    if (r.status !== 409) throw new Error(`未保存的图片草稿期望 409，实际 ${r.status}`)
  },
})
cases.push({
  name: '微信浏览器发布必须登录并校验 Cookie，校验失败时不得访问微信发布页',
  run: async () => {
    const endpoint = `${BASE}/api/wechat/draft/smoke-media/publish`
    const anonymous = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index: 0, cookies: '[]', options: {} }),
    })
    if (anonymous.status !== 401) throw new Error(`未登录期望 401，实际 ${anonymous.status}`)

    const invalidCookie = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Wx-AppId': 'smoke-app-id',
        'X-Wx-AppSecret': 'smoke-app-secret',
      },
      body: JSON.stringify({ index: 0, cookies: '[]', options: { enableAllAds: true } }),
    })
    const body = await invalidCookie.json()
    if (invalidCookie.status !== 400 || !String(body.error).includes('Cookie')) {
      throw new Error(`微信浏览器发布凭据错误响应不正确：${JSON.stringify(body)}`)
    }
  },
})
cases.push({
  name: '小红书标题超过 20 字仍应通过长度校验',
  run: async () => {
    const r = await fetch(`${BASE}/api/xiaohongshu/article-metadata`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: '这是一个明确超过二十个汉字但仍应通过标题长度校验的小红书标题',
        content: 'Smoke 正文',
      }),
    })
    if (r.status !== 400) throw new Error(`期望缺少 API Key 的 400，实际 ${r.status}`)
    const body = await r.json()
    if (!String(body.error || '').includes('API Key')) {
      throw new Error(`标题未越过长度校验：${JSON.stringify(body)}`)
    }
  },
})
cases.push({
  name: '小红书异常超长标题应被拒绝',
  run: async () => {
    const r = await fetch(`${BASE}/api/xiaohongshu/article-metadata`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: '长'.repeat(501),
        content: 'Smoke 正文',
      }),
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
    const body = await r.json()
    if (!String(body.error || '').includes('最多 500 个字')) {
      throw new Error(`错误信息不正确：${JSON.stringify(body)}`)
    }
  },
})
cases.push({
  name: '合法中文文章 ID 应可保存和读取',
  run: async () => {
    const articleId = `20260805-smoke-中文标题-${Date.now()}`
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }
    const saveResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Smoke 中文标题', task: 'Smoke 测试任务', materials: 'Smoke 测试素材' }),
    })
    if (!saveResponse.ok) throw new Error(`保存失败 status=${saveResponse.status}`)

    const readResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!readResponse.ok) throw new Error(`读取失败 status=${readResponse.status}`)
    const article = await readResponse.json()
    if (article.title !== 'Smoke 中文标题') throw new Error('读取内容与保存内容不一致')

    const deleteResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!deleteResponse.ok) throw new Error(`清理失败 status=${deleteResponse.status}`)
  },
})
cases.push({
  name: '已有公众号正文不得被空内容覆盖',
  run: async () => {
    const articleId = `20260805-protect-content-${Date.now()}`
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }
    const original = '# 不能丢失的公众号正文\n\n这是一段必须被保护的内容。'
    const createResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ article: original, title: '正文保护测试' }),
    })
    if (!createResponse.ok) throw new Error(`创建失败 status=${createResponse.status}`)

    const clearResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ article: '' }),
    })
    if (clearResponse.status !== 409) {
      throw new Error(`空覆盖应返回 409，实际 ${clearResponse.status}`)
    }

    const readResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const article = await readResponse.json()
    if (article.article !== original) throw new Error('空覆盖后原正文未被保留')

    const updated = `${original}\n\n新增内容。`
    const updateResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ article: updated }),
    })
    if (!updateResponse.ok) throw new Error(`正常更新失败 status=${updateResponse.status}`)

    const updatedResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const updatedArticle = await updatedResponse.json()
    if (updatedArticle.article !== updated) throw new Error('正常正文更新未保存')

    const backupDir = join(SMOKE_DATA_ROOT, 'data', 'article-backups', smokeUserId, articleId)
    const backupFiles = readdirSync(backupDir)
    if (backupFiles.length === 0) throw new Error('正常更新前未保存正文备份')
    const backupContents = backupFiles.map((filename) => readFileSync(join(backupDir, filename), 'utf8'))
    if (!backupContents.includes(original)) throw new Error('正文备份内容不正确')

    const deleteResponse = await fetch(`${BASE}/api/articles/${articleId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!deleteResponse.ok) throw new Error(`清理失败 status=${deleteResponse.status}`)
  },
})
cases.push({
  name: '带后缀文章的小红书标题不得覆盖公众号正文',
  run: async () => {
    const articleId = `20260805-带标题后缀-${Date.now()}`
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }
    const original = '# 带后缀文章正文\n\n保存空的小红书标题时，这段正文不能消失。'
    const saveResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        article: original,
        xiaohongshuTitle: '',
        title: '侧车路径保护测试',
      }),
    })
    if (!saveResponse.ok) throw new Error(`保存失败 status=${saveResponse.status}`)

    const readResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!readResponse.ok) throw new Error(`读取失败 status=${readResponse.status}`)
    const article = await readResponse.json()
    if (article.article !== original) throw new Error('小红书标题覆盖了公众号正文')
    if (article.xiaohongshuTitle !== '') throw new Error('小红书标题读取结果不正确')

    const deleteResponse = await fetch(`${BASE}/api/articles/${encodeURIComponent(articleId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!deleteResponse.ok) throw new Error(`清理失败 status=${deleteResponse.status}`)
  },
})
cases.push({
  name: '目录逃逸文章 ID 应被拒绝',
  run: async () => {
    const r = await fetch(`${BASE}/api/articles/%2e%2e%2foutside`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (r.status !== 400) throw new Error(`期望 400，实际 ${r.status}`)
  },
})

cases.push({
  name: '普通文章双平台生成在模型静默期间应持续保活并保存完整正文',
  run: async () => {
    const profileResp = await fetch(`${BASE}/api/creator-profile`, { headers: { Authorization: `Bearer ${token}` } })
    const smokeProfile = await profileResp.json()
    await fetch(`${BASE}/api/creator-profile`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(smokeProfile),
    })
    await smokeArticleStream(BASE, adminToken)
  },
})
cases.push({
  name: '账号人设 Agent 应分析当前用户历史成稿和已发布摘要',
  run: () => smokePersonaAgent(BASE, adminToken),
})
cases.push({
  name: '候选稿并发上限、断点续写、原文保护与用户隔离',
  run: () => smokeCandidates(BASE, adminToken),
})

cases.push({
  name: '文章 Agent 先检索、拟提纲，再生成候选稿并记录参考',
  run: () => smokeWritingAgent(BASE, adminToken, join(SMOKE_DATA_ROOT, 'data'), adminUserId),
})
cases.push({
  name: '浏览器代发候选稿模型请求并在断开时保存正文',
  run: () => smokeBrowserModel(BASE, adminToken),
})
cases.push({
  name: '修改密码后原 Token 应立即失效',
  run: async () => {
    const newPassword = 'smoke_pw_changed_9999'
    const changeResponse = await fetch(`${BASE}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPassword: smokeUser.password, newPassword }),
    })
    if (!changeResponse.ok) throw new Error(`修改密码失败 status=${changeResponse.status}`)

    const staleResponse = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
    if (staleResponse.status !== 401) throw new Error(`修改密码后旧 Token 期望 401，实际 ${staleResponse.status}`)

    const loginResponse = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: smokeUser.username, password: newPassword }),
    })
    if (!loginResponse.ok) throw new Error(`新密码登录失败 status=${loginResponse.status}`)
    token = (await loginResponse.json()).token
  },
})
cases.push({
  name: '刊物级模板同步与 AI 智能排版接口鉴权/校验',
  run: async () => {
    const unauth = await fetch(`${BASE}/api/enhance-layout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '测试内容' }),
    })
    if (![401, 403].includes(unauth.status)) {
      throw new Error(`未登录 /api/enhance-layout 期望 401/403，实际 ${unauth.status}`)
    }

    const emptyResp = await fetch(`${BASE}/api/enhance-layout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '   ' }),
    })
    if (emptyResp.status !== 400) {
      throw new Error(`空正文 /api/enhance-layout 期望 400，实际 ${emptyResp.status}`)
    }

    const tmplResp = await fetch(`${BASE}/api/templates`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    if (!tmplResp.ok) throw new Error(`GET /api/templates 失败 status=${tmplResp.status}`)
    const list = await tmplResp.json()
    const ids = new Set(list.map(t => t.id))
    for (const id of ['editorial-emerald', 'latepost-ink', 'sspai-clean', 'dandu-serif', 'swiss-grid', 'morning-photo']) {
      if (!ids.has(id)) throw new Error(`缺少内置刊物主题 ${id}`)
    }

    const unauthTitleLab = await fetch(`${BASE}/api/title-lab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试标题', content: '测试正文内容' }),
    })
    if (unauthTitleLab.status !== 401) {
      throw new Error(`未登录调用 /api/title-lab 期望 401，实际 ${unauthTitleLab.status}`)
    }

    const emptyTitleLab = await fetch(`${BASE}/api/title-lab`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: '', content: '' }),
    })
    if (emptyTitleLab.status !== 400) {
      throw new Error(`空正文 /api/title-lab 期望 400，实际 ${emptyTitleLab.status}`)
    }
  },
})

cases.push({
  name: '增长飞轮：数据反哺写作资产、选题雷达 SSRF 防护与常青扫描',
  run: async () => {
    for (const ep of ['/api/radar/library', '/api/radar/sources', '/api/radar/evergreen', '/api/radar/hot']) {
      const unauth = await fetch(`${BASE}${ep}`)
      if (unauth.status !== 401) throw new Error(`未登录 ${ep} 期望 401，实际 ${unauth.status}`)
    }
    const unauthDistill = await fetch(`${BASE}/api/wechat-analytics/distill-rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ applyToProfile: false }),
    })
    if (unauthDistill.status !== 401) throw new Error(`未登录 distill-rules 期望 401，实际 ${unauthDistill.status}`)

    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // SSRF 防护：拒绝内网 RSS 与内网原文读取
    const ssrfResp = await fetch(`${BASE}/api/radar/sources`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'rss', name: '内网探测', url: 'http://127.0.0.1:8080/feed.xml' }),
    })
    if (ssrfResp.status !== 400) throw new Error(`内网 RSS 应返回 400，实际 ${ssrfResp.status}`)

    const ssrfRead = await fetch(`${BASE}/api/radar/read-source`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ url: 'http://127.0.0.1:3000/health' }),
    })
    if (ssrfRead.status !== 400) throw new Error(`内网 read-source 应返回 400，实际 ${ssrfRead.status}`)

    // 实时热榜接口结构校验
    const hotResp = await fetch(`${BASE}/api/radar/hot`, { headers: { Authorization: `Bearer ${token}` } })
    if (!hotResp.ok) throw new Error(`GET /api/radar/hot 失败 status=${hotResp.status}`)
    const hotData = await hotResp.json()
    if (!Array.isArray(hotData.items) || typeof hotData.updatedAt !== 'string') {
      throw new Error(`热榜返回结构异常: ${JSON.stringify(hotData)}`)
    }

    // 添加关注词 -> 实时搜索 & 扫描抓真料（严禁产出假模板） -> 删除
    const addResp = await fetch(`${BASE}/api/radar/sources`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'keyword', name: '高校与AI' }),
    })
    if (addResp.status !== 201) throw new Error(`添加关注词失败 status=${addResp.status}`)
    const createdSource = await addResp.json()

    const liveSearchResp = await fetch(`${BASE}/api/radar/search`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ query: '高校' }),
    })
    if (!liveSearchResp.ok) throw new Error(`POST /api/radar/search 失败 status=${liveSearchResp.status}`)
    const liveSearchData = await liveSearchResp.json()
    if (!Array.isArray(liveSearchData.items)) throw new Error('radar search items 应为数组')

    const scanResp = await fetch(`${BASE}/api/radar/scan`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    })
    if (!scanResp.ok) throw new Error(`选题雷达扫描失败 status=${scanResp.status}`)
    const scanData = await scanResp.json()
    if (!Array.isArray(scanData.pitches)) {
      throw new Error(`选题雷达 pitches 应为数组`)
    }
    if (scanData.pitches.some(p => String(p.title || '').includes('内容增长与工作流') && !p.sourceUrl)) {
      throw new Error('选题雷达不得再产出无来源的假模板卡片')
    }

    for (const pitch of scanData.pitches.filter(p => p.discoveryAnchor)) {
      if (!pitch.bodyRead || !pitch.agentAnalyzed || !pitch.title.includes(pitch.discoveryAnchor)
        || pitch.keyFacts?.length !== 2 || !pitch.keyFacts.every(f => f.includes(pitch.discoveryAnchor))) {
        throw new Error('调查选题必须保留两处含追查对象的原文')
      }
    }

    const delResp = await fetch(`${BASE}/api/radar/sources/${encodeURIComponent(createdSource.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!delResp.ok) throw new Error(`删除对标源失败 status=${delResp.status}`)

    // 数据反哺写作资产：提炼并写回账号写作档案
    const distillResp = await fetch(`${BASE}/api/wechat-analytics/distill-rules`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ applyToProfile: true }),
    })
    if (!distillResp.ok) throw new Error(`distill-rules 失败 status=${distillResp.status}`)
    const distilled = await distillResp.json()
    if (!distilled.appliedToProfile || !Array.isArray(distilled.rules) || distilled.rules.length === 0) {
      throw new Error('distill-rules 返回结构不完整')
    }

    // 常青文章扫描
    const everResp = await fetch(`${BASE}/api/radar/evergreen`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!everResp.ok) throw new Error(`evergreen 失败 status=${everResp.status}`)
    const everData = await everResp.json()
    if (!Array.isArray(everData.candidates)) throw new Error('evergreen candidates 应为数组')
  },
})

cases.push({
  name: '外部输入生态：MCP Agent 模板发现能力与语音口述直出鉴权/去口水话',
  run: async () => {
    // 1. Agent API Key 可发现刊物模板（供 Dashy MCP Server 调用）
    const agentTmpl = await fetch(`${BASE}/api/templates`, {
      headers: { 'X-Agent-Api-Key': SMOKE_AGENT_API_KEY },
    })
    if (!agentTmpl.ok) throw new Error(`Agent 访问 /api/templates 期望 200，实际 ${agentTmpl.status}`)
    const tmpls = await agentTmpl.json()
    if (!Array.isArray(tmpls) || tmpls.length === 0) throw new Error('Agent /api/templates 应返回模板列表')

    // 2. 语音口述转草稿：未登录 401
    const unauthVoice = await fetch(`${BASE}/api/articles/20261214-voice-smoke/voice-to-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: '嗯，那个，就是说今天测试一下语音口述去口水话直出功能。', mode: 'materials' }),
    })
    if (unauthVoice.status !== 401) throw new Error(`未登录 voice-to-draft 期望 401，实际 ${unauthVoice.status}`)

    // 3. 登录态过短文本 400
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const shortVoice = await fetch(`${BASE}/api/articles/20261214-voice-smoke/voice-to-draft`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ transcript: '太短', mode: 'draft' }),
    })
    if (shortVoice.status !== 400) throw new Error(`过短文本 voice-to-draft 期望 400，实际 ${shortVoice.status}`)

    // 4. 登录态正常去口水话整理
    const okVoice = await fetch(`${BASE}/api/articles/20261214-voice-smoke/voice-to-draft`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        transcript: '嗯，那个，就是说今天我在书店里翻完了一本排版设计书，然后呢，怎么说呢，我发现真正耐读的长文从来不是靠堆字数，而是每隔四百字就有视觉呼吸。',
        mode: 'draft',
        title: '耐读长文的视觉呼吸',
      }),
    })
    if (!okVoice.ok) throw new Error(`voice-to-draft 失败 status=${okVoice.status}`)
    const voiceData = await okVoice.json()
    if (!voiceData.result || !voiceData.result.includes('书店') || voiceData.removedFillerCount < 1) {
      throw new Error(`voice-to-draft 返回不符合预期: ${JSON.stringify(voiceData)}`)
    }
  },
})

cases.push({
  name: '排期与音频延伸：编辑部日历 CRUD、/calendar SPA 路由与播客脚本接口',
  run: async () => {
    // 1. /calendar 生产路由应回退到 index.html 且禁止索引
    const calPage = await fetch(`${BASE}/calendar`)
    if (!calPage.ok) throw new Error(`/calendar 页面期望 200，实际 ${calPage.status}`)
    if (calPage.headers.get('x-robots-tag') !== 'noindex, nofollow, noarchive') {
      throw new Error('/calendar 缺少 X-Robots-Tag')
    }

    // 2. 未登录访问 /api/calendar 与 /podcast-script 均应返回 401
    const unauthCal = await fetch(`${BASE}/api/calendar`)
    if (unauthCal.status !== 401) throw new Error(`未登录 /api/calendar 期望 401，实际 ${unauthCal.status}`)

    const unauthPod = await fetch(`${BASE}/api/articles/20261214-pod-smoke/podcast-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试', content: '这是一段超过三十字的测试文章内容，用于验证未登录拦截逻辑。', mode: 'podcast' }),
    })
    if (unauthPod.status !== 401) throw new Error(`未登录 podcast-script 期望 401，实际 ${unauthPod.status}`)

    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // 3. 排期日期格式校验 & 读写删闭环
    const badDate = await fetch(`${BASE}/api/calendar/20261214-cal-smoke`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ scheduledDate: '2026/12/14', status: 'ready', platforms: ['wechat'] }),
    })
    if (badDate.status !== 400) throw new Error(`非法日期应返回 400，实际 ${badDate.status}`)

    const putCal = await fetch(`${BASE}/api/calendar/20261214-cal-smoke`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ scheduledDate: '2026-12-20', status: 'ready', platforms: ['wechat', 'xiaohongshu'], note: '周日晚推送' }),
    })
    if (!putCal.ok) throw new Error(`保存排期失败 status=${putCal.status}`)

    const listCal = await fetch(`${BASE}/api/calendar`, { headers: { Authorization: `Bearer ${token}` } })
    if (!listCal.ok) throw new Error(`查询日历失败 status=${listCal.status}`)
    const calData = await listCal.json()
    if (!calData.schedules?.some(s => s.articleId === '20261214-cal-smoke' && s.scheduledDate === '2026-12-20')) {
      throw new Error('日历列表未包含刚保存的排期记录')
    }

    const delCal = await fetch(`${BASE}/api/calendar/20261214-cal-smoke`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!delCal.ok) throw new Error(`移除排期失败 status=${delCal.status}`)

    // 3b. 已推送状态同步接口（含未登录鉴权校验）
    const unauthSync = await fetch(`${BASE}/api/calendar/sync-published`, { method: 'POST' })
    if (unauthSync.status !== 401) throw new Error(`未登录 sync-published 期望 401，实际 ${unauthSync.status}`)

    const syncResp = await fetch(`${BASE}/api/calendar/sync-published`, {
      method: 'POST',
      headers: authHeaders,
    })
    if (!syncResp.ok) throw new Error(`sync-published 失败 status=${syncResp.status}`)
    const syncData = await syncResp.json()
    if (typeof syncData.syncedCount !== 'number' || !Array.isArray(syncData.articles) || !Array.isArray(syncData.warnings)) {
      throw new Error(`sync-published 响应结构异常: ${JSON.stringify(syncData)}`)
    }

    // 3c. 知识库 RAG 配置：管理员与平台 AI 配置双向同步；普通用户独立隔离配置、绝不继承管理员知识库
    const unauthRagCfg = await fetch(`${BASE}/api/rag/config`)
    if (unauthRagCfg.status !== 401) throw new Error(`未登录 /api/rag/config 期望 401，实际 ${unauthRagCfg.status}`)

    const userRagCfgResp = await fetch(`${BASE}/api/rag/config`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!userRagCfgResp.ok) throw new Error(`普通用户 /api/rag/config 失败 status=${userRagCfgResp.status}`)
    const userRagCfgData = await userRagCfgResp.json()
    if (userRagCfgData.rag?.allowLocalFallback !== false) {
      throw new Error(`本地模型应已下线，allowLocalFallback 必须为 false，实际 ${userRagCfgData.rag?.allowLocalFallback}`)
    }
    if (userRagCfgData.canEdit !== true || userRagCfgData.isolated !== true) {
      throw new Error(`普通用户访问 /api/rag/config 应返回 canEdit=true & isolated=true，实际 ${JSON.stringify({ canEdit: userRagCfgData.canEdit, isolated: userRagCfgData.isolated })}`)
    }
    const userPutRag = await fetch(`${BASE}/api/rag/config`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        rag: {
          embeddingModel: 'user-own-embedding',
          zhipuKnowledgeMode: 'remote',
          zhipuKnowledgeIds: 'user-only-kb-123',
        },
      }),
    })
    if (!userPutRag.ok) throw new Error(`普通用户写自己隔离的 /api/rag/config 应成功，实际 ${userPutRag.status}`)
    const userPutRagData = await userPutRag.json()
    if (userPutRagData.rag?.embeddingModel !== 'user-own-embedding' || userPutRagData.isolated !== true) {
      throw new Error(`普通用户保存独立知识库配置返回异常: ${JSON.stringify(userPutRagData)}`)
    }

    // 校验 /api/settings 不泄露用户私有 RAG 配置键，且支持个人资产导出/导入
    const settingsLeakCheck = await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (settingsLeakCheck.ok) {
      const settingsObj = await settingsLeakCheck.json()
      const leakedRagKeys = Object.keys(settingsObj).filter((k) => k.startsWith('user_rag_config:'))
      if (leakedRagKeys.length > 0) {
        throw new Error(`/api/settings 不得泄露 user_rag_config 私有键: ${leakedRagKeys.join(',')}`)
      }
    }
    const exportAssetsResp = await fetch(`${BASE}/api/settings/export-assets`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!exportAssetsResp.ok) throw new Error(`导出个人资产失败 status=${exportAssetsResp.status}`)
    const exportedBundle = await exportAssetsResp.json()
    if (exportedBundle.schemaVersion !== 1 || !Array.isArray(exportedBundle.articles) || !Array.isArray(exportedBundle.customTemplates)) {
      throw new Error(`导出个人资产格式异常: ${JSON.stringify(exportedBundle)}`)
    }
    const importAssetsResp = await fetch(`${BASE}/api/settings/import-assets`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ bundle: exportedBundle, overwriteExisting: false }),
    })
    if (!importAssetsResp.ok) throw new Error(`导入个人资产失败 status=${importAssetsResp.status}`)
    const importAssetsData = await importAssetsResp.json()
    if (importAssetsData.success !== true) {
      throw new Error(`导入个人资产响应异常: ${JSON.stringify(importAssetsData)}`)
    }
    // 校验历史文章批量导入接口与公众号历史同步鉴权
    const importHistoryResp = await fetch(`${BASE}/api/articles/import-history`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        articles: [{ title: 'Smoke历史文风样本', content: '# Smoke历史文风样本\n\n短句直接，先给结论。' }],
      }),
    })
    if (!importHistoryResp.ok) throw new Error(`批量导入历史文章失败 status=${importHistoryResp.status}`)
    const importHistoryData = await importHistoryResp.json()
    if (importHistoryData.success !== true || importHistoryData.imported !== 1) {
      throw new Error(`批量导入历史文章返回异常: ${JSON.stringify(importHistoryData)}`)
    }
    const syncWxNoCreds = await fetch(`${BASE}/api/wechat/sync-history`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ includePublished: true, includeDrafts: true }),
    })
    if (syncWxNoCreds.status !== 401) {
      throw new Error(`未传公众号凭据调用 sync-history 期望 401，实际 ${syncWxNoCreds.status}`)
    }

    const adminAuthHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }
    const ragCfgResp = await fetch(`${BASE}/api/rag/config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    if (!ragCfgResp.ok) throw new Error(`管理员 /api/rag/config 失败 status=${ragCfgResp.status}`)
    const ragCfgData = await ragCfgResp.json()
    if (ragCfgData.canEdit !== true || ragCfgData.isolated !== false) {
      throw new Error(`管理员访问 /api/rag/config 应返回 canEdit=true & isolated=false`)
    }
    if (ragCfgData.rag?.embeddingModel === 'user-own-embedding' || ragCfgData.rag?.zhipuKnowledgeIds === 'user-only-kb-123') {
      throw new Error(`普通用户写入的 RAG 配置不应污染管理员配置: ${JSON.stringify(ragCfgData.rag)}`)
    }

    const origRag = ragCfgData.rag
    const putRagResp = await fetch(`${BASE}/api/rag/config`, {
      method: 'PUT',
      headers: adminAuthHeaders,
      body: JSON.stringify({
        rag: {
          embeddingBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
          embeddingModel: 'embedding-3',
          embeddingDimensions: '1024',
          zhipuKnowledgeMode: 'remote',
          zhipuKnowledgeIds: 'admin-secret-kb-999',
          allowLocalFallback: true,
        },
      }),
    })
    if (!putRagResp.ok) throw new Error(`PUT /api/rag/config 失败 status=${putRagResp.status}`)
    const putRagData = await putRagResp.json()
    if (putRagData.rag?.allowLocalFallback !== false || putRagData.rag?.embeddingModel !== 'embedding-3' || putRagData.rag?.embeddingDimensions !== '1024') {
      throw new Error(`PUT /api/rag/config 返回异常: ${JSON.stringify(putRagData)}`)
    }
    const adminAiCheck = await fetch(`${BASE}/api/admin/ai-config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    if (!adminAiCheck.ok) throw new Error(`校验平台 AI 配置失败 status=${adminAiCheck.status}`)
    const adminAiData = await adminAiCheck.json()
    if (adminAiData.config?.rag?.embeddingModel !== 'embedding-3' || adminAiData.config?.rag?.allowLocalFallback !== false) {
      throw new Error(`知识库 RAG 配置未同步到平台 AI 配置: ${JSON.stringify(adminAiData.config?.rag)}`)
    }
    // 校验管理员更新知识库后，普通用户仍严格隔离，不继承管理员知识库 ID
    const userRagRecheckResp = await fetch(`${BASE}/api/rag/config`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const userRagRecheck = await userRagRecheckResp.json()
    if (userRagRecheck.rag?.zhipuKnowledgeIds === 'admin-secret-kb-999' || userRagRecheck.rag?.embeddingModel !== 'user-own-embedding') {
      throw new Error(`管理员知识库配置泄露到了普通用户: ${JSON.stringify(userRagRecheck.rag)}`)
    }
    // 恢复原配置，避免污染测试环境
    await fetch(`${BASE}/api/rag/config`, {
      method: 'PUT',
      headers: adminAuthHeaders,
      body: JSON.stringify({
        rag: {
          embeddingBaseUrl: origRag.embeddingBaseUrl,
          embeddingModel: origRag.embeddingModel,
          embeddingDimensions: origRag.embeddingDimensions,
          zhipuKnowledgeMode: origRag.zhipuKnowledgeMode,
          zhipuKnowledgeIds: origRag.zhipuKnowledgeIds,
          allowLocalFallback: false,
        },
      }),
    })

    // 4. 双人播客脚本接口（确定性回退或 AI 生成均应返回含 stella & tide 的双声线对话）
    // 3d. DeepSeek V4.1 多模态信息图工坊与视觉体检接口鉴权 & 参数校验 + 平台模型能力发现
    const unauthCraft = await fetch(`${BASE}/api/articles/20261214-vc-smoke/visual-craft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brief: '测试信息图' }),
    })
    if (unauthCraft.status !== 401) throw new Error(`未登录 visual-craft 期望 401，实际 ${unauthCraft.status}`)

    const badCraft = await fetch(`${BASE}/api/articles/20261214-vc-smoke/visual-craft`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ brief: '短' }),
    })
    if (badCraft.status !== 400) throw new Error(`visual-craft 过短 brief 期望 400，实际 ${badCraft.status}`)

    const comicUrl = `${BASE}/api/articles/20261214-vc-smoke/closing-comic`
    const comicBody = JSON.stringify({ article: '一位学生想找锡纸花甲粉，同学回复说搬到了南亭。' })
    const unauthComic = await fetch(comicUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: comicBody })
    if (unauthComic.status !== 401) throw new Error(`未登录生成漫画期望 401，实际 ${unauthComic.status}`)
    const shortComic = await fetch(comicUrl, { method: 'POST', headers: authHeaders, body: JSON.stringify({ article: '短文' }) })
    if (shortComic.status !== 400) throw new Error(`漫画短正文期望 400，实际 ${shortComic.status}`)
    const staleComic = await fetch(`${BASE}/api/articles/20261214-vc-smoke`, { method: 'POST', headers: authHeaders,
      body: JSON.stringify({ expectedArticle: '旧版本', article: '带漫画的新版本' }) })
    if (staleComic.status !== 409) throw new Error(`采用漫画时遇到并发修改期望 409，实际 ${staleComic.status}`)

    const unauthQa = await fetch(`${BASE}/api/articles/20261214-vc-smoke/visual-qa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: '<p>正文内容超过二十个字符用于视觉体检</p>' }),
    })
    if (unauthQa.status !== 401) throw new Error(`未登录 visual-qa 期望 401，实际 ${unauthQa.status}`)

    const badQa = await fetch(`${BASE}/api/articles/20261214-vc-smoke/visual-qa`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ html: '<p>短</p>' }),
    })
    if (badQa.status !== 400) throw new Error(`visual-qa 过短 html 期望 400，实际 ${badQa.status}`)

    const statusResp = await fetch(`${BASE}/api/config/status`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!statusResp.ok) throw new Error(`/api/config/status 失败 status=${statusResp.status}`)
    const statusJson = await statusResp.json()
    if (!statusJson.articleCapabilities || typeof statusJson.articleCapabilities.contextWindowTokens !== 'number') {
      throw new Error(`/api/config/status 缺少 articleCapabilities: ${JSON.stringify(statusJson)}`)
    }
    const podResp = await fetch(`${BASE}/api/articles/20261214-pod-smoke/podcast-script`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: '用双人播客延长长文生命周期',
        content: '## 第一章：为什么听文章有效\n\n通勤时间很适合先听两分钟音频导读，再决定要不要收藏精读完整图文版。\n\n## 第二章：双人对谈更像聊天\n\n比起单人念稿，两位主持一问一答能自然把核心观点和反常识案例讲透。',
        mode: 'podcast',
      }),
    })
    if (!podResp.ok) throw new Error(`podcast-script 失败 status=${podResp.status}`)
    const podData = await podResp.json()
    if (!Array.isArray(podData.turns) || podData.turns.length < 4 || !podData.turns.some(t => t.voice === 'tide')) {
      throw new Error(`podcast-script 返回不符合预期: ${JSON.stringify(podData)}`)
    }
  },
})

cases.push({
  name: '微信后台服务端加密托管接口鉴权、隐私隔离与状态管理',
  run: async () => {
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // 1. 未登录访问被拒绝
    const unauthStatus = await fetch(`${BASE}/api/wechat-session`)
    if (unauthStatus.status !== 401) throw new Error(`未登录 GET /api/wechat-session 期望 401，实际 ${unauthStatus.status}`)

    // 2. 初始状态应为未连接
    const initResp = await fetch(`${BASE}/api/wechat-session`, { headers: { Authorization: `Bearer ${token}` } })
    if (!initResp.ok) throw new Error(`GET /api/wechat-session 失败 status=${initResp.status}`)
    const initData = await initResp.json()
    if (initData.session?.connected !== false || initData.session?.status !== 'none') {
      throw new Error(`初始托管状态异常: ${JSON.stringify(initData)}`)
    }

    // 3. 未托管时请求使用托管会话采集应返回 400
    const noSessionCollect = await fetch(`${BASE}/api/wechat-analytics/collect`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ useServerSession: true }),
    })
    if (noSessionCollect.status !== 400) {
      throw new Error(`未托管时 collect(useServerSession) 期望 400，实际 ${noSessionCollect.status}`)
    }

    // 4. 非法 Cookie 导入返回 400
    const badImport = await fetch(`${BASE}/api/wechat-session/import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ cookies: '[]', verify: false }),
    })
    if (badImport.status !== 400) throw new Error(`空 Cookie 导入期望 400，实际 ${badImport.status}`)

    // 5. 合法 Cookie 加密托管（跳过外网校验）后响应不得包含原始凭据
    const secretVal = `smoke_sid_${Date.now()}`
    const okImport = await fetch(`${BASE}/api/wechat-session/import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        cookies: JSON.stringify([
          { name: 'slave_sid', value: secretVal, domain: '.mp.weixin.qq.com', path: '/' },
        ]),
        accountName: 'Smoke 托管测试号',
        verify: false,
      }),
    })
    if (!okImport.ok) throw new Error(`POST /api/wechat-session/import 失败 status=${okImport.status}`)
    const okImportText = await okImport.text()
    if (okImportText.includes(secretVal)) throw new Error('托管响应中泄漏了明文 slave_sid')
    const okImportData = JSON.parse(okImportText)
    if (!okImportData.session?.connected || okImportData.session?.cookieCount < 1) {
      throw new Error(`导入后托管状态异常: ${okImportText}`)
    }

    // 6. /api/settings 不得暴露 wechat_backend_session 私有键，且直连返回 403
    const allSettings = await (await fetch(`${BASE}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })).json()
    if (Object.keys(allSettings).some(k => k.startsWith('wechat_backend_session:'))) {
      throw new Error('/api/settings 泄漏了 wechat_backend_session 私有键')
    }
    const directPrivate = await fetch(`${BASE}/api/settings/wechat_backend_session:${smokeUserId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (directPrivate.status !== 403) {
      throw new Error(`直读私有 wechat_backend_session 键期望 403，实际 ${directPrivate.status}`)
    }

    // 7. 保活频率配置校验
    const badPatch = await fetch(`${BASE}/api/wechat-session/settings`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ keepAliveIntervalHours: 99 }),
    })
    if (badPatch.status !== 400) throw new Error(`非法保活频率期望 400，实际 ${badPatch.status}`)

    const okPatch = await fetch(`${BASE}/api/wechat-session/settings`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ keepAliveEnabled: false, keepAliveIntervalHours: 12 }),
    })
    if (!okPatch.ok) throw new Error(`PATCH /api/wechat-session/settings 失败 status=${okPatch.status}`)
    const patched = await okPatch.json()
    if (patched.session?.keepAliveEnabled !== false || patched.session?.keepAliveIntervalHours !== 12) {
      throw new Error(`保活设置更新不生效: ${JSON.stringify(patched)}`)
    }

    // 8. 断开托管清理
    const delResp = await fetch(`${BASE}/api/wechat-session`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!delResp.ok) throw new Error(`DELETE /api/wechat-session 失败 status=${delResp.status}`)
    const delData = await delResp.json()
    if (delData.session?.connected !== false || delData.session?.status !== 'none') {
      throw new Error(`断开托管后状态异常: ${JSON.stringify(delData)}`)
    }
  },
})

cases.push({
  name: '登出后原 Token 应立即失效',
  run: async () => {
    const logoutResponse = await fetch(`${BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!logoutResponse.ok) throw new Error(`登出失败 status=${logoutResponse.status}`)

    const meResponse = await fetch(`${BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (meResponse.status !== 401) throw new Error(`登出后期望 401，实际 ${meResponse.status}`)
  },
})
cases.push({
  name: '高成本写接口应使用独立限流',
  run: async () => {
    let limited = false
    for (let attempt = 1; attempt <= 61; attempt++) {
      const r = await fetch(`${BASE}/api/generate-cover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'rate-limit-smoke' }),
      })
      if (r.status === 429) {
        if (!r.headers.has('retry-after')) throw new Error('高成本接口 429 响应缺少 Retry-After')
        limited = true
        break
      }
      if (r.status !== 401) throw new Error(`限流前期望 401，实际 ${r.status}`)
    }
    if (!limited) throw new Error('61 次请求内未触发高成本接口限流')
  },
})

;(async () => {
  startServer()
  if (!(await waitHealthy())) {
    fail('30s 内 /health 未就绪')
    stopServer()
    process.exit(1)
  }

  let pass = 0
  let failCount = 0
  for (const c of cases) {
    try {
      await c.run()
      console.log(`  ✅ ${c.name}`)
      pass++
    } catch (e) {
      console.error(`  ❌ ${c.name} — ${e.message}`)
      failCount++
    }
  }

  console.log(`\nsmoke: ${pass} pass / ${failCount} fail`)
  stopServer()
  process.exit(failCount === 0 ? 0 : 1)
})()
