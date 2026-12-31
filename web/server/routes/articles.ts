import { DEEPSEEK_KEY_HEADER } from "../../shared/aiPreferences.ts"
/**
 * 文章路由：CRUD + AI 生成
 * GET    /api/articles
 * GET    /api/articles/:articleId
 * POST   /api/articles/:articleId
 * POST   /api/articles/:articleId/generate
 * POST   /api/articles/:articleId/generate/stream  ← SSE 流式
 * POST   /api/articles/:articleId/analyze          ← AI 内容分析
 * DELETE /api/articles/:articleId
 */
import { Router } from 'express'
import { z } from 'zod'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { DRAFTS_DIR, getWritingGuideContent } from '../config.js'
import { resolveEffectiveAIConfig } from '../aiPlatformConfig.ts'
import {
  ArticleContentConflictError,
  getArticleSidecarPath,
  readArticleWorkflow,
  recordArticleWorkflowEvent,
  writeArticleSafely,
  resolveArticleFiles,
} from '../articleStorage.js'
import { listCreatorExperiences, recordCreatorFeedback, recordEditingActivity, selectCandidate } from '../productionJournal.ts'
import { getWechatAnalyticsSnapshots } from '../wechatAnalyticsStore.ts'
import { rankWechatArticles } from '../../shared/wechatAnalytics.ts'
import { ensureDir, createArticleModel } from '../utils'
import { retrieveRelevant, formatRetrievedContext, extractSearchQuery } from '../rag.js'
import {
  saveAnalysis,
  getLatestAnalysis,
  listAnalyses,
  recordTokenUsage,
  getEffectivePrompt,
  listArticleScores,
  hasRemainingArticleQuota,
  getUserQuota,
  consumeUserArticleQuota,
} from '../db.js'
import { ARTICLE_WRITING_BASELINE, stripEmoji } from '../../shared/contentProduction.ts'
import { buildDeterministicVoiceOutput, cleanSpokenFillerWords, type VoiceOutputMode } from '../../shared/voiceTranscript.ts'
import { buildDeterministicPodcastScript, estimateSpeechSeconds, type PodcastMode, type PodcastTurn } from '../../shared/editorialStudio.ts'
import type { AuthedRequest } from '../types.ts'
import { generateClosingComic } from '../closingComic.ts'
import { ImageGenerationError } from '../imageGeneration.ts'
import { craftVisualArtifact, runMultimodalVisualQA } from '../visualCraft.ts'
import { authMiddleware } from '../authMiddleware.js'
import { logger } from '../logger.js'
import { startSseHeartbeat } from '../sseHeartbeat.js'
import { consumeOpenAiContentStream } from '../utils/openAiStream.js'
import { triggerBuildIndex } from './rag.js'
import { CandidateError, createCandidates, listCandidates, parseCandidateInput, readCandidate, saveCandidate } from '../generationCandidates.ts'
import { streamCandidate } from '../utils/candidateGeneration.ts'
import { buildWritingContext } from '../writingContext.ts'
import { hasArticleApiKey } from '../utils/providerKeys.ts'
import { importHistoryArticlesForUser, type HistoryArticleInput } from '../historyImportService.ts'
import { generateTitleSuggestionsFromArticles, suggestTitlesSchema } from '../titleSuggestionService.ts'

const router = Router()

// 内容指纹缓存：key=`${userId}:${articleId}`，value=最近一次保存时 article+materials 的 md5
// 用于「内容真正变化时才触发 RAG 重建」，避免编辑器原样回写导致的无意义索引重建
// 进程内存即可，进程重启后第一次保存会触发一次重建（可接受）
const _articleContentHash = new Map()
function getArticleContentKey(userId, articleId) {
  return `${userId}:${articleId}`
}
function hashContent(article = '', materials = '') {
  return crypto.createHash('md5').update(`${article}\u0000${materials}`).digest('hex')
}

// 所有文章路由都需要登录
router.use(authMiddleware)

router.get('/:articleId/candidates', (req, res) => {
  try { res.json(listCandidates(req.user.id, String(req.params.articleId))) }
  catch { res.status(500).json({ error: '候选稿读取失败，请重试' }) }
})

router.post('/:articleId/candidates', (req, res) => {
  try {
    res.status(201).json(createCandidates(req.user.id, String(req.params.articleId), parseCandidateInput(req.body)))
  } catch (error) {
    res.status(error instanceof CandidateError ? error.statusCode : 500).json({
      error: error instanceof CandidateError ? error.message : '候选稿创建失败',
    })
  }
})

router.post('/:articleId/candidates/:candidateId/stream', async (req, res) => {
  try { await streamCandidate(req.user.id, String(req.params.articleId), String(req.params.candidateId), req.body?.aiConfig, res, req.get(DEEPSEEK_KEY_HEADER), req.user.role) }
  catch (error) {
    if (!res.headersSent) res.status(error instanceof CandidateError ? error.statusCode : 500).json({
      error: error instanceof CandidateError ? error.message : '候选稿生成失败',
    })
  }
})

// ── 工具：根据 userId + articleId 解析各类文件路径 ───────────────────────────
// 用户文章存在 DRAFTS_DIR/{userId}/ 子目录下，实现多用户隔离

function getUserDraftsDir(userId) {
  return path.join(DRAFTS_DIR, userId)
}

function getArticlePath(articleId, type, userId) {
  return resolveArticleFiles(String(userId), String(articleId))[type]
}

function readText(filePath) {
  return filePath && fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : ''
}

function getArticleCreatedAt(...paths) {
  const times = paths
    .filter(filePath => filePath && fs.existsSync(filePath))
    .map(filePath => fs.statSync(filePath).birthtimeMs || fs.statSync(filePath).ctimeMs)
    .filter(Number.isFinite)
  return new Date(times.length ? Math.min(...times) : Date.now()).toISOString()
}

function getWorkflow(articlePath, taskPath, materialsPath) {
  const content = {
    task: readText(taskPath),
    materials: readText(materialsPath),
    article: readText(articlePath),
  }
  return readArticleWorkflow(
    articlePath,
    content,
    getArticleCreatedAt(taskPath, materialsPath, articlePath),
  )
}

