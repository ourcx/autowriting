/**
 * RAG 管理路由
 * POST /api/rag/index      - 异步构建/重建向量索引（立即返回 queued: true）
 * GET  /api/rag/status     - 查询索引状态（含构建进度 + 混合检索能力标志）
 * POST /api/rag/search     - 手动搜索调试（支持 scoreThreshold / topK 参数）
 * POST /api/rag/candidates - 按文章维度聚合的候选列表（供用户手动选择）
 * POST /api/rag/context    - 根据选定目录读取完整文章内容
 */
import { Router } from 'express'
import axios from 'axios'
import fs from 'fs'
import path from 'path'
import {
  aggregateArticleCandidates,
  buildCandidateSearchQuery,
  retrieveRelevant,
  getIndexStatus,
  extractSearchQuery,
} from '../rag.js'
import { DRAFTS_DIR } from '../config.js'
import {
  getPlatformAIConfigMasked,
  getPublicPlatformStatus,
  platformConfigToFlatAIConfig,
  resolveEffectiveAIConfig,
  savePlatformAIConfig,
} from '../aiPlatformConfig.ts'
import { authMiddleware, requireAdmin } from '../authMiddleware.js'
import { logger } from '../logger.js'
import { buildIndexInWorker } from '../ragIndexWorker.ts'

const router = Router()

// 记录每个用户的异步构建状态
// Map<userId, { running, progress, error, startedAt, result, finishedAt, pending }>
//   running:    是否正在构建
//   finishedAt: 上次成功完成时间（用于冷却判断）
//   pending:    冷却期内被拒的请求标记，冷却结束后自动补跑一次（合并多次保存）
const buildState = new Map()

// 冷却窗口：上次构建完成后 N 毫秒内，新请求会被合并/跳过
// 避免「编辑器连续点保存」短时间触发多次全量重建把 embedding 接口打爆
const BUILD_COOLDOWN_MS = 60 * 1000

function getState(userId) {
  if (!buildState.has(userId)) {
    buildState.set(userId, {
      running: false, progress: '', error: null, startedAt: null,
      result: null, finishedAt: null, pending: false,
    })
  }
  return buildState.get(userId)
}

/**
 * 异步触发索引构建。三个并发控制：
 *   1. running 中：跳过（避免叠加），但标记 pending 以便跑完后补跑
 *   2. 冷却期内（距上次完成 < BUILD_COOLDOWN_MS）：标记 pending，冷却到点后由定时器补跑一次
 *   3. 否则：立即开跑
 * 这样可以保证「连续 N 次保存」最多只触发 1 次重建 + 冷却后 1 次补跑，共 2 次。
 *
 * @param {object} options.force 用户在 RAG 页面点「重建索引」时传 true，绕过冷却
 */
export async function triggerBuildIndex(aiConfig, userId, { force = false } = {}) {
  const state = getState(userId)

  // 1. 正在跑：跳过（buildIndex 完成后会检查 pending 自动补跑，无需在此标记）
  if (state.running) {
    state.pending = true
    return
  }

  // 2. 在冷却期内：force=true 时跳过冷却（用户主动点重建按钮）
  const now = Date.now()
  if (!force && state.finishedAt && now - state.finishedAt < BUILD_COOLDOWN_MS) {
    if (!state.pending) {
      state.pending = true
      const wait = BUILD_COOLDOWN_MS - (now - state.finishedAt)
      setTimeout(() => {
        const s = getState(userId)
        if (s.pending && !s.running) {
          s.pending = false
          // 递归调用：此时已过冷却期，会进入正常分支
          triggerBuildIndex(aiConfig, userId).catch(() => {})
        }
      }, wait + 50)
    }
    return
  }

  // 3. 正常启动
  state.running = true
  state.pending = false
  state.progress = '准备中...'
  state.error = null
  state.startedAt = new Date()
  state.result = null

  setImmediate(async () => {
    try {
      state.progress = '扫描文章...'
      const result = await buildIndexInWorker(aiConfig, userId)
      state.result = result
      state.progress = `完成（${result.indexed} 篇 / ${result.chunks} 段）`
    } catch (err) {
      logger.error('RAG', '异步索引失败', { error: err.message })
      state.error = err.message
      state.progress = '构建失败'
    } finally {
      state.running = false
      state.finishedAt = Date.now()
      // 跑完后若期间又被请求过，安排冷却到点后补跑一次
      if (state.pending) {
        setTimeout(() => {
          const s = getState(userId)
          if (s.pending && !s.running) {
            s.pending = false
            triggerBuildIndex(aiConfig, userId).catch(() => {})
          }
        }, BUILD_COOLDOWN_MS + 50)
      }
    }
  })
}

