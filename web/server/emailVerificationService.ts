/**
 * QQ 邮箱 SMTP 与邮箱验证码服务
 *
 * 支持双配置源（优先级：管理员后台加密托管配置 > 环境变量 SMTP_*）：
 * - 默认面向 QQ 邮箱（smtp.qq.com:465 SSL），也兼容任意标准 SMTP 服务
 * - 授权码使用 AES-256-GCM 加密落库，永不明文回显
 * - 验证码 6 位随机数字，SHA-256 哈希存储，10 分钟有效，60 秒冷却，每小时上限 6 次，单码最多试错 5 次
 */
import crypto from "crypto"
import nodemailer from "nodemailer"
import {
  countRecentEmailVerificationCodes,
  createEmailVerificationCode,
  getLatestEmailVerificationCode,
  getSetting,
  incrementEmailVerificationAttempts,
  markEmailVerificationCodeUsed,
  setSetting,
} from "./db.ts"
import { logger } from "./logger.ts"

export const PLATFORM_SMTP_CONFIG_KEY = "platform_smtp_config"
const LOG_MODULE = "EMAIL-AUTH"
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const CODE_TTL_MS = 10 * 60 * 1000
const COOLDOWN_MS = 60 * 1000
const MAX_HOURLY_SENDS = 6
const MAX_VERIFY_ATTEMPTS = 5

export type VerificationPurpose = "register" | "reset_password" | "bind_email"

interface StoredSmtpConfig {
  enabled: boolean
  requireOnRegister: boolean
  host: string
  port: number
  user: string
  fromName: string
  passEncrypted?: string
  updatedAt?: string
}

export interface DecryptedSmtpConfig {
  enabled: boolean
  requireOnRegister: boolean
  host: string
  port: number
  user: string
  fromName: string
  pass: string
  source: "admin" | "env" | "none"
}

export interface MaskedSmtpConfig {
  enabled: boolean
  requireOnRegister: boolean
  host: string
  port: number
  user: string
  fromName: string
  passConfigured: boolean
  passMasked: string
  ready: boolean
  source: "admin" | "env" | "none"
  updatedAt?: string
}

function deriveCipherKey(): Buffer {
  const seed = process.env.PLATFORM_CONFIG_SECRET || process.env.JWT_SECRET || "autowriting-jwt-secret-change-me"
  return crypto.createHash("sha256").update(`smtp-secret:${seed}`).digest()
}

