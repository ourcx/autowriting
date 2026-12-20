import crypto from "crypto"
import { chromium, type Browser, type BrowserContext, type Cookie, type Page, type Response as PlaywrightResponse } from "playwright"
import { type BrowserSlotLease, acquireBrowserSlot, mergeBrowserArgs } from "./utils/browserQueue.ts"
import { logger } from "./logger.ts"
import { isUserEligibleForBackgroundTasks } from "./db.ts"
import {
  filterWechatCookies,
  getDecryptedWechatSessionCookies,
  getWechatSessionStatus,
  listKeepAliveDueUserIds,
  markWechatSessionExpired,
  mergeRefreshedWechatCookies,
  parseSetCookieHeaders,
  saveWechatSession,
} from "./wechatSessionStore.ts"
import type {
  WechatQrLoginPhase,
  WechatQrPollResponse,
  WechatQrStartResponse,
  WechatSessionPublicStatus,
} from "../shared/wechatSession.ts"

const LOG_MODULE = "WECHAT-SESSION"
const WECHAT_HOME_URL = "https://mp.weixin.qq.com/"
const WECHAT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const QR_SESSION_TTL_MS = 180_000 // 3 分钟超时自动回收浏览器
const QR_POLL_INTERVAL_MS = 1_200
const MAX_CONCURRENT_QR_SESSIONS = 3
const KEEPALIVE_TICK_MS = 30 * 60 * 1000 // 每 30 分钟检查一次随机到期会话（默认 5 小时 + 随机波动）

interface PendingQrSession {
  loginId: string
  userId: string
  status: WechatQrLoginPhase
  qrDataUrl: string
  message: string
  createdAt: number
  expiresAt: number
  browser: Browser | null
  context: BrowserContext | null
  page: Page | null
  pollTimer: ReturnType<typeof setInterval> | null
  expireTimer: ReturnType<typeof setTimeout> | null
  closed: boolean
  finishing: boolean
  slotLease?: BrowserSlotLease
  sessionResult?: WechatSessionPublicStatus
}

const pendingByLoginId = new Map<string, PendingQrSession>()
const loginIdByUserId = new Map<string, string>()

let keepAliveWorkerTimer: ReturnType<typeof setInterval> | null = null
let keepAliveSweepRunning = false
let shutdownHookRegistered = false

async function closePendingBrowser(entry: PendingQrSession): Promise<void> {
  if (entry.pollTimer) {
    clearInterval(entry.pollTimer)
    entry.pollTimer = null
  }
  if (entry.expireTimer) {
    clearTimeout(entry.expireTimer)
    entry.expireTimer = null
  }
  const ctx = entry.context
  const brw = entry.browser
  const lease = entry.slotLease
  entry.page = null
  entry.context = null
  entry.browser = null
  entry.slotLease = undefined
  if (ctx) await ctx.close().catch(() => {})
  if (brw) await brw.close().catch(() => {})
  lease?.release()
}

function schedulePrune(loginId: string, delayMs = 60_000): void {
  const timer = setTimeout(() => {
    const entry = pendingByLoginId.get(loginId)
    if (!entry) return
    if (entry.status !== "waiting_scan" && entry.status !== "scanned") {
      pendingByLoginId.delete(loginId)
      if (loginIdByUserId.get(entry.userId) === loginId) {
        loginIdByUserId.delete(entry.userId)
      }
    }
  }, delayMs)
  timer.unref()
}

