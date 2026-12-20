import type { Cookie } from "playwright"
import { getAllSettings, getSetting, setSetting } from "./db.js"
import { parseWechatCookieJson } from "./utils/platformCookies.ts"
import { decryptSecret, encryptSecret, type EncryptedBlob } from "./utils/secretCrypto.ts"
import {
  EMPTY_WECHAT_SESSION_STATUS,
  type WechatSessionPublicStatus,
  type WechatSessionSource,
  type WechatSessionStatus,
} from "../shared/wechatSession.ts"

const SESSION_KEY_PREFIX = "wechat_backend_session:"
const DEFAULT_KEEPALIVE_HOURS = 5
const ALLOWED_KEEPALIVE_HOURS = new Set([3, 5, 8, 12, 24])
const ALLOWED_COOKIE_HOSTS = new Set(["mp.weixin.qq.com", "weixin.qq.com", "qq.com"])
// 在基准间隔上叠加 [-20 分钟, +40 分钟] 随机抖动，避免固定整点请求特征
const JITTER_MIN_MS = -20 * 60 * 1000
const JITTER_MAX_MS = 40 * 60 * 1000

function computeNextKeepAliveIso(baseMs: number, intervalHours: number): string {
  const jitterMs = Math.floor(JITTER_MIN_MS + Math.random() * (JITTER_MAX_MS - JITTER_MIN_MS))
  const nextMs = baseMs + intervalHours * 3600 * 1000 + jitterMs
  return new Date(Math.max(baseMs + 60_000, nextMs)).toISOString()
}

interface StoredWechatBackendSession {
  version: 1
  status: WechatSessionStatus
  source: WechatSessionSource | null
  accountName: string | null
  accountAvatar?: string | null
  cookieCount: number
  keepAliveEnabled: boolean
  keepAliveIntervalHours: number
  connectedAt: string | null
  lastKeepAliveAt: string | null
  nextKeepAliveAt?: string | null
  lastUsedAt: string | null
  lastError: string | null
  cookiesEncrypted: EncryptedBlob | null
}

function sessionKey(userId: string): string {
  return `${SESSION_KEY_PREFIX}${userId}`
}

export function isWechatSessionPrivateKey(key: string): boolean {
  return key.startsWith(SESSION_KEY_PREFIX)
}

function normalizeKeepAliveHours(value: unknown): number {
  const num = Number(value)
  return ALLOWED_KEEPALIVE_HOURS.has(num) ? num : DEFAULT_KEEPALIVE_HOURS
}

function normalizeAccountName(name: unknown): string | null {
  if (typeof name !== "string") return null
  const trimmed = name.trim().slice(0, 80)
  return trimmed || null
}

function normalizeAccountAvatar(avatar: unknown): string | null {
  if (typeof avatar !== "string") return null
  const trimmed = avatar.trim()
  if (!trimmed) return null
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length <= 65_536) {
    return trimmed
  }
  if (/^https:\/\//i.test(trimmed) && trimmed.length <= 512) {
    return trimmed
  }
  return null
}

function readStoredSession(userId: string): StoredWechatBackendSession | null {
  const raw = getSetting(sessionKey(userId))
  if (!raw || typeof raw !== "object") return null
  const record = raw as Partial<StoredWechatBackendSession>
  if (record.version !== 1) return null
  const status: WechatSessionStatus =
    record.status === "active" || record.status === "expired" ? record.status : "none"
  const source: WechatSessionSource | null =
    record.source === "qr_scan" || record.source === "cookie_import" ? record.source : null
  return {
    version: 1,
    status,
    source,
    accountName: normalizeAccountName(record.accountName),
    accountAvatar: normalizeAccountAvatar(record.accountAvatar),
    cookieCount: typeof record.cookieCount === "number" && record.cookieCount >= 0 ? record.cookieCount : 0,
    keepAliveEnabled: record.keepAliveEnabled !== false,
    keepAliveIntervalHours: normalizeKeepAliveHours(record.keepAliveIntervalHours),
    connectedAt: typeof record.connectedAt === "string" ? record.connectedAt : null,
    lastKeepAliveAt: typeof record.lastKeepAliveAt === "string" ? record.lastKeepAliveAt : null,
    nextKeepAliveAt: typeof record.nextKeepAliveAt === "string" ? record.nextKeepAliveAt : null,
    lastUsedAt: typeof record.lastUsedAt === "string" ? record.lastUsedAt : null,
    lastError: typeof record.lastError === "string" ? record.lastError.slice(0, 240) : null,
    cookiesEncrypted: record.cookiesEncrypted && typeof record.cookiesEncrypted === "object"
      ? (record.cookiesEncrypted as EncryptedBlob)
      : null,
  }
}