function encryptPass(plain: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveCipherKey(), iv)
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`
}

function decryptPass(blob?: string): string {
  if (!blob || typeof blob !== "string" || !blob.startsWith("v1:")) return ""
  try {
    const [, ivB64, tagB64, dataB64] = blob.split(":")
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveCipherKey(), Buffer.from(ivB64, "base64"))
    decipher.setAuthTag(Buffer.from(tagB64, "base64"))
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8")
  } catch {
    return ""
  }
}

function maskSecret(plain: string): string {
  if (!plain) return ""
  if (plain.length <= 6) return "••••••"
  return `${plain.slice(0, 2)}••••${plain.slice(-2)}`
}

export function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : ""
}

export function isValidEmail(raw: unknown): boolean {
  const email = normalizeEmail(raw)
  return email.length <= 120 && EMAIL_RE.test(email)
}

export function getSmtpConfigDecrypted(): DecryptedSmtpConfig {
  const stored = getSetting(PLATFORM_SMTP_CONFIG_KEY) as Partial<StoredSmtpConfig> | null
  if (stored && typeof stored === "object" && (stored.user || stored.passEncrypted)) {
    const pass = decryptPass(stored.passEncrypted) || (process.env.SMTP_PASS || "").trim()
    return {
      enabled: stored.enabled !== false,
      requireOnRegister: stored.requireOnRegister !== false,
      host: String(stored.host || "smtp.qq.com").trim() || "smtp.qq.com",
      port: Number(stored.port) || 465,
      user: String(stored.user || "").trim(),
      fromName: String(stored.fromName || "Dashy").trim() || "Dashy",
      pass,
      source: "admin",
    }
  }

  const envUser = (process.env.SMTP_USER || "").trim()
  const envPass = (process.env.SMTP_PASS || "").trim()
  if (envUser && envPass) {
    return {
      enabled: process.env.SMTP_ENABLED !== "false",
      requireOnRegister: process.env.EMAIL_VERIFICATION_REQUIRED !== "false",
      host: (process.env.SMTP_HOST || "smtp.qq.com").trim(),
      port: Number.parseInt(process.env.SMTP_PORT || "465", 10) || 465,
      user: envUser,
      fromName: (process.env.SMTP_FROM_NAME || "Dashy").trim(),
      pass: envPass,
      source: "env",
    }
  }

  return {
    enabled: false,
    requireOnRegister: true,
    host: "smtp.qq.com",
    port: 465,
    user: "",
    fromName: "Dashy",
    pass: "",
    source: "none",
  }
}

export function isEmailVerificationReady(): boolean {
  const cfg = getSmtpConfigDecrypted()
  return Boolean(cfg.enabled && cfg.host && cfg.user && cfg.pass)
}

export function isRegisterEmailRequired(): boolean {
  const cfg = getSmtpConfigDecrypted()
  return Boolean(cfg.enabled && cfg.requireOnRegister && cfg.host && cfg.user && cfg.pass)
}

export function getSmtpConfigMasked(): MaskedSmtpConfig {
  const stored = getSetting(PLATFORM_SMTP_CONFIG_KEY) as Partial<StoredSmtpConfig> | null
  const dec = getSmtpConfigDecrypted()
  return {
    enabled: dec.enabled,
    requireOnRegister: dec.requireOnRegister,
    host: dec.host,
    port: dec.port,
    user: dec.user,
    fromName: dec.fromName,
    passConfigured: Boolean(dec.pass),
    passMasked: maskSecret(dec.pass),
    ready: Boolean(dec.enabled && dec.host && dec.user && dec.pass),
    source: dec.source,
    updatedAt: stored?.updatedAt,
  }
}

export function saveSmtpConfig(input: {
  enabled?: boolean
  requireOnRegister?: boolean
  host?: string
  port?: number
  user?: string
  fromName?: string
  pass?: string
  clearPass?: boolean
}): MaskedSmtpConfig {
  const existing = (getSetting(PLATFORM_SMTP_CONFIG_KEY) as Partial<StoredSmtpConfig> | null) || {}
  let nextPassEncrypted = existing.passEncrypted
  if (input.clearPass) {
    nextPassEncrypted = undefined
  } else if (typeof input.pass === "string" && input.pass.trim()) {
    nextPassEncrypted = encryptPass(input.pass.trim())
  }

  const next: StoredSmtpConfig = {
    enabled: input.enabled ?? existing.enabled ?? true,
    requireOnRegister: input.requireOnRegister ?? existing.requireOnRegister ?? true,
    host: String(input.host ?? existing.host ?? "smtp.qq.com").trim() || "smtp.qq.com",
    port: Math.min(65535, Math.max(1, Number(input.port ?? existing.port ?? 465) || 465)),
    user: String(input.user ?? existing.user ?? "").trim(),
    fromName: String(input.fromName ?? existing.fromName ?? "Dashy").trim() || "Dashy",
    passEncrypted: nextPassEncrypted,
    updatedAt: new Date().toISOString(),
  }
  setSetting(PLATFORM_SMTP_CONFIG_KEY, next)
  logger.info(LOG_MODULE, "管理员已更新邮箱 SMTP 配置", {
    host: next.host,
    port: next.port,
    user: next.user,
    enabled: next.enabled,
    requireOnRegister: next.requireOnRegister,
  })
  return getSmtpConfigMasked()
}

function hashVerificationCode(email: string, purpose: VerificationPurpose, code: string): string {
  const pepper = process.env.JWT_SECRET || "autowriting-jwt-secret-change-me"
  return crypto.createHash("sha256").update(`${pepper}:${purpose}:${email}:${code}`).digest("hex")
}

function createTransport(cfg: DecryptedSmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  })
}

const PURPOSE_LABELS: Record<VerificationPurpose, { title: string; action: string }> = {
  register: { title: "注册 Dashy 账号", action: "完成新账号注册" },
  reset_password: { title: "重置 Dashy 登录密码", action: "重置你的账号密码" },
  bind_email: { title: "绑定 Dashy 安全邮箱", action: "绑定或更换安全邮箱" },
}

export async function sendVerificationEmail(
  rawEmail: string,
  purpose: VerificationPurpose,
): Promise<{ cooldownSeconds: number }> {
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email)) {
    throw new Error("请输入有效的邮箱地址")
  }
  const cfg = getSmtpConfigDecrypted()
  if (!cfg.enabled || !cfg.user || !cfg.pass) {
    throw new Error("服务端尚未启用邮箱验证码服务，请联系管理员在后台配置 QQ 邮箱授权码")
  }

  const latest = getLatestEmailVerificationCode(email, purpose)
  if (latest) {
    const elapsed = Date.now() - Date.parse(latest.created_at)
    if (Number.isFinite(elapsed) && elapsed < COOLDOWN_MS) {
      const waitSec = Math.ceil((COOLDOWN_MS - elapsed) / 1000)
      throw new Error(`发送过于频繁，请 ${waitSec} 秒后再试`)
    }
  }

  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString()
  const recentCount = countRecentEmailVerificationCodes(email, oneHourAgo)
  if (recentCount >= MAX_HOURLY_SENDS) {
    throw new Error("该邮箱一小时内获取验证码次数已达上限，请稍后再试")
  }

  const code = String(crypto.randomInt(100_000, 1_000_000))
  const codeHash = hashVerificationCode(email, purpose, code)
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString()
  const meta = PURPOSE_LABELS[purpose]

  const transporter = createTransport(cfg)
  await transporter.sendMail({
    from: `"${cfg.fromName}" <${cfg.user}>`,
    to: email,
    subject: `【${cfg.fromName}】${meta.title}验证码：${code}`,
    text: `你正在${meta.action}，验证码为：${code}（10 分钟内有效，请勿泄露给他人）。如非本人操作请忽略此邮件。`,
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827;">
        <h2 style="font-size:18px;margin:0 0 12px;color:#065f46;">${cfg.fromName} · ${meta.title}</h2>
        <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 16px;">你正在${meta.action}，请在 10 分钟内输入以下 6 位验证码：</p>
        <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:16px 20px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;text-align:center;color:#065f46;margin:0 0 16px;">${code}</div>
        <p style="font-size:12px;color:#6b7280;margin:0;">如非本人操作，请直接忽略此邮件。</p>
      </div>
    `,
  })

  createEmailVerificationCode(email, purpose, codeHash, expiresAt)
  logger.info(LOG_MODULE, "邮箱验证码已发送", { email, purpose })
  return { cooldownSeconds: Math.round(COOLDOWN_MS / 1000) }
}