async function finalizeQrConnected(entry: PendingQrSession, page: Page, context: BrowserContext): Promise<void> {
  if (entry.finishing || entry.closed) return
  entry.finishing = true
  try {
    await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {})
    await page.waitForTimeout(800)

    const accountName = await page
      .locator(".account_box-panel-head__nickname, .weui-desktop-account__nickname, .weui-desktop-account__info strong")
      .first()
      .textContent({ timeout: 2500 })
      .then(text => text?.trim() || null)
      .catch(() => null)

    let accountAvatar: string | null = null
    try {
      const avatarSrc = await page
        .locator(".account_box-panel-head__avatar img, img.weui-desktop-account__thumb, .weui-desktop-account__img, .weui-desktop-account__info img")
        .first()
        .getAttribute("src", { timeout: 2000 })
        .catch(() => null)
      if (avatarSrc && /^https?:\/\//i.test(avatarSrc)) {
        const imgResp = await context.request.get(avatarSrc, {
          timeout: 5000,
          headers: { Referer: "https://mp.weixin.qq.com/" },
        })
        if (imgResp.ok()) {
          const contentType = (imgResp.headers()["content-type"] || "image/jpeg").split(";")[0].trim()
          const bytes = await imgResp.body()
          if (bytes.length > 0 && bytes.length <= 45_000 && /^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(contentType)) {
            accountAvatar = `data:${contentType};base64,${bytes.toString("base64")}`
          }
        }
      }
    } catch {
      // 头像抓取失败不影响扫码绑定主流程
    }

    const rawCookies = await context.cookies([
      "https://mp.weixin.qq.com",
      "https://weixin.qq.com",
    ])
    const filtered = filterWechatCookies(rawCookies)
    if (filtered.length === 0) {
      throw new Error("未从微信后台获取到有效登录 Cookie")
    }

    const saved = saveWechatSession(entry.userId, {
      cookies: filtered,
      source: "qr_scan",
      accountName,
      accountAvatar,
    })

    entry.status = "connected"
    entry.message = saved.accountName
      ? `已连接「${saved.accountName}」并启用服务端加密托管`
      : "已连接微信后台并启用服务端加密托管"
    entry.sessionResult = saved
    entry.closed = true
    logger.info(LOG_MODULE, "站内微信扫码登录成功", {
      userId: entry.userId,
      accountName: saved.accountName,
      cookieCount: saved.cookieCount,
    })
  } catch (error) {
    entry.status = "error"
    entry.message = error instanceof Error ? error.message : "保存微信登录态失败，请重试"
    entry.closed = true
    logger.error(LOG_MODULE, "站内微信扫码保存会话失败", {
      userId: entry.userId,
      error: entry.message,
    })
  } finally {
    await closePendingBrowser(entry)
    schedulePrune(entry.loginId)
  }
}

async function captureQrImage(page: Page, interceptedPngRef: { buffer: Buffer | null }): Promise<string> {
  // 若当前处于账号密码面板，主动切换到扫码面板
  const qrLocator = page.locator("img.login__type__container__scan__qrcode, img[src*='scanloginqrcode']").first()
  const initiallyVisible = await qrLocator.isVisible().catch(() => false)
  if (!initiallyVisible) {
    const switchBtn = page
      .locator("a.login__type__container__link_text, a, button")
      .filter({ hasText: /扫码登录/ })
      .first()
    if (await switchBtn.isVisible().catch(() => false)) {
      await switchBtn.click().catch(() => {})
    }
    await qrLocator.waitFor({ state: "visible", timeout: 12_000 })
  }

  // 等待二维码图片真实加载完成
  await page.waitForFunction(
    () => {
      const img = document.querySelector<HTMLImageElement>(
        "img.login__type__container__scan__qrcode, img[src*='scanloginqrcode']",
      )
      return Boolean(img && img.complete && img.naturalWidth > 40)
    },
    undefined,
    { timeout: 10_000 },
  ).catch(() => {})

  if (interceptedPngRef.buffer && interceptedPngRef.buffer.length > 200) {
    const isJpeg = interceptedPngRef.buffer[0] === 0xff && interceptedPngRef.buffer[1] === 0xd8
    const mime = isJpeg ? "image/jpeg" : "image/png"
    return `data:${mime};base64,${interceptedPngRef.buffer.toString("base64")}`
  }
  const pngBuffer = await qrLocator.screenshot({ type: "png", timeout: 8_000 })
  return `data:image/png;base64,${pngBuffer.toString("base64")}`
}