// ── 工具：扫描某个 drafts 目录，返回文章列表 ─────────────────────────────────
function scanArticlesInDir(draftsDir) {
  if (!fs.existsSync(draftsDir)) return []
  const articleMap = new Map()
  const dateDirs = fs.readdirSync(draftsDir)
    .filter(f => /^\d{8}/.test(f))
    .sort((a, b) => {
      const dateA = a.substring(0, 8)
      const dateB = b.substring(0, 8)
      return dateA !== dateB ? dateB.localeCompare(dateA) : b.localeCompare(a)
    })

  for (const dateDir of dateDirs) {
    const promptDir = path.join(draftsDir, dateDir, 'prompt')
    const rawDir    = path.join(draftsDir, dateDir, 'raw')
    const hasPromptDir = fs.existsSync(promptDir)
    const hasRawDir    = fs.existsSync(rawDir)
    if (!hasPromptDir && !hasRawDir) continue

    const taskFiles = hasPromptDir
      ? fs.readdirSync(promptDir).filter(f => f.startsWith('task') && f.endsWith('.md'))
      : []

    if (taskFiles.length === 0) {
      const articleId = dateDir
      let title = ''
      const titlePath = path.join(draftsDir, dateDir, 'title.txt')
      if (fs.existsSync(titlePath)) title = fs.readFileSync(titlePath, 'utf-8').trim()
      if (!title) {
        const defaultArticlePath = path.join(rawDir, 'article_raw.md')
        if (fs.existsSync(defaultArticlePath)) {
          const firstLine = fs.readFileSync(defaultArticlePath, 'utf-8').split('\n')[0]?.replace(/^#+\s*/, '').trim()
          if (firstLine) title = firstLine
        }
      }
      if (!title) title = `文章 ${articleId}`
      const taskPath = path.join(promptDir, 'task.md')
      const materialsPath = path.join(promptDir, 'materials.md')
      const articlePath = path.join(rawDir, 'article_raw.md')
      const workflow = getWorkflow(articlePath, taskPath, materialsPath)
      articleMap.set(articleId, { id: articleId, date: dateDir, title, status: workflow.currentStage, createdAt: workflow.createdAt })
      continue
    }

    for (const taskFile of taskFiles) {
      let articleId = dateDir
      if (taskFile !== 'task.md') {
        const suffix = taskFile.replace('task', '').replace('.md', '')
        articleId = `${dateDir}${suffix}`
      }
      const taskPath    = path.join(promptDir, taskFile)
      const articlePath = path.join(rawDir, taskFile.replace('task', 'article_raw'))
      const titlePath   = path.join(draftsDir, dateDir, `title${taskFile.replace('task.md', '')}.txt`)

      let title = ''
      if (fs.existsSync(titlePath)) {
        title = fs.readFileSync(titlePath, 'utf-8').trim()
      } else if (fs.existsSync(articlePath)) {
        const firstLine = fs.readFileSync(articlePath, 'utf-8').split('\n')[0]?.replace(/^#+\s*/, '').trim()
        if (firstLine) title = firstLine
      } else if (fs.existsSync(taskPath)) {
        const match = fs.readFileSync(taskPath, 'utf-8').match(/文章主题[：:]\s*(.+)/i)
        if (match) title = match[1].trim()
      }
      if (!title) title = `文章 ${articleId}`
      if (!articleMap.has(articleId)) {
        const materialsPath = path.join(promptDir, taskFile.replace('task', 'materials'))
        const workflow = getWorkflow(articlePath, taskPath, materialsPath)
        articleMap.set(articleId, { id: articleId, date: dateDir, title, status: workflow.currentStage, createdAt: workflow.createdAt })
      }
    }
  }
  return [...articleMap.values()]
}

// ── GET /api/articles ─────────────────────────────────────────────────────────

router.get('/', (req, res) => {
  try {
    const userDir = getUserDraftsDir(req.user.id)
    const articles = scanArticlesInDir(userDir)
    res.json(articles)
  } catch (error) {
    console.error('Error fetching articles:', error)
    res.status(500).json({ error: error.message })
  }
})

router.get('/workflow-metrics', (req, res) => {
  try {
    const articles = scanArticlesInDir(getUserDraftsDir(req.user.id))
    const completedWorkflows = []
    const durations = articles.flatMap(article => {
      const taskPath = getArticlePath(article.id, 'task', req.user.id)
      const materialsPath = getArticlePath(article.id, 'materials', req.user.id)
      const articlePath = getArticlePath(article.id, 'article', req.user.id)
      const workflow = getWorkflow(articlePath, taskPath, materialsPath)
      if (!workflow.firstWechatDraftAt) return []
      completedWorkflows.push(workflow)
      const duration = new Date(workflow.firstWechatDraftAt).getTime() - new Date(workflow.createdAt).getTime()
      return Number.isFinite(duration) && duration >= 0 ? [Math.round(duration / 60000)] : []
    }).sort((a, b) => a - b)
    const middle = Math.floor(durations.length / 2)
    const medianMinutes = durations.length === 0
      ? null
      : durations.length % 2
        ? durations[middle]
        : Math.round((durations[middle - 1] + durations[middle]) / 2)
    const tracked = completedWorkflows.filter(item => typeof item.firstDraftActiveMs === 'number')
    const active = tracked.map(item => Math.round(item.firstDraftActiveMs / 60000)).sort((a, b) => a - b)
    const mid = Math.floor(active.length / 2)
    const medianActiveMinutes = !active.length ? null : active.length % 2 ? active[mid] : Math.round((active[mid - 1] + active[mid]) / 2)
    res.json({
      sampleSize: durations.length, medianMinutes, medianActiveMinutes,
      activeSampleSize: tracked.length,
      reworkCount: completedWorkflows.reduce((sum, item) => sum + (item.firstDraftReworkCount || 0), 0),
    })
  } catch (error) {
    logger.error('ARTICLES', '统计文章发布耗时失败', { error: error.message, userId: req.user.id })
    res.status(500).json({ error: '统计文章发布耗时失败' })
  }
})

router.get('/production-insights', (req, res) => {
  try {
    const snapshot = getWechatAnalyticsSnapshots(req.user.id)[0]
    const audience = snapshot ? rankWechatArticles(snapshot) : []
    const scores = listArticleScores(req.user.id)
      .filter(score => typeof score.composite === 'number')
      .sort((a, b) => (b.composite || 0) - (a.composite || 0))
    const topScores = scores.slice(0, 5)
    const enriched = topScores.map(score => {
      const articlePath = getArticlePath(score.articleId, 'article', req.user.id)
      const taskPath = getArticlePath(score.articleId, 'task', req.user.id)
      const materialsPath = getArticlePath(score.articleId, 'materials', req.user.id)
      const article = readText(articlePath)
      const workflow = getWorkflow(articlePath, taskPath, materialsPath)
      return {
        articleId: score.articleId,
        title: score.title,
        platform: score.platform,
        composite: score.composite,
        views: score.views,
        characters: Array.from(article.replace(/\s/g, '')).length,
        templateId: workflow.publishContext?.templateId || null,
        promptIds: workflow.generationContext?.promptIds || [],
        referenceArticleIds: workflow.generationContext?.referenceArticleIds || [],
      }
    })
    const platformGroups = new Map()
    for (const score of scores) {
      const group = platformGroups.get(score.platform) || []
      group.push(score.composite || 0)
      platformGroups.set(score.platform, group)
    }
    const bestPlatform = [...platformGroups.entries()]
      .map(([platform, values]) => ({ platform, average: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) }))
      .sort((a, b) => b.average - a.average)[0] || null
    const averageTitleCharacters = enriched.length
      ? Math.round(enriched.reduce((sum, item) => sum + Array.from(item.title).length, 0) / enriched.length)
      : null
    const withContent = enriched.filter(item => item.characters > 0)
    const averageArticleCharacters = withContent.length
      ? Math.round(withContent.reduce((sum, item) => sum + item.characters, 0) / withContent.length)
      : null
    res.json({
      creatorExperiences: listCreatorExperiences(req.user.id),
      audienceEvidence: snapshot ? {
        period: snapshot.period,
        collectedAt: snapshot.collectedAt,
        sampleSize: snapshot.articles.length,
        highAttention: audience.filter(item => item.band === 'high').slice(0, 5),
        lowAttention: audience.filter(item => item.band === 'low').slice(0, 5),
      } : null,
      sampleSize: scores.length,
      topArticles: enriched,
      patterns: { bestPlatform, averageTitleCharacters, averageArticleCharacters },
      generationUsesPerformanceExamples: scores.length > 0,
    })
  } catch (error) {
    logger.error('ARTICLES', '读取创作反馈失败', { error: error.message, userId: req.user.id })
    res.status(500).json({ error: '读取创作反馈失败' })
  }
})

// ── POST /api/articles/import-history（批量上传历史文章供风格学习与知识库） ────
router.post('/import-history', (req, res) => {
  try {
    const rawList = Array.isArray(req.body?.articles) ? req.body.articles : []
    if (rawList.length === 0) {
      return res.status(400).json({ error: '请至少提供 1 篇历史文章' })
    }
    const items: HistoryArticleInput[] = rawList
      .filter((item: unknown): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        title: typeof item.title === 'string' ? item.title : '',
        content: typeof item.content === 'string' ? item.content : '',
        digest: typeof item.digest === 'string' ? item.digest : '',
        source: 'local_upload' as const,
      }))
    const result = importHistoryArticlesForUser(req.user.id, items)
    if (result.imported > 0) {
      const effectiveAi = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id })
      void triggerBuildIndex(effectiveAi, req.user.id).catch(() => {})
    }
    res.json({ success: true, ...result })
  } catch (error) {
    logger.error('ARTICLES', '批量导入历史文章失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '导入历史文章失败' })
  }
})

// ── POST /api/articles/suggest-titles（基于当前已有文章生成候选标题） ──────────
router.post('/suggest-titles', async (req, res) => {
  const parsed = suggestTitlesSchema.safeParse(req.body ?? {})
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || '参数不正确' })
  }
  try {
    const result = await generateTitleSuggestionsFromArticles({
      userId: req.user.id,
      role: req.user.role,
      input: parsed.data,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })
    res.json(result)
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : '生成候选标题失败'
    logger.error('ARTICLES', '基于历史文章生成候选标题失败', {
      userId: req.user.id,
      error: msg,
    })
    const status = msg.includes('还没有历史文章') || msg.includes('正文为空') ? 400 : 500
    res.status(status).json({ error: msg })
  }
})

// ── GET /api/articles/:articleId ──────────────────────────────────────────────

router.get('/:articleId', (req, res) => {
  try {
    const { articleId } = req.params
    const uid           = req.user.id
    const taskPath      = getArticlePath(articleId, 'task',      uid)
    const materialsPath = getArticlePath(articleId, 'materials', uid)
    const articlePath   = getArticlePath(articleId, 'article',   uid)
    const titlePath     = getArticlePath(articleId, 'title',     uid)
    // 今日头条文章路径（article_raw.md → article_toutiao.md）
    const toutiaoPath   = articlePath ? getArticleSidecarPath(articlePath, 'article_toutiao') : null
    const xiaohongshuTitlePath = articlePath ? getArticleSidecarPath(articlePath, 'xiaohongshu_title', 'txt') : null

    ensureDir(path.dirname(taskPath))
    ensureDir(path.dirname(materialsPath))
    ensureDir(path.dirname(articlePath))

    const task = readText(taskPath)
    const materials = readText(materialsPath)
    const article = readText(articlePath)
    const workflow = readArticleWorkflow(articlePath, { task, materials, article }, getArticleCreatedAt(taskPath, materialsPath, articlePath))

    res.json({
      task,
      materials,
      article,
      title:          readText(titlePath),
      articleToutiao: toutiaoPath && fs.existsSync(toutiaoPath) ? fs.readFileSync(toutiaoPath, 'utf-8') : '',
      xiaohongshuTitle: xiaohongshuTitlePath && fs.existsSync(xiaohongshuTitlePath) ? fs.readFileSync(xiaohongshuTitlePath, 'utf-8') : '',
      workflow,
    })
  } catch (error) {
    console.error('Error fetching article:', error)
    res.status(500).json({ error: error.message })
  }
})

// ── POST /api/articles/:articleId（保存）─────────────────────────────────────

