/**
 * 管理员路由（仅 admin 角色可访问）
 * GET    /api/admin/users                    → 用户列表（含文章数）
 * POST   /api/admin/users                    → 创建用户
 * PATCH  /api/admin/users/:id/disable        → 禁用/启用用户
 * PATCH  /api/admin/users/:id/reset-password → 重置用户密码
 * DELETE /api/admin/users/:id                → 删除用户
 * GET    /api/admin/users/:id/articles       → 查看某用户的文章列表
 */
import { Router } from 'express'
import path from 'path'
import { randomUUID } from 'crypto'
import bcrypt from 'bcryptjs'
import fs from 'fs'
import { DRAFTS_DIR } from '../config.js'
import { adminMiddleware } from '../authMiddleware.js'
import { adminSchemas, validateBody } from '../validation.ts'
import { logger } from '../logger.ts'
import {
  listUsers, setUserDisabled, findUserById,
  createUser, findUserByUsername, updateUserPassword,
  getUserQuota, setUserQuota,
} from '../db.js'
import { purgeUserLifecycle } from '../userLifecycleService.ts'
import { getSmtpConfigMasked, saveSmtpConfig, sendTestSmtpEmail } from '../emailVerificationService.ts'
import {
  getPlatformAIConfigDecrypted,
  getPlatformAIConfigMasked,
  getPublicPlatformStatus,
  platformConfigToFlatAIConfig,
  savePlatformAIConfig,
} from '../aiPlatformConfig.ts'
import { createArticleModel } from '../utils'
import { createWritingWebResearch } from '../writingResearch.ts'
import axios from 'axios'

function getUserDraftsDir(userId) {
  return path.join(DRAFTS_DIR, userId)
}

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
        const p = path.join(rawDir, 'article_raw.md')
        if (fs.existsSync(p)) {
          const firstLine = fs.readFileSync(p, 'utf-8').split('\n')[0]?.replace(/^#+\s*/, '').trim()
          if (firstLine) title = firstLine
        }
      }
      if (!title) title = `文章 ${articleId}`
      if (!articleMap.has(articleId)) {
        articleMap.set(articleId, { id: articleId, date: dateDir, title, status: 'draft', createdAt: new Date().toISOString() })
      }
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
      let status = 'draft'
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
      if (fs.existsSync(articlePath)) status = 'generated'
      if (!articleMap.has(articleId)) {
        articleMap.set(articleId, { id: articleId, date: dateDir, title, status, createdAt: new Date().toISOString() })
      }
    }
  }
  return [...articleMap.values()]
}

const router = Router()

// 所有 admin 路由需要管理员权限
router.use(adminMiddleware)

// ── GET /api/admin/users ──────────────────────────────────────────────────────

router.get('/users', (_req, res) => {
  try {
    const users = listUsers()
    const result = users.map(u => ({
      ...u,
      quota: getUserQuota(u.id),
      articleCount: scanArticlesInDir(getUserDraftsDir(u.id)).length,
    }))
    res.json(result)
  } catch (error) {
    logger.error('ADMIN', '获取用户列表失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '获取失败' })
  }
})

// ── POST /api/admin/users（创建用户）─────────────────────────────────────────

router.post('/users', validateBody(adminSchemas.createUser), async (req, res) => {
  try {
    const { username, password, role = 'user', articleQuota } = req.body
    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' })
    }
    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ error: '用户名长度需在 3-20 个字符之间' })
    }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]+$/.test(username)) {
      return res.status(400).json({ error: '用户名只能包含字母、数字、下划线或中文' })
    }
    if (password.length < 6) {
      return res.status(400).json({ error: '密码长度至少 6 位' })
    }
    if (!['user', 'admin'].includes(role)) {
      return res.status(400).json({ error: '角色必须为 user 或 admin' })
    }
    const existing = findUserByUsername(username)
    if (existing) return res.status(409).json({ error: '用户名已存在' })

    const id = randomUUID()
    const hash = await bcrypt.hash(password, 10)
    const defaultQuota = getPlatformAIConfigDecrypted().quota.defaultTrialArticles
    const initialQuota = role === 'admin' ? -1 : (typeof articleQuota === 'number' ? articleQuota : defaultQuota)
    createUser(id, username, hash, role, initialQuota)
    res.json({ success: true, id, username, role, quota: getUserQuota(id) })
  } catch (error) {
    logger.error('ADMIN', '创建用户失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '创建失败' })
  }
})

