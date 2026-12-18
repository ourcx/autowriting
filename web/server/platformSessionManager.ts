import crypto from "crypto"
import { chromium, type Browser, type BrowserContext, type Page } from "playwright"
import { type BrowserSlotLease, acquireBrowserSlot, mergeBrowserArgs } from "./utils/browserQueue.ts"
import { logger } from "./logger.ts"
import {
  filterPlatformCookies,
  getPlatformSessionStatus,
  savePlatformSession,
} from "./platformSessionStore.ts"
import type {
  HostedPlatform,
  PlatformQrPhase,
  PlatformQrPollResponse,
  PlatformQrStartResponse,
  PlatformSessionPublicStatus,
  PlatformSmsSendResponse,
  PlatformSmsVerifyResponse,
} from "../shared/platformSession.ts"

const LOG_MODULE = "PLATFORM-SESSION"
const SESSION_TTL_MS = 180_000
const QR_POLL_MS = 1_500
const MAX_CONCURRENT = 4
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

interface PlatformSpec {
  label: string
  loginUrl: string
  cookieUrls: string[]
  isLoggedInUrl: (url: string) => boolean
  hasAuthCookie: (names: Set<string>) => boolean
  qrTabPatterns: RegExp[]
  smsTabPatterns: RegExp[]
  qrSelectors: string[]
  phoneSelectors: string[]
  sendCodePatterns: RegExp[]
  codeSelectors: string[]
  submitPatterns: RegExp[]
  nicknameSelectors: string[]
}

const PLATFORM_SPECS: Record<HostedPlatform, PlatformSpec> = {
  xiaohongshu: {
    label: "小红书",
    loginUrl: "https://creator.xiaohongshu.com/login",
    cookieUrls: ["https://creator.xiaohongshu.com", "https://www.xiaohongshu.com"],
    isLoggedInUrl: (url: string) => /creator\.xiaohongshu\.com/i.test(url) && !/\/login/i.test(url),
    hasAuthCookie: (names: Set<string>) =>
      names.has("web_session") || names.has("customer-sso-sid") || names.has("access-token-creator.xiaohongshu.com"),
    qrTabPatterns: [/扫码登录/, /APP扫码/i, /二维码/],
    smsTabPatterns: [/短信登录/, /手机号登录/, /验证码登录/],
    qrSelectors: [
      "img.qrcode-img",
      "img[src*='qrcode']",
      "img[src^='data:image']",
      "canvas",
    ],
    phoneSelectors: [
      "input[placeholder*='手机号']",
      "input[type='tel']",
      "input[name='phone']",
    ],
    sendCodePatterns: [/发送验证码/, /获取验证码/],
    codeSelectors: [
      "input[placeholder*='验证码']",
      "input[name='code']",
    ],
    submitPatterns: [/^登\s*录$/, /立即登录/, /登录\/注册/],
    nicknameSelectors: [".user-name", ".account-name", ".creator-name"],
  },
  toutiao: {
    label: "今日头条",
    loginUrl: "https://mp.toutiao.com/auth/page/login",
    cookieUrls: ["https://mp.toutiao.com", "https://www.toutiao.com"],
    isLoggedInUrl: (url: string) => /mp\.toutiao\.com\/profile/i.test(url),
    hasAuthCookie: (names: Set<string>) => names.has("sessionid") || names.has("sid_tt") || names.has("sso_uid_tt"),
    qrTabPatterns: [/扫码登录/, /头条扫码/, /APP扫码/i],
    smsTabPatterns: [/手机登录/, /验证码登录/, /短信登录/],
    qrSelectors: [
      "img.web-login-scan-code__content__qrcode-wrapper__qrcode",
      "img[class*='qrcode']",
      "img[src*='qrcode']",
      "img[src^='data:image']",
      "canvas",
    ],
    phoneSelectors: [
      "input[placeholder*='手机号']",
      "input[type='tel']",
      "input[name='mobile']",
    ],
    sendCodePatterns: [/获取验证码/, /发送验证码/],
    codeSelectors: [
      "input[placeholder*='验证码']",
      "input[name='code']",
    ],
    submitPatterns: [/^登\s*录$/, /登录\/注册/, /立即登录/],
    nicknameSelectors: [".auth-avator-name", ".user-name", ".header-user-name"],
  },
}

