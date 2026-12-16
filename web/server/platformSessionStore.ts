import type { Cookie } from "playwright"
import { getSetting, setSetting } from "./db.ts"
import { decryptSecret, encryptSecret, type EncryptedBlob } from "./utils/secretCrypto.ts"
import {
  emptyPlatformSessionStatus,
  type HostedPlatform,
  type PlatformLoginMethod,
  type PlatformSessionPhase,
  type PlatformSessionPublicStatus,
} from "../shared/platformSession.ts"

const KEY_PREFIX = "platform_hosted_session:"

const PLATFORM_ALLOWED_HOSTS: Record<HostedPlatform, RegExp> = {
  xiaohongshu: /(^|\.)xiaohongshu\.com$/i,
  toutiao: /(^|\.)(toutiao\.com|snssdk\.com|bytedance\.com)$/i,
}

interface StoredPlatformSession {
  version: 1
  platform: HostedPlatform
  status: PlatformSessionPhase
  source: PlatformLoginMethod | null
  accountName: string | null
  cookieCount: number
  connectedAt: string | null
  lastUsedAt: string | null
  lastError: string | null
  cookiesEncrypted: EncryptedBlob | null
}

function storeKey(platform: HostedPlatform, userId: string): string {
  return `${KEY_PREFIX}${platform}:${userId}`
}

export function isPlatformSessionPrivateKey(key: string): boolean {
  return key.startsWith(KEY_PREFIX)
}

function readStored(platform: HostedPlatform, userId: string): StoredPlatformSession | null {
  const raw = getSetting(storeKey(platform, userId))
  if (!raw || typeof raw !== "object") return null
  const record = raw as Partial<StoredPlatformSession>
  if (record.version !== 1) return null
  const status: PlatformSessionPhase =
    record.status === "active" || record.status === "expired" ? record.status : "none"
  const source: PlatformLoginMethod | null =
    record.source === "qr_scan" || record.source === "sms_code" || record.source === "cookie_import"
      ? record.source
      : null
  return {
    version: 1,
    platform,
    status,
    source,
    accountName: typeof record.accountName === "string" && record.accountName.trim() ? record.accountName.trim().slice(0, 80) : null,
    cookieCount: typeof record.cookieCount === "number" && record.cookieCount >= 0 ? record.cookieCount : 0,
    connectedAt: typeof record.connectedAt === "string" ? record.connectedAt : null,
    lastUsedAt: typeof record.lastUsedAt === "string" ? record.lastUsedAt : null,
    lastError: typeof record.lastError === "string" ? record.lastError.slice(0, 240) : null,
    cookiesEncrypted: record.cookiesEncrypted && typeof record.cookiesEncrypted === "object"
      ? (record.cookiesEncrypted as EncryptedBlob)
      : null,
  }
}

function toPublic(platform: HostedPlatform, stored: StoredPlatformSession | null): PlatformSessionPublicStatus {
  if (!stored || stored.status === "none") return emptyPlatformSessionStatus(platform)
  return {
    platform,
    connected: stored.status === "active" && Boolean(stored.cookiesEncrypted) && stored.cookieCount > 0,
    status: stored.status,
    source: stored.source,
    accountName: stored.accountName,
    cookieCount: stored.cookieCount,
    connectedAt: stored.connectedAt,
    lastUsedAt: stored.lastUsedAt,
    lastError: stored.lastError,
  }
}

export function filterPlatformCookies(platform: HostedPlatform, cookies: Cookie[]): Cookie[] {
  const hostRe = PLATFORM_ALLOWED_HOSTS[platform]
  const seen = new Map<string, Cookie>()
  for (const cookie of cookies) {
    const name = (cookie.name || "").trim()
    if (!name || typeof cookie.value !== "string") continue
    const domain = (cookie.domain || "").trim().toLowerCase()
    const host = domain.replace(/^\./, "")
    if (!host || !hostRe.test(host)) continue
    const cookiePath = cookie.path && cookie.path.startsWith("/") ? cookie.path : "/"
    seen.set(`${name}::${host}::${cookiePath}`, {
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
  return Array.from(seen.values()).slice(0, 240)
}

export function getPlatformSessionStatus(userId: string, platform: HostedPlatform): PlatformSessionPublicStatus {
  return toPublic(platform, readStored(platform, userId))
}

export function getDecryptedPlatformCookies(userId: string, platform: HostedPlatform): Cookie[] | null {
  const stored = readStored(platform, userId)
  if (!stored || stored.status !== "active" || !stored.cookiesEncrypted) return null
  const json = decryptSecret(stored.cookiesEncrypted)
  if (!json) return null
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as Cookie[]) : null
  } catch {
    return null
  }
}

export function getDecryptedPlatformCookieJson(userId: string, platform: HostedPlatform): string | null {
  const cookies = getDecryptedPlatformCookies(userId, platform)
  if (!cookies || cookies.length === 0) return null
  return JSON.stringify(cookies)
}

export function savePlatformSession(
  userId: string,
  platform: HostedPlatform,
  input: {
    cookies: Cookie[]
    source: PlatformLoginMethod
    accountName?: string | null
  },
): PlatformSessionPublicStatus {
  const filtered = filterPlatformCookies(platform, input.cookies)
  if (filtered.length === 0) {
    throw new Error(`未获取到有效的${platform === "xiaohongshu" ? "小红书" : "今日头条"}登录 Cookie`)
  }
  const now = new Date().toISOString()
  const next: StoredPlatformSession = {
    version: 1,
    platform,
    status: "active",
    source: input.source,
    accountName: input.accountName?.trim().slice(0, 80) || null,
    cookieCount: filtered.length,
    connectedAt: now,
    lastUsedAt: now,
    lastError: null,
    cookiesEncrypted: encryptSecret(JSON.stringify(filtered)),
  }
  setSetting(storeKey(platform, userId), next)
  return toPublic(platform, next)
}

export function clearPlatformSession(userId: string, platform: HostedPlatform): PlatformSessionPublicStatus {
  const empty: StoredPlatformSession = {
    version: 1,
    platform,
    status: "none",
    source: null,
    accountName: null,
    cookieCount: 0,
    connectedAt: null,
    lastUsedAt: null,
    lastError: null,
    cookiesEncrypted: null,
  }
  setSetting(storeKey(platform, userId), empty)
  return emptyPlatformSessionStatus(platform)
}
