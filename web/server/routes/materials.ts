/**
 * 素材采集路由
 *
 * POST /api/materials/fetch-url        - Jina Reader 解析 URL，返回 Markdown 正文
 * POST /api/materials/fetch-url-batch  - 批量 Jina Reader 读取全文（并发上限 3）
 * POST /api/materials/search           - Serper/Bing/SearXNG 搜索，返回标题+摘要+URL 列表
 * POST /api/materials/wechat-search    - 通过付费服务搜索公众号文章
 * POST /api/materials/yuanbao-search   - 搜索元宝 AI 回答并解析公众号原文
 * POST /api/materials/wechat-article   - 通过付费服务读取公众号正文
 * POST /api/materials/:articleId/save  - 追加素材片段到 materials.md
 * GET  /api/materials/:articleId       - 读取当前 materials.md 内容
 */
import { Router } from 'express'
import axios from 'axios'
import FormData from 'form-data'
import fs from 'fs'
import multer from 'multer'
import path from 'path'
import { YUANBAO_SEARCH_ENABLED } from '../config.js'
import { resolveEffectiveAIConfig } from '../aiPlatformConfig.ts'
import { logger } from '../logger.js'
import { resolveZhipuApiKey } from '../utils/providerKeys.ts'
import { authMiddleware } from '../authMiddleware.js'
import { validateArticleId } from '../articleIdMiddleware.ts'
import { ArticleContentConflictError, resolveArticleFiles } from '../articleStorage.ts'
import { ArticlePageReadError, readArticlePage } from '../utils/search/readArticlePage.ts'
import { assertPublicHttpUrl } from '../utils/networkPolicy.ts'
import { searchYuanbao, YuanbaoSearchError } from '../utils/yuanbaoSearch.ts'
import {
  fetchWechatArticle,
  searchWechatArticles,
  type WechatCollectorProvider,
  type WechatCollectorSort,
  type WechatCollectorTimeRange,
} from '../utils/wechatCollector.js'

const router = Router()
const parseUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
})

// 所有路由都需要登录（与 articles.js 保持一致）
router.use(authMiddleware)

const PARSE_FILE_TYPES = new Set([
  'pdf', 'docx', 'doc', 'xls', 'xlsx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg',
  'csv', 'txt', 'md', 'html', 'bmp', 'gif', 'webp', 'heic', 'tiff', 'heif', 'jp2',
])

// ── POST /api/materials/parse-file ────────────────────────────────────────────
// 文件仅在内存中转发给智谱，不写入项目运行目录。普通文档走同步解析；手写图走 OCR。
router.post('/parse-file', parseUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择要解析的文件' })
    const mode = req.body.mode === 'handwriting' ? 'handwriting' : 'document'
    const extension = path.extname(req.file.originalname).slice(1).toLowerCase()
    if (!PARSE_FILE_TYPES.has(extension)) {
      return res.status(400).json({ error: `暂不支持 .${extension || '未知'} 文件` })
    }
    if (mode === 'handwriting' && !['png', 'jpg', 'jpeg'].includes(extension)) {
      return res.status(400).json({ error: '手写 OCR 仅支持 PNG、JPG、JPEG 图片' })
    }

    const effectiveCfg = resolveEffectiveAIConfig({
      role: req.user.role,
      requestConfig: req.body.apiKey ? { zhipuApiKey: req.body.apiKey } : undefined,
    })
    const apiKey = resolveZhipuApiKey(effectiveCfg)
    if (!apiKey) return res.status(400).json({ error: '平台暂未配置智谱 API Key，请联系管理员' })

    const form = new FormData()
    form.append('file', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
    })
    const endpoint = mode === 'handwriting'
      ? 'https://open.bigmodel.cn/api/paas/v4/files/ocr'
      : 'https://open.bigmodel.cn/api/paas/v4/files/parser/sync'
    if (mode === 'handwriting') {
      form.append('tool_type', 'hand_write')
      form.append('language_type', 'CHN_ENG')
      form.append('probability', 'false')
    } else {
      form.append('tool_type', 'prime-sync')
      form.append('file_type', extension.toUpperCase())
    }

    const response = await axios.post(endpoint, form, {
      headers: { ...form.getHeaders(), Authorization: `Bearer ${apiKey}` },
      maxBodyLength: 52 * 1024 * 1024,
      timeout: 120000,
    })
    const content = mode === 'handwriting'
      ? (Array.isArray(response.data?.words_result)
        ? response.data.words_result.map((item: { words?: string }) => item.words || '').filter(Boolean).join('\n')
        : '')
      : String(response.data?.content || '')
    if (!content.trim()) {
      return res.status(502).json({ error: response.data?.message || '智谱未返回可用文本' })
    }
    res.json({
      title: req.file.originalname,
      content: content.slice(0, 100000),
      method: mode === 'handwriting' ? 'zhipu-ocr' : 'zhipu-file-parser',
    })
  } catch (error: unknown) {
    const message = axios.isAxiosError(error)
      ? error.response?.data?.error?.message || error.response?.data?.message || error.message
      : error instanceof Error ? error.message : String(error)
    logger.error('MATERIALS', '智谱文件解析失败', { error: message })
    res.status(502).json({ error: `智谱文件解析失败：${message}` })
  }
})