function toPublicStatus(stored: StoredWechatBackendSession | null): WechatSessionPublicStatus {
  if (!stored || stored.status === "none") {
    return { ...EMPTY_WECHAT_SESSION_STATUS }
  }
  return {
    connected: stored.status === "active" && Boolean(stored.cookiesEncrypted) && stored.cookieCount > 0,
    status: stored.status,
    source: stored.source,
    accountName: stored.accountName,
    accountAvatar: stored.accountAvatar ?? null,
    cookieCount: stored.cookieCount,
    keepAliveEnabled: stored.keepAliveEnabled,
    keepAliveIntervalHours: stored.keepAliveIntervalHours,
    connectedAt: stored.connectedAt,
    lastKeepAliveAt: stored.lastKeepAliveAt,
    lastUsedAt: stored.lastUsedAt,
    lastError: stored.lastError,
  }
}

export function getWechatSessionStatus(userId: string): WechatSessionPublicStatus {
  return toPublicStatus(readStoredSession(userId))
}

export function getDecryptedWechatSessionCookies(userId: string): Cookie[] | null {
  const stored = readStoredSession(userId)
  if (!stored || stored.status !== "active" || !stored.cookiesEncrypted) return null
  const json = decryptSecret(stored.cookiesEncrypted)
  if (!json) return null
  try {
    return parseWechatCookieJson(json)
  } catch {
    return null
  }
}

export function filterWechatCookies(cookies: Cookie[]): Cookie[] {
  const seen = new Map<string, Cookie>()
  for (const cookie of cookies) {
    const name = (cookie.name || "").trim()
    if (!name || typeof cookie.value !== "string") continue
    const domain = (cookie.domain || ".mp.weixin.qq.com").trim().toLowerCase()
    const host = domain.replace(/^\./, "")
    if (!ALLOWED_COOKIE_HOSTS.has(host)) continue
    const cookiePath = cookie.path && cookie.path.startsWith("/") ? cookie.path : "/"
    const dedupeKey = `${name}::${host}::${cookiePath}`
    seen.set(dedupeKey, {
      name,
      value: cookie.value,
      domain,
      path: cookiePath,
      expires: typeof cookie.expires === "number" && Number.isFinite(cookie.expires) ? cookie.expires : -1,
      httpOnly: Boolean(cookie.httpOnly),
      secure: cookie.secure !== false,
      sameSite: cookie.sameSite === "Strict" || cookie.sameSite === "None" ? cookie.sameSite : "Lax",
    })
  }
  return Array.from(seen.values()).slice(0, 200)
}

export function mergeCookieJars(existing: Cookie[], incoming: Cookie[]): Cookie[] {
  const merged = new Map<string, Cookie>()
  const nowSec = Math.floor(Date.now() / 1000)

  for (const cookie of filterWechatCookies(existing)) {
    const host = cookie.domain.replace(/^\./, "")
    const key = `${cookie.name}::${host}::${cookie.path}`
    merged.set(key, cookie)
  }
  for (const cookie of filterWechatCookies(incoming)) {
    const host = cookie.domain.replace(/^\./, "")
    const key = `${cookie.name}::${host}::${cookie.path}`
    if (cookie.expires > 0 && cookie.expires <= nowSec) {
      merged.delete(key)
    } else if (cookie.value === "" && cookie.expires === 0) {
      merged.delete(key)
    } else {
      merged.set(key, cookie)
    }
  }
  return Array.from(merged.values()).slice(0, 200)
}

