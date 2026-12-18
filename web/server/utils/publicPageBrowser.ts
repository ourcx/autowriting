import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright"
import { BrowserQueueError, type BrowserSlotLease, acquireBrowserSlot, mergeBrowserArgs } from "./browserQueue.ts"
import { assertPublicHttpUrl } from "./networkPolicy.ts"
import { preparePublicBrowserContext, publicBrowserContextOptions, PUBLIC_BROWSER_ARGS } from "./publicBrowser.ts"

const VERIFICATION_HOST = /(?:^|\.)(?:recaptcha\.net|google\.com|gstatic\.com|hcaptcha\.com|hcaptcha\.net|geetest\.com|geetest\.net|geevisit\.com|arkoselabs\.com|funcaptcha\.com|gtimg\.com|tencentcloudapi\.com|qcloud\.com|captcha\.qq\.com|challenges\.cloudflare\.com|alicdn\.com)$/
const OPAQUE_VERIFICATION_POST_HOST = /(?:^|\.)(?:hcaptcha\.com|hcaptcha\.net|arkoselabs\.com|funcaptcha\.com|challenges\.cloudflare\.com)$/
const VERIFICATION_PATH = /captcha|recaptcha|hcaptcha|turnstile|challenge-platform|challenge|turing|verify|verification|check|validate|security|arkose|funcaptcha|geetest|sec(?:_|\/)|fc\/|gettype|ajax\.php/i
const MAX_SESSION_DURATION_MS = 3 * 60_000

export type PublicPageBrowserErrorCode = "busy" | "launch" | "navigation"

export class PublicPageBrowserError extends Error {
  constructor(readonly code: PublicPageBrowserErrorCode) {
    super(code)
  }
}

interface PublicPageBrowserOptions {
  verificationActive?: () => boolean
  accountKey?: string
}

export function isPublicBrowserVerificationRequest(requestUrl: URL, sourceUrl: URL, method: string,
  verificationActive: boolean): boolean {
  const sameSite = requestUrl.hostname === sourceUrl.hostname
  const verificationHost = VERIFICATION_HOST.test(requestUrl.hostname)
  if (!sameSite && !verificationHost) return false
  // 少数专用验证码服务的校验路径不带 captcha 等可识别单词；只对专用域名放行。
  if (method === "POST" && verificationActive && OPAQUE_VERIFICATION_POST_HOST.test(requestUrl.hostname)) return true
  return VERIFICATION_PATH.test(requestUrl.href)
}

/**
 * 公开页面统一使用这一个匿名 Chromium 会话实现。
 * 调用方只负责解析页面内容，不再分别维护浏览器指纹、网络边界和会话生命周期。
 */
export class PublicPageBrowserSession {
  private browser?: Browser
  private context?: BrowserContext
  private currentPage?: Page
  private currentUrl = ""
  private readonly validatedOrigins = new Map<string, Promise<void>>()
  private verificationTrafficUntil = 0
  private slotLease?: BrowserSlotLease
  private disposed = false
  private disposing?: Promise<void>
  private lifetime?: ReturnType<typeof setTimeout>
  private readonly options: PublicPageBrowserOptions
  private readonly abort = () => { void this.dispose() }

  constructor(private readonly signal: AbortSignal, options?: PublicPageBrowserOptions) {
    this.options = options || {}
    signal.addEventListener("abort", this.abort, { once: true })
  }

  get page(): Page | undefined { return this.currentPage }
  get sourceUrl(): string { return this.currentUrl }

  private async launchBrowser(): Promise<Browser> {
    const headless = process.env.PUBLIC_BROWSER_HEADED !== "true"
    const launchOptions = {
      headless,
      chromiumSandbox: true,
      timeout: 15_000,
      args: mergeBrowserArgs(PUBLIC_BROWSER_ARGS),
      ignoreDefaultArgs: ["--disable-popup-blocking", "--disable-ipc-flooding-protection", "--enable-automation"],
    } as const
    try {
      // 官方 Chrome 有完整品牌、插件和媒体能力；生产机未安装时退回 Playwright 自带 Chromium。
      return await chromium.launch({ ...launchOptions, channel: "chrome" })
    } catch {
      return chromium.launch({ ...launchOptions, channel: "chromium" })
    }
  }