router.post('/:articleId', (req, res) => {
  try {
    const { articleId } = req.params
    const { task, materials, article, title, articleToutiao, xiaohongshuTitle } = req.body
    const uid = req.user.id

    const taskPath      = getArticlePath(articleId, 'task',      uid)
    const materialsPath = getArticlePath(articleId, 'materials', uid)
    const articlePath   = getArticlePath(articleId, 'article',   uid)
    const titlePath     = getArticlePath(articleId, 'title',     uid)
    const toutiaoPath   = articlePath ? getArticleSidecarPath(articlePath, 'article_toutiao') : null
    const xiaohongshuTitlePath = articlePath ? getArticleSidecarPath(articlePath, 'xiaohongshu_title', 'txt') : null
    const existingArticle = readText(articlePath)
    // 移动发布页采用漫画时，避免在另一个编辑器刚保存后覆盖正文。
    if (req.body.expectedArticle !== undefined && req.body.expectedArticle !== existingArticle) {
      return res.status(409).json({ error: '正文已在别处修改，请刷新后重新生成' })
    }
    const selected = req.body?.selectedCandidateId
    if (selected !== undefined) {
      if (typeof selected !== 'string') throw new CandidateError('候选稿标识不正确')
      const candidate = readCandidate(uid, articleId, selected)
      if (candidate.status !== 'complete') throw new CandidateError('候选稿尚未完成，无法采用', 409)
      if (candidate.platform !== 'wechat' || candidate.content !== article || !candidate.content.trim()) throw new CandidateError('正文与所选候选稿不一致')
    }

    ensureDir(path.dirname(taskPath))
    ensureDir(path.dirname(materialsPath))
    ensureDir(path.dirname(articlePath))

    if (task !== undefined)           fs.writeFileSync(taskPath,      task ?? '',           'utf-8')
    if (materials !== undefined)      fs.writeFileSync(materialsPath, materials ?? '',      'utf-8')
    if (article !== undefined)        writeArticleSafely({ articlePath, articleId, userId: uid, content: String(article ?? '') })
    if (title !== undefined)          fs.writeFileSync(titlePath,     title ?? '',          'utf-8')
    if (articleToutiao !== undefined && toutiaoPath) fs.writeFileSync(toutiaoPath, articleToutiao ?? '', 'utf-8')
    if (xiaohongshuTitle !== undefined && xiaohongshuTitlePath) fs.writeFileSync(xiaohongshuTitlePath, xiaohongshuTitle ?? '', 'utf-8')

    if (article !== undefined && String(article ?? '') !== existingArticle) {
      recordArticleWorkflowEvent({
        articlePath,
        content: {
          task: readText(taskPath),
          materials: readText(materialsPath),
          article: readText(articlePath),
        },
        event: 'generated',
      })
    }
    if (selected) selectCandidate(uid, articleId, articlePath, selected)

    // 文章内容有更新时，异步触发增量 RAG 索引（不阻塞响应）
    // 但要先做「内容指纹判重」：仅当 article/materials 真的变了才触发，
    // 否则编辑器原样回写也会无意义地重建索引、把 embedding 接口打爆
    if (article !== undefined || materials !== undefined) {
      const key = getArticleContentKey(req.user.id, articleId)
      const persistedArticle = fs.existsSync(articlePath) ? fs.readFileSync(articlePath, 'utf-8') : ''
      const persistedMaterials = fs.existsSync(materialsPath) ? fs.readFileSync(materialsPath, 'utf-8') : ''
      const newHash = hashContent(persistedArticle, persistedMaterials)
      const oldHash = _articleContentHash.get(key)
      if (newHash !== oldHash) {
        _articleContentHash.set(key, newHash)
        const effectiveRagCfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id })
        if (effectiveRagCfg.embeddingApiKey || effectiveRagCfg.allowLocalEmbeddingFallback) {
          triggerBuildIndex(effectiveRagCfg, req.user.id).catch(() => {})
        }
      }
    }

    res.json({
      success: true,
      workflow: readArticleWorkflow(articlePath, {
        task: readText(taskPath),
        materials: readText(materialsPath),
        article: readText(articlePath),
      }, getArticleCreatedAt(taskPath, materialsPath, articlePath)),
    })
  } catch (error) {
    if (error instanceof ArticleContentConflictError) {
      logger.warn('ARTICLES', '已阻止空内容覆盖公众号正文', {
        articleId: req.params.articleId,
        userId: req.user.id,
      })
    } else {
      console.error('Error saving article:', error)
    }
    res.status(error instanceof ArticleContentConflictError ? 409 : error instanceof CandidateError ? error.statusCode : 500).json({ error: error.message })
  }
})

// ── POST /api/articles/:articleId/workflow（记录关键生产节点）───────────────

router.post('/:articleId/workflow', (req, res) => {
  try {
    const event = req.body?.event
    // Push completion is recorded only by the server after WeChat returns media_id.
    const allowedEvents = new Set(['generated', 'reviewed', 'wechat_draft_opened'])
    if (!allowedEvents.has(event)) return res.status(400).json({ error: '不支持的工作流事件' })

    const { articleId } = req.params
    const uid = req.user.id
    const taskPath = getArticlePath(articleId, 'task', uid)
    const materialsPath = getArticlePath(articleId, 'materials', uid)
    const articlePath = getArticlePath(articleId, 'article', uid)
    if (event === 'reviewed' && !readText(articlePath).trim()) return res.status(400).json({ error: '请先保存正文再确认审核' })
    const workflow = recordArticleWorkflowEvent({
      articlePath,
      content: {
        task: readText(taskPath),
        materials: readText(materialsPath),
        article: readText(articlePath),
      },
      event,
      metadata: req.body?.metadata,
    })
    res.json(workflow)
  } catch (error) {
    logger.error('ARTICLES', '记录文章工作流失败', { error: error.message, articleId: req.params.articleId })
    res.status(500).json({ error: '记录文章进度失败' })
  }
})

router.post('/:articleId/activity', (req, res) => {
  try {
    res.json(recordEditingActivity(getArticlePath(req.params.articleId, 'article', req.user.id), req.body))
  } catch (error) {
    res.status(error instanceof CandidateError ? error.statusCode : 400).json({ error: error.message })
  }
})

router.post('/:articleId/feedback', (req, res) => {
  try {
    res.json(recordCreatorFeedback(req.user.id, req.params.articleId, getArticlePath(req.params.articleId, 'article', req.user.id), req.body))
  } catch (error) {
    res.status(error instanceof CandidateError ? error.statusCode : 400).json({ error: error.message })
  }
})

// ── POST /api/articles/:articleId/generate ────────────────────────────────────

router.post('/:articleId/generate', async (req, res) => {
  try {
    const { articleId } = req.params
    const { task, materials, aiConfig, referenceArticleIds = [] } = req.body

    if (!task || !materials) {
      return res.status(400).json({ error: '任务和素材不能为空' })
    }

    if (!hasRemainingArticleQuota(req.user.id)) {
      const q = getUserQuota(req.user.id)
      return res.status(402).json({ error: `您的免费试用额度已用完（已用 ${q.used}/${q.total} 篇），请联系管理员增加额度` })
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })

    if (!hasArticleApiKey(cfg) && cfg.articleProvider !== 'maas') {
      return res.status(400).json({ error: '平台 AI 服务暂未配置完成，请联系管理员在管理后台完成配置' })
    }
    if (cfg.articleProvider === 'maas' && !cfg.maasApiKey) {
      return res.status(400).json({ error: '平台 MaaS 服务暂未配置完成，请联系管理员在管理后台完成配置' })
    }

    // 从数据库读取文章生成提示词（支持用户自定义覆盖）
    const generatePromptData = getEffectivePrompt('prompt-article-generate')
    const generateSystemInstruction = generatePromptData?.content || '你是一个专业的内容创作助手，擅长按照规范和要求生成高质量的文章内容。'

    // 当前时间（北京时间格式）
    const nowGen = new Date()
    const formatterGen = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'long',
    })
    const currentDateTimeGen = formatterGen.format(nowGen)

    const writingContext = await buildWritingContext(req.user.id)
    const userPrompt = `${writingContext}
# 当前时间
${currentDateTimeGen}

# 本次任务要求
${task}

# 素材参考
${materials}

---

现在请直接输出完整的文章内容。使用纯 Markdown，只保留 1 个 H1，全文不得使用 emoji、表情包或装饰性表情符号：`

    const { model, complete } = createArticleModel(cfg)

    const response = await complete({
      messages: [
        { role: 'system', content: generateSystemInstruction },
        { role: 'user',   content: userPrompt },
      ],
      temperature: 0.9,
      stream: false,
    })

    const choice = response.data.choices[0]
    if (choice?.finish_reason === 'length') throw new Error('上游模型返回了长度截断，未保存未完成的正文')
    const article = stripEmoji(choice.message.content)
    const articlePath = getArticlePath(articleId, 'article', req.user.id)
    writeArticleSafely({ articlePath, articleId, userId: req.user.id, content: article })
    recordArticleWorkflowEvent({
      articlePath,
      content: { task, materials, article },
      event: 'generated',
      metadata: {
        platforms: ['wechat'],
        referenceArticleIds,
        promptIds: generatePromptData?.id ? [generatePromptData.id] : [],
      },
    })

    // 记录 token 使用
    const usage = response.data.usage
    if (usage) {
      recordTokenUsage({
        articleId, userId: req.user.id, operation: 'generate', model,
        inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    if (article.trim()) {
      try { consumeUserArticleQuota(req.user.id) } catch { logger.warn('GENERATION', '扣减用户文章额度失败', { userId: req.user.id, articleId }) }
    }

    res.json({ article })
  } catch (error) {
    console.error('Error generating article:', error.response?.data || error.message)
    res.status(500).json({ error: error.response?.data?.error?.message || error.message })
  }
})

