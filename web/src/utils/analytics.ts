/**
 * 前端产品埋点与会话回放统一入口（PostHog + Microsoft Clarity）
 *
 * 隐私与安全边界：
 * 1. 所有凭据仅通过 Vite 环境变量（VITE_POSTHOG_KEY / VITE_POSTHOG_HOST）注入，未配置时静默关闭；
 * 2. 会话回放默认全局遮罩所有输入框与标记了 data-private / data-clarity-mask / ph-no-capture 的区域，
 *    避免泄露用户草稿、API Key、Cookie 或密码；
 * 3. 事件属性自动过滤密钥、正文、邮箱等敏感字段，只上报脱敏后的行为与聚合指标。
 */
import posthog from "posthog-js"

declare global {
  interface Window {
    clarity?: (...args: unknown[]) => void
  }
}

export type AnalyticsEventName =
  | "auth_login_succeeded"
  | "auth_register_succeeded"
  | "auth_logout"
  | "article_created"
  | "article_generate_started"
  | "article_generate_completed"
  | "article_generate_failed"
  | "article_candidate_applied"
  | "article_saved"
  | "article_published"
  | "radar_searched"
  | "radar_topic_adopted"
  | "ai_config_saved"
  | "client_error_captured"

export type AnalyticsPropValue = string | number | boolean | null | undefined
export type AnalyticsProps = Record<string, AnalyticsPropValue>

const SENSITIVE_PROP_KEY = /(?:key|token|secret|password|passwd|cookie|authorization|content|article|materials|draft|email|phone|mobile)/i
const MAX_STRING_PROP_LEN = 120

let posthogInitialized = false
let globalErrorHooked = false

function isLocalhostOrFile(): boolean {
  if (typeof window === "undefined") return true
  const { protocol, hostname } = window.location
  if (protocol === "file:") return true
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
}

export function normalizeAnalyticsPath(pathname: string): string {
  const clean = (pathname || "/").split("?")[0].split("#")[0] || "/"
  if (/^\/articles\/[^/]+/.test(clean)) return "/articles/:articleId"
  if (/^\/previews\/[^/]+/.test(clean)) return "/previews/:articleId"
  if (/^\/editor\/[^/]+/.test(clean)) return "/editor/:articleId"
  if (/^\/preview\/[^/]+/.test(clean)) return "/preview/:articleId"
  return clean
}

export function bucketCharLength(length: number): string {
  if (length <= 0) return "0"
  if (length < 500) return "1-499"
  if (length < 2000) return "500-1999"
  if (length < 8000) return "2000-7999"
  return "8000+"
}

export function classifyErrorCategory(message: string): string {
  const text = (message || "").toLowerCase()
  if (/安全检查|content_filter|内容审核/.test(text)) return "content_filter"
  if (/超时|timeout|aborted/.test(text)) return "timeout_or_abort"
  if (/429|频繁|限流|rate/.test(text)) return "rate_limit"
  if (/额度|quota|402/.test(text)) return "quota_exceeded"
  if (/401|403|未登录|鉴权/.test(text)) return "auth_error"
  if (/5\d\d|网络|network|fetch/.test(text)) return "network_or_upstream"
  return "other"
}

export function sanitizeAnalyticsProps(props?: AnalyticsProps): Record<string, string | number | boolean> {
  if (!props) return {}
  const cleaned: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (SENSITIVE_PROP_KEY.test(key)) continue
    if (typeof value === "string") {
      cleaned[key] = value.trim().slice(0, MAX_STRING_PROP_LEN)
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) cleaned[key] = value
    } else if (typeof value === "boolean") {
      cleaned[key] = value
    }
  }
  return cleaned
}

function callClarity(...args: unknown[]): void {
  if (typeof window === "undefined" || typeof window.clarity !== "function") return
  try {
    window.clarity(...args)
  } catch {
    // Clarity 未就绪或被拦截时静默忽略
  }
}

