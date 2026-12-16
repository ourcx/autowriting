/**
 * CSS 模板路由（存储在 SQLite style_templates 表）
 * GET    /api/templates           列出所有模板（内置 + 自定义）
 * GET    /api/templates/:id       获取单个模板
 * POST   /api/templates           新建/更新自定义模板
 * DELETE /api/templates/:id       删除自定义模板
 * POST   /api/templates/seed      初始化内置模板（首次或重置）
 */
import { Router } from 'express'
import { listTemplates, upsertTemplate, deleteTemplate, getTemplate } from '../db.js'
import { authMiddleware } from '../authMiddleware.ts'
import { sanitizeWechatCss } from '../utils/wechatCssEngine.ts'

const router = Router()
router.use(authMiddleware)

// GET /api/templates（内置模板全局共享，自定义模板按用户隔离）
router.get('/', (req, res) => {
  try {
    res.json(listTemplates(req.user.id))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// GET /api/templates/:id
router.get('/:id', (req, res) => {
  try {
    const t = getTemplate(req.params.id, req.user.id)
    if (!t) return res.status(404).json({ error: '模板不存在' })
    res.json(t)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// POST /api/templates（新建或更新当前用户的自定义模板）
router.post('/', (req, res) => {
  try {
    const { id, name, desc, accentColor, css } = req.body
    if (!name || !css) return res.status(400).json({ error: '模板名称和 CSS 不能为空' })
    const now = Date.now()
    const requestedId = typeof id === 'string' && id.trim() ? id.trim() : ''
    if (requestedId) {
      const existing = getTemplate(requestedId)
      if (existing && !existing.isBuiltin && !getTemplate(requestedId, req.user.id)) {
        return res.status(403).json({ error: '无权覆盖其他用户的自定义样式' })
      }
    }
    const templateId = requestedId || `custom-${req.user.id.slice(0, 8)}-${now}`
    const optimized = sanitizeWechatCss(String(css))
    const finalCss = optimized.css || String(css)
    upsertTemplate({ id: templateId, name, desc, accentColor, css: finalCss, isBuiltin: false, createdAt: now, updatedAt: now, userId: req.user.id })
    res.json({ ...getTemplate(templateId, req.user.id), cssWarnings: optimized.warnings })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// DELETE /api/templates/:id（仅允许删除当前用户自己的自定义模板）
router.delete('/:id', (req, res) => {
  try {
    deleteTemplate(req.params.id, req.user.id)
    res.json({ success: true })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

export default router