// ── POST /api/articles/:articleId/generate/stream  (SSE) ─────────────────────
// 支持同时生成公众号 + 今日头条两篇文章
// SSE 事件区分：
//   platform: 'wechat'   → 公众号文章 chunk/done
//   platform: 'toutiao'  → 今日头条文章 chunk/done

router.post('/:articleId/generate/stream', async (req, res) => {
  const { articleId } = req.params
  // selectedRagContext: 前端手动选择后由 /api/rag/context 返回的格式化字符串
  // 若提供则跳过自动 RAG 检索，直接使用
  // platforms: 'both' | 'wechat' | 'toutiao'，控制生成哪些平台
  const { task, materials, sourceArticle = '', aiConfig, selectedRagContext, referenceArticleIds = [], platforms = 'both' } = req.body

  // SSE 响应头
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()
  // 两个平台共用长连接；检索、模型思考和平台切换期间也必须持续保活。
  startSseHeartbeat(res)

  // 工具：向客户端发送一个 SSE 事件
  const send = (event, data) => {
    if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  // 已生成内容（用于中断时恢复）
  const generationController = new AbortController()
  let fullText = ''
  let fullTextToutiao = ''
  let partialSaved = false

  // Legacy callers also preserve interrupted output separately, never overwriting the mother draft.
  const savePartial = () => {
    if (partialSaved || (!fullText && !fullTextToutiao)) return
    partialSaved = true
    try {
      for (const platform of ['wechat', 'toutiao'] as const) {
        const content = platform === 'wechat' ? fullText : fullTextToutiao
        if (!content) continue
        const [created] = createCandidates(req.user.id, articleId, {
          task, materials, sourceArticle, selectedRagContext: selectedRagContext || '',
          referenceArticleIds, platform, count: 1,
        })
        const stored = readCandidate(req.user.id, articleId, created.id)
        saveCandidate(req.user.id, articleId, { ...stored, content, status: 'interrupted', message: '旧生成连接中断，已保留内容' })
      }
    } catch (e) {
      logger.warn('GENERATION', '中断内容保存失败', { articleId })
    }
  }
  res.once('close', () => {
    if (!res.writableEnded) {
      generationController.abort()
      savePartial()
    }
  })

  try {
    if (!task || !materials) {
      send('error', { message: '任务和素材不能为空' })
      return res.end()
    }

    if (!hasRemainingArticleQuota(req.user.id)) {
      const q = getUserQuota(req.user.id)
      send('error', { message: `您的免费试用额度已用完（已用 ${q.used}/${q.total} 篇），请联系管理员增加额度` })
      return res.end()
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })

    if (!hasArticleApiKey(cfg) && cfg.articleProvider !== 'maas') {
      send('error', { message: '平台 AI 服务暂未配置完成，请联系管理员在管理后台完成配置' })
      return res.end()
    }
    if (cfg.articleProvider === 'maas' && !cfg.maasApiKey) {
      send('error', { message: '平台 MaaS 服务暂未配置完成，请联系管理员在管理后台完成配置' })
      return res.end()
    }

    // ── 1. RAG 上下文 ──────────────────────────────────────────────────────
    // 优先使用前端手动选择的参考文章；若未选择，自动检索并注入相关内容
    let ragSection = ''
    let autoRagCount = 0
    if (typeof selectedRagContext === 'string') {
      ragSection = `\n\n${selectedRagContext}\n`
      send('status', { step: 'rag', message: `已注入 ${selectedRagContext.split('###').length - 1} 篇往期文章` })
    } else {
      // 自动 RAG 检索：从任务描述中提取核心主题进行检索
      try {
        send('status', { step: 'rag', message: '正在自动检索往期相关文章...' })
        const searchQuery = extractSearchQuery(task) || task.slice(0, 300)
        const autoDocs = await retrieveRelevant(searchQuery, {
          topK: 3,
          aiConfig: cfg,
          userId: req.user.id,
        })
        if (autoDocs.length > 0) {
          ragSection = '\n\n' + formatRetrievedContext(autoDocs) + '\n'
          autoRagCount = autoDocs.length
          send('status', { step: 'rag', message: `自动检索到 ${autoDocs.length} 篇相关文章` })
        }
      } catch (e) {
        // RAG 检索失败不阻断生成流程
        console.warn('[Stream] 自动 RAG 检索失败:', e.message)
      }
    }

    // ── 2. 读取写作资产 + 数据库提示词 ──────────────────────────────────────
    const streamGeneratePromptData = getEffectivePrompt('prompt-article-generate')
    const streamGenerateInstruction = streamGeneratePromptData?.content || '你是一个专业的内容创作助手，擅长按照规范和要求生成高质量的文章内容。'

    // 今日头条提示词，用作 system 消息
    const toutiaoPromptData = getEffectivePrompt('prompt-article-generate-toutiao')
    const toutiaoInstruction = toutiaoPromptData?.content || '你是一个专业的今日头条内容创作者，擅长写吸引人的热点文章。'

    // 当前时间（北京时间格式）
    const now = new Date()
    const formatter = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'long',
    })
    const currentDateTime = formatter.format(now)

    const wechatWritingContext = await buildWritingContext(req.user.id, { referenceContext: ragSection })
    const toutiaoWritingContext = await buildWritingContext(req.user.id, { includeWritingGuide: false })

    // ── 公众号 prompt ──────────────────────────────────────────────────────────
    const wechatPrompt = `${wechatWritingContext}
# 当前时间
${currentDateTime}

# 本次任务要求
${task}

# 素材参考
${materials}

---

现在请直接输出完整的文章内容（纯 Markdown，只有 1 个 H1，不使用 emoji 或表情包）：`

    // ── 今日头条 prompt（注入评分示例，不注入 RAG / 写作规范，平台风格不同）─
    const buildToutiaoPrompt = motherDraft => `${toutiaoWritingContext}
# 当前时间
${currentDateTime}

# 本次任务要求
${task}

# 公众号事实与观点母稿
${motherDraft || '暂无母稿，请严格依据任务和素材生成，不补充未经素材支持的事实。'}

# 素材参考
${materials}

---

请把母稿改写成完整的今日头条版本。可以调整标题、开头、段落节奏和表达，但不得新增母稿与素材之外的数字、人物、时间或判断。输出纯 Markdown，只有 1 个 H1，不使用 emoji 或表情包：`

    // ── 3. 构造请求参数（统一函数）──────────────────────────────────────────
    const { model, stream } = createArticleModel(cfg)

    // ── 4. 按需生成各平台文章 ─────────────────────────────────────────────────

    // 辅助：流式生成单个平台
    async function streamPlatform(prompt, systemMsg, platformKey, isLast) {
      send('status', { step: 'generate', message: `AI 正在生成${platformKey === 'wechat' ? '公众号' : '今日头条'}文章...`, platform: platformKey })

      const res2 = await stream(
        {
          messages: [
            { role: 'system', content: systemMsg },
            { role: 'user',   content: prompt },
          ],
          temperature: 0.9,
        },
        { timeout: 120000, signal: generationController.signal }
      )

      const fullContent = await consumeOpenAiContentStream(res2.data, content => {
        const cleanContent = stripEmoji(content)
        if (platformKey === 'wechat') fullText += cleanContent
        else fullTextToutiao += cleanContent
        if (cleanContent) send('chunk', { text: cleanContent, platform: platformKey })
      })
      const cleanFullContent = stripEmoji(fullContent)

      // 两个平台分别持久化；只有完整消费上游流后才发送 done。
      {
        const articlePath = getArticlePath(articleId, 'article', req.user.id)
        if (platformKey === 'wechat') {
          writeArticleSafely({ articlePath, articleId, userId: req.user.id, content: cleanFullContent })
          recordArticleWorkflowEvent({
            articlePath,
            content: { task, materials, article: cleanFullContent },
            event: 'generated',
            metadata: {
              platforms: platforms === 'both' ? ['wechat', 'toutiao'] : ['wechat'],
              referenceArticleIds,
              promptIds: [streamGeneratePromptData?.id, platforms === 'both' ? toutiaoPromptData?.id : null].filter(Boolean),
            },
          })
        } else {
          const toutiaoPath = getArticleSidecarPath(articlePath, 'article_toutiao')
          ensureDir(path.dirname(toutiaoPath))
          fs.writeFileSync(toutiaoPath, cleanFullContent, 'utf-8')
        }
      }
      recordTokenUsage({
        articleId, userId: req.user.id, operation: 'generate', model,
        outputTokens: Math.ceil(cleanFullContent.length / 1.5),
      })
      const ragCount = platformKey === 'wechat' ? (selectedRagContext ? selectedRagContext.split('###').length - 1 : autoRagCount) : 0
      send('done', { article: cleanFullContent, platform: platformKey, ragCount })
      if (isLast) {
        if (fullText.trim() || fullTextToutiao.trim()) {
          try { consumeUserArticleQuota(req.user.id) } catch { logger.warn('GENERATION', '扣减用户文章额度失败', { userId: req.user.id, articleId }) }
        }
        res.end()
      }
    }

    // system 消息直接用数据库提示词，避免再叠一层硬编码 system 造成重复
    if (platforms === 'wechat') {
      // 只生成公众号
      await streamPlatform(wechatPrompt, streamGenerateInstruction, 'wechat', true)
    } else if (platforms === 'toutiao') {
      // 只生成今日头条
      await streamPlatform(buildToutiaoPrompt(sourceArticle), toutiaoInstruction, 'toutiao', true)
    } else {
      // 两者都生成：先公众号，再今日头条
      await streamPlatform(wechatPrompt, streamGenerateInstruction, 'wechat', false)
      await streamPlatform(buildToutiaoPrompt(fullText), toutiaoInstruction, 'toutiao', true)
    }

  } catch (error) {
    logger.warn('GENERATION', '文章流式生成失败', { articleId, characters: fullText.length + fullTextToutiao.length })
    savePartial()
    const msg = error.response?.data?.error?.message || error.message
    send('error', { message: msg })
    res.end()
  }
})

