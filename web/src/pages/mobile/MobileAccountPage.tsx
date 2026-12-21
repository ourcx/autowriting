import { useEffect, useMemo, useState, type ComponentType } from "react"
import { useNavigate } from "react-router-dom"
import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Coins,
  Cpu,
  FileText,
  Image,
  LogOut,
  Monitor,
  Palette,
  ShieldCheck,
  Sparkles,
} from "lucide-react"
import MobileShell from "./MobileShell"
import Button from "../../components/Button/Button"
import { logout, useAuth } from "../../store/useAuth"
import { fetchWechatSessionStatus } from "../../utils/apiHelpers"
import {
  hasToutiaoCookies,
  hasWechatAnalyticsCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
} from "../../utils/accountBindings"
import { setViewportPreference } from "../../utils/viewport"
import {
  EMPTY_WECHAT_SESSION_STATUS,
  type WechatSessionPublicStatus,
} from "../../../shared/wechatSession"
import "./MobileAccountPage.css"

interface QuickNavItem {
  label: string
  description: string
  path: string
  icon: ComponentType<{ size?: number; strokeWidth?: number }>
  tone: "emerald" | "amber" | "indigo" | "stone"
}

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

export default function MobileAccountPage() {
  const navigate = useNavigate()
  const { user, isAdmin } = useAuth()
  const [wechatSession, setWechatSession] = useState<WechatSessionPublicStatus>(
    EMPTY_WECHAT_SESSION_STATUS,
  )
  const [avatarFailed, setAvatarFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchWechatSessionStatus()
      .then((session) => {
        if (cancelled) return
        setWechatSession(session)
        setAvatarFailed(false)
      })
      .catch(() => {
        // Ignore network errors and fall back to local binding state
      })
    return () => {
      cancelled = true
    }
  }, [])

  const bindings = useMemo(() => {
    const wechatCreds = loadWechatCredentials()
    const wechatAnalytics = user ? hasWechatAnalyticsCookies(user.id) : false
    const wechatConnected = wechatSession.connected || Boolean(wechatCreds) || wechatAnalytics

    let wechatDetail = "未连接"
    if (wechatSession.connected) {
      wechatDetail = wechatSession.accountName
        ? `已连接 · ${wechatSession.accountName}`
        : "公众号会话已连接"
    } else if (wechatCreds) {
      wechatDetail = "已配置 API 凭证"
    } else if (wechatAnalytics) {
      wechatDetail = "已导入数据 Cookie"
    }

    const toutiaoConnected = hasToutiaoCookies()
    const xhsConnected = hasXiaohongshuCookies()

    return [
      {
        id: "wechat",
        name: "微信公众号",
        connected: wechatConnected,
        detail: wechatDetail,
        statusLabel: wechatConnected ? "已连接" : "未连接",
      },
      {
        id: "toutiao",
        name: "今日头条",
        connected: toutiaoConnected,
        detail: toutiaoConnected ? "已保存创作者 Cookie" : "未绑定创作者账号",
        statusLabel: toutiaoConnected ? "已绑定" : "未绑定",
      },
      {
        id: "xiaohongshu",
        name: "小红书",
        connected: xhsConnected,
        detail: xhsConnected ? "已保存创作者 Cookie" : "未绑定创作者账号",
        statusLabel: xhsConnected ? "已绑定" : "未绑定",
      },
    ]
  }, [user, wechatSession.accountName, wechatSession.connected])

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

  function handleSwitchDesktop() {
    setViewportPreference("desktop")
  }

  function handleLogout() {
    logout()
    navigate("/login", { replace: true })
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

        {/* 2. 平台绑定状态概览卡 */}
        <section className="m-acc-card" aria-label="平台绑定状态">
          <div className="m-acc-card-header">
            <h3 className="m-acc-section-title">平台绑定状态</h3>
            <span className="m-acc-count-pill">{connectedCount}/3 已连接</span>
          </div>

          <ul className="m-acc-platform-list">
            {bindings.map((platform) => (
              <li key={platform.id} className="m-acc-platform-row">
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
                <span
                  className={
                    platform.connected
                      ? "m-acc-status-pill m-acc-status-pill-on"
                      : "m-acc-status-pill"
                  }
                >
                  {platform.statusLabel}
                </span>
              </li>
            ))}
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
