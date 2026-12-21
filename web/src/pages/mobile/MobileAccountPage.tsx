import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Coins,
  Cpu,
  FileText,
  Image,
  KeyRound,
  Link2Off,
  LogOut,
  Monitor,
  Palette,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  type LucideIcon,
} from "lucide-react"
import MobileShell from "./MobileShell"
import Button from "../../components/Button/Button"
import { Input, Textarea } from "../../components/FormControls/FormControls"
import { showConfirm, toast } from "../../components/Toast/Toast"
import { logout, useAuth } from "../../store/useAuth"
import {
  cancelPlatformQrLogin,
  cancelWechatQrLogin,
  deletePlatformSession,
  deleteWechatSession,
  extractErrorMessage,
  fetchPlatformSessionStatus,
  fetchWechatSessionStatus,
  importWechatSessionCookies,
  pollPlatformQrLogin,
  pollWechatQrLogin,
  startPlatformQrLogin,
  startWechatQrLogin,
} from "../../utils/apiHelpers"
import {
  clearToutiaoCookies,
  clearWechatAnalyticsCookies,
  clearWechatCredentials,
  clearXiaohongshuCookies,
  hasToutiaoCookies,
  hasWechatAnalyticsCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
  saveToutiaoCookies,
  saveWechatCredentials,
  saveXiaohongshuCookies,
} from "../../utils/accountBindings"
import {
  cookieInputSourceLabel,
  normalizePlatformCookieInput,
} from "../../utils/platformCookieInput"
import { setViewportPreference } from "../../utils/viewport"
import {
  EMPTY_WECHAT_SESSION_STATUS,
  type WechatQrLoginPhase,
  type WechatSessionPublicStatus,
} from "../../../shared/wechatSession"
import {
  emptyPlatformSessionStatus,
  type HostedPlatform,
  type PlatformQrPhase,
  type PlatformSessionPublicStatus,
} from "../../../shared/platformSession"
import "./MobileAccountPage.css"

type PlatformId = "wechat" | "toutiao" | "xiaohongshu"
type WechatBindMode = "qr" | "cookie" | "credentials"
type HostedBindMode = "cookie" | "qr"

interface QuickNavItem {
  label: string
  description: string
  path: string
  icon: LucideIcon
  tone: "emerald" | "amber" | "indigo" | "stone"
}

interface QrLoginState {
  platform: PlatformId
  loginId: string | null
  qrDataUrl: string | null
  phase: WechatQrLoginPhase | PlatformQrPhase | "loading"
  message: string
}

const QR_POLL_INTERVAL_MS = 2500

const CREATOR_NAV_ITEMS: readonly QuickNavItem[] = [
  { label: "微信草稿箱", description: "查看与同步草稿", path: "/drafts", icon: FileText, tone: "emerald" },
  { label: "公众号素材", description: "图片与封面管理", path: "/wechat/materials", icon: Image, tone: "stone" },
  { label: "样式库", description: "排版主题与卡片", path: "/styles", icon: Palette, tone: "amber" },
  { label: "知识库", description: "检索与素材沉淀", path: "/rag", icon: BookOpen, tone: "indigo" },
  { label: "提示词", description: "写作指令模板", path: "/prompts", icon: Sparkles, tone: "emerald" },
  { label: "数据看板", description: "选题与阅读洞察", path: "/insights", icon: BarChart3, tone: "indigo" },
  { label: "编辑部日历", description: "排期与发布计划", path: "/calendar", icon: CalendarDays, tone: "amber" },
  { label: "Token 用量", description: "模型消耗明细", path: "/token-usage", icon: Coins, tone: "stone" },
]

const ADMIN_NAV_ITEMS: readonly QuickNavItem[] = [
  { label: "AI 平台配置", description: "模型与密钥管理", path: "/admin?tab=ai", icon: Cpu, tone: "emerald" },
  { label: "用户与权限", description: "账号与额度管理", path: "/admin", icon: ShieldCheck, tone: "indigo" },
  { label: "系统监控与会话回放", description: "运行状态与追踪", path: "/monitoring", icon: Activity, tone: "amber" },
]

const PLATFORM_LABELS: Record<PlatformId, string> = {
  wechat: "微信公众号",
  toutiao: "今日头条",
  xiaohongshu: "小红书",
}

function parseBindQuery(raw: string | null): PlatformId | null {
  if (raw === "wechat" || raw === "toutiao" || raw === "xiaohongshu") {
    return raw
  }
  return null
}

function qrPhaseLabel(phase: QrLoginState["phase"]): string {
  switch (phase) {
    case "loading":
      return "正在获取二维码…"
    case "waiting_scan":
      return "等待扫码"
    case "scanned":
      return "已扫码，待确认"
    case "connected":
      return "连接成功"
    case "expired":
      return "二维码已过期"
    case "cancelled":
      return "已取消"
    case "error":
      return "扫码失败"
  }
}