export async function sendTestSmtpEmail(toRaw: string): Promise<void> {
  const to = normalizeEmail(toRaw)
  if (!isValidEmail(to)) throw new Error("请输入有效的测试收件邮箱")
  const cfg = getSmtpConfigDecrypted()
  if (!cfg.user || !cfg.pass) throw new Error("请先填写发件邮箱和 SMTP 授权码并保存")
  const transporter = createTransport(cfg)
  await transporter.sendMail({
    from: `"${cfg.fromName}" <${cfg.user}>`,
    to,
    subject: `【${cfg.fromName}】QQ 邮箱 SMTP 连通测试成功`,
    text: `这是一封来自 ${cfg.fromName} 的测试邮件，说明你的 SMTP（${cfg.host}:${cfg.port}）配置已生效，可用于注册验证与找回密码。`,
  })
}

export function verifyEmailCode(
  rawEmail: string,
  purpose: VerificationPurpose,
  rawCode: string,
): { ok: true } | { ok: false; error: string } {
  const email = normalizeEmail(rawEmail)
  const code = String(rawCode || "").trim()
  if (!isValidEmail(email)) return { ok: false, error: "邮箱格式不正确" }
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "请输入 6 位数字验证码" }

  const latest = getLatestEmailVerificationCode(email, purpose)
  if (!latest) return { ok: false, error: "请先获取邮箱验证码" }
  if (latest.used) return { ok: false, error: "验证码已使用，请重新获取" }
  if (Date.parse(latest.expires_at) < Date.now()) return { ok: false, error: "验证码已过期，请重新获取" }
  if (latest.attempts >= MAX_VERIFY_ATTEMPTS) return { ok: false, error: "验证码错误次数过多，请重新获取" }

  const expected = Buffer.from(latest.code_hash, "hex")
  const actual = Buffer.from(hashVerificationCode(email, purpose, code), "hex")
  const matched = expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  if (!matched) {
    incrementEmailVerificationAttempts(latest.id)
    return { ok: false, error: "验证码不正确，请检查后重试" }
  }

  markEmailVerificationCodeUsed(latest.id)
  return { ok: true }
}