export function parseSetCookieHeaders(setCookieHeaders: string[], defaultHost = "mp.weixin.qq.com"): Cookie[] {
  const parsed: Cookie[] = []
  for (const rawHeader of setCookieHeaders) {
    if (!rawHeader || typeof rawHeader !== "string") continue
    const parts = rawHeader.split(";").map(part => part.trim()).filter(Boolean)
    if (parts.length === 0) continue
    const eqIndex = parts[0].indexOf("=")
    if (eqIndex <= 0) continue
    const name = parts[0].slice(0, eqIndex).trim()
    const value = parts[0].slice(eqIndex + 1).trim()
    let domain = defaultHost
    let cookiePath = "/"
    let expires = -1
    let httpOnly = false
    let secure = true
    let sameSite: "Strict" | "Lax" | "None" = "Lax"

    for (const attr of parts.slice(1)) {
      const idx = attr.indexOf("=")
      const attrName = (idx >= 0 ? attr.slice(0, idx) : attr).trim().toLowerCase()
      const attrVal = idx >= 0 ? attr.slice(idx + 1).trim() : ""
      if (attrName === "domain" && attrVal) {
        domain = attrVal.toLowerCase()
      } else if (attrName === "path" && attrVal.startsWith("/")) {
        cookiePath = attrVal
      } else if (attrName === "max-age") {
        const secs = Number(attrVal)
        if (Number.isFinite(secs)) {
          expires = secs <= 0 ? 1 : Math.floor(Date.now() / 1000) + Math.floor(secs)
        }
      } else if (attrName === "expires" && attrVal && expires === -1) {
        const ts = Date.parse(attrVal)
        if (Number.isFinite(ts)) {
          expires = Math.max(1, Math.floor(ts / 1000))
        }
      } else if (attrName === "httponly") {
        httpOnly = true
      } else if (attrName === "secure") {
        secure = true
      } else if (attrName === "samesite") {
        const lower = attrVal.toLowerCase()
        if (lower === "strict") sameSite = "Strict"
        else if (lower === "none") sameSite = "None"
        else sameSite = "Lax"
      }
    }

    const host = domain.replace(/^\./, "")
    if (!ALLOWED_COOKIE_HOSTS.has(host)) continue
    parsed.push({ name, value, domain, path: cookiePath, expires, httpOnly, secure, sameSite })
  }
  return parsed
}

export function saveWechatSession(
  userId: string,
  input: {
    cookies: unknown
    source: WechatSessionSource
    accountName?: string | null
    accountAvatar?: string | null
    keepAliveEnabled?: boolean
    keepAliveIntervalHours?: number
  },
): WechatSessionPublicStatus {
  const validated = filterWechatCookies(parseWechatCookieJson(input.cookies))
  if (validated.length === 0) {
    throw new Error("未检测到有效的微信公众平台 Cookie")
  }
  const previous = readStoredSession(userId)
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const intervalHours = normalizeKeepAliveHours(
    input.keepAliveIntervalHours ?? previous?.keepAliveIntervalHours,
  )
  const next: StoredWechatBackendSession = {
    version: 1,
    status: "active",
    source: input.source,
    accountName: normalizeAccountName(input.accountName) ?? previous?.accountName ?? null,
    accountAvatar: normalizeAccountAvatar(input.accountAvatar) ?? previous?.accountAvatar ?? null,
    cookieCount: validated.length,
    keepAliveEnabled: input.keepAliveEnabled ?? previous?.keepAliveEnabled ?? true,
    keepAliveIntervalHours: intervalHours,
    connectedAt: now,
    lastKeepAliveAt: now,
    nextKeepAliveAt: computeNextKeepAliveIso(nowMs, intervalHours),
    lastUsedAt: now,
    lastError: null,
    cookiesEncrypted: encryptSecret(JSON.stringify(validated)),
  }
  setSetting(sessionKey(userId), next)
  return toPublicStatus(next)
}

export function mergeRefreshedWechatCookies(
  userId: string,
  freshCookies: Cookie[],
  options: {
    accountName?: string | null
    accountAvatar?: string | null
    touchKeepAlive?: boolean
    touchUsed?: boolean
  } = {},
): WechatSessionPublicStatus {
  const previous = readStoredSession(userId)
  if (!previous || !previous.cookiesEncrypted) {
    return getWechatSessionStatus(userId)
  }
  const existing = getDecryptedWechatSessionCookies(userId) ?? []
  const merged = freshCookies.length > 0 ? mergeCookieJars(existing, freshCookies) : existing
  if (merged.length === 0) {
    return toPublicStatus(previous)
  }
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const next: StoredWechatBackendSession = {
    ...previous,
    status: "active",
    accountName: normalizeAccountName(options.accountName) ?? previous.accountName,
    accountAvatar: normalizeAccountAvatar(options.accountAvatar) ?? previous.accountAvatar ?? null,
    cookieCount: merged.length,
    lastKeepAliveAt: options.touchKeepAlive ? now : previous.lastKeepAliveAt,
    nextKeepAliveAt: options.touchKeepAlive
      ? computeNextKeepAliveIso(nowMs, previous.keepAliveIntervalHours)
      : previous.nextKeepAliveAt,
    lastUsedAt: options.touchUsed ? now : previous.lastUsedAt,
    lastError: null,
    cookiesEncrypted: encryptSecret(JSON.stringify(merged)),
  }
  setSetting(sessionKey(userId), next)
  return toPublicStatus(next)
}