async function inspectQrPageState(entry: PendingQrSession): Promise<void> {
  if (entry.closed || entry.finishing || !entry.page || !entry.context) return
  const page = entry.page
  const context = entry.context
  try {
    const currentUrl = page.url()
    if (/mp\.weixin\.qq\.com/i.test(currentUrl) && /[?&]token=\d+/i.test(currentUrl)) {
      await finalizeQrConnected(entry, page, context)
      return
    }

    const bodyText = await page.evaluate(() => (document.body?.innerText || "").slice(0, 600)).catch(() => "")
    if (/二维码已失效|二维码已过期|点击刷新/.test(bodyText)) {
      entry.status = "expired"
      entry.message = "二维码已失效，请点击刷新重新获取"
      entry.closed = true
      await closePendingBrowser(entry)
      schedulePrune(entry.loginId)
      return
    }
    if (/扫描成功|请在微信中点击确认|选择.*账号/.test(bodyText) && entry.status === "waiting_scan") {
      entry.status = "scanned"
      entry.message = "已扫码，请在手机微信中选择公众号并点击确认登录"
    }
  } catch {
    // 页面跳转瞬间可能抛出 execution context destroyed，下一轮立即恢复
  }
}

function registerShutdownHooks(): void {
  if (shutdownHookRegistered) return
  shutdownHookRegistered = true
  const handleSignal = (signal: NodeJS.Signals) => {
    const forceExitTimer = setTimeout(() => {
      process.kill(process.pid, signal)
    }, 3_000)
    forceExitTimer.unref()
    void shutdownWechatQrSessions().finally(() => {
      clearTimeout(forceExitTimer)
      process.kill(process.pid, signal)
    })
  }
  process.once("SIGINT", () => handleSignal("SIGINT"))
  process.once("SIGTERM", () => handleSignal("SIGTERM"))
}

export async function shutdownWechatQrSessions(): Promise<void> {
  if (keepAliveWorkerTimer) {
    clearInterval(keepAliveWorkerTimer)
    keepAliveWorkerTimer = null
  }
  const entries = Array.from(pendingByLoginId.values())
  pendingByLoginId.clear()
  loginIdByUserId.clear()
  await Promise.all(entries.map(entry => closePendingBrowser(entry)))
}

export async function cancelWechatQrLogin(userId: string, loginId?: string): Promise<void> {
  const targetId = loginId || loginIdByUserId.get(userId)
  if (!targetId) return
  const entry = pendingByLoginId.get(targetId)
  if (!entry || entry.userId !== userId) return
  entry.status = "cancelled"
  entry.message = "已取消扫码登录"
  entry.closed = true
  await closePendingBrowser(entry)
  pendingByLoginId.delete(targetId)
  if (loginIdByUserId.get(userId) === targetId) {
    loginIdByUserId.delete(userId)
  }
}