// ── PATCH /api/admin/users/:id/quota（调整用户文章生成额度）────────────────────

router.patch('/users/:id/quota', validateBody(adminSchemas.setQuota), (req, res) => {
  try {
    const { id } = req.params
    const { articleQuota } = req.body as { articleQuota: number }
    const user = findUserById(id)
    if (!user) return res.status(404).json({ error: '用户不存在' })
    setUserQuota(id, articleQuota)
    res.json({ success: true, id, quota: getUserQuota(id) })
  } catch (error) {
    logger.error('ADMIN', '调整用户额度失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '调整失败' })
  }
})

// ── PATCH /api/admin/users/:id/disable ───────────────────────────────────────

router.patch('/users/:id/disable', validateBody(adminSchemas.setDisabled), (req, res) => {
  try {
    const { id } = req.params
    const { disabled } = req.body

    if (typeof disabled !== 'boolean') {
      return res.status(400).json({ error: 'disabled 字段必须是 boolean' })
    }

    const user = findUserById(id)
    if (!user) return res.status(404).json({ error: '用户不存在' })

    if (id === req.user.id) {
      return res.status(400).json({ error: '不能禁用自己的账号' })
    }

    setUserDisabled(id, disabled)
    res.json({ success: true, id, disabled })
  } catch (error) {
    console.error('[Admin] 修改用户状态失败:', error)
    res.status(500).json({ error: error.message })
  }
})

// ── PATCH /api/admin/users/:id/reset-password（重置密码）─────────────────────

router.patch('/users/:id/reset-password', validateBody(adminSchemas.resetPassword), async (req, res) => {
  try {
    const { id } = req.params
    const { password } = req.body
    if (!password || password.length < 6) {
      return res.status(400).json({ error: '新密码至少 6 位' })
    }
    const user = findUserById(id)
    if (!user) return res.status(404).json({ error: '用户不存在' })

    const hash = await bcrypt.hash(password, 10)
    updateUserPassword(id, hash)
    res.json({ success: true })
  } catch (error) {
    console.error('[Admin] 重置密码失败:', error)
    res.status(500).json({ error: error.message })
  }
})

// ── DELETE /api/admin/users/:id（删除用户）───────────────────────────────────

router.delete('/users/:id', (req, res) => {
  try {
    const { id } = req.params
    if (id === req.user.id) {
      return res.status(400).json({ error: '不能删除自己的账号' })
    }
    const user = findUserById(id)
    if (!user) return res.status(404).json({ error: '用户不存在' })

    const purge = purgeUserLifecycle(id)
    res.json({ success: true, purge })
  } catch (error) {
    logger.error('ADMIN', '删除用户失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '删除失败' })
  }
})

// ── GET /api/admin/users/:id/articles ────────────────────────────────────────

router.get('/users/:id/articles', (req, res) => {
  try {
    const { id } = req.params
    const user = findUserById(id)
    if (!user) return res.status(404).json({ error: '用户不存在' })

    const articles = scanArticlesInDir(getUserDraftsDir(id))
    res.json(articles)
  } catch (error) {
    logger.error('ADMIN', '获取用户文章失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '获取失败' })
  }
})

// ── 平台级 AI 配置中心（仅 Admin 可读写，密钥服务端加密存储，永不明文回显）──────

router.get('/ai-config', (_req, res) => {
  try {
    res.json({
      config: getPlatformAIConfigMasked(),
      status: getPublicPlatformStatus(),
    })
  } catch (error) {
    logger.error('ADMIN', '获取平台 AI 配置失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: '读取平台 AI 配置失败' })
  }
})

router.put('/ai-config', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: '配置格式不正确' })
    }
    const config = savePlatformAIConfig(req.body)
    res.json({
      success: true,
      config,
      status: getPublicPlatformStatus(),
    })
  } catch (error) {
    logger.error('ADMIN', '保存平台 AI 配置失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '保存失败' })
  }
})