export function markWechatSessionExpired(userId: string, reason: string): WechatSessionPublicStatus {
  const previous = readStoredSession(userId)
  if (!previous || previous.status === "none") {
    return { ...EMPTY_WECHAT_SESSION_STATUS }
  }
  const next: StoredWechatBackendSession = {
    ...previous,
    status: "expired",
    lastError: reason.trim().slice(0, 240) || "微信后台会话已过期，请重新扫码连接",
    cookiesEncrypted: null,
    cookieCount: 0,
  }
  setSetting(sessionKey(userId), next)
  return toPublicStatus(next)
}

export function updateWechatSessionKeepAlive(
  userId: string,
  input: { keepAliveEnabled?: boolean; keepAliveIntervalHours?: number },
): WechatSessionPublicStatus {
  const previous = readStoredSession(userId)
  if (!previous || previous.status === "none") {
    throw new Error("请先连接微信后台会话，再配置定时保活")
  }
  const nextInterval = input.keepAliveIntervalHours !== undefined
    ? normalizeKeepAliveHours(input.keepAliveIntervalHours)
    : previous.keepAliveIntervalHours
  const baseMs = previous.lastKeepAliveAt ? Date.parse(previous.lastKeepAliveAt) : Date.now()
  const next: StoredWechatBackendSession = {
    ...previous,
    keepAliveEnabled:
      typeof input.keepAliveEnabled === "boolean"
        ? input.keepAliveEnabled
        : previous.keepAliveEnabled,
    keepAliveIntervalHours: nextInterval,
    nextKeepAliveAt: computeNextKeepAliveIso(Number.isFinite(baseMs) ? baseMs : Date.now(), nextInterval),
  }
  setSetting(sessionKey(userId), next)
  return toPublicStatus(next)
}

export function clearWechatSession(userId: string): WechatSessionPublicStatus {
  const empty: StoredWechatBackendSession = {
    version: 1,
    status: "none",
    source: null,
    accountName: null,
    cookieCount: 0,
    keepAliveEnabled: true,
    keepAliveIntervalHours: DEFAULT_KEEPALIVE_HOURS,
    connectedAt: null,
    lastKeepAliveAt: null,
    lastUsedAt: null,
    lastError: null,
    cookiesEncrypted: null,
  }
  setSetting(sessionKey(userId), empty)
  return { ...EMPTY_WECHAT_SESSION_STATUS }
}

export function listKeepAliveDueUserIds(nowMs = Date.now()): string[] {
  const all = getAllSettings()
  const due: string[] = []
  for (const key of Object.keys(all)) {
    if (!key.startsWith(SESSION_KEY_PREFIX)) continue
    const userId = key.slice(SESSION_KEY_PREFIX.length)
    if (!userId) continue
    const stored = readStoredSession(userId)
    if (!stored || stored.status !== "active" || !stored.keepAliveEnabled || !stored.cookiesEncrypted) {
      continue
    }
    const nextMs = stored.nextKeepAliveAt ? Date.parse(stored.nextKeepAliveAt) : Number.NaN
    if (Number.isFinite(nextMs)) {
      if (nowMs >= nextMs) due.push(userId)
      continue
    }
    const lastMs = stored.lastKeepAliveAt ? Date.parse(stored.lastKeepAliveAt) : 0
    const intervalMs = stored.keepAliveIntervalHours * 3600 * 1000
    if (!Number.isFinite(lastMs) || nowMs - lastMs >= intervalMs) {
      due.push(userId)
    }
  }
  return due
}

export function listActiveWechatSessionUserIds(): string[] {
  const all = getAllSettings()
  const active: string[] = []
  for (const key of Object.keys(all)) {
    if (!key.startsWith(SESSION_KEY_PREFIX)) continue
    const userId = key.slice(SESSION_KEY_PREFIX.length)
    if (!userId) continue
    const stored = readStoredSession(userId)
    if (stored && stored.status === "active" && stored.cookiesEncrypted && stored.cookieCount > 0) {
      active.push(userId)
    }
  }
  return active
}
