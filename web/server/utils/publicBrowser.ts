import type { Browser, BrowserContext, BrowserContextOptions } from "playwright"

export const PUBLIC_BROWSER_ARGS = [
  "--disable-blink-features=AutomationControlled",
  // 禁止 WebRTC 绕过主网络出口直连 UDP，避免页面看到与 HTTP 请求不同的地址。
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--enforce-webrtc-ip-permission-check",
]

function chromeVersion(browser: Browser): string {
  return browser.version().match(/\d+(?:\.\d+){1,3}/)?.[0] || "141.0.0.0"
}

function platformUserAgent(): string {
  if (process.platform === "darwin") return "Macintosh; Intel Mac OS X 10_15_7"
  if (process.platform === "win32") return "Windows NT 10.0; Win64; x64"
  return "X11; Linux x86_64"
}

/**
 * 公开网页只需要接近普通桌面浏览器的匿名环境；不注入登录态，也不持久化 Cookie。
 * 避免使用 Playwright 默认的 HeadlessChrome 标识触发站点的误拦截。
 */
export function publicBrowserContextOptions(
  browser: Browser,
  options: BrowserContextOptions = {},
): BrowserContextOptions {
  return {
    // UA 的系统平台必须和 Chromium 所在主机一致，否则 UA-CH / navigator.platform 会互相矛盾。
    userAgent: `Mozilla/5.0 (${platformUserAgent()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion(browser)} Safari/537.36`,
    ...options,
  }
}

export async function preparePublicBrowserContext(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { configurable: true, get: () => undefined })
  })
}