interface PendingLogin {
  loginId: string
  userId: string
  platform: HostedPlatform
  mode: "qr" | "sms"
  status: PlatformQrPhase
  qrDataUrl: string
  message: string
  expiresAt: number
  browser: Browser | null
  context: BrowserContext | null
  page: Page | null
  pollTimer: ReturnType<typeof setInterval> | null
  expireTimer: ReturnType<typeof setTimeout> | null
  closed: boolean
  finishing: boolean
  slotLease?: BrowserSlotLease
  sessionResult?: PlatformSessionPublicStatus
}

const pendingMap = new Map<string, PendingLogin>()

async function closePending(entry: PendingLogin): Promise<void> {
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
    const entry = pendingMap.get(loginId)
    if (entry && entry.closed) pendingMap.delete(loginId)
  }, delayMs)
  timer.unref()
}

async function clickFirstMatching(page: Page, patterns: RegExp[]): Promise<boolean> {
  for (const pattern of patterns) {
    const btn = page.locator("button, a, div, span").filter({ hasText: pattern }).first()
    if (await btn.isVisible().catch(() => false)) {
      await btn.click({ timeout: 2500 }).catch(() => {})
      return true
    }
  }
  return false
}

async function detectCaptchaChallenge(page: Page): Promise<boolean> {
  const selectors = [
    "iframe[src*='captcha']",
    ".captcha_verify_container",
    ".secsdk-captcha-wrapper",
    ".red-captcha",
    "[class*='captcha-modal']",
  ]
  for (const sel of selectors) {
    if (await page.locator(sel).first().isVisible().catch(() => false)) return true
  }
  const bodyText = await page.locator("body").innerText().catch(() => "")
  return /拖动滑块|完成拼图|安全验证|旋转图片|请按顺序点击/.test(bodyText)
}

async function captureQrDataUrl(page: Page, selectors: string[]): Promise<string> {
  for (const sel of selectors) {
    const loc = page.locator(sel).first()
    if (await loc.isVisible().catch(() => false)) {
      const box = await loc.boundingBox().catch(() => null)
      if (box && box.width >= 90 && box.height >= 90 && box.width <= 420) {
        const png = await loc.screenshot({ type: "png", timeout: 4000 }).catch(() => null)
        if (png && png.length > 500) {
          return `data:image/png;base64,${png.toString("base64")}`
        }
      }
    }
  }
  // 兜底截取登录卡片区域
  const shot = await page.screenshot({ type: "png", fullPage: false }).catch(() => null)
  if (!shot) throw new Error("未能捕获登录二维码，请稍后重试")
  return `data:image/png;base64,${shot.toString("base64")}`
}

async function extractAccountName(page: Page, selectors: string[]): Promise<string | null> {
  for (const sel of selectors) {
    const txt = await page.locator(sel).first().textContent({ timeout: 1500 }).catch(() => null)
    if (txt && txt.trim()) return txt.trim().slice(0, 60)
  }
  return null
}

async function finalizeConnected(entry: PendingLogin): Promise<PlatformSessionPublicStatus> {
  const spec = PLATFORM_SPECS[entry.platform]
  const page = entry.page
  const context = entry.context
  if (!page || !context) throw new Error("登录会话已关闭")
  await page.waitForTimeout(800)
  const rawCookies = await context.cookies(spec.cookieUrls)
  const filtered = filterPlatformCookies(entry.platform, rawCookies)
  if (filtered.length === 0) {
    throw new Error(`未获取到有效的${spec.label}登录 Cookie`)
  }
  const accountName = await extractAccountName(page, spec.nicknameSelectors)
  const saved = savePlatformSession(entry.userId, entry.platform, {
    cookies: filtered,
    source: entry.mode === "qr" ? "qr_scan" : "sms_code",
    accountName,
  })
  entry.status = "connected"
  entry.message = saved.accountName
    ? `已连接${spec.label}账号「${saved.accountName}」并启用服务端加密托管`
    : `已连接${spec.label}并启用服务端加密托管`
  entry.sessionResult = saved
  entry.closed = true
  logger.info(LOG_MODULE, `${spec.label}登录成功`, {
    userId: entry.userId,
    platform: entry.platform,
    mode: entry.mode,
    cookieCount: saved.cookieCount,
  })
  await closePending(entry)
  schedulePrune(entry.loginId)
  return saved
}

async function launchLoginPage(platform: HostedPlatform, userId: string) {
  const spec = PLATFORM_SPECS[platform]
  const slotLease = await acquireBrowserSlot({ label: `platform-login:${platform}`, accountKey: userId })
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
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      userAgent: USER_AGENT,
      locale: "zh-CN",
    })
    const page = await context.newPage()
    await page.goto(spec.loginUrl, { waitUntil: "domcontentloaded", timeout: 25_000 })
    await page.waitForTimeout(1_200)
    return { browser, context, page, slotLease }
  } catch (error) {
    await browser.close().catch(() => {})
    slotLease.release()
    throw error
  }
}

