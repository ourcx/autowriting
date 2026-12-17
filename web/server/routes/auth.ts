/**
 * 认证路由
 * POST /api/auth/register  → 注册新用户
 * POST /api/auth/login     → 登录，返回 JWT
 * GET  /api/auth/me        → 获取当前用户信息（需 token）
 * POST /api/auth/change-password → 修改当前用户密码（需 token）
 */
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import {
  findUserByUsername,
  findUserByEmail,
  findUserById,
  createUser,
  revokeUserTokens,
  updateUserPassword,
  updateUserEmail,
  getUserQuota,
  touchUserActivity,
} from '../db.js'
import { authMiddleware } from '../authMiddleware.js'
import { authSchemas, validateBody } from '../validation.ts'
import { getPlatformAIConfigDecrypted } from '../aiPlatformConfig.ts'
import {
  isEmailVerificationReady,
  isRegisterEmailRequired,
  normalizeEmail,
  sendVerificationEmail,
  verifyEmailCode,
} from '../emailVerificationService.ts'

export const JWT_SECRET = process.env.JWT_SECRET || 'autowriting-jwt-secret-change-me'
const JWT_EXPIRES = '30d'

const router = Router()

// ── GET /api/auth/email-status（查询是否启用邮箱验证码，不含任何敏感配置） ──────
router.get('/email-status', (_req, res) => {
  res.json({
    enabled: isEmailVerificationReady(),
    requireOnRegister: isRegisterEmailRequired(),
  })
})

// ── POST /api/auth/send-code（注册 / 忘记密码发送 6 位邮箱验证码） ──────────────
router.post('/send-code', validateBody(authSchemas.sendEmailCode), async (req, res) => {
  const email = normalizeEmail(req.body.email)
  const purpose = req.body.purpose as 'register' | 'reset_password'
  if (purpose === 'register') {
    const existing = findUserByEmail(email)
    if (existing) return res.status(409).json({ error: '该邮箱已绑定其他账号，请直接登录或找回密码' })
  } else if (purpose === 'reset_password') {
    const existing = findUserByEmail(email)
    if (!existing) return res.status(404).json({ error: '未找到绑定该邮箱的账号' })
    if (existing.disabled) return res.status(403).json({ error: '该账号已被禁用，请联系管理员' })
  }
  try {
    const result = await sendVerificationEmail(email, purpose)
    res.json({ success: true, ...result })
  } catch (error) {
    const msg = error instanceof Error ? error.message : '验证码发送失败'
    const isRate = /频繁|上限/.test(msg)
    res.status(isRate ? 429 : 400).json({ error: msg })
  }
})

// ── POST /api/auth/register ──────────────────────────────────────────────────
router.post('/register', validateBody(authSchemas.register), (req, res) => {
  const { username, password, email: rawEmail, verificationCode } = req.body
  if (!username || !password) {
    return res.status(400).json({ error: '用户名和密码不能为空' })
  }
  if (username.length < 2 || username.length > 32) {
    return res.status(400).json({ error: '用户名长度需 2-32 位' })
  }
  if (password.length < 6) {
    return res.status(400).json({ error: '密码至少 6 位' })
  }
  if (!/^[\w\u4e00-\u9fff-]+$/.test(username)) {
    return res.status(400).json({ error: '用户名只能含字母、数字、汉字、下划线、连字符' })
  }

  const existing = findUserByUsername(username)
  if (existing) {
    return res.status(409).json({ error: '用户名已被使用' })
  }

  const email = normalizeEmail(rawEmail)
  const requireEmail = isRegisterEmailRequired()
  if (requireEmail && !email) {
    return res.status(400).json({ error: '请填写邮箱并完成验证码校验' })
  }
  if (email) {
    if (findUserByEmail(email)) {
      return res.status(409).json({ error: '该邮箱已被注册使用' })
    }
    if (isEmailVerificationReady()) {
      const check = verifyEmailCode(email, 'register', verificationCode || '')
      if (!check.ok) return res.status(400).json({ error: check.error })
    }
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const hash = bcrypt.hashSync(password, 10)
  const quotaConfig = getPlatformAIConfigDecrypted().quota
  const initialQuota = quotaConfig.trialEnabled ? quotaConfig.defaultTrialArticles : 0
  createUser(id, username, hash, 'user', initialQuota, email || null)

  const token = jwt.sign({ id, username, role: 'user', tokenVersion: 0 }, JWT_SECRET, { expiresIn: JWT_EXPIRES, algorithm: 'HS256' })
  res.json({ token, user: { id, username, email: email || null, role: 'user', quota: getUserQuota(id) } })
})

// ── POST /api/auth/login（支持用户名或已绑定邮箱登录） ─────────────────────────
router.post('/login', validateBody(authSchemas.login), (req, res) => {
  const { username, password } = req.body
  if (!username || !password) {
    return res.status(400).json({ error: '用户名和密码不能为空' })
  }

  const user = findUserByUsername(username) || (username.includes('@') ? findUserByEmail(username) : null)
  if (!user) {
    return res.status(401).json({ error: '用户名或密码错误' })
  }
  if (user.disabled) {
    return res.status(403).json({ error: '账号已被禁用，请联系管理员' })
  }
  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: '用户名或密码错误' })
  }

  touchUserActivity(user.id, undefined, true)
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, tokenVersion: user.token_version },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES, algorithm: 'HS256' },
  )
  res.json({ token, user: { id: user.id, username: user.username, email: user.email || null, role: user.role, quota: getUserQuota(user.id) } })
})