router.post('/ai-config/test', validateBody(adminSchemas.testAIConfig), async (req, res) => {
  const { domain, override } = req.body as { domain: 'writing' | 'image' | 'rag' | 'search'; override?: Record<string, unknown> }
  const flat = { ...platformConfigToFlatAIConfig(), ...(override || {}) }
  try {
    if (domain === 'writing') {
      const { model, complete } = createArticleModel(flat)
      await complete({
        messages: [{ role: 'user', content: '请只回复 OK' }],
        max_tokens: 8,
        temperature: 0,
      }, 0, 20_000)
      return res.json({ ok: true, msg: `写作模型连通成功（${flat.articleProvider} / ${model}）` })
    }
    if (domain === 'rag') {
      const apiKey = String(flat.embeddingApiKey || '').trim()
      const baseUrl = String(flat.embeddingBaseUrl || '').replace(/\/+$/, '')
      const model = String(flat.embeddingModel || 'embedding-3').trim()
      if (!apiKey || !baseUrl) {
        return res.json({ ok: false, msg: '未配置远端 Embedding API Key 或 Base URL' })
      }
      const response = await axios.post(
        `${baseUrl}/embeddings`,
        { model, input: ['向量连通测试'] },
        { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, timeout: 20_000 },
      )
      const dims = response.data?.data?.[0]?.embedding?.length || 0
      if (!dims) return res.json({ ok: false, msg: 'Embedding 接口返回空向量' })
      return res.json({ ok: true, msg: `向量模型连通成功（${model}，${dims} 维）` })
    }
    if (domain === 'search') {
      const research = createWritingWebResearch(flat)
      if (!research.search) {
        return res.json({ ok: false, msg: `当前搜索服务（${flat.searchProvider || '未指定'}）未配置有效 Key` })
      }
      const results = await research.search('2026 高校招生', AbortSignal.timeout(15_000))
      return res.json({
        ok: results.length > 0,
        msg: results.length > 0
          ? `搜索服务连通成功（${flat.searchProvider}，返回 ${results.length} 条结果）`
          : `搜索接口已响应，但未返回结果（${flat.searchProvider}）`,
      })
    }
    const status = getPublicPlatformStatus()
    const readyList = status.imageProviders.filter(item => item.id !== 'local' && item.ready).map(item => item.name)
    if (readyList.length === 0) {
      return res.json({ ok: false, msg: '当前尚未配置任何付费生图模型 Key，将使用本地 SVG 占位封面' })
    }
    return res.json({ ok: true, msg: `已就绪 ${readyList.length} 个生图引擎：${readyList.join('、')}` })
  } catch (error) {
    const detail = axios.isAxiosError(error)
      ? `HTTP ${error.response?.status || 'NETWORK'}: ${typeof error.response?.data === 'string' ? error.response.data.slice(0, 140) : JSON.stringify(error.response?.data || error.message).slice(0, 140)}`
      : (error instanceof Error ? error.message : String(error))
    return res.json({ ok: false, msg: `连通性测试失败：${detail}` })
  }
})

// ── 管理员邮箱 SMTP（QQ 邮箱验证码）配置中心 ─────────────────────────────────

router.get('/smtp-config', (_req, res) => {
  try {
    res.json({ config: getSmtpConfigMasked() })
  } catch (error) {
    logger.error('ADMIN', '获取邮箱 SMTP 配置失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: '读取邮箱配置失败' })
  }
})

router.put('/smtp-config', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: '配置格式不正确' })
    }
    const config = saveSmtpConfig(req.body as Parameters<typeof saveSmtpConfig>[0])
    res.json({ success: true, config })
  } catch (error) {
    logger.error('ADMIN', '保存邮箱 SMTP 配置失败', { error: error instanceof Error ? error.message : String(error) })
    res.status(500).json({ error: error instanceof Error ? error.message : '保存邮箱配置失败' })
  }
})

router.post('/smtp-config/test', async (req, res) => {
  try {
    const to = String(req.body?.to || '').trim()
    await sendTestSmtpEmail(to)
    res.json({ ok: true, msg: `测试邮件已发送到 ${to}，请查收收件箱` })
  } catch (error) {
    res.json({ ok: false, msg: `发送测试邮件失败：${error instanceof Error ? error.message : String(error)}` })
  }
})

export default router