export default function MobileAccountPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user, isAdmin } = useAuth()

  const [wechatSession, setWechatSession] = useState<WechatSessionPublicStatus>(
    EMPTY_WECHAT_SESSION_STATUS,
  )
  const [toutiaoSession, setToutiaoSession] = useState<PlatformSessionPublicStatus>(
    () => emptyPlatformSessionStatus("toutiao"),
  )
  const [xhsSession, setXhsSession] = useState<PlatformSessionPublicStatus>(
    () => emptyPlatformSessionStatus("xiaohongshu"),
  )
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [bindingVersion, setBindingVersion] = useState(0)

  const bindParam = searchParams.get("bind")
  const [expandedPlatform, setExpandedPlatform] = useState<PlatformId | null>(() =>
    parseBindQuery(bindParam),
  )

  // ── 微信绑定面板状态 ──
  const [wechatMode, setWechatMode] = useState<WechatBindMode>("qr")
  const [wechatCookieInput, setWechatCookieInput] = useState("")
  const [wechatCookieSubmitting, setWechatCookieSubmitting] = useState(false)
  const [wechatCookieError, setWechatCookieError] = useState("")
  const [wechatAppId, setWechatAppId] = useState(() => loadWechatCredentials()?.appId ?? "")
  const [wechatAppSecret, setWechatAppSecret] = useState(() => loadWechatCredentials()?.appSecret ?? "")
  const [wechatCredError, setWechatCredError] = useState("")

  // ── 头条 / 小红书绑定面板状态 ──
  const [hostedModes, setHostedModes] = useState<Record<HostedPlatform, HostedBindMode>>({
    toutiao: "cookie",
    xiaohongshu: "cookie",
  })
  const [hostedCookieInputs, setHostedCookieInputs] = useState<Record<HostedPlatform, string>>({
    toutiao: "",
    xiaohongshu: "",
  })
  const [hostedCookieErrors, setHostedCookieErrors] = useState<Record<HostedPlatform, string>>({
    toutiao: "",
    xiaohongshu: "",
  })

  // ── 扫码托管状态与轮询引用 ──
  const [qrState, setQrState] = useState<QrLoginState | null>(null)
  const [disconnectingPlatform, setDisconnectingPlatform] = useState<PlatformId | null>(null)

  const mountedRef = useRef(true)
  const pollTimerRef = useRef<number | null>(null)
  const activeQrRef = useRef<{ platform: PlatformId; loginId: string } | null>(null)
  const platformRowRefs = useRef<Record<PlatformId, HTMLLIElement | null>>({
    wechat: null,
    toutiao: null,
    xiaohongshu: null,
  })

  const stopQrLogin = useCallback((cancelRemote: boolean) => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    const active = activeQrRef.current
    activeQrRef.current = null
    if (cancelRemote && active) {
      if (active.platform === "wechat") {
        void cancelWechatQrLogin(active.loginId).catch(() => {})
      } else {
        void cancelPlatformQrLogin(active.platform, active.loginId).catch(() => {})
      }
    }
  }, [])

  // 挂载时并发拉取三大平台服务端会话状态；卸载时清理扫码轮询
  useEffect(() => {
    mountedRef.current = true
    let cancelled = false

    void Promise.allSettled([
      fetchWechatSessionStatus(),
      fetchPlatformSessionStatus("toutiao"),
      fetchPlatformSessionStatus("xiaohongshu"),
    ]).then(([wechatRes, toutiaoRes, xhsRes]) => {
      if (cancelled) return
      if (wechatRes.status === "fulfilled") {
        setWechatSession(wechatRes.value)
        setAvatarFailed(false)
      }
      if (toutiaoRes.status === "fulfilled") {
        setToutiaoSession(toutiaoRes.value)
      }
      if (xhsRes.status === "fulfilled") {
        setXhsSession(xhsRes.value)
      }
    })

    return () => {
      cancelled = true
      mountedRef.current = false
      stopQrLogin(true)
    }
  }, [stopQrLogin])

  // 支持 URL query `?bind=wechat|toutiao|xiaohongshu` 自动展开并滚动定位
  useEffect(() => {
    const target = parseBindQuery(bindParam)
    if (!target) return
    setExpandedPlatform(target)
    const rafId = window.requestAnimationFrame(() => {
      platformRowRefs.current[target]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [bindParam])

  const bindings = useMemo(() => {
    void bindingVersion
    const wechatCreds = loadWechatCredentials()
    const wechatAnalytics = user ? hasWechatAnalyticsCookies(user.id) : false
    const wechatConnected = wechatSession.connected || Boolean(wechatCreds) || wechatAnalytics

    let wechatDetail = "点击展开绑定公众号"
    if (wechatSession.connected) {
      wechatDetail = wechatSession.accountName
        ? `已连接 · ${wechatSession.accountName}`
        : "公众号会话已连接"
    } else if (wechatCreds) {
      wechatDetail = "已配置 API 凭证"
    } else if (wechatAnalytics) {
      wechatDetail = "已导入数据 Cookie"
    }

    const toutiaoLocal = hasToutiaoCookies()
    const toutiaoConnected = toutiaoSession.connected || toutiaoLocal
    let toutiaoDetail = "点击展开绑定创作者账号"
    if (toutiaoSession.connected) {
      toutiaoDetail = toutiaoSession.accountName
        ? `已托管 · ${toutiaoSession.accountName}`
        : "服务端会话已连接"
    } else if (toutiaoLocal) {
      toutiaoDetail = "已保存创作者 Cookie"
    }

    const xhsLocal = hasXiaohongshuCookies()
    const xhsConnected = xhsSession.connected || xhsLocal
    let xhsDetail = "点击展开绑定创作者账号"
    if (xhsSession.connected) {
      xhsDetail = xhsSession.accountName
        ? `已托管 · ${xhsSession.accountName}`
        : "服务端会话已连接"
    } else if (xhsLocal) {
      xhsDetail = "已保存创作者 Cookie"
    }

    return [
      {
        id: "wechat" as const,
        name: "微信公众号",
        connected: wechatConnected,
        detail: wechatDetail,
        statusLabel: wechatConnected ? "已连接" : "未连接",
      },
      {
        id: "toutiao" as const,
        name: "今日头条",
        connected: toutiaoConnected,
        detail: toutiaoDetail,
        statusLabel: toutiaoConnected ? "已绑定" : "未绑定",
      },
      {
        id: "xiaohongshu" as const,
        name: "小红书",
        connected: xhsConnected,
        detail: xhsDetail,
        statusLabel: xhsConnected ? "已绑定" : "未绑定",
      },
    ]
  }, [
    bindingVersion,
    toutiaoSession.accountName,
    toutiaoSession.connected,
    user,
    wechatSession.accountName,
    wechatSession.connected,
    xhsSession.accountName,
    xhsSession.connected,
  ])

  const connectedCount = bindings.filter((item) => item.connected).length
  const displayName = user?.username ?? "创作者"
  const avatarInitial = (wechatSession.accountName || displayName).trim().charAt(0).toUpperCase() || "D"
  const avatarUrl = wechatSession.accountAvatar ?? null
  const showAvatarImg = Boolean(avatarUrl) && !avatarFailed

  const quota = user?.quota
  const quotaRemaining = quota
    ? (quota.remaining ?? Math.max(0, quota.total - quota.used))
    : null
  const quotaPercent = quota && !quota.unlimited && quota.total > 0
    ? Math.min(100, Math.round((quota.used / quota.total) * 100))
    : 0

  function handleTogglePlatform(platform: PlatformId) {
    if (activeQrRef.current && activeQrRef.current.platform !== platform) {
      stopQrLogin(true)
      setQrState(null)
    }
    setExpandedPlatform((prev) => {
      if (prev === platform) {
        if (activeQrRef.current?.platform === platform) {
          stopQrLogin(true)
          setQrState(null)
        }
        return null
      }
      return platform
    })
  }

  async function handleStartQrLogin(platform: PlatformId) {
    stopQrLogin(true)
    setQrState({
      platform,
      loginId: null,
      qrDataUrl: null,
      phase: "loading",
      message: "正在向服务端申请登录二维码…",
    })

    try {
      const startRes = platform === "wechat"
        ? await startWechatQrLogin()
        : await startPlatformQrLogin(platform)

      if (!mountedRef.current) {
        if (platform === "wechat") {
          void cancelWechatQrLogin(startRes.loginId).catch(() => {})
        } else {
          void cancelPlatformQrLogin(platform, startRes.loginId).catch(() => {})
        }
        return
      }

      const loginId = startRes.loginId
      activeQrRef.current = { platform, loginId }
      setQrState({
        platform,
        loginId,
        qrDataUrl: startRes.qrDataUrl,
        phase: startRes.status,
        message: startRes.message || `请使用${PLATFORM_LABELS[platform]}扫一扫登录`,
      })

      const scheduleNextPoll = () => {
        if (pollTimerRef.current !== null) {
          window.clearTimeout(pollTimerRef.current)
        }
        pollTimerRef.current = window.setTimeout(() => {
          void runPoll()
        }, QR_POLL_INTERVAL_MS)
      }

      const runPoll = async () => {
        if (!mountedRef.current) return
        const current = activeQrRef.current
        if (!current || current.loginId !== loginId || current.platform !== platform) return

        try {
          if (platform === "wechat") {
            const res = await pollWechatQrLogin(loginId)
            if (!mountedRef.current || activeQrRef.current?.loginId !== loginId) return

            if (res.status === "connected") {
              stopQrLogin(false)
              let freshSession: WechatSessionPublicStatus | null = res.session ?? null
              try {
                freshSession = await fetchWechatSessionStatus()
              } catch {
                // Keep res.session when extra refresh fails
              }
              if (!mountedRef.current) return
              if (freshSession) {
                setWechatSession(freshSession)
                setAvatarFailed(false)
              }
              setQrState(null)
              setBindingVersion((v) => v + 1)
              toast.success(
                freshSession?.accountName
                  ? `已连接微信公众号：${freshSession.accountName}`
                  : "微信公众号已连接",
              )
              return
            }

            if (res.status === "expired" || res.status === "cancelled" || res.status === "error") {
              stopQrLogin(false)
              setQrState((prev) => ({
                platform,
                loginId: null,
                qrDataUrl: prev?.platform === platform ? prev.qrDataUrl : null,
                phase: res.status,
                message: res.message || "二维码已失效，请重新获取",
              }))
              return
            }

            setQrState((prev) => ({
              platform,
              loginId,
              qrDataUrl: res.qrDataUrl ?? (prev?.platform === platform ? prev.qrDataUrl : null),
              phase: res.status,
              message:
                res.message
                || (res.status === "scanned" ? "已扫码，请在微信客户端点击确认登录" : "请使用微信扫一扫登录"),
            }))
            scheduleNextPoll()
            return
          }

          const res = await pollPlatformQrLogin(platform, loginId)
          if (!mountedRef.current || activeQrRef.current?.loginId !== loginId) return

          if (res.status === "connected") {
            stopQrLogin(false)
            let freshSession: PlatformSessionPublicStatus | null = res.session ?? null
            try {
              freshSession = await fetchPlatformSessionStatus(platform)
            } catch {
              // Keep res.session when extra refresh fails
            }
            if (!mountedRef.current) return
            if (freshSession) {
              if (platform === "toutiao") {
                setToutiaoSession(freshSession)
              } else {
                setXhsSession(freshSession)
              }
            }
            setQrState(null)
            setBindingVersion((v) => v + 1)
            toast.success(
              freshSession?.accountName
                ? `已连接${PLATFORM_LABELS[platform]}：${freshSession.accountName}`
                : `${PLATFORM_LABELS[platform]}已连接`,
            )
            return
          }

          if (res.status === "expired" || res.status === "cancelled" || res.status === "error") {
            stopQrLogin(false)
            setQrState((prev) => ({
              platform,
              loginId: null,
              qrDataUrl: prev?.platform === platform ? prev.qrDataUrl : null,
              phase: res.status,
              message: res.message || "二维码已失效，请重新获取",
            }))
            return
          }

          setQrState((prev) => ({
            platform,
            loginId,
            qrDataUrl: res.qrDataUrl ?? (prev?.platform === platform ? prev.qrDataUrl : null),
            phase: res.status,
            message:
              res.message
              || (res.status === "scanned" ? "已扫码，请在手机上确认登录" : `请扫码登录${PLATFORM_LABELS[platform]}`),
          }))
          scheduleNextPoll()
        } catch (err) {
          if (!mountedRef.current || activeQrRef.current?.loginId !== loginId) return
          stopQrLogin(false)
          setQrState((prev) => ({
            platform,
            loginId: null,
            qrDataUrl: prev?.platform === platform ? prev.qrDataUrl : null,
            phase: "error",
            message: extractErrorMessage(err, "查询扫码状态失败，请重新获取二维码"),
          }))
        }
      }

      scheduleNextPoll()
    } catch (err) {
      if (!mountedRef.current) return
      stopQrLogin(false)
      setQrState({
        platform,
        loginId: null,
        qrDataUrl: null,
        phase: "error",
        message: extractErrorMessage(err, "获取登录二维码失败，请稍后重试"),
      })
    }
  }

  function handleCancelQr() {
    stopQrLogin(true)
    setQrState(null)
  }

  async function handleWechatCookieSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWechatCookieError("")
    let normalizedJson: string
    try {
      normalizedJson = normalizePlatformCookieInput(wechatCookieInput, "wechat").cookiesJson
    } catch (err) {
      setWechatCookieError(err instanceof Error ? err.message : "Cookie 格式不正确")
      return
    }

    setWechatCookieSubmitting(true)
    try {
      const session = await importWechatSessionCookies(normalizedJson, { verify: true })
      if (!mountedRef.current) return
      setWechatSession(session)
      setAvatarFailed(false)
      if (user) {
        clearWechatAnalyticsCookies(user.id)
      }
      setWechatCookieInput("")
      setBindingVersion((v) => v + 1)
      toast.success(
        session.accountName
          ? `已托管公众号会话：${session.accountName}`
          : "已导入公众号 Cookie 并加密托管",
      )
    } catch (err) {
      if (!mountedRef.current) return
      setWechatCookieError(extractErrorMessage(err, "导入 Cookie 失败，请确认登录态未过期"))
    } finally {
      if (mountedRef.current) {
        setWechatCookieSubmitting(false)
      }
    }
  }

  function handleWechatCredentialsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const appId = wechatAppId.trim()
    const appSecret = wechatAppSecret.trim()
    if (!appId || !appSecret) {
      setWechatCredError("请完整填写 AppID 和 AppSecret")
      return
    }
    setWechatCredError("")
    saveWechatCredentials({ appId, appSecret })
    setBindingVersion((v) => v + 1)
    toast.success("已保存微信公众号 AppID 凭证")
  }

  function handleHostedCookieSubmit(platform: HostedPlatform, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const raw = hostedCookieInputs[platform]
    try {
      const normalized = normalizePlatformCookieInput(raw, platform)
      if (platform === "toutiao") {
        saveToutiaoCookies(normalized.cookiesJson)
      } else {
        saveXiaohongshuCookies(normalized.cookiesJson)
      }
      setHostedCookieErrors((prev) => ({ ...prev, [platform]: "" }))
      setHostedCookieInputs((prev) => ({ ...prev, [platform]: "" }))
      setBindingVersion((v) => v + 1)
      toast.success(
        `已保存 ${normalized.count} 条${PLATFORM_LABELS[platform]} Cookie（${cookieInputSourceLabel(normalized.source)}）`,
      )
    } catch (err) {
      setHostedCookieErrors((prev) => ({
        ...prev,
        [platform]: err instanceof Error ? err.message : "Cookie 格式不正确",
      }))
    }
  }

  function handleDisconnectPlatform(platform: PlatformId) {
    const label = PLATFORM_LABELS[platform]
    showConfirm({
      message: `确定断开${label}绑定？`,
      detail:
        platform === "wechat"
          ? "将清除服务端托管会话、本地 AppID 凭证及数据 Cookie，历史文章与快照会保留。"
          : "将清除服务端托管会话与本地保存的创作者 Cookie。",
      confirmText: "确认断开",
      cancelText: "取消",
      danger: true,
      onConfirm: () => {
        void (async () => {
          if (activeQrRef.current?.platform === platform) {
            stopQrLogin(true)
            setQrState(null)
          }
          setDisconnectingPlatform(platform)
          try {
            if (platform === "wechat") {
              if (wechatSession.connected) {
                const cleared = await deleteWechatSession()
                if (mountedRef.current) {
                  setWechatSession(cleared)
                  setAvatarFailed(false)
                }
              }
              clearWechatCredentials()
              if (user) {
                clearWechatAnalyticsCookies(user.id)
              }
              if (mountedRef.current) {
                setWechatAppId("")
                setWechatAppSecret("")
              }
            } else if (platform === "toutiao") {
              if (toutiaoSession.connected) {
                const cleared = await deletePlatformSession("toutiao")
                if (mountedRef.current) {
                  setToutiaoSession(cleared)
                }
              }
              clearToutiaoCookies()
            } else {
              if (xhsSession.connected) {
                const cleared = await deletePlatformSession("xiaohongshu")
                if (mountedRef.current) {
                  setXhsSession(cleared)
                }
              }
              clearXiaohongshuCookies()
            }
            if (mountedRef.current) {
              setBindingVersion((v) => v + 1)
              toast.success(`已断开${label}绑定`)
            }
          } catch (err) {
            if (mountedRef.current) {
              toast.error(extractErrorMessage(err, `断开${label}绑定失败`))
            }
          } finally {
            if (mountedRef.current) {
              setDisconnectingPlatform(null)
            }
          }
        })()
      },
    })
  }

  function handleSwitchDesktop() {
    setViewportPreference("desktop")
  }

  function handleLogout() {
    stopQrLogin(true)
    logout()
    navigate("/login", { replace: true })
  }

  function renderQrSection(platform: PlatformId) {
    const currentQr = qrState?.platform === platform ? qrState : null
    const isLoading = currentQr?.phase === "loading"
    const isPolling = currentQr?.phase === "waiting_scan" || currentQr?.phase === "scanned"
    const hasFailedOrExpired =
      currentQr?.phase === "expired"
      || currentQr?.phase === "error"
      || currentQr?.phase === "cancelled"

    return (
      <div className="m-acc-bind-body">
        <p className="m-acc-bind-hint">
          {platform === "wechat"
            ? "通过服务端安全托管公众号会话，扫码后自动同步公众号头像、草稿箱与数据分析能力。"
            : `通过服务端安全托管${PLATFORM_LABELS[platform]}创作者会话，无需手工复制 Cookie。`}
        </p>

        {currentQr && (
          <div className="m-acc-qr-box">
            {currentQr.qrDataUrl ? (
              <div className="m-acc-qr-img-wrap">
                <img
                  className={
                    hasFailedOrExpired
                      ? "m-acc-qr-img m-acc-qr-img-dim"
                      : "m-acc-qr-img"
                  }
                  src={currentQr.qrDataUrl}
                  alt={`${PLATFORM_LABELS[platform]}登录二维码`}
                />
              </div>
            ) : null}
            <div className="m-acc-qr-meta">
              <span
                className={
                  currentQr.phase === "scanned"
                    ? "m-acc-qr-badge m-acc-qr-badge-ok"
                    : hasFailedOrExpired
                      ? "m-acc-qr-badge m-acc-qr-badge-err"
                      : "m-acc-qr-badge"
                }
              >
                {qrPhaseLabel(currentQr.phase)}
              </span>
              <p className="m-acc-qr-message">{currentQr.message}</p>
            </div>
          </div>
        )}

        <div className="m-acc-bind-btn-row">
          <Button
            variant="plain"
            className="m-acc-btn-primary"
            disabled={isLoading}
            onClick={() => void handleStartQrLogin(platform)}
          >
            {currentQr?.qrDataUrl ? (
              <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
            ) : (
              <QrCode size={16} strokeWidth={2} aria-hidden="true" />
            )}
            <span>
              {isLoading
                ? "正在生成二维码…"
                : currentQr?.qrDataUrl
                  ? "刷新二维码"
                  : "获取登录二维码"}
            </span>
          </Button>

          {isPolling && (
            <Button
              variant="plain"
              className="m-acc-btn-secondary"
              onClick={handleCancelQr}
            >
              取消扫码
            </Button>
          )}
        </div>
      </div>
    )
  }

  function renderWechatPanel(connected: boolean) {
    return (
      <div className="m-acc-bind-panel" aria-label="微信公众号绑定设置">
        <div className="m-acc-mode-tabs" role="tablist" aria-label="微信绑定方式">
          <Button
            variant="plain"
            role="tab"
            aria-selected={wechatMode === "qr"}
            className={
              wechatMode === "qr"
                ? "m-acc-mode-tab m-acc-mode-tab-active"
                : "m-acc-mode-tab"
            }
            onClick={() => setWechatMode("qr")}
          >
            <QrCode size={14} strokeWidth={2} aria-hidden="true" />
            <span>扫码托管</span>
          </Button>
          <Button
            variant="plain"
            role="tab"
            aria-selected={wechatMode === "cookie"}
            className={
              wechatMode === "cookie"
                ? "m-acc-mode-tab m-acc-mode-tab-active"
                : "m-acc-mode-tab"
            }
            onClick={() => setWechatMode("cookie")}
          >
            <Terminal size={14} strokeWidth={2} aria-hidden="true" />
            <span>粘贴 Cookie</span>
          </Button>
          <Button
            variant="plain"
            role="tab"
            aria-selected={wechatMode === "credentials"}
            className={
              wechatMode === "credentials"
                ? "m-acc-mode-tab m-acc-mode-tab-active"
                : "m-acc-mode-tab"
            }
            onClick={() => setWechatMode("credentials")}
          >
            <KeyRound size={14} strokeWidth={2} aria-hidden="true" />
            <span>AppID 凭证</span>
          </Button>
        </div>

        {wechatMode === "qr" && renderQrSection("wechat")}

        {wechatMode === "cookie" && (
          <form className="m-acc-bind-body" onSubmit={(e) => void handleWechatCookieSubmit(e)}>
            <p className="m-acc-bind-hint">
              支持直接粘贴公众号后台的 Cookie 请求头、cURL 命令或 Cookie JSON，提交后将加密托管到服务端。
            </p>
            <Textarea
              className="m-acc-textarea ph-no-capture"
              data-clarity-mask="true"
              rows={4}
              value={wechatCookieInput}
              onChange={(e) => {
                setWechatCookieInput(e.target.value)
                if (wechatCookieError) setWechatCookieError("")
              }}
              placeholder="粘贴微信公众号后台 Cookie、cURL 或 JSON…"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {wechatCookieError && <p className="m-acc-field-error">{wechatCookieError}</p>}
            <Button
              type="submit"
              variant="plain"
              className="m-acc-btn-primary"
              disabled={wechatCookieSubmitting || !wechatCookieInput.trim()}
            >
              {wechatCookieSubmitting ? "正在验证并托管…" : "导入并加密托管"}
            </Button>
          </form>
        )}

        {wechatMode === "credentials" && (
          <form className="m-acc-bind-body" onSubmit={handleWechatCredentialsSubmit}>
            <p className="m-acc-bind-hint">
              填写公众号开发者 AppID 与 AppSecret，用于官方草稿箱与素材库接口（仅保存在当前设备）。
            </p>
            <label className="m-acc-field-label">
              <span>AppID</span>
              <Input
                type="text"
                className="m-acc-input ph-no-capture"
                data-clarity-mask="true"
                value={wechatAppId}
                onChange={(e) => {
                  setWechatAppId(e.target.value)
                  if (wechatCredError) setWechatCredError("")
                }}
                placeholder="wx..."
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <label className="m-acc-field-label">
              <span>AppSecret</span>
              <Input
                type="password"
                className="m-acc-input ph-no-capture"
                data-clarity-mask="true"
                value={wechatAppSecret}
                onChange={(e) => {
                  setWechatAppSecret(e.target.value)
                  if (wechatCredError) setWechatCredError("")
                }}
                placeholder="请输入公众号 AppSecret"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            {wechatCredError && <p className="m-acc-field-error">{wechatCredError}</p>}
            <Button type="submit" variant="plain" className="m-acc-btn-primary">
              保存 AppID 凭证
            </Button>
          </form>
        )}

        {connected && (
          <div className="m-acc-bind-footer">
            <Button
              variant="plain"
              className="m-acc-btn-danger"
              disabled={disconnectingPlatform === "wechat"}
              onClick={() => handleDisconnectPlatform("wechat")}
            >
              <Link2Off size={15} strokeWidth={2} aria-hidden="true" />
              <span>{disconnectingPlatform === "wechat" ? "正在断开…" : "断开 / 清除绑定"}</span>
            </Button>
          </div>
        )}
      </div>
    )
  }

  function renderHostedPanel(platform: HostedPlatform, connected: boolean) {
    const mode = hostedModes[platform]
    const cookieValue = hostedCookieInputs[platform]
    const cookieError = hostedCookieErrors[platform]
    const label = PLATFORM_LABELS[platform]

    return (
      <div className="m-acc-bind-panel" aria-label={`${label}绑定设置`}>
        <div className="m-acc-mode-tabs m-acc-mode-tabs-2" role="tablist" aria-label={`${label}绑定方式`}>
          <Button
            variant="plain"
            role="tab"
            aria-selected={mode === "cookie"}
            className={
              mode === "cookie"
                ? "m-acc-mode-tab m-acc-mode-tab-active"
                : "m-acc-mode-tab"
            }
            onClick={() => setHostedModes((prev) => ({ ...prev, [platform]: "cookie" }))}
          >
            <Terminal size={14} strokeWidth={2} aria-hidden="true" />
            <span>粘贴 Cookie / cURL</span>
          </Button>
          <Button
            variant="plain"
            role="tab"
            aria-selected={mode === "qr"}
            className={
              mode === "qr"
                ? "m-acc-mode-tab m-acc-mode-tab-active"
                : "m-acc-mode-tab"
            }
            onClick={() => setHostedModes((prev) => ({ ...prev, [platform]: "qr" }))}
          >
            <QrCode size={14} strokeWidth={2} aria-hidden="true" />
            <span>扫码托管</span>
          </Button>
        </div>

        {mode === "cookie" && (
          <form
            className="m-acc-bind-body"
            onSubmit={(e) => handleHostedCookieSubmit(platform, e)}
          >
            <p className="m-acc-bind-hint">
              支持粘贴{label}创作后台的 Cookie 请求头、cURL 命令或 Cookie JSON，自动识别并清洗。
            </p>
            <Textarea
              className="m-acc-textarea ph-no-capture"
              data-clarity-mask="true"
              rows={4}
              value={cookieValue}
              onChange={(e) => {
                const nextValue = e.target.value
                setHostedCookieInputs((prev) => ({ ...prev, [platform]: nextValue }))
                if (cookieError) {
                  setHostedCookieErrors((prev) => ({ ...prev, [platform]: "" }))
                }
              }}
              placeholder={`粘贴${label}创作者 Cookie、cURL 或 JSON…`}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {cookieError && <p className="m-acc-field-error">{cookieError}</p>}
            <Button
              type="submit"
              variant="plain"
              className="m-acc-btn-primary"
              disabled={!cookieValue.trim()}
            >
              解析并保存 Cookie
            </Button>
          </form>
        )}

        {mode === "qr" && renderQrSection(platform)}

        {connected && (
          <div className="m-acc-bind-footer">
            <Button
              variant="plain"
              className="m-acc-btn-danger"
              disabled={disconnectingPlatform === platform}
              onClick={() => handleDisconnectPlatform(platform)}
            >
              <Link2Off size={15} strokeWidth={2} aria-hidden="true" />
              <span>{disconnectingPlatform === platform ? "正在断开…" : "断开 / 清除绑定"}</span>
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <MobileShell activeTab="me" title="我的">
      <div className="m-acc-page">
        {/* 1. 个人资料与公众号头像卡 */}
        <section className="m-acc-profile-card" aria-label="个人资料">
          <div className="m-acc-profile-top">
            <div className="m-acc-avatar-wrap">
              {showAvatarImg && avatarUrl ? (
                <img
                  className="m-acc-avatar-img"
                  src={avatarUrl}
                  alt={wechatSession.accountName || displayName}
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span className="m-acc-avatar-fallback" aria-hidden="true">
                  {avatarInitial}
                </span>
              )}
            </div>

            <div className="m-acc-profile-meta">
              <div className="m-acc-name-row">
                <h2 className="m-acc-username">{displayName}</h2>
                <span className={isAdmin ? "m-acc-role-badge m-acc-role-admin" : "m-acc-role-badge"}>
                  {isAdmin ? "管理员" : "创作者"}
                </span>
              </div>
              <p className="m-acc-subtext">
                {wechatSession.accountName
                  ? `公众号：${wechatSession.accountName}`
                  : (user?.email || "Dashy 创作工作台")}
              </p>
            </div>
          </div>

          <div className="m-acc-quota-box">
            <div className="m-acc-quota-head">
              <span className="m-acc-quota-label">文章生成额度</span>
              {quota ? (
                quota.unlimited ? (
                  <span className="m-acc-quota-value m-acc-quota-unlimited">
                    无限制 · 已生成 {quota.used} 篇
                  </span>
                ) : (
                  <span className="m-acc-quota-value">
                    剩余 <strong>{quotaRemaining}</strong> / {quota.total} 篇
                  </span>
                )
              ) : (
                <span className="m-acc-quota-value">同步中…</span>
              )}
            </div>
            {quota && !quota.unlimited && (
              <div className="m-acc-quota-bar" aria-hidden="true">
                <div
                  className="m-acc-quota-bar-fill"
                  style={{ width: `${quotaPercent}%` }}
                />
              </div>
            )}
          </div>
        </section>

        {/* 2. 平台绑定状态与直连绑定卡 */}
        <section className="m-acc-card" aria-label="平台绑定状态">
          <div className="m-acc-card-header">
            <h3 className="m-acc-section-title">平台绑定状态</h3>
            <span className="m-acc-count-pill">{connectedCount}/3 已连接</span>
          </div>

          <ul className="m-acc-platform-list">
            {bindings.map((platform) => {
              const isExpanded = expandedPlatform === platform.id
              return (
                <li
                  key={platform.id}
                  ref={(el) => {
                    platformRowRefs.current[platform.id] = el
                  }}
                  className="m-acc-platform-item"
                >
                  <Button
                    variant="plain"
                    className="m-acc-platform-trigger"
                    aria-expanded={isExpanded}
                    onClick={() => handleTogglePlatform(platform.id)}
                  >
                    <div className="m-acc-platform-info">
                      <span
                        className={
                          platform.connected
                            ? "m-acc-status-dot m-acc-status-dot-on"
                            : "m-acc-status-dot"
                        }
                        aria-hidden="true"
                      />
                      <div className="m-acc-platform-text">
                        <span className="m-acc-platform-name">{platform.name}</span>
                        <span className="m-acc-platform-detail">{platform.detail}</span>
                      </div>
                    </div>
                    <div className="m-acc-platform-right">
                      <span
                        className={
                          platform.connected
                            ? "m-acc-status-pill m-acc-status-pill-on"
                            : "m-acc-status-pill"
                        }
                      >
                        {platform.statusLabel}
                      </span>
                      <ChevronDown
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                        className={
                          isExpanded
                            ? "m-acc-platform-chevron m-acc-platform-chevron-open"
                            : "m-acc-platform-chevron"
                        }
                      />
                    </div>
                  </Button>

                  {isExpanded && (
                    platform.id === "wechat"
                      ? renderWechatPanel(platform.connected)
                      : renderHostedPanel(platform.id, platform.connected)
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        {/* 3. 全功能快捷宫格 */}
        <section className="m-acc-section" aria-label="全部功能">
          <h3 className="m-acc-group-title">全部功能</h3>
          <div className="m-acc-grid">
            {CREATOR_NAV_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <Button
                  key={item.path}
                  variant="plain"
                  className="m-acc-tile"
                  onClick={() => navigate(item.path)}
                >
                  <div className="m-acc-tile-top">
                    <span className={`m-acc-tile-icon m-acc-tone-${item.tone}`} aria-hidden="true">
                      <Icon size={18} strokeWidth={1.9} />
                    </span>
                    <ChevronRight size={15} className="m-acc-tile-arrow" aria-hidden="true" />
                  </div>
                  <span className="m-acc-tile-label">{item.label}</span>
                  <span className="m-acc-tile-desc">{item.description}</span>
                </Button>
              )
            })}
          </div>
        </section>

        {/* 3b. 管理员专属分组 */}
        {isAdmin && (
          <section className="m-acc-section" aria-label="管理员功能">
            <h3 className="m-acc-group-title">管理员专属</h3>
            <div className="m-acc-grid">
              {ADMIN_NAV_ITEMS.map((item) => {
                const Icon = item.icon
                return (
                  <Button
                    key={item.path}
                    variant="plain"
                    className="m-acc-tile"
                    onClick={() => navigate(item.path)}
                  >
                    <div className="m-acc-tile-top">
                      <span className={`m-acc-tile-icon m-acc-tone-${item.tone}`} aria-hidden="true">
                        <Icon size={18} strokeWidth={1.9} />
                      </span>
                      <ChevronRight size={15} className="m-acc-tile-arrow" aria-hidden="true" />
                    </div>
                    <span className="m-acc-tile-label">{item.label}</span>
                    <span className="m-acc-tile-desc">{item.description}</span>
                  </Button>
                )
              })}
            </div>
          </section>
        )}

        {/* 4. 底部操作区 */}
        <section className="m-acc-actions" aria-label="账号操作">
          <Button
            variant="plain"
            className="m-acc-action-btn m-acc-action-desktop"
            onClick={handleSwitchDesktop}
          >
            <Monitor size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>切换到桌面版视图</span>
          </Button>

          <Button
            variant="plain"
            className="m-acc-action-btn m-acc-action-logout"
            onClick={handleLogout}
          >
            <LogOut size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>退出登录</span>
          </Button>
        </section>
      </div>
    </MobileShell>
  )
}