export async function startPlatformQrLogin(
  userId: string,
  platform: HostedPlatform,
): Promise<PlatformQrStartResponse> {
  const activeCount = Array.from(pendingMap.values()).filter(e => !e.closed).length
  if (activeCount >= MAX_CONCURRENT) {
    throw new Error("当前正在扫码/登录的人数较多，请稍候 10 秒重试")
  }
  const spec = PLATFORM_SPECS[platform]
  const { browser, context, page, slotLease } = await launchLoginPage(platform, userId)

  try {
    await clickFirstMatching(page, spec.qrTabPatterns)
    await page.waitForTimeout(800)
    const qrDataUrl = await captureQrDataUrl(page, spec.qrSelectors)
    const loginId = crypto.randomBytes(16).toString("hex")
    const expiresAt = Date.now() + SESSION_TTL_MS

    const entry: PendingLogin = {
      loginId,
      userId,
      platform,
      mode: "qr",
      status: "waiting_scan",
      qrDataUrl,
      message: `请使用${spec.label} App 扫描二维码确认登录`,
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
    pendingMap.set(loginId, entry)

    entry.pollTimer = setInterval(async () => {
      if (entry.closed || entry.finishing || !entry.page || !entry.context) return
      try {
        const url = entry.page.url()
        const cookies = await entry.context.cookies(spec.cookieUrls).catch(() => [])
        const names = new Set(cookies.map(c => c.name))
        if (spec.isLoggedInUrl(url) || spec.hasAuthCookie(names)) {
          entry.finishing = true
          await finalizeConnected(entry)
          return
        }
        const text = await entry.page.locator("body").innerText().catch(() => "")
        if (/扫描成功|请在手机上确认|已扫码/.test(text)) {
          entry.status = "scanned"
          entry.message = "已扫码，请在手机端确认登录"
        }
      } catch {
        // 忽略单次轮询异常
      }
    }, QR_POLL_MS)
    entry.pollTimer.unref()

    entry.expireTimer = setTimeout(() => {
      if (entry.closed) return
      entry.status = "expired"
      entry.message = "二维码已过期，请重新获取"
      entry.closed = true
      void closePending(entry)
      schedulePrune(loginId)
    }, SESSION_TTL_MS)
    entry.expireTimer.unref()

    return {
      loginId,
      platform,
      status: entry.status,
      qrDataUrl,
      expiresAt: new Date(expiresAt).toISOString(),
      message: entry.message,
    }
  } catch (error) {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
    throw error
  }
}

export function getPlatformQrLoginStatus(
  userId: string,
  platform: HostedPlatform,
  loginId: string,
): PlatformQrPollResponse {
  const entry = pendingMap.get(loginId)
  if (!entry || entry.userId !== userId || entry.platform !== platform) {
    return {
      loginId,
      platform,
      status: "expired",
      message: "扫码会话已失效，请重新获取二维码",
    }
  }
  return {
    loginId: entry.loginId,
    platform,
    status: entry.status,
    qrDataUrl: entry.status === "waiting_scan" ? entry.qrDataUrl : undefined,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    message: entry.message,
    session: entry.status === "connected" ? (entry.sessionResult ?? getPlatformSessionStatus(userId, platform)) : undefined,
  }
}

export async function cancelPlatformLogin(
  userId: string,
  platform: HostedPlatform,
  loginId?: string,
): Promise<void> {
  for (const entry of pendingMap.values()) {
    if (entry.userId !== userId || entry.platform !== platform) continue
    if (loginId && entry.loginId !== loginId) continue
    entry.status = "cancelled"
    entry.closed = true
    await closePending(entry)
    pendingMap.delete(entry.loginId)
  }
}

export async function startPlatformSmsLogin(
  userId: string,
  platform: HostedPlatform,
  phone: string,
): Promise<PlatformSmsSendResponse> {
  const activeCount = Array.from(pendingMap.values()).filter(e => !e.closed).length
  if (activeCount >= MAX_CONCURRENT) {
    return { platform, status: "error", message: "当前登录请求较多，请稍候 10 秒重试" }
  }
  const spec = PLATFORM_SPECS[platform]
  const { browser, context, page, slotLease } = await launchLoginPage(platform, userId)

  try {
    await clickFirstMatching(page, spec.smsTabPatterns)
    await page.waitForTimeout(600)

    let filledPhone = false
    for (const sel of spec.phoneSelectors) {
      const input = page.locator(sel).first()
      if (await input.isVisible().catch(() => false)) {
        await input.fill(phone)
        filledPhone = true
        break
      }
    }
    if (!filledPhone) {
      await context.close().catch(() => {})
      await browser.close().catch(() => {})
      return {
        platform,
        status: "error",
        message: `未在${spec.label}登录页找到手机号输入框，建议改用「扫码登录」`,
      }
    }

    // 勾选用户协议（如有未勾选复选框）
    const agreement = page.locator("input[type='checkbox']").first()
    if (await agreement.isVisible().catch(() => false)) {
      const checked = await agreement.isChecked().catch(() => true)
      if (!checked) await agreement.click().catch(() => {})
    }

    const clickedSend = await clickFirstMatching(page, spec.sendCodePatterns)
    if (!clickedSend) {
      await context.close().catch(() => {})
      await browser.close().catch(() => {})
      return {
        platform,
        status: "error",
        message: `未能触发${spec.label}短信发送按钮，建议改用「扫码登录」`,
      }
    }

    await page.waitForTimeout(1_800)
    // 安全合规：检测到滑块/图形验证码时立即中止并提示切换扫码，绝不绕过验证码
    if (await detectCaptchaChallenge(page)) {
      await context.close().catch(() => {})
      await browser.close().catch(() => {})
      return {
        platform,
        status: "captcha_required",
        message: `${spec.label}风控触发了图形/滑块安全验证，请直接切换「扫码登录」完成连接`,
      }
    }

    const loginId = crypto.randomBytes(16).toString("hex")
    const expiresAt = Date.now() + SESSION_TTL_MS
    const entry: PendingLogin = {
      loginId,
      userId,
      platform,
      mode: "sms",
      status: "waiting_scan",
      qrDataUrl: "",
      message: "验证码已发送，请在 3 分钟内输入短信验证码",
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
    pendingMap.set(loginId, entry)

    entry.expireTimer = setTimeout(() => {
      if (entry.closed) return
      entry.status = "expired"
      entry.closed = true
      void closePending(entry)
      schedulePrune(loginId)
    }, SESSION_TTL_MS)
    entry.expireTimer.unref()

    return {
      loginId,
      platform,
      status: "code_sent",
      expiresAt: new Date(expiresAt).toISOString(),
      message: entry.message,
    }
  } catch (error) {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
    return {
      platform,
      status: "error",
      message: error instanceof Error ? error.message : "发送验证码失败，请改用扫码登录",
    }
  }
}

export async function verifyPlatformSmsCode(
  userId: string,
  platform: HostedPlatform,
  loginId: string,
  code: string,
): Promise<PlatformSmsVerifyResponse> {
  const entry = pendingMap.get(loginId)
  const spec = PLATFORM_SPECS[platform]
  if (!entry || entry.closed || entry.userId !== userId || entry.platform !== platform || !entry.page || !entry.context) {
    return { platform, status: "error", message: "验证码会话已过期，请重新发送验证码" }
  }

  try {
    let filledCode = false
    for (const sel of spec.codeSelectors) {
      const input = entry.page.locator(sel).first()
      if (await input.isVisible().catch(() => false)) {
        await input.fill(code)
        filledCode = true
        break
      }
    }
    if (!filledCode) {
      return { platform, status: "error", message: "未找到验证码输入框，请重新发送验证码" }
    }

    await clickFirstMatching(entry.page, spec.submitPatterns)

    // 最多等待 10 秒检查登录完成
    for (let i = 0; i < 10; i++) {
      await entry.page.waitForTimeout(1_000)
      if (await detectCaptchaChallenge(entry.page)) {
        await cancelPlatformLogin(userId, platform, loginId)
        return {
          platform,
          status: "error",
          message: `${spec.label}要求额外图形验证，请切换「扫码登录」完成连接`,
        }
      }
      const cookies = await entry.context.cookies(spec.cookieUrls).catch(() => [])
      const names = new Set(cookies.map(c => c.name))
      if (spec.isLoggedInUrl(entry.page.url()) || spec.hasAuthCookie(names)) {
        const session = await finalizeConnected(entry)
        return {
          platform,
          status: "connected",
          message: entry.message,
          session,
        }
      }
    }

    return {
      platform,
      status: "error",
      message: "验证码可能不正确或登录未通过，请重试或改用扫码登录",
    }
  } catch (error) {
    return {
      platform,
      status: "error",
      message: error instanceof Error ? error.message : "验证码登录失败",
    }
  }
}
