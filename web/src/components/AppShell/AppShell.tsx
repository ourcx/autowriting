import { useState, type ReactNode } from "react"
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Coins,
  Database,
  FileText,
  HelpCircle,
  Image,
  LogOut,
  Menu,
  Palette,
  Settings,
  Shield,
  User,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react"
import Button from "../Button/Button"
import BrandMark from "../BrandMark/BrandMark"
import "./AppShell.css"

interface NavItem {
  path: string
  label: string
  icon: LucideIcon
  badge?: string
  badgeReady?: boolean
  warn?: boolean
}

interface NavSection {
  title: string
  items: NavItem[]
  onboardingKey?: string
}

export interface AppShellProps {
  activePath: string
  breadcrumb: string
  username?: string
  avatarUrl?: string | null
  wechatAccountName?: string | null
  isAdmin?: boolean
  apiKeyReady?: boolean
  connectedPlatforms?: number
  quotaLabel?: string
  headerActions?: ReactNode
  fullBleed?: boolean
  onNavigate: (path: string) => void
  onShowOnboarding?: () => void
  onLogout: () => void
  children: ReactNode
}

export default function AppShell({
  activePath,
  breadcrumb,
  username,
  avatarUrl,
  wechatAccountName,
  isAdmin = false,
  apiKeyReady = true,
  connectedPlatforms = 0,
  quotaLabel,
  headerActions,
  fullBleed = false,
  onNavigate,
  onShowOnboarding,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [avatarBroken, setAvatarBroken] = useState(false)

  const sections: NavSection[] = [
    {
      title: "写作与发布",
      items: [
        { path: "/", label: "文章工作台", icon: FileText },
        { path: "/drafts", label: "微信草稿", icon: BookOpen },
        { path: "/wechat/materials", label: "公众号素材", icon: Image },
      ],
    },
    {
      title: "编辑资源",
      items: [
        { path: "/styles", label: "样式库", icon: Palette },
        { path: "/rag", label: "知识库", icon: Database },
        { path: "/prompts", label: "提示词", icon: Zap },
      ],
    },
    {
      title: "运营",
      items: [
        { path: "/insights", label: "数据看板", icon: BarChart3 },
        { path: "/calendar", label: "编辑部日历", icon: CalendarDays },
        { path: "/token-usage", label: "Token 用量", icon: Coins },
      ],
    },
    {
      title: "设置",
      onboardingKey: "setup-status",
      items: [
        {
          path: "/account",
          label: "账号与资产",
          icon: User,
          badge: `${connectedPlatforms}/3`,
          badgeReady: connectedPlatforms > 0,
        },
        ...(isAdmin
          ? [
              {
                path: "/admin?tab=ai",
                label: "AI 平台配置",
                icon: apiKeyReady ? Settings : AlertTriangle,
                warn: !apiKeyReady,
              },
            ]
          : []),
      ],
    },
    ...(isAdmin
      ? [
          {
            title: "管理员",
            items: [
              { path: "/admin", label: "用户与权限", icon: Shield },
              { path: "/monitoring", label: "系统监控", icon: Activity },
            ],
          },
        ]
      : []),
  ]

  const go = (path: string) => {
    setMobileOpen(false)
    onNavigate(path)
  }

  const displayName = (username || "创作者").trim()
  const initials = displayName.slice(0, 1).toUpperCase()
  const showAvatarImg = !avatarBroken && Boolean(avatarUrl)
  const resolvedAvatarUrl = showAvatarImg && avatarUrl ? avatarUrl : ""
  const userTooltip = wechatAccountName
    ? `${displayName} · 已绑定公众号「${wechatAccountName}」`
    : `${displayName}的账号与写作资产`

  return (
    <div className={`ashell-root${fullBleed ? " ashell-root--bleed" : ""}`}>
      {/* 顶部通栏导航（与 Penpot 全站顶栏 1:1 对齐） */}
      <header className="ashell-topbar">
        <div className="ashell-topbar-left">
          <Button
            variant="plain"
            className="ashell-mobile-trigger"
            aria-label={mobileOpen ? "关闭功能导航" : "打开功能导航"}
            aria-expanded={mobileOpen}
            aria-controls="app-shell-sidebar"
            onClick={() => setMobileOpen(open => !open)}
          >
            <Menu size={18} />
          </Button>

          <Button
            variant="plain"
            className="ashell-brand"
            onClick={() => go("/")}
            aria-label="返回文章工作台"
          >
            <BrandMark size={28} className="ashell-brand-mark-svg" />
            <span className="ashell-brand-name">Dashy</span>
          </Button>

          <span className="ashell-topbar-sep" aria-hidden="true" />

          <div className="ashell-breadcrumb" aria-label="当前位置">
            <Button
              variant="plain"
              className="ashell-crumb-root"
              onClick={() => go("/")}
            >
              工作区
            </Button>
            <ChevronRight size={13} className="ashell-crumb-sep" aria-hidden="true" />
            <span className="ashell-crumb-current">{breadcrumb}</span>
          </div>
        </div>

        <div className="ashell-topbar-right">
          {headerActions}
          <Button
            variant="plain"
            className="ashell-topbar-user"
            onClick={() => go("/account")}
            title={userTooltip}
          >
            {resolvedAvatarUrl ? (
              <img
                src={resolvedAvatarUrl}
                alt={wechatAccountName || displayName}
                className="ashell-topbar-avatar ashell-topbar-avatar--img"
                onError={() => setAvatarBroken(true)}
              />
            ) : (
              <span className="ashell-topbar-avatar" aria-hidden="true">{initials}</span>
            )}
            <span className="ashell-topbar-username">{displayName}</span>
          </Button>
        </div>
      </header>

      {/* 下方双栏：左侧安静导航 + 右侧主画布 */}
      <div className="ashell-workspace">
        <aside
          id="app-shell-sidebar"
          className={`ashell-sidebar ${mobileOpen ? "is-open" : ""}`}
          aria-label="工作台导航"
        >
          <div className="ashell-mobile-head">
            <Button
              variant="plain"
              className="ashell-brand"
              onClick={() => go("/")}
              aria-label="返回文章工作台"
            >
              <BrandMark size={28} className="ashell-brand-mark-svg" />
              <span className="ashell-brand-name">Dashy</span>
            </Button>
            <Button
              variant="plain"
              className="ashell-mobile-close"
              onClick={() => setMobileOpen(false)}
              aria-label="关闭导航"
            >
              <X size={18} />
            </Button>
          </div>

          <nav className="ashell-nav" aria-label="主导航">
            {sections.map(section => (
              <div
                className="ashell-section"
                key={section.title}
                data-onboarding={section.onboardingKey}
              >
                <p className="ashell-section-title">{section.title}</p>
                <ul className="ashell-nav-list">
                  {section.items.map(item => {
                    const Icon = item.icon
                    const isActive = activePath === item.path
                    return (
                      <li key={item.path}>
                        <Button
                          variant="plain"
                          className={`ashell-nav-item ${isActive ? "is-active" : ""} ${item.warn ? "is-warn" : ""}`}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => go(item.path)}
                        >
                          <Icon size={15} aria-hidden="true" />
                          <span className="ashell-nav-label">{item.label}</span>
                          {item.badge && (
                            <small className={`ashell-nav-badge ${item.badgeReady ? "is-ready" : ""}`}>
                              {item.badge}
                            </small>
                          )}
                          {item.warn && <span className="ashell-warn-dot" aria-label="需要配置" />}
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="ashell-sidebar-footer">
            <Button
              variant="plain"
              className="ashell-user-card"
              onClick={() => go("/account")}
              title={userTooltip}
            >
              {resolvedAvatarUrl ? (
                <img
                  src={resolvedAvatarUrl}
                  alt={wechatAccountName || displayName}
                  className="ashell-footer-avatar"
                  onError={() => setAvatarBroken(true)}
                />
              ) : (
                <span className="ashell-footer-avatar ashell-footer-avatar--fallback" aria-hidden="true">{initials}</span>
              )}
              <span className="ashell-user-info">
                <strong>{wechatAccountName || displayName}</strong>
                <small>{quotaLabel || (connectedPlatforms > 0 ? `已连接 ${connectedPlatforms} 个平台` : "个人工作区")}</small>
              </span>
            </Button>
            <div className="ashell-footer-actions">
              {onShowOnboarding && (
                <Button
                  variant="plain"
                  className="ashell-icon-btn"
                  title="查看当前页引导"
                  aria-label="查看当前页引导"
                  onClick={onShowOnboarding}
                >
                  <HelpCircle size={15} />
                </Button>
              )}
              <Button
                variant="plain"
                className="ashell-icon-btn"
                title="登出"
                aria-label="登出"
                onClick={onLogout}
              >
                <LogOut size={15} />
              </Button>
            </div>
          </div>
        </aside>

        {mobileOpen && (
          <Button
            variant="plain"
            className="ashell-backdrop"
            aria-label="关闭导航抽屉"
            onClick={() => setMobileOpen(false)}
          />
        )}

        <div className={`ashell-body${fullBleed ? " ashell-body--bleed" : ""}`}>
          {children}
        </div>
      </div>
    </div>
  )
}