// ── POST /api/auth/reset-password（忘记密码：邮箱验证码重置） ──────────────────
router.post('/reset-password', validateBody(authSchemas.resetPassword), (req, res) => {
  const email = normalizeEmail(req.body.email)
  const { verificationCode, newPassword } = req.body
  const user = findUserByEmail(email)
  if (!user) return res.status(404).json({ error: '未找到绑定该邮箱的账号' })
  if (user.disabled) return res.status(403).json({ error: '账号已被禁用，请联系管理员' })

  const check = verifyEmailCode(email, 'reset_password', verificationCode)
  if (!check.ok) return res.status(400).json({ error: check.error })

  const hash = bcrypt.hashSync(newPassword, 10)
  updateUserPassword(user.id, hash)
  res.json({ success: true, username: user.username })
})

// ── POST /api/auth/bind-email/send-code & /bind-email（已登录账号绑定/换绑邮箱）
router.post('/bind-email/send-code', authMiddleware, validateBody(authSchemas.bindEmailSendCode), async (req, res) => {
  const email = normalizeEmail(req.body.email)
  const existing = findUserByEmail(email)
  if (existing && existing.id !== req.user.id) {
    return res.status(409).json({ error: '该邮箱已被其他账号绑定' })
  }
  try {
    const result = await sendVerificationEmail(email, 'bind_email')
    res.json({ success: true, ...result })
  } catch (error) {
    const msg = error instanceof Error ? error.message : '验证码发送失败'
    const isRate = /频繁|上限/.test(msg)
    res.status(isRate ? 429 : 400).json({ error: msg })
  }
})

router.post('/bind-email', authMiddleware, validateBody(authSchemas.bindEmail), (req, res) => {
  const email = normalizeEmail(req.body.email)
  const existing = findUserByEmail(email)
  if (existing && existing.id !== req.user.id) {
    return res.status(409).json({ error: '该邮箱已被其他账号绑定' })
  }
  if (isEmailVerificationReady()) {
    const check = verifyEmailCode(email, 'bind_email', req.body.verificationCode || '')
    if (!check.ok) return res.status(400).json({ error: check.error })
  }
  updateUserEmail(req.user.id, email)
  res.json({ success: true, email })
})

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
router.get('/me', authMiddleware, (req, res) => {
  const user = findUserById(req.user.id)
  if (!user) return res.status(404).json({ error: '用户不存在' })
  if (user.disabled) return res.status(403).json({ error: '账号已被禁用' })
  res.json({ user: { ...user, quota: getUserQuota(user.id) } })
})

// ── POST /api/auth/change-password ───────────────────────────────────────────
router.post('/change-password', authMiddleware, validateBody(authSchemas.changePassword), async (req, res) => {
  const { oldPassword, newPassword } = req.body
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ error: '原密码和新密码不能为空' })
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: '新密码至少 6 位' })
  }

  const user = findUserByUsername(req.user.username)
  if (!user || !bcrypt.compareSync(oldPassword, user.password_hash)) {
    return res.status(401).json({ error: '原密码错误' })
  }

  const hash = bcrypt.hashSync(newPassword, 10)
  updateUserPassword(user.id, hash)
  res.json({ success: true })
})

router.post('/logout', authMiddleware, (req, res) => {
  revokeUserTokens(req.user.id)
  res.json({ success: true })
})

export default router