router.param('articleId', (req, res, next) => validateArticleId(req, res, next))

// ── GET /api/materials/:articleId ─────────────────────────────────────────────
router.get('/:articleId', (req, res) => {
  try {
    const p = resolveArticleFiles(req.user.id, req.params.articleId).materials
    const content = fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : ''
    res.json({ content })
  } catch (e) {
    res.status(e instanceof ArticleContentConflictError ? 400 : 500).json({ error: e.message })
  }
})

// ── 网页正文读取 ─────────────────────────────────────────────────────────
router.post('/fetch-url', async (req, res) => {
  const { url, jinaApiKey = '' } = req.body
  if (typeof url !== 'string' || !url.trim()) return res.status(400).json({ error: '缺少 url 参数' })
  try {
    const result = await readArticlePage(url, { jinaApiKey })
    res.json({ ...result, url })
  } catch (error) {
    res.status(500).json({ error: error instanceof ArticlePageReadError ? error.message : '网页读取失败' })
  }
})

router.post('/fetch-url-batch', async (req, res) => {
  const { urls, jinaApiKey = '' } = req.body
  if (!Array.isArray(urls) || urls.length === 0) return res.status(400).json({ error: '缺少 urls 参数' })
  const results = []
  for (let i = 0; i < urls.length; i += 3) {
    results.push(...await Promise.all(urls.slice(i, i + 3).map(async (url: string) => {
      try {
        const { content } = await readArticlePage(url, { jinaApiKey })
        return { url, content, ok: true }
      } catch (error) {
        return { url, content: '', ok: false, error: error instanceof ArticlePageReadError ? error.message : '网页读取失败' }
      }
    })))
  }
  res.json({ results })
})

router.post('/yuanbao-search', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : ''
  if (!query || query.length > 100) return res.status(400).json({ error: '请输入 1 至 100 个字符的搜索关键词' })
  if (!YUANBAO_SEARCH_ENABLED) return res.status(503).json({ error: '当前服务器未启用元宝 AI 搜索' })

  const controller = new AbortController()
  const abort = () => controller.abort()
  res.once('close', abort)
  try {
    const result = await searchYuanbao(query, controller.signal)
    if (!controller.signal.aborted) res.json(result)
  } catch (error) {
    if (controller.signal.aborted) return
    if (error instanceof YuanbaoSearchError) return res.status(error.status).json({ error: error.message })
    // 浏览器异常可能附带含搜索词的请求 URL。
    logger.warn('MATERIALS', '元宝搜索请求失败', { errorType: error instanceof Error ? error.name : 'UnknownError' })
    res.status(502).json({ error: '暂时无法连接元宝 AI 搜索，请稍后再试' })
  } finally {
    res.off('close', abort)
  }
})

// ── POST /api/materials/wechat-search ────────────────────────────────────────
// 通过已配置的付费服务搜索公开公众号文章，付费密钥只保留在服务端环境变量中。
router.post('/wechat-search', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : ''
  const provider = req.body?.provider as WechatCollectorProvider
  const sort = req.body?.sort as WechatCollectorSort | undefined
  const publishTime = req.body?.publishTime as WechatCollectorTimeRange | undefined
  const cursor = typeof req.body?.cursor === 'string' ? req.body.cursor : ''
  const page = Number(req.body?.page) || 1

  if (!query) return res.status(400).json({ error: '请输入公众号文章关键词' })
  if (query.length > 100) return res.status(400).json({ error: '搜索关键词不能超过 100 个字符' })
  if (provider !== 'tikhub' && provider !== 'dajiala') {
    return res.status(400).json({ error: '公众号采集服务商无效' })
  }
  if (sort && !['default', 'latest', 'hot'].includes(sort)) {
    return res.status(400).json({ error: '排序方式无效' })
  }
  if (publishTime && !['all', 'day', 'week', 'half_year'].includes(publishTime)) {
    return res.status(400).json({ error: '发布时间范围无效' })
  }

  try {
    const result = await searchWechatArticles({
      provider,
      query,
      sort,
      publishTime,
      cursor,
      page,
    })
    res.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : '公众号文章搜索失败'
    logger.error('MATERIALS', '公众号文章搜索失败', { provider, error: message })
    res.status(502).json({ error: message })
  }
})