// ── POST /api/articles/:articleId/analyze  (AI 内容分析，SSE 流式) ───────────

router.post('/:articleId/analyze', async (req, res) => {
  // SSE 响应头
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  try {
    const { articleId } = req.params
    const { article, task, aiConfig } = req.body

    if (!article || article.trim().length < 100) {
      send('error', { message: '文章内容太短，无法分析' })
      return res.end()
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })

    // ── 1. RAG 检索（进度提示）──────────────────────────────────────────────
    send('progress', { step: 'rag', message: '正在检索往期相似文章...' })
    let similarArticles = []
    try {
      similarArticles = await retrieveRelevant(article.slice(0, 500), {
        topK: 3,
        aiConfig: cfg,
        userId: req.user.id,
      })
    } catch { /* 无索引时跳过 */ }

    const similarContext = similarArticles.length
      ? `\n\n# 往期相似文章片段（用于风格对比）\n` +
        similarArticles.map((d, i) =>
          `### 片段${i + 1}（${d.dir} · 相似度${Math.round((1 - d.score) * 100)}%）\n${d.content}`
        ).join('\n\n')
      : ''

    // ── 2. 读取写作规范 + 数据库提示词 ──────────────────────────────────────
    // 写作规范：可选注入，没配置就跳过整段
    const writingGuide = getWritingGuideContent()
    const writingGuideSection = writingGuide ? `\n# 写作规范（判断依据）\n${writingGuide}\n` : ''
    const analyzePromptData = getEffectivePrompt('prompt-article-analyze')
    const analyzeInstruction = analyzePromptData?.content || '你是一个专业的文章审核助手，擅长分析微信公众号文章的质量。请对以下文章进行深度分析，返回 JSON 格式结果。'
    const taskContext = task ? `\n# 本次写作任务\n${task}\n` : ''

    const prompt = `${writingGuideSection}${taskContext}${similarContext}

# 待分析文章
${article}

---

请严格按照以下 JSON 结构返回分析结果，不要有任何额外文字。

uiBlocks 字段说明（必须根据实际问题选择，不要强行凑数）：
- 发现 AI 套话问题时，加入 type="cliche-diff" 块，items 列出每处套话的原句和改写建议
- 发现缺乏数据支撑时，加入 type="data-suggestion" 块，items 列出空泛表述和补充建议
- 发现结构/逻辑问题时，加入 type="structure-map" 块，sections 列出每个段落的诊断
- 发现开头有套话或不够直接时，加入 type="lead-rewrite" 块，给出原文和改写版本
- 文章整体质量好（overall>=75）时，加入 type="highlight-quote" 块，摘录 1-3 句金句
- 上述类型无法表达时，加入 type="html" 块，用自定义 HTML 渲染（前端会通过 dangerouslySetInnerHTML 直接插入）。html 字段必须是合法 HTML 字符串，可以使用内联 style 属性。适用场景：多维对比表格、进度条、标签云、时间线等结构化可视化内容，并且这个卡片的背景是比较黑的，你尽量使用亮色，内联样式必须美观，但是不能有太多ai感


返回格式（严格合法 JSON，所有字段都必须有值）：

{
  "scores": {
    "overall": 75,
    "style": 70,
    "structure": 80,
    "actionability": 75,
    "originality": 65
  },
  "wordCount": 1800,
  "readingMinutes": 9,
  "strengths": ["优点1", "优点2", "优点3"],
  "issues": [
    {
      "level": "warn",
      "type": "AI套话",
      "quote": "原文问题片段",
      "suggestion": "具体改进建议"
    }
  ],
  "styleMatch": {
    "score": 70,
    "note": "风格说明"
  },
  "topSuggestion": "最重要的改进建议",
  "uiBlocks": [
    {
      "type": "cliche-diff",
      "title": "套话对比修改",
      "items": [{ "original": "原文套话句子", "suggestion": "改写后的句子" }]
    },
    {
      "type": "data-suggestion",
      "title": "数据补充建议",
      "items": [{ "claim": "文章中的空泛表述", "dataHint": "建议补充什么数据或案例" }]
    },
    {
      "type": "structure-map",
      "title": "结构诊断",
      "sections": [{ "heading": "开头", "status": "warn", "note": "一句话评价" }]
    },
    {
      "type": "lead-rewrite",
      "title": "开头改写建议",
      "original": "原文开头段落",
      "rewritten": "改写后的开头"
    },
    {
      "type": "highlight-quote",
      "title": "文章金句",
      "quotes": ["金句1", "金句2"]
    },
    {
      "type": "html",
      "title": "标题关键词频次",
      "html": "<table style='width:100%;border-collapse:collapse;font-size:14px'><tr style='background:#f0f0f0'><th style='padding:8px;border:1px solid #ddd'>关键词</th><th style='padding:8px;border:1px solid #ddd'>出现次数</th><th style='padding:8px;border:1px solid #ddd'>建议</th></tr><tr><td style='padding:8px;border:1px solid #ddd'>AI</td><td style='padding:8px;border:1px solid #ddd;text-align:center'>12</td><td style='padding:8px;border:1px solid #ddd;color:#e53e3e'>过多</td></tr></table>"
    }
  ]
}

注意：上面是完整格式示例，实际返回时 uiBlocks 只包含真正适用的块（1-5个），scores 和 issues 等字段填入真实分析值。`

    // ── 3. 调用 LLM（流式）──────────────────────────────────────────────────
    const { model, stream } = createArticleModel(cfg)
    send('progress', { step: 'llm', message: 'AI 正在深度分析...' })

    const upstreamRes = await stream({
      messages: [
        { role: 'system', content: analyzeInstruction + '\n\n只输出合法 JSON，不加任何解释或 Markdown 代码块。' },
        { role: 'user',   content: prompt },
      ],
      temperature: 0.3,
    }, { timeout: 120000 })

    // ── 4. 逐 chunk 转发 + 增量解析 partial-result ───────────────────────────
    let fullText = ''
    let inputTokens = 0, outputTokens = 0
    let lastPartialSent = 0  // 上次发送 partial-result 时的文本长度

    // 尝试从不完整 JSON 中提取已完成的字段
    function tryParsePartial(text) {
      const cleaned = text.trim().replace(/^```(?:json)?\n?/, '')
      // 尝试直接解析
      try { return JSON.parse(cleaned) } catch {}
      // 尝试补全末尾
      const attempts = [
        cleaned + '"}]}',
        cleaned + '"]}',
        cleaned + ']}',
        cleaned + '}',
        cleaned.replace(/,?\s*"uiBlocks"\s*:[\s\S]*$/, '}'),
        cleaned.replace(/,?\s*"[^"]*"\s*:[\s\S]*$/, '}'),
      ]
      for (const attempt of attempts) {
        try { return JSON.parse(attempt) } catch {}
      }
      return null
    }

    await new Promise((resolve, reject) => {
      let lineBuf = ''
      upstreamRes.data.on('data', (chunk) => {
        lineBuf += chunk.toString()
        const lines = lineBuf.split('\n')
        lineBuf = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed === 'data: [DONE]') continue
          if (!trimmed.startsWith('data:')) continue
          try {
            const parsed = JSON.parse(trimmed.slice(5).trim())
            const delta = parsed.choices?.[0]?.delta?.content || ''
            if (delta) {
              fullText += delta
              // 每积累 200 字符尝试一次增量解析，发送 partial-result
              if (fullText.length - lastPartialSent > 200) {
                const partial = tryParsePartial(fullText)
                if (partial && (partial.scores || partial.uiBlocks)) {
                  send('partial-result', { ...partial, ragCount: similarArticles.length })
                  lastPartialSent = fullText.length
                }
              }
            }
            if (parsed.usage) {
              inputTokens  = parsed.usage.prompt_tokens     || 0
              outputTokens = parsed.usage.completion_tokens || 0
            }
          } catch { /* 忽略解析失败的行 */ }
        }
      })
      upstreamRes.data.on('end', resolve)
      upstreamRes.data.on('error', reject)
    })

    // ── 5. 解析完整 JSON ──────────────────────────────────────────────────────
    const cleaned = fullText.trim()
      .replace(/^```(?:json)?\n?/, '')
      .replace(/\n?```$/, '')

    let result
    try {
      result = JSON.parse(cleaned)
    } catch {
      // 截断修复：uiBlocks 可能被截断
      const truncated = cleaned.replace(/,?\s*"uiBlocks"\s*:[\s\S]*$/, '') + '}'
      try {
        result = JSON.parse(truncated)
      } catch (e2) {
        send('error', { message: 'AI 返回格式异常，请重试' })
        return res.end()
      }
    }

    const fullResult = { ...result, ragCount: similarArticles.length }

    // ── 6. 保存 + token 用量 ──────────────────────────────────────────────────
    try {
      saveAnalysis(articleId, fullResult)
      const articlePath = getArticlePath(articleId, 'article', req.user.id)
      recordArticleWorkflowEvent({
        articlePath,
        content: {
          task: req.body.task || '',
          materials: readText(getArticlePath(articleId, 'materials', req.user.id)),
          article: req.body.article || readText(articlePath),
        },
        event: 'reviewed',
      })
    } catch (e) { console.warn('[Analyze] 保存失败:', e.message) }

    if (inputTokens || outputTokens) {
      recordTokenUsage({
        articleId, userId: req.user.id, operation: 'analyze', model,
        inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
      })
    }

    // ── 7. 发送最终结果 ───────────────────────────────────────────────────────
    send('result', fullResult)
    res.end()

  } catch (error) {
    const status = error.response?.status
    const msg = error.response?.data?.error?.message || error.message
    console.error('[Analyze] 分析失败:', { status, msg })
    send('error', { message: `分析失败 (${status || 'network'}): ${msg}` })
    res.end()
  }
})

// ── POST /api/articles/:articleId/inline-edit  (AI 内联编辑) ─────────────────
// body: { selected: string, action: 'polish'|'shorten'|'expand'|'rewrite-lead', aiConfig }
// 返回: { result: string }

router.post('/:articleId/inline-edit', async (req, res) => {
  try {
    const { selected, fullArticle, action, aiConfig } = req.body
    if (!selected || selected.trim().length < 5) {
      return res.status(400).json({ error: '选中内容太短' })
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })
    const { model, complete } = createArticleModel(cfg)

    // 全文上下文块（截断到 3000 字，避免超 token）
    const articleCtx = fullArticle
      ? `\n\n# 全文上下文（仅供参考，不要重复输出）\n${fullArticle.slice(0, 3000)}${fullArticle.length > 3000 ? '\n…（以下省略）' : ''}`
      : ''

    // 从数据库读取对应内联编辑提示词（支持用户自定义覆盖）
    const editPromptMap = {
      'polish':       'prompt-edit-polish',
      'shorten':      'prompt-edit-shorten',
      'expand':       'prompt-edit-expand',
      'rewrite-lead': 'prompt-edit-rewrite-lead',
    }
    const editPromptId = editPromptMap[action]
    const editPromptData = editPromptId ? getEffectivePrompt(editPromptId) : null
    const editCustomContent = editPromptData?.content || ''

    const BUILTIN_ACTION_PROMPTS = {
      'polish': `你是专业的文字编辑。请对【待润色片段】进行润色：
- 去掉 AI 感、套话、被动句
- 保持第一人称「我」
- 保持与全文风格一致（真诚、实用、像朋友聊天）
- 只输出润色后的文字，不要解释、不要引号`,

      'shorten': `你是专业的文字编辑。请将【待精简片段】精简到原来的 60% 以内：
- 去掉废话、重复和空话
- 保留核心意思和关键数据
- 保持与全文语气一致
- 只输出精简后的文字，不要解释`,

      'expand': `你是专业的文字编辑。请将【待扩写片段】扩写：
- 补充一个具体案例、真实数据或操作细节，让观点更有说服力
- 扩写后不超过原来的 2 倍
- 保持与全文风格一致，不用"此外""值得注意"等套话
- 只输出扩写后的文字，不要解释`,

      'rewrite-lead': `你是专业的文字编辑。请重写【待改写片段】的开头：
- 直接切入核心场景或痛点，不要铺垫和废话
- 像朋友聊天一样，不用"在当今时代""大家好"等套话
- 保持与全文的叙事风格和第一人称一致
- 只输出改写后的完整段落，不要解释`,
    }

    const ACTION_PROMPTS = {
      'polish':       `${editCustomContent || BUILTIN_ACTION_PROMPTS['polish']}${articleCtx}\n\n# 待润色片段\n${selected}`,
      'shorten':      `${editCustomContent || BUILTIN_ACTION_PROMPTS['shorten']}${articleCtx}\n\n# 待精简片段\n${selected}`,
      'expand':       `${editCustomContent || BUILTIN_ACTION_PROMPTS['expand']}${articleCtx}\n\n# 待扩写片段\n${selected}`,
      'rewrite-lead': `${editCustomContent || BUILTIN_ACTION_PROMPTS['rewrite-lead']}${articleCtx}\n\n# 待改写片段\n${selected}`,
    }

    const prompt = ACTION_PROMPTS[action]
    if (!prompt) return res.status(400).json({ error: '不支持的操作类型' })

    const llmRes = await complete({
      messages: [
        {
          role: 'system',
          content: `你是专业的文字编辑。严格按要求处理文字，只输出处理后的内容，不加任何解释、前缀或引号。\n\n${ARTICLE_WRITING_BASELINE}`,
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.65,
    })

    const usage = llmRes.data.usage
    if (usage) {
      recordTokenUsage({
        articleId: req.params.articleId, userId: req.user.id, operation: 'edit',
        model, inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    res.json({ result: stripEmoji(llmRes.data.choices[0].message.content.trim()) })
  } catch (error) {
    const msg = error.response?.data?.error?.message || error.message
    console.error('[InlineEdit] 失败:', msg)
    res.status(500).json({ error: msg })
  }
})

// ── POST /api/articles/:articleId/outline  (AI 生成写作大纲) ─────────────────
// body: { task: string, aiConfig }
// 返回: { outline: string }   Markdown 格式大纲

router.post('/:articleId/outline', async (req, res) => {
  try {
    const { task, aiConfig } = req.body
    if (!task || task.trim().length < 20) {
      return res.status(400).json({ error: '任务要求内容太短，请先填写任务要求' })
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })
    const { model, complete } = createArticleModel(cfg)

    // 写作规范：可选注入，没配置就跳过
    const writingGuide = getWritingGuideContent()
    const writingGuideSection = writingGuide ? `\n# 写作规范参考\n${writingGuide}\n` : ''

    // 从数据库读取大纲生成提示词（支持用户自定义覆盖），用作 system 消息
    const outlinePromptData = getEffectivePrompt('prompt-outline-generate')
    const outlineInstruction = outlinePromptData?.content || '你是一个专业的内容策划助手。根据以下写作任务要求，生成一份清晰的文章写作大纲。'

    const prompt = `${writingGuideSection}
# 写作任务要求
${task}

---

请生成一份写作大纲，要求：
1. 用 Markdown 格式输出，H2 为主章节，H3 为小节
2. 每个章节标题后用 1-2 句话说明该节要写什么、核心论点是什么
3. 总共 3-5 个主章节，结构符合任务要求
4. 不要写"大纲如下"等废话，直接输出大纲内容
5. 不使用 emoji、表情包或装饰性表情符号`

    const llmRes = await complete({
      messages: [
        { role: 'system', content: outlineInstruction + '\n\n只输出大纲内容，Markdown 格式。' },
        { role: 'user',   content: prompt },
      ],
      temperature: 0.8,
    })

    const usage = llmRes.data.usage
    if (usage) {
      recordTokenUsage({
        articleId: req.params.articleId, userId: req.user.id, operation: 'outline',
        model, inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    res.json({ outline: stripEmoji(llmRes.data.choices[0].message.content.trim()) })
  } catch (error) {
    const msg = error.response?.data?.error?.message || error.message
    console.error('[Outline] 失败:', msg)
    res.status(500).json({ error: msg })
  }
})

// ── POST /api/articles/:articleId/refine-materials  (AI 整理素材) ─────────────
// body: { materials: string, task: string, aiConfig }
// 返回: { refined: string }

router.post('/:articleId/refine-materials', async (req, res) => {
  try {
    const { materials, task, aiConfig } = req.body
    if (!materials || materials.trim().length < 30) {
      return res.status(400).json({ error: '素材内容太少，无法整理' })
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })
    const { model, complete } = createArticleModel(cfg)

    // 从数据库读取素材整理提示词（支持用户自定义覆盖）
    const refinePromptData = getEffectivePrompt('prompt-materials-organize')
    const refineInstruction = refinePromptData?.content || ''

    const taskContext = task ? `\n\n# 写作任务（整理方向参考）\n${task}` : ''

    const prompt = `${refineInstruction ? refineInstruction + taskContext : `你是一个专业的素材整理助手。请把以下原始素材整理成结构化的写作参考，方便作者按图索骥写文章。${taskContext}

**整理要求：**
1. 去除完全重复的内容，合并表达相似的观点（合并时保留最完整的表述）
2. 删除泛泛而谈的废话，只保留有具体支撑的内容
3. 数据、案例务必保留原始数字，不要模糊化
4. 结构化输出，每条信息独立成行，便于写作时直接引用`}

# 原始素材
${materials}

---

请整理成以下结构（Markdown 格式，直接输出，不要解释，不要重复内容）：

## 核心数据与事实
（列出所有可引用的数据、时间、数字、具体事实；重复数据只保留一条）

## 关键观点
（提炼出 3-5 个核心论点，每条一句话；相似观点合并为一条）

## 可用案例
（整理出具体的案例、场景、故事，每条说明来源；相似案例合并）

## 踩坑与注意
（整理出实际问题、风险、注意事项；去除重复警告）

## 写作角度建议
（根据素材，建议 2-3 个差异化的写作切入角度，避免大而全）`

    const llmRes = await complete({
      messages: [
        { role: 'system', content: '你是专业的素材整理助手，只输出整理后的 Markdown 内容，不加任何解释。' },
        { role: 'user',   content: prompt },
      ],
      temperature: 0.5,
    })

    const usage = llmRes.data.usage
    if (usage) {
      recordTokenUsage({
        articleId: req.params.articleId, userId: req.user.id, operation: 'refine',
        model, inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    res.json({ refined: llmRes.data.choices[0].message.content.trim() })
  } catch (error) {
    const msg = error.response?.data?.error?.message || error.message
    console.error('[RefineMaterials] 失败:', msg)
    res.status(500).json({ error: msg })
  }
})

// ── POST /api/articles/:articleId/deai/stream  (去 AI 味复审 SSE) ─────────────
// body: { article: string, aiConfig }
// SSE events: status | chunk | done | error

router.post('/:articleId/deai/stream', async (req, res) => {
  const { articleId } = req.params
  const { article, aiConfig } = req.body
  const controller = new AbortController()

  // SSE 响应头
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const send = (event, data) => {
    if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  res.once('close', () => { if (!res.writableEnded) controller.abort() })

  let fullText = ''

  try {
    if (!article || article.trim().length < 100) {
      send('error', { message: '文章内容太短，无法进行去 AI 味处理（至少 100 字）' })
      return res.end()
    }

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })

    if (!hasArticleApiKey(cfg) && cfg.articleProvider !== 'maas') {
      send('error', { message: '平台 AI 服务暂未配置完成，请联系管理员在管理后台完成配置' })
      return res.end()
    }
    if (cfg.articleProvider === 'maas' && !cfg.maasApiKey) {
      send('error', { message: '平台 MaaS 服务暂未配置完成，请联系管理员在管理后台完成配置' })
      return res.end()
    }

    // 从数据库读取去 AI 味提示词（支持用户自定义覆盖）
    const deaiPromptData = getEffectivePrompt('prompt-article-deai')
    const deaiInstruction = deaiPromptData?.content || ''

    const userPrompt = `${deaiInstruction}

# 待处理文章

${article}`

    const { model, stream, isDeepSeek } = createArticleModel(cfg)

    send('status', { step: 'deai', message: 'AI 正在去除 AI 腔调...' })

    const upstreamRes = await stream({
      messages: [
        { role: 'system', content: `你是专业的文字编辑，只输出修改后的完整文章（Markdown 格式），不加任何解释或对比说明。\n\n${ARTICLE_WRITING_BASELINE}` },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.6,
    }, { signal: controller.signal, timeout: isDeepSeek ? 300000 : 120000 })

    // 上游明确截断的改稿不能以“完成”交给前端替换原稿。
    await consumeOpenAiContentStream(upstreamRes.data, content => {
      const cleanContent = stripEmoji(content)
      fullText += cleanContent
      if (cleanContent) send('chunk', { text: cleanContent })
    }, { requireCompletion: true })
    recordTokenUsage({
      articleId, userId: req.user.id, operation: 'deai', model,
      outputTokens: Math.ceil(fullText.length / 1.5),
    })
    send('done', { article: fullText })
    res.end()

  } catch (error) {
    if (controller.signal.aborted) return
    console.error('[DeAI] 失败:', error.response?.data || error.message)
    const msg = error.response?.data?.error?.message || error.message
    send('error', { message: msg })
    res.end()
  }
})

// ── GET /api/articles/:articleId/analyses ────────────────────────────────────

router.get('/:articleId/analyses', (req, res) => {
  try {
    const { limit = '1' } = req.query
    if (limit === '1') {
      const latest = getLatestAnalysis(req.params.articleId)
      res.json(latest ? [latest] : [])
    } else {
      res.json(listAnalyses(req.params.articleId))
    }
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/:articleId/voice-to-draft', async (req, res) => {
  try {
    const rawTranscript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : ''
    const mode: VoiceOutputMode = req.body?.mode === 'draft' ? 'draft' : 'materials'
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''

    if (rawTranscript.length < 10) {
      return res.status(400).json({ error: '口述内容太短，请至少输入或录入 10 个字' })
    }
    if (rawTranscript.length > 30000) {
      return res.status(400).json({ error: '单次口述文本不能超过 30000 字' })
    }

    const preCleaned = cleanSpokenFillerWords(rawTranscript)
    const fallback = buildDeterministicVoiceOutput({ transcript: rawTranscript, mode, title })
    const cfg = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: req.body?.aiConfig })

    if (!hasArticleApiKey(cfg)) {
      return res.json(fallback)
    }

    try {
      const model = createArticleModel(cfg, { temperature: 0.45, maxTokens: 3200 })
      const systemRule = mode === 'materials'
        ? [
            '你是资深专栏编辑，请把作者的口述原话整理成「结构化写作素材」。',
            '铁律：',
            '1. 去掉“嗯、啊、那个、就是说、然后呢”等口语卡顿和重复废话；',
            '2. 100% 保留作者本人的第一人称视角、真实经历细节、口语金句和鲜明态度，严禁改写成四平八稳的 AI 模板腔；',
            '3. 输出 Markdown，包含 `## 核心观点`、`## 一手案例与原话金句`、`## 可展开的写作切口` 三个部分；',
            '4. 全文禁止 emoji，不得编造口述中没提到的数据或事实。',
          ].join('\n')
        : [
            '你是资深刊物主笔，请把作者的口述原话直接整理成一篇「天然 0 AI 味」的微信公众号初稿。',
            '铁律：',
            '1. 只去掉口水话、卡顿与重复绕圈，最大程度保留作者本人的说话节奏、具体案例、第一人称判断与鲜明态度；',
            '2. 严禁使用“在当今时代”“综上所述”“总而言之”“值得注意的是”等 AI 套话，禁止 emoji；',
            '3. 用 2–4 个清晰 `##` 二级小标题组织结构，每段不超过 95 字，适合手机 375px 屏顺畅阅读，可自然保留 1–2 句作者原话作 `>` 金句引文；',
            '4. 只输出最终 Markdown 正文，不写解释或前后缀。',
          ].join('\n')

      const prompt = [
        systemRule,
        title ? `\n参考标题：${title}` : '',
        `\n以下是作者原始口述文本（已完成初步去卡顿）：\n${preCleaned.cleaned || rawTranscript}`,
      ].join('\n')

      const reply = await model.invoke(prompt)
      const content = stripEmoji(
        typeof reply.content === 'string'
          ? reply.content
          : Array.isArray(reply.content)
            ? reply.content.map(part => (typeof part === 'string' ? part : 'text' in part ? String(part.text) : '')).join('')
            : '',
      ).trim()

      const usage = (reply as { response_metadata?: { tokenUsage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } } }).response_metadata?.tokenUsage
      if (usage) {
        recordTokenUsage({
          userId: req.user.id,
          articleId: String(req.params.articleId || ''),
          operation: mode === 'materials' ? 'refine' : 'generate',
          provider: cfg.articleProvider,
          model: cfg.articleModel,
          promptTokens: usage.promptTokens || 0,
          completionTokens: usage.completionTokens || 0,
          totalTokens: usage.totalTokens || 0,
        })
      }

      if (!content) return res.json(fallback)
      return res.json({
        result: content,
        removedFillerCount: preCleaned.removedFillerCount,
        highlights: fallback.highlights,
        usedAI: true,
      })
    } catch (aiError: unknown) {
      logger.warn('VOICE_DRAFT', 'AI 润色口述失败，已回退本地零 AI 味清洗', {
        articleId: req.params.articleId,
        error: aiError instanceof Error ? aiError.message : String(aiError),
      })
      return res.json(fallback)
    }
  } catch (error: unknown) {
    logger.error('VOICE_DRAFT', '语音口述处理失败', {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: '语音口述整理失败，请稍后重试' })
  }
})

router.post('/:articleId/podcast-script', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : ''
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
    const mode: PodcastMode = req.body?.mode === 'podcast' ? 'podcast' : 'guide'

    if (content.length < 30) {
      return res.status(400).json({ error: '正文内容不足，请至少先撰写 30 字再生成音频/播客脚本' })
    }

    const fallback = buildDeterministicPodcastScript({ title, content, mode })
    const cfg = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: req.body?.aiConfig })
    if (!hasArticleApiKey(cfg)) {
      return res.json(fallback)
    }

    try {
      const model = createArticleModel(cfg, { temperature: 0.65, maxTokens: 2400 })
      const prompt = mode === 'guide'
        ? [
            '你是中文播客制作人，请将这篇公众号文章改写成一段 60–90 秒的单人口播「文首音频导读」脚本（适合读者点开文章先听 1 分钟抓重点）。',
            '要求：自然口语、有画面感和停顿、无任何 emoji 或 markdown 符号、总字数 240–360 字，拆成 3–4 段。',
            '严格输出 JSON 数组（不要代码块包裹），每项形如 {"speaker":"host","text":"..."}。',
            `标题：${title || '本期专栏'}`,
            `正文摘要：\n${content.slice(0, 6000)}`,
          ].join('\n')
        : [
            '你是头部中文对谈播客制作人（类似小宇宙高质量双人对谈），请把这篇文章改写成 6–8 轮自然、有来有往的双人播客台本。',
            '角色设定：host=主播林晚（负责提问、替听众追问痛点与总结），guest=主笔周明（负责拆解文章核心观点、举例与反常识判断）。',
            '要求：像两个真实聪明人在咖啡馆聊天，不要念稿腔、不要用“综上所述/总而言之”、不要任何 emoji 或 markdown 符号；每轮 45–95 字。',
            '严格输出 JSON 数组（不要代码块包裹），每项形如 {"speaker":"host"|"guest","text":"..."}。',
            `标题：${title || '本期专栏'}`,
            `正文：\n${content.slice(0, 6500)}`,
          ].join('\n')

      const reply = await model.invoke(prompt)
      const rawText = typeof reply.content === 'string'
        ? reply.content
        : Array.isArray(reply.content)
          ? reply.content.map(part => (typeof part === 'string' ? part : 'text' in part ? String(part.text) : '')).join('')
          : ''

      const usage = (reply as { response_metadata?: { tokenUsage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } } }).response_metadata?.tokenUsage
      if (usage) {
        recordTokenUsage({
          userId: req.user.id,
          articleId: String(req.params.articleId || ''),
          operation: 'generate',
          provider: cfg.articleProvider,
          model: cfg.articleModel,
          promptTokens: usage.promptTokens || 0,
          completionTokens: usage.completionTokens || 0,
          totalTokens: usage.totalTokens || 0,
        })
      }

      const match = rawText.match(/\[[\s\S]*\]/)
      if (match) {
        const parsed = JSON.parse(match[0]) as Array<Record<string, unknown>>
        if (Array.isArray(parsed) && parsed.length >= 2) {
          const turns: PodcastTurn[] = parsed
            .slice(0, 12)
            .map((item, idx) => {
              const speaker = mode === 'guide' ? 'host' : item.speaker === 'guest' ? 'guest' : 'host'
              const text = stripEmoji(String(item.text || '')).replace(/[*_`#]/g, '').trim()
              return {
                id: `turn-${idx + 1}`,
                speaker,
                speakerName: mode === 'guide' ? '专栏导读 · 林晚' : speaker === 'host' ? '主播 · 林晚' : '主笔 · 周明',
                voice: speaker === 'host' ? 'stella' : 'tide',
                text,
              }
            })
            .filter(t => t.text.length >= 6)

          if (turns.length >= 2) {
            return res.json({
              mode,
              title: mode === 'guide' ? `${title || '本期专栏'} · 音频导读` : `${title || '本期专栏'} · 双人播客对谈`,
              estimatedSeconds: estimateSpeechSeconds(turns),
              turns,
              usedAI: true,
            })
          }
        }
      }
      return res.json(fallback)
    } catch (aiErr: unknown) {
      logger.warn('PODCAST_SCRIPT', 'AI 生成音频/播客脚本失败，已回退本地结构化脚本', {
        articleId: req.params.articleId,
        error: aiErr instanceof Error ? aiErr.message : String(aiErr),
      })
      return res.json(fallback)
    }
  } catch (error: unknown) {
    logger.error('PODCAST_SCRIPT', '生成音频/播客脚本失败', {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: '生成音频/播客脚本失败，请稍后重试' })
  }
})

const closingComicSchema = z.object({
  article: z.string().trim().min(12, '正文内容太少，无法提炼三格漫画').max(18000),
  title: z.string().max(200).default(''),
  accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  aiConfig: z.record(z.string(), z.unknown()).optional(),
})

// 使用作者当前编辑的正文，只返回预览；采用时由已有的上传与正文保存入口持久化。
router.post('/:articleId/closing-comic', async (req, res) => {
  const user = (req as AuthedRequest).user!
  const parsed = closingComicSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message })
  const controller = new AbortController()
  res.once('close', () => { if (!res.writableEnded) controller.abort() })
  try {
    const { aiConfig, ...input } = parsed.data
    const config = resolveEffectiveAIConfig({ role: user.role, userId: user.id,
      requestConfig: aiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })
    const preview = await generateClosingComic({ ...input, config, articleId: req.params.articleId,
      userId: user.id, signal: controller.signal })
    if (!controller.signal.aborted) res.json(preview)
  } catch (error) {
    if (controller.signal.aborted) return
    const status = error instanceof ImageGenerationError ? error.status : 502
    logger.warn('CLOSING_COMIC', '篇末漫画生成失败', { articleId: req.params.articleId, status })
    res.status(status).json({ error: error instanceof ImageGenerationError && status === 400
      ? error.message : '漫画未能生成，请检查模型配置后重试' })
  }
})

// ── POST /api/articles/:articleId/visual-craft (DeepSeek 多模态信息图：生成→渲染→视觉自检修复) ──

const visualCraftBodySchema = z.object({
  title: z.string().max(200).optional().default(''),
  brief: z.string().trim().min(4, '请至少输入 4 个字的制图需求').max(1500),
  articleExcerpt: z.string().max(12000).optional().default(''),
  kind: z.enum(['infographic', 'architecture', 'comparison', 'timeline', 'data_card']).default('infographic'),
  accentColor: z.string().max(20).optional(),
  aiConfig: z.record(z.string(), z.unknown()).optional(),
})

router.post('/:articleId/visual-craft', async (req, res) => {
  const parsed = visualCraftBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || '信息图参数不正确' })
  }
  try {
    const cfg = resolveEffectiveAIConfig({
      role: req.user.role,
      requestConfig: parsed.data.aiConfig,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })
    if (!hasArticleApiKey(cfg)) {
      return res.status(400).json({ error: '请先在「AI 平台配置」完成文章模型（推荐 DeepSeek V4.1 Flash）配置' })
    }
    const result = await craftVisualArtifact({
      userId: req.user.id,
      articleId: req.params.articleId,
      title: parsed.data.title,
      brief: parsed.data.brief,
      articleExcerpt: parsed.data.articleExcerpt,
      kind: parsed.data.kind,
      accentColor: parsed.data.accentColor,
      config: cfg,
    })
    return res.json(result)
  } catch (error: unknown) {
    logger.error('VISUAL_CRAFT', 'AI 定制信息图生成失败', {
      userId: req.user.id,
      articleId: req.params.articleId,
      error: error instanceof Error ? error.message : String(error),
    })
    return res.status(500).json({
      error: error instanceof Error && error.message ? error.message : '生成信息图失败，请稍后重试',
    })
  }
})

// ── POST /api/articles/:articleId/visual-qa (多模态 375px 手机排版与封面视觉体检) ──

const visualQaBodySchema = z.object({
  title: z.string().max(200).optional().default(''),
  html: z.string().trim().min(20, '正文预览内容过短，无法执行视觉体检').max(400_000),
  coverDataUrl: z.string().max(4_000_000).optional(),
  aiConfig: z.record(z.string(), z.unknown()).optional(),
})

router.post('/:articleId/visual-qa', async (req, res) => {
  const parsed = visualQaBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || '视觉体检参数不正确' })
  }
  try {
    const cfg = resolveEffectiveAIConfig({
      role: req.user.role,
      requestConfig: parsed.data.aiConfig,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })
    if (!hasArticleApiKey(cfg)) {
      return res.status(400).json({ error: '请先在「AI 平台配置」完成文章模型配置' })
    }
    const result = await runMultimodalVisualQA({
      userId: req.user.id,
      articleId: req.params.articleId,
      title: parsed.data.title,
      html: parsed.data.html,
      coverDataUrl: parsed.data.coverDataUrl,
      config: cfg,
    })
    return res.json(result)
  } catch (error: unknown) {
    logger.error('VISUAL_QA', '多模态视觉体检失败', {
      userId: req.user.id,
      articleId: req.params.articleId,
      error: error instanceof Error ? error.message : String(error),
    })
    return res.status(500).json({
      error: error instanceof Error && error.message ? error.message : '视觉体检失败，请稍后重试',
    })
  }
})

// ── DELETE /api/articles/:articleId ──────────────────────────────────────────

router.delete('/:articleId', (req, res) => {
  try {
    const { articleId } = req.params
    const userDir = getUserDraftsDir(req.user.id)

    const directPath = path.join(userDir, articleId)
    if (fs.existsSync(directPath)) {
      for (const sub of ['prompt', 'raw', 'final']) {
        const subDir = path.join(directPath, sub)
        if (fs.existsSync(subDir)) fs.rmSync(subDir, { recursive: true, force: true })
      }
      for (const file of fs.readdirSync(directPath)) {
        const fp = path.join(directPath, file)
        if (fs.statSync(fp).isFile()) fs.unlinkSync(fp)
      }
      if (fs.readdirSync(directPath).length === 0) fs.rmdirSync(directPath)
      return res.json({ success: true })
    }

    const parts = articleId.split('-')
    const dateDir = parts[0]
    const suffix  = parts.length > 1 ? `-${parts.slice(1).join('-')}` : ''
    const promptDir = path.join(userDir, dateDir, 'prompt')
    const rawDir    = path.join(userDir, dateDir, 'raw')

    for (const fp of [
      path.join(promptDir, `task${suffix}.md`),
      path.join(promptDir, `materials${suffix}.md`),
      path.join(rawDir,    `article_raw${suffix}.md`),
      path.join(rawDir,    `article_toutiao${suffix}.md`),
      path.join(rawDir,    `xiaohongshu_title${suffix}.txt`),
      path.join(rawDir,    `article_workflow${suffix}.json`),
      path.join(userDir, dateDir, `title${suffix}.txt`),
    ]) {
      if (fs.existsSync(fp)) fs.unlinkSync(fp)
    }

    for (const dir of [promptDir, rawDir, path.join(userDir, dateDir)]) {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
    }

    res.json({ success: true })
  } catch (error) {
    console.error('Error deleting article:', error)
    res.status(500).json({ error: error.message })
  }
})

export default router