export async function startWechatQrLogin(userId: string): Promise<WechatQrStartResponse> {
  registerShutdownHooks()

  // 关闭当前用户之前未完成的扫码会话
  await cancelWechatQrLogin(userId)

  // 全局并发上限控制，保护低配服务器内存
  const activeCount = Array.from(pendingByLoginId.values()).filter(
    item => !item.closed && (item.status === "waiting_scan" || item.status === "scanned"),
  ).length
  if (activeCount >= MAX_CONCURRENT_QR_SESSIONS) {
    throw new Error("当前扫码登录人数较多，请稍后几秒再试")
  }

  const loginId = crypto.randomBytes(12).toString("hex")
  const now = Date.now()
  const expiresAt = now + QR_SESSION_TTL_MS

  const slotLease = await acquireBrowserSlot({ label: "wechat-qr", accountKey: userId })
  let browser: Browser
  try {
    browser = await chromium.launch({
      headless: true,
      args: mergeBrowserArgs(["--no-sandbox", "--disable-blink-features=AutomationControlled"]),
    })
  } catch (error) {
    slotLease.release()
    throw error
  }
  browser.once("disconnected", () => slotLease.release())
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    userAgent: WECHAT_USER_AGENT,
    locale: "zh-CN",
  })
  const page = await context.newPage()

  const interceptedPngRef: { buffer: Buffer | null } = { buffer: null }

  const entry: PendingQrSession = {
    loginId,
    userId,
    status: "waiting_scan",
    qrDataUrl: "",
    message: "请使用微信扫一扫登录公众号后台",
    createdAt: now,
    expiresAt,
    browser,
    context,
    page,
    pollTimer: null,
    expireTimer: null,
    closed: false,
    finishing: false,
    slotLease,
  }

  page.on("response", (resp: PlaywrightResponse) => {
    const url = resp.url()
    if (url.includes("scanloginqrcode") && url.includes("action=getqrcode") && resp.status() === 200) {
      void resp.body().then(buf => {
        if (buf.length > 200) interceptedPngRef.buffer = buf
      }).catch(() => {})
      return
    }
    if (url.includes("scanloginqrcode") && url.includes("action=ask") && resp.status() === 200) {
      void resp.json().then((data: { status?: number }) => {
        if (entry.closed || entry.finishing) return
        if (data?.status === 4 || data?.status === 6) {
          entry.status = "scanned"
          entry.message = "已扫码，请在手机微信中选择公众号并点击确认登录"
        } else if (data?.status === 2 || data?.status === 3) {
          entry.status = "expired"
          entry.message = data.status === 3 ? "已在手机取消登录，请重新扫码" : "二维码已过期，请刷新重试"
          entry.closed = true
          void closePendingBrowser(entry)
          schedulePrune(entry.loginId)
        }
      }).catch(() => {})
    }
  })

  try {
    await page.goto(WECHAT_HOME_URL, { waitUntil: "domcontentloaded", timeout: 20_000 })
    const qrDataUrl = await captureQrImage(page, interceptedPngRef)
    entry.qrDataUrl = qrDataUrl
  } catch (error) {
    await closePendingBrowser(entry)
    logger.error(LOG_MODULE, "获取微信登录二维码失败", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    throw new Error("无法获取微信公众平台登录二维码，请检查网络后重试", { cause: error })
  }

  pendingByLoginId.set(loginId, entry)
  loginIdByUserId.set(userId, loginId)

  entry.pollTimer = setInterval(() => {
    void inspectQrPageState(entry)
  }, QR_POLL_INTERVAL_MS)
  entry.pollTimer.unref()

  entry.expireTimer = setTimeout(() => {
    if (entry.closed || entry.finishing) return
    entry.status = "expired"
    entry.message = "二维码已超时，请点击刷新重新扫码"
    entry.closed = true
    void closePendingBrowser(entry)
    schedulePrune(entry.loginId)
  }, QR_SESSION_TTL_MS)
  entry.expireTimer.unref()

  logger.info(LOG_MODULE, "已生成站内微信扫码二维码", { userId, loginId })

  return {
    loginId,
    status: entry.status,
    qrDataUrl: entry.qrDataUrl,
    expiresAt: new Date(expiresAt).toISOString(),
    message: entry.message,
  }
}

export function getWechatQrLoginStatus(userId: string, loginId: string): WechatQrPollResponse {
  const entry = pendingByLoginId.get(loginId)
  if (!entry || entry.userId !== userId) {
    return {
      loginId,
      status: "expired",
      message: "扫码会话已失效，请重新获取二维码",
    }
  }
  return {
    loginId: entry.loginId,
    status: entry.status,
    qrDataUrl: entry.status === "waiting_scan" ? entry.qrDataUrl : undefined,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    message: entry.message,
    session: entry.status === "connected" ? (entry.sessionResult ?? getWechatSessionStatus(userId)) : undefined,
  }
}