// ── POST /api/materials/wechat-article ───────────────────────────────────────
// 使用搜索时选择的付费服务读取正文，避免将服务商密钥暴露给浏览器。
router.post('/wechat-article', async (req, res) => {
  const provider = req.body?.provider as WechatCollectorProvider
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : ''
  if (provider !== 'tikhub' && provider !== 'dajiala') {
    return res.status(400).json({ error: '公众号采集服务商无效' })
  }
  if (!url) return res.status(400).json({ error: '缺少公众号文章链接' })

  try {
    const result = await fetchWechatArticle(provider, url)
    res.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : '公众号文章读取失败'
    logger.error('MATERIALS', '公众号文章读取失败', { provider, error: message })
    res.status(502).json({ error: message })
  }
})

// ── POST /api/materials/search ────────────────────────────────────────────────
// 支持智谱（Zhipu）、Serper（Google/Baidu）、SearXNG（免费/自建）
router.post('/search', async (req, res) => {
  const { query, provider, apiKey, engine = 'google', num = 10, searxngUrl, glmApiKey } = req.body
  if (!query) return res.status(400).json({ error: '缺少 query 参数' })

  try {
    let results = []

    if (provider === 'searxng') {
      // SearXNG — 开源聚合搜索引擎，无需 API Key，可用公共实例
      // searx.be 限制了程序访问，改用 paulgo.io（稳定、支持 JSON API）
      const baseUrl = (searxngUrl || 'https://paulgo.io').replace(/\/$/, '')
      try {
        await assertPublicHttpUrl(baseUrl)
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : '搜索服务地址不合法'
        return res.status(400).json({ error: message })
      }
      const params = new URLSearchParams({
        q:       query,
        format:  'json',
        engines: engine || 'google,bing,duckduckgo',
        lang:    'zh-CN',
        pageno:  '1',
      })
      const resp = await fetch(`${baseUrl}/search?${params}`, {
        headers: {
          'Accept':     'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; autowriting-bot/1.0)',
        },
        signal: AbortSignal.timeout(15000),
      })
      if (!resp.ok) {
        const errText = await resp.text()
        return res.status(502).json({ error: `SearXNG 返回 ${resp.status}: ${errText.slice(0, 200)}` })
      }
      const data = await resp.json()
      const items = data.results || []
      results = items.slice(0, num).map(item => ({
        title:   item.title   || '',
        snippet: item.content || item.snippet || '',
        url:     item.url     || '',
        source:  (() => { try { return new URL(item.url || 'https://unknown').hostname } catch { return 'unknown' } })(),
        engine:  (item.engines || []).join(','),
      }))

    } else if (provider === 'serper') {
      if (!apiKey) return res.status(400).json({ error: '未配置 Serper API Key，请在「AI 配置」页面填写，或切换到「SearXNG（免费）」' })
      // Serper.dev — 支持 google / baidu / bing 等 engine
      const resp = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY':    apiKey,
        },
        body:   JSON.stringify({ q: query, gl: 'cn', hl: 'zh-cn', num, engine }),
        signal: AbortSignal.timeout(15000),
      })
      if (!resp.ok) {
        const errText = await resp.text()
        return res.status(502).json({ error: `Serper API 错误 ${resp.status}: ${errText}` })
      }
      const data = await resp.json()
      const organic = data.organic || []
      results = organic.slice(0, num).map(item => ({
        title:   item.title   || '',
        snippet: item.snippet || '',
        url:     item.link    || '',
        source:  (() => { try { return new URL(item.link || 'https://unknown').hostname } catch { return 'unknown' } })(),
      }))

    } else if (provider === 'bing') {
      if (!apiKey) return res.status(400).json({ error: '未配置 Bing API Key，请在「AI 配置」页面填写' })
      // Bing Search API
      const params = new URLSearchParams({
        q:     query,
        mkt:   'zh-CN',
        count: String(num),
      })
      const resp = await fetch(`https://api.bing.microsoft.com/v7.0/search?${params}`, {
        headers: { 'Ocp-Apim-Subscription-Key': apiKey },
        signal:  AbortSignal.timeout(15000),
      })
      if (!resp.ok) {
        const errText = await resp.text()
        return res.status(502).json({ error: `Bing API 错误 ${resp.status}: ${errText}` })
      }
      const data = await resp.json()
      const webPages = data.webPages?.value || []
      results = webPages.slice(0, num).map(item => ({
        title:   item.name    || '',
        snippet: item.snippet || '',
        url:     item.url     || '',
        source:  (() => { try { return new URL(item.url || 'https://unknown').hostname } catch { return 'unknown' } })(),
      }))

    } else if (provider === 'zhipu') {
      // 智谱搜索 — 与 LLM 共用 GLM_API_KEY，零额外配置
      // 单独填写的素材搜索 Key 必须优先；只有留空时才复用文章模型的智谱 Key。
      const effectiveCfg = resolveEffectiveAIConfig({
        role: req.user.role,
        requestConfig: { ...(req.body.aiConfig || {}), ...(glmApiKey ? { glmApiKey } : {}) },
      })
      const zhipuKey = resolveZhipuApiKey(effectiveCfg, req.user.role === 'admin' ? apiKey : undefined)
      if (!zhipuKey) return res.status(400).json({ error: '平台暂未配置智谱搜索 API Key，请联系管理员' })
      const resp = await fetch('https://open.bigmodel.cn/api/paas/v4/web_search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${zhipuKey}`,
        },
        body: JSON.stringify({
          search_engine: 'search_std',
          search_query: String(query).slice(0, 70),
          search_intent: false,
          count: Math.min(Math.max(Number(num) || 10, 1), 50),
          search_recency_filter: 'noLimit',
          content_size: 'medium',
        }),
        signal: AbortSignal.timeout(30000),
      })
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '')
        let upstreamMessage = ''
        try {
          const payload = JSON.parse(errText)
          upstreamMessage = typeof payload?.error?.message === 'string' ? payload.error.message : ''
        } catch {
          upstreamMessage = ''
        }
        const error = resp.status === 401
          ? '智谱搜索 API Key 无效或已过期，请在「AI 配置 → 素材搜索」更新 Key'
          : `智谱搜索 API 返回 ${resp.status}${upstreamMessage ? `：${upstreamMessage}` : ''}`
        return res.status(502).json({ error })
      }
      const data = await resp.json()
      const items = data.search_result || []
      results = items.slice(0, num).map(item => ({
        title:   item.title   || '',
        snippet: item.content || '',
        url:     item.link    || '',
        source:  item.media || (() => { try { return new URL(item.link || 'https://unknown').hostname } catch { return 'unknown' } })(),
        datePublished: item.publish_date || null,
      }))

    } else {
      // 未指定 provider 时自动检测
      return res.status(400).json({ error: `不支持的搜索服务商: ${provider || '未指定'}。支持：zhipu / serper / bing / searxng` })
    }

    res.json({ results, query })
  } catch (e) {
    const msg = e.name === 'TimeoutError' ? '搜索请求超时（15s）' : e.message
    logger.error('MATERIALS', '搜索失败', { error: msg })
    res.status(500).json({ error: msg })
  }
})

// ── POST /api/materials/:articleId/save ───────────────────────────────────────
// 追加素材到 materials.md（追加而非覆盖，保留已有内容）
router.post('/:articleId/save', (req, res) => {
  try {
    const { content, mode = 'append' } = req.body
    if (typeof content !== 'string' || !content.trim()) return res.status(400).json({ error: '缺少 content 参数' })

    const p      = resolveArticleFiles(req.user.id, req.params.articleId).materials
    const dir    = path.dirname(p)
    fs.mkdirSync(dir, { recursive: true })

    if (mode === 'replace') {
      fs.writeFileSync(p, content, 'utf-8')
    } else {
      // append：如果文件已有内容，加两行空行分隔
      const existing = fs.existsSync(p) ? fs.readFileSync(p, 'utf-8').trimEnd() : ''
      const newContent = existing ? `${existing}\n\n---\n\n${content}` : content
      fs.writeFileSync(p, newContent, 'utf-8')
    }

    res.json({ ok: true })
  } catch (e) {
    res.status(e instanceof ArticleContentConflictError ? 400 : 500).json({ error: e.message })
  }
})

export default router