  private async start(): Promise<void> {
    this.signal.throwIfAborted()
    if (this.disposed) throw new PublicPageBrowserError("navigation")
    if (this.browser) return
    try {
      this.slotLease = await acquireBrowserSlot({
        label: "public-page",
        accountKey: this.options.accountKey,
        signal: this.signal,
      })
    } catch (error) {
      if (this.signal.aborted) this.signal.throwIfAborted()
      if (error instanceof BrowserQueueError && (error.code === "timeout" || error.code === "low_memory")) {
        throw new PublicPageBrowserError("busy")
      }
      throw new PublicPageBrowserError("busy")
    }
    try {
      this.browser = await this.launchBrowser()
      this.lifetime = setTimeout(() => { void this.dispose() }, MAX_SESSION_DURATION_MS)
      this.lifetime.unref()
      if (this.disposed || this.signal.aborted) {
        await this.dispose()
        this.signal.throwIfAborted()
        throw new PublicPageBrowserError("navigation")
      }
      const browser = this.browser
      this.context = await browser.newContext(publicBrowserContextOptions(browser, {
        serviceWorkers: "block", acceptDownloads: false, viewport: { width: 1280, height: 900 },
      }))
      await preparePublicBrowserContext(this.context)
      await this.context.routeWebSocket("**/*", socket => socket.close())
      await this.context.route("**/*", route => this.routeRequest(route))
      this.currentPage = await this.context.newPage()
      this.currentPage.setDefaultTimeout(8000)
      this.currentPage.on("framenavigated", frame => {
        if (frame === this.currentPage?.mainFrame() && frame.url()) this.currentUrl = frame.url()
      })
      this.context.on("page", page => { if (page !== this.currentPage) void page.close().catch(() => {}) })
    } catch (error) {
      await this.dispose()
      if (error instanceof PublicPageBrowserError || this.signal.aborted) throw error
      throw new PublicPageBrowserError("launch")
    }
  }

  private async routeRequest(route: Route) {
    const request = route.request()
    try {
      const requestUrl = new URL(request.url())
      const source = new URL(this.currentUrl)
      const verificationHost = VERIFICATION_HOST.test(requestUrl.hostname)
      // 验证组件会在正文完成识别前先发起请求；看到专用服务或明确验证路径后，短暂开放其校验流量。
      if ((verificationHost && OPAQUE_VERIFICATION_POST_HOST.test(requestUrl.hostname)) || VERIFICATION_PATH.test(requestUrl.href)) {
        this.verificationTrafficUntil = Date.now() + 60_000
      }
      const verificationActive = this.options.verificationActive?.() === true || Date.now() < this.verificationTrafficUntil
      const verificationRequest = isPublicBrowserVerificationRequest(requestUrl, source, request.method(), verificationActive)
      if ((!["GET", "HEAD"].includes(request.method()) && request.method() !== "POST")
        || (request.method() === "POST" && !verificationRequest)
        || ["media", "font"].includes(request.resourceType())) {
        await route.abort().catch(() => {})
        return
      }
      // 每次跳转和子资源都先做公网地址校验，再由 Chromium 原生发请求。
      // 这样 Cookie、压缩、TLS/HTTP2、UA-CH 与页面 JS 看到的是同一浏览器会话。
      const origin = requestUrl.origin
      let validation = this.validatedOrigins.get(origin)
      if (!validation) {
        validation = assertPublicHttpUrl(request.url()).then(() => undefined)
        this.validatedOrigins.set(origin, validation)
      }
      await validation
      await route.continue()
    } catch {
      await route.abort().catch(() => {})
    }
  }

  async open(rawUrl: string, timeout = 20_000): Promise<Page> {
    const target = (await assertPublicHttpUrl(rawUrl)).href
    this.currentUrl = target
    await this.start()
    const page = this.currentPage
    if (!page) throw new PublicPageBrowserError("launch")
    try {
      await page.goto(target, { waitUntil: "domcontentloaded", timeout })
      this.currentUrl = page.url()
      return page
    } catch {
      this.signal.throwIfAborted()
      throw new PublicPageBrowserError("navigation")
    }
  }

  dispose(): Promise<void> {
    if (this.disposing) return this.disposing
    this.disposed = true
    this.signal.removeEventListener("abort", this.abort)
    if (this.lifetime) clearTimeout(this.lifetime)
    this.lifetime = undefined
    const browser = this.browser
    const slotLease = this.slotLease
    this.browser = undefined
    this.slotLease = undefined
    this.context = undefined
    this.currentPage = undefined
    this.disposing = (async () => {
      try {
        await browser?.close().catch(() => {})
      } finally {
        slotLease?.release()
      }
    })()
    return this.disposing
  }
}