function buildCookieHeader(cookies: Cookie[]): string {
  const nowSec = Math.floor(Date.now() / 1000)
  return cookies
    .filter(c => c.expires <= 0 || c.expires > nowSec)
    .map(c => `${c.name}=${c.value}`)
    .join("; ")
}

function extractSetCookiesFromHeaders(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie()
  }
  const single = headers.get("set-cookie")
  return single ? [single] : []
}

export interface KeepAliveResult {
  ok: boolean
  status: "active" | "expired" | "none" | "network_error"
  renewedCookies: number
  message: string
  session: WechatSessionPublicStatus
}

/**
 * 轻量 HTTP 保活与 Set-Cookie 写回（不启动 Chromium，内存开销 < 1MB）
 */
export async function keepAliveWechatSession(
  userId: string,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<KeepAliveResult> {
  const cookies = getDecryptedWechatSessionCookies(userId)
  if (!cookies || cookies.length === 0) {
    const status = getWechatSessionStatus(userId)
    return {
      ok: false,
      status: status.status === "expired" ? "expired" : "none",
      renewedCookies: 0,
      message: "当前没有可用的服务端托管微信会话，请先扫码连接",
      session: status,
    }
  }

  const doFetch = options.fetchImpl ?? fetch
  let workingCookies = cookies.slice()
  let collectedSetCookies: Cookie[] = []
  let currentUrl = WECHAT_HOME_URL
  let foundToken = false
  let extractedToken = ""
  let redirectedToLogin = false

  const fetchWithRetry = async (url: string, cookieList: Cookie[]): Promise<Response> => {
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12_000)
      try {
        return await doFetch(url, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            Cookie: buildCookieHeader(cookieList),
            "User-Agent": WECHAT_USER_AGENT,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
            Referer: WECHAT_HOME_URL,
          },
        })
      } catch (err) {
        lastErr = err
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 1_500))
        }
      } finally {
        clearTimeout(timer)
      }
    }
    throw lastErr
  }

  try {
    for (let hop = 0; hop < 4; hop++) {
      const response = await fetchWithRetry(currentUrl, workingCookies)

      const rawSetCookies = extractSetCookiesFromHeaders(response.headers)
      if (rawSetCookies.length > 0) {
        const parsedFresh = parseSetCookieHeaders(rawSetCookies, new URL(currentUrl).hostname)
        if (parsedFresh.length > 0) {
          collectedSetCookies = [...collectedSetCookies, ...parsedFresh]
          workingCookies = [...workingCookies, ...parsedFresh]
        }
      }

      const location = response.headers.get("location")
      if (response.status >= 300 && response.status < 400 && location) {
        const nextUrl = new URL(location, currentUrl)
        // 安全边界：绝不把微信 Cookie 发送到非 mp.weixin.qq.com 域名
        if (nextUrl.hostname !== "mp.weixin.qq.com") {
          redirectedToLogin = true
          break
        }
        const tokenMatch = nextUrl.toString().match(/[?&]token=(\d+)/i)
        if (tokenMatch?.[1]) {
          foundToken = true
          extractedToken = tokenMatch[1]
        }
        if (/cgi-bin\/login|\/loginpage/i.test(nextUrl.pathname)) {
          redirectedToLogin = true
          break
        }
        currentUrl = nextUrl.toString()
        continue
      }

      const html = await response.text()
      const htmlTokenMatch = html.match(/[?&]token=(\d+)/i)
      if (htmlTokenMatch?.[1]) {
        extractedToken = htmlTokenMatch[1]
      }
      if (/[?&]token=\d+|wx\.cgiData|account_box-panel-head__nickname|cgi-bin\/home\?t=home\/index/i.test(html)) {
        foundToken = true
      } else if (/login__type__container__scan|scanloginqrcode|请使用微信扫描二维码登录/i.test(html)) {
        redirectedToLogin = true
      }
      break
    }

    // 二次心跳：若前面的跳转链路尚未访问过后台首页，则主动用 token 访问一次以触发续期
    if (foundToken && !redirectedToLogin && extractedToken && !/cgi-bin\/home/i.test(currentUrl)) {
      try {
        const heartbeatUrl = `https://mp.weixin.qq.com/cgi-bin/home?t=home/index&lang=zh_CN&token=${extractedToken}`
        const hbResp = await fetchWithRetry(heartbeatUrl, workingCookies)
        const hbSetCookies = extractSetCookiesFromHeaders(hbResp.headers)
        if (hbSetCookies.length > 0) {
          const parsedHb = parseSetCookieHeaders(hbSetCookies, "mp.weixin.qq.com")
          if (parsedHb.length > 0) {
            collectedSetCookies = [...collectedSetCookies, ...parsedHb]
            workingCookies = [...workingCookies, ...parsedHb]
          }
        }
      } catch {
        // 二次心跳失败不影响主保活结果
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger.warn(LOG_MODULE, "微信会话保活网络波动，保留当前会话等待下次重试", { userId, error: msg })
    return {
      ok: false,
      status: "network_error",
      renewedCookies: 0,
      message: "连接微信后台超时或网络波动，已保留现有会话",
      session: getWechatSessionStatus(userId),
    }
  }

  if (foundToken && !redirectedToLogin) {
    const updated = mergeRefreshedWechatCookies(userId, collectedSetCookies, {
      touchKeepAlive: true,
    })
    logger.info(LOG_MODULE, "微信会话保活续期成功", {
      userId,
      renewedCookies: collectedSetCookies.length,
      cookieCount: updated.cookieCount,
    })
    return {
      ok: true,
      status: "active",
      renewedCookies: collectedSetCookies.length,
      message:
        collectedSetCookies.length > 0
          ? `会话有效，已写回 ${collectedSetCookies.length} 项续期票据`
          : "会话有效，已完成心跳保活",
      session: updated,
    }
  }

  const expiredSession = markWechatSessionExpired(
    userId,
    "微信后台会话已过期（可能在其他设备重新登录），请重新扫码连接",
  )
  logger.warn(LOG_MODULE, "检测到微信托管会话已失效", { userId })
  return {
    ok: false,
    status: "expired",
    renewedCookies: 0,
    message: expiredSession.lastError || "微信后台会话已过期，请重新扫码连接",
    session: expiredSession,
  }
}

export async function runKeepAliveSweep(): Promise<void> {
  if (keepAliveSweepRunning) return
  keepAliveSweepRunning = true
  try {
    const dueUsers = listKeepAliveDueUserIds()
    for (const userId of dueUsers) {
      const eligibility = isUserEligibleForBackgroundTasks(userId)
      if (!eligibility.eligible) {
        logger.debug(LOG_MODULE, "跳过非活跃/已禁用用户的微信保活", { userId, reason: eligibility.reason })
        continue
      }
      // 模拟人工访问节律：每次保活前加入 3~45 秒随机延迟（测试环境跳过）
      if (process.env.NODE_ENV !== "test") {
        const staggerMs = 3_000 + Math.floor(Math.random() * 42_000)
        await new Promise(resolve => setTimeout(resolve, staggerMs))
      }
      await keepAliveWechatSession(userId)
    }
  } catch (error) {
    logger.warn(LOG_MODULE, "定时保活巡检异常", {
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    keepAliveSweepRunning = false
  }
}

export function startWechatSessionKeepAliveWorker(): void {
  if (keepAliveWorkerTimer) return
  if (process.env.WECHAT_KEEPALIVE_DISABLED === "1" || process.env.NODE_ENV === "test") return
  keepAliveWorkerTimer = setInterval(() => {
    void runKeepAliveSweep()
  }, KEEPALIVE_TICK_MS)
  keepAliveWorkerTimer.unref()
  logger.info(LOG_MODULE, "微信后台会话定时保活引擎已启动（默认 5 小时 + 随机波动）", {
    tickMinutes: KEEPALIVE_TICK_MS / 60_000,
  })
}