// 所有 RAG 路由需要登录
router.use(authMiddleware)

// GET /api/rag/config — 读取与「AI 平台配置 → 向量知识库 RAG」双向同步的服务端配置（密钥脱敏）
router.get('/config', (req, res) => {
  try {
    const view = getPlatformAIConfigMasked()
    const flat = platformConfigToFlatAIConfig()
    const cloudReady =
      view.rag.zhipuKnowledgeMode !== 'off' &&
      Boolean(view.rag.zhipuKnowledgeIds.trim()) &&
      Boolean(flat.zhipuApiKey)
    res.json({
      canEdit: req.user.role === 'admin',
      rag: view.rag,
      secrets: {
        embeddingApiKey: view.secrets.embeddingApiKey,
        zhipuApiKey: view.secrets.zhipuApiKey,
      },
      ragReady: Boolean(flat.embeddingApiKey),
      cloudReady,
      updatedAt: view.updatedAt,
    })
  } catch (err) {
    logger.error('RAG', '读取同步 RAG 配置失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: '读取知识库配置失败' })
  }
})

// PUT /api/rag/config — 管理员双向同步更新平台 RAG 配置（与 /admin?tab=ai 共用同一份持久化存储）
router.put('/config', requireAdmin, (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {}
    const ragPatch = body.rag && typeof body.rag === 'object' ? body.rag as Record<string, unknown> : {}
    const embeddingApiKey = typeof body.embeddingApiKey === 'string' ? body.embeddingApiKey.trim() : ''
    const clearEmbeddingApiKey = body.clearEmbeddingApiKey === true

    const saved = savePlatformAIConfig({
      rag: {
        ...(typeof ragPatch.embeddingBaseUrl === 'string' ? { embeddingBaseUrl: ragPatch.embeddingBaseUrl.trim() } : {}),
        ...(typeof ragPatch.embeddingModel === 'string' ? { embeddingModel: ragPatch.embeddingModel.trim() } : {}),
        ...(typeof ragPatch.embeddingDimensions === 'string' ? { embeddingDimensions: ragPatch.embeddingDimensions.trim() } : {}),
        ...(typeof ragPatch.embeddingInstruction === 'string' ? { embeddingInstruction: ragPatch.embeddingInstruction.trim() } : {}),
        ...(typeof ragPatch.embeddingBatchSize === 'string' ? { embeddingBatchSize: ragPatch.embeddingBatchSize.trim() } : {}),
        ...(typeof ragPatch.embeddingBatchDelayMs === 'string' ? { embeddingBatchDelayMs: ragPatch.embeddingBatchDelayMs.trim() } : {}),
        allowLocalFallback: false,
        ...(ragPatch.zhipuKnowledgeMode === 'off' || ragPatch.zhipuKnowledgeMode === 'remote' || ragPatch.zhipuKnowledgeMode === 'hybrid'
          ? { zhipuKnowledgeMode: ragPatch.zhipuKnowledgeMode }
          : {}),
        ...(typeof ragPatch.zhipuKnowledgeIds === 'string' ? { zhipuKnowledgeIds: ragPatch.zhipuKnowledgeIds } : {}),
        ...(ragPatch.zhipuKnowledgeRecallMethod === 'embedding' || ragPatch.zhipuKnowledgeRecallMethod === 'keyword' || ragPatch.zhipuKnowledgeRecallMethod === 'mixed'
          ? { zhipuKnowledgeRecallMethod: ragPatch.zhipuKnowledgeRecallMethod }
          : {}),
        ...(typeof ragPatch.zhipuKnowledgeRerank === 'boolean' ? { zhipuKnowledgeRerank: ragPatch.zhipuKnowledgeRerank } : {}),
      },
      ...(embeddingApiKey ? { secrets: { embeddingApiKey } } : {}),
      ...(clearEmbeddingApiKey ? { clearSecrets: ['embeddingApiKey'] } : {}),
    })

    const flat = platformConfigToFlatAIConfig()
    const cloudReady =
      saved.rag.zhipuKnowledgeMode !== 'off' &&
      Boolean(saved.rag.zhipuKnowledgeIds.trim()) &&
      Boolean(flat.zhipuApiKey)

    res.json({
      success: true,
      canEdit: true,
      rag: saved.rag,
      secrets: {
        embeddingApiKey: saved.secrets.embeddingApiKey,
        zhipuApiKey: saved.secrets.zhipuApiKey,
      },
      ragReady: Boolean(flat.embeddingApiKey),
      cloudReady,
      updatedAt: saved.updatedAt,
      status: getPublicPlatformStatus(),
    })
  } catch (err) {
    logger.error('RAG', '保存同步 RAG 配置失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: err instanceof Error ? err.message : '保存知识库配置失败' })
  }
})

// POST /api/rag/test — 管理员测试远端 Embedding 连通性
router.post('/test', requireAdmin, async (_req, res) => {
  try {
    const flat = platformConfigToFlatAIConfig()
    const apiKey = String(flat.embeddingApiKey || '').trim()
    const baseUrl = String(flat.embeddingBaseUrl || '').replace(/\/+$/, '')
    const model = String(flat.embeddingModel || 'embedding-3').trim()
    if (!apiKey || !baseUrl) {
      return res.json({ ok: false, msg: '未配置远端 Embedding API Key 或 Base URL（智谱端点可复用智谱公共 Key）' })
    }
    const response = await axios.post(
      `${baseUrl}/embeddings`,
      { model, input: ['向量连通测试'] },
      { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, timeout: 20_000 },
    )
    const dims = response.data?.data?.[0]?.embedding?.length || 0
    if (!dims) return res.json({ ok: false, msg: 'Embedding 接口返回空向量' })
    return res.json({ ok: true, msg: `远端向量模型连通成功（${model}，${dims} 维）` })
  } catch (error) {
    const detail = axios.isAxiosError(error)
      ? `HTTP ${error.response?.status || 'NETWORK'}: ${typeof error.response?.data === 'string' ? error.response.data.slice(0, 140) : JSON.stringify(error.response?.data || error.message).slice(0, 140)}`
      : (error instanceof Error ? error.message : String(error))
    return res.json({ ok: false, msg: `连通性测试失败：${detail}` })
  }
})

// POST /api/rag/index — 异步触发，立即返回
// 用户主动点「重建索引」，绕过冷却（force: true）
router.post('/index', (req, res) => {
  const { aiConfig: clientAiConfig } = req.body || {}
  const aiConfig = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: clientAiConfig })
  const userId = req.user.id
  const state = getState(userId)

  if (state.running) {
    return res.json({ queued: false, running: true, progress: state.progress })
  }

  triggerBuildIndex(aiConfig, userId, { force: true })
  res.json({ queued: true, running: true, progress: '准备中...' })
})