function attachGlobalErrorTracking(): void {
  if (globalErrorHooked || typeof window === "undefined") return
  globalErrorHooked = true
  window.addEventListener("error", (event) => {
    trackEvent("client_error_captured", {
      kind: "window_error",
      errorCategory: classifyErrorCategory(event.message || ""),
      route: normalizeAnalyticsPath(window.location.pathname),
    })
  })
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason || "")
    trackEvent("client_error_captured", {
      kind: "unhandled_rejection",
      errorCategory: classifyErrorCategory(reason),
      route: normalizeAnalyticsPath(window.location.pathname),
    })
  })
}

export function initAnalytics(): void {
  if (typeof window === "undefined") return
  const enableDev = import.meta.env.VITE_ANALYTICS_ENABLE_DEV === "true"
  if (isLocalhostOrFile() && !enableDev) return

  const posthogKey = (import.meta.env.VITE_POSTHOG_KEY || "").trim()
  const posthogHost = (import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com").trim()

  if (posthogKey && !posthogInitialized) {
    try {
      posthog.init(posthogKey, {
        api_host: posthogHost,
        person_profiles: "identified_only",
        capture_pageview: false,
        capture_pageleave: true,
        autocapture: true,
        disable_session_recording: import.meta.env.VITE_POSTHOG_REPLAY === "false",
        session_recording: {
          maskAllInputs: true,
          maskTextSelector: '[data-private], [data-clarity-mask="true"], .ph-no-capture',
          blockClass: "ph-no-capture",
        },
        persistence: "localStorage+cookie",
      })
      posthogInitialized = true
    } catch {
      posthogInitialized = false
    }
  }

  attachGlobalErrorTracking()
}

export function identifyAnalyticsUser(user: { id: string; role: "admin" | "user" }): void {
  if (!user.id) return
  if (posthogInitialized) {
    try {
      posthog.identify(user.id, { role: user.role })
    } catch {
      // ignore
    }
  }
  callClarity("identify", user.id)
  callClarity("set", "role", user.role)
}

export function resetAnalyticsUser(): void {
  if (posthogInitialized) {
    try {
      posthog.reset()
    } catch {
      // ignore
    }
  }
}

export function trackPageView(pathname: string): void {
  const normalizedPath = normalizeAnalyticsPath(pathname)
  if (posthogInitialized) {
    try {
      posthog.capture("$pageview", {
        $current_url: `${window.location.origin}${normalizedPath}`,
        route: normalizedPath,
      })
    } catch {
      // ignore
    }
  }
  callClarity("set", "route", normalizedPath)
}

export interface AnalyticsStatusSnapshot {
  posthogEnabled: boolean
  posthogHost: string
  posthogAppOrigin: string
  posthogProjectId: string
  posthogReplayEnabled: boolean
  clarityEnabled: boolean
  clarityProjectId: string
}

export function getAnalyticsStatus(): AnalyticsStatusSnapshot {
  const posthogHost = (import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com").trim().replace(/\/+$/, "")
  const posthogAppOrigin = posthogHost
    .replace("://us.i.posthog.com", "://us.posthog.com")
    .replace("://eu.i.posthog.com", "://eu.posthog.com")
  return {
    posthogEnabled: posthogInitialized || Boolean((import.meta.env.VITE_POSTHOG_KEY || "").trim()),
    posthogHost,
    posthogAppOrigin,
    posthogProjectId: (import.meta.env.VITE_POSTHOG_PROJECT_ID || "").trim(),
    posthogReplayEnabled: import.meta.env.VITE_POSTHOG_REPLAY !== "false",
    clarityEnabled: typeof window !== "undefined" && typeof window.clarity === "function",
    clarityProjectId: "ypre01mn0e",
  }
}

export function trackEvent(event: AnalyticsEventName, props?: AnalyticsProps): void {
  const safeProps = sanitizeAnalyticsProps(props)
  if (posthogInitialized) {
    try {
      posthog.capture(event, safeProps)
    } catch {
      // ignore
    }
  }
  callClarity("event", event)
}