// GET /api/rag/status — 返回索引文件状态 + 实时构建进度
router.get('/status', (req, res) => {
  try {
    const fileStatus = getIndexStatus(req.user.id)
    const state = getState(req.user.id)
    const flat = platformConfigToFlatAIConfig()
    res.json({
      ...fileStatus,
      ragReady: Boolean(flat.embeddingApiKey),
      building: state.running,
      progress: state.progress,
      buildError: state.error,
      buildResult: state.result,
      startedAt: state.startedAt?.toISOString() ?? null,
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// POST /api/rag/search（调试接口）
// body: { query, topK?, scoreThreshold?, aiConfig? }
// 返回结果包含向量相似度、关键词命中率、综合得分，方便排查检索效果
router.post('/search', async (req, res) => {
  try {
    const { query, topK = 5, scoreThreshold, aiConfig: clientAiConfig } = req.body
    if (!query) return res.status(400).json({ error: '缺少 query' })
    const aiConfig = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: clientAiConfig })
    // 使用查询预处理提升检索质量
    const searchQuery = extractSearchQuery(query) || query
    const results = await retrieveRelevant(searchQuery, {
      topK,
      scoreThreshold,
      aiConfig,
      userId: req.user.id,
    })
    res.json({
      results,
      meta: {
        topK,
        scoreThreshold: scoreThreshold ?? null,
        count: results.length,
        originalQuery: query,
        processedQuery: searchQuery,
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── 工具：扫描目录下的所有 article_raw*.md 文件，返回合并内容 ────────────────
// dir 格式为 YYYYMMDD，实际文件名可能带后缀如 article_raw-广州大学问题汇总.md
function readAllArticlesInDir(baseDir) {
  const rawDir = path.join(baseDir, 'raw')
  if (!fs.existsSync(rawDir)) return ''
  const files = fs.readdirSync(rawDir).filter(f => f.startsWith('article_raw') && f.endsWith('.md'))
  const parts = []
  for (const f of files) {
    const content = fs.readFileSync(path.join(rawDir, f), 'utf-8').trim()
    if (content.length > 20) parts.push(content)
  }
  return parts.join('\n\n---\n\n')
}

// 工具：读取目录下标题（先找 title*.txt，再从 article_raw*.md 首行提取，再找 task*.md 主题）
function readDirTitle(baseDir, fallback) {
  // 1. title.txt
  const titleFile = path.join(baseDir, 'title.txt')
  if (fs.existsSync(titleFile)) {
    const t = fs.readFileSync(titleFile, 'utf-8').trim()
    if (t) return t
  }
  // 2. title-*.txt（带后缀）
  if (fs.existsSync(baseDir)) {
    const titleFiles = fs.readdirSync(baseDir).filter(f => f.startsWith('title') && f.endsWith('.txt'))
    for (const tf of titleFiles) {
      const t = fs.readFileSync(path.join(baseDir, tf), 'utf-8').trim()
      if (t) return t
    }
  }
  // 3. article_raw*.md 首行
  const rawDir = path.join(baseDir, 'raw')
  if (fs.existsSync(rawDir)) {
    const rawFiles = fs.readdirSync(rawDir).filter(f => f.startsWith('article_raw') && f.endsWith('.md'))
    for (const rf of rawFiles) {
      const firstLine = fs.readFileSync(path.join(rawDir, rf), 'utf-8').split('\n')[0]?.replace(/^#+\s*/, '').trim()
      if (firstLine) return firstLine
    }
  }
  // 4. task*.md 里的文章主题
  const promptDir = path.join(baseDir, 'prompt')
  if (fs.existsSync(promptDir)) {
    const taskFiles = fs.readdirSync(promptDir).filter(f => f.startsWith('task') && f.endsWith('.md'))
    for (const tf of taskFiles) {
      const match = fs.readFileSync(path.join(promptDir, tf), 'utf-8').match(/文章主题[：:]\s*(.+)/i)
      if (match) return match[1].trim()
    }
  }
  return fallback
}

// POST /api/rag/candidates — 按文章目录维度聚合的候选列表（供用户手动选择上下文）
// body: { query, topK?, aiConfig? }
// 返回: { candidates: [{ dir, title, snippet, score, sim, types }] }
router.post('/candidates', async (req, res) => {
  try {
    const { query, materials = '', topK = 8, aiConfig: clientAiConfig } = req.body
    if (!query) return res.status(400).json({ error: '缺少 query' })

    const aiConfig = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: clientAiConfig })
    const userId = req.user.id

    // 使用查询预处理提取核心主题，避免指令性文本干扰检索
    const searchQuery = buildCandidateSearchQuery(query, materials)

    // 检索更多 chunk，以便按文章目录聚合
    const chunks = await retrieveRelevant(searchQuery, {
      topK: topK * 3,
      aiConfig,
      userId,
      types: ['article'],
    })

    // 面板展示的是“往期文章”，只按正文 chunk 聚合，并保留混合检索排序。
    const aggregated = aggregateArticleCandidates(chunks)

    // 读取每个目录对应的文章标题（兼容带后缀的文件名）
    const userDraftsDir = path.join(DRAFTS_DIR, String(userId))
    const candidates = []
    for (const entry of aggregated) {
      const dirPath = path.join(userDraftsDir, entry.dir)
      const title = readDirTitle(dirPath, entry.dir)

      candidates.push({
        dir:     entry.dir,
        title,
        score:   parseFloat(entry.score.toFixed(4)),
        sim:     Math.round(entry.sim),
        finalScore: parseFloat(entry.finalScore.toFixed(1)),
        types:   [...entry.types],
        snippet: entry.snippets.join(' … ').slice(0, 200),
      })
    }

    // aggregateArticleCandidates 已按混合得分排序，这里只截取所需数量。
    res.json({ candidates: candidates.slice(0, topK) })
  } catch (err) {
    logger.error('RAG', 'candidates 查询失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// POST /api/rag/context — 根据选定的文章目录列表，读取完整内容并格式化为上下文
// body: { dirs: string[] }
// 返回: { context: string, articles: [{ dir, title, content }] }
router.post('/context', async (req, res) => {
  try {
    const { dirs } = req.body
    if (!Array.isArray(dirs) || dirs.length === 0) {
      return res.status(400).json({ error: '缺少 dirs' })
    }

    const userId = req.user.id
    const userDraftsDir = path.join(DRAFTS_DIR, String(userId))
    const articles = []

    for (const dir of dirs.slice(0, 5)) {  // 最多 5 篇，避免 token 过长
      // 安全：dir 只允许形如 20260512 或 20260512-xxx 的格式
      if (!/^\d{8}/.test(dir)) continue

      const dirPath = path.join(userDraftsDir, dir)
      if (!fs.existsSync(dirPath)) continue

      // 读取标题（兼容带后缀文件名）
      const title = readDirTitle(dirPath, dir)

      // 读取文章内容：合并该目录下所有 article_raw*.md，截取前 1500 字
      let content = readAllArticlesInDir(dirPath).slice(0, 1500)

      // 没有文章时，fallback 读所有 task*.md
      if (!content) {
        const promptDir = path.join(dirPath, 'prompt')
        if (fs.existsSync(promptDir)) {
          const taskFiles = fs.readdirSync(promptDir).filter(f => f.startsWith('task') && f.endsWith('.md'))
          const parts = []
          for (const tf of taskFiles) {
            const c = fs.readFileSync(path.join(promptDir, tf), 'utf-8').trim()
            if (c) parts.push(c)
          }
          content = parts.join('\n\n').slice(0, 800)
        }
      }

      if (content) articles.push({ dir, title, content })
    }

    if (articles.length === 0) {
      return res.json({ context: '', articles: [] })
    }

    const parts = articles.map((a, i) =>
      `### 参考${i + 1}（往期文章 · ${a.dir}）\n${a.content}`
    )
    const context = `# 往期相关内容参考（手动选择，仅供风格和结构参考）\n\n${parts.join('\n\n---\n\n')}`

    res.json({ context, articles })
  } catch (err) {
    logger.error('RAG', 'context 读取失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

export default router
