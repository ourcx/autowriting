import { useEffect, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  FileText,
  User,
  type LucideIcon,
} from "lucide-react"
import BrandMark from "../../components/BrandMark/BrandMark"
import Button from "../../components/Button/Button"
import { useAuth } from "../../store/useAuth"
import { fetchWechatSessionStatus } from "../../utils/apiHelpers"
import "./MobileShell.css"

export type MobileTabId = "home" | "drafts" | "insights" | "me"

export interface MobileShellProps {
  activeTab: MobileTabId
  title?: string
  headerRight?: ReactNode
  hideTabBar?: boolean
  showBack?: boolean
  onBack?: () => void
  children: ReactNode
}

interface WechatProfileCache {
  avatar: string | null
  accountName: string | null
  connected: boolean
}

const wechatProfileCache = new Map<string, WechatProfileCache>()

interface MobileTabItem {
  id: MobileTabId
  label: string
  path: string
  icon: LucideIcon
}

const MOBILE_TABS: readonly MobileTabItem[] = [
  { id: "home", label: "工作台", path: "/", icon: FileText },
  { id: "drafts", label: "草稿箱", path: "/drafts", icon: BookOpen },
  { id: "insights", label: "看板", path: "/insights", icon: BarChart3 },
  { id: "me", label: "我的", path: "/account", icon: User },
]

export default function MobileShell({
  activeTab,
  title,
  headerRight,
  hideTabBar = false,
  showBack = false,
  onBack,
  children,
}: MobileShellProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [wechatProfile, setWechatProfile] = useState<WechatProfileCache | null>(() => (
    user ? (wechatProfileCache.get(user.id) ?? null) : null
  ))
  const [avatarBroken, setAvatarBroken] = useState(false)

  useEffect(() => {
    if (!user?.id) {
      setWechatProfile(null)
      return
    }
    const cached = wechatProfileCache.get(user.id)
    if (cached) {
      setWechatProfile(cached)
      return
    }
    let cancelled = false
    void fetchWechatSessionStatus()
      .then(session => {
        if (cancelled) return
        const next: WechatProfileCache = {
          avatar: session.connected ? (session.accountAvatar ?? null) : null,
          accountName: session.connected ? (session.accountName ?? null) : null,
          connected: session.connected,
        }
        wechatProfileCache.set(user.id, next)
        setWechatProfile(next)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [user?.id])

  useEffect(() => {
    setAvatarBroken(false)
  }, [wechatProfile?.avatar])

  const displayName = (wechatProfile?.accountName || user?.username || "D").trim()
  const avatarInitial = displayName.charAt(0).toUpperCase() || "D"
  const showAvatarImage = Boolean(wechatProfile?.connected && wechatProfile.avatar && !avatarBroken)

  const handleBack = () => {
    if (onBack) {
      onBack()
      return
    }
    navigate(-1)
  }

  return (
    <div className="ms-root">
      <header className="ms-header">
        <div className="ms-header-left">
          {showBack ? (
            <Button
              variant="plain"
              className="ms-back-btn"
              onClick={handleBack}
              aria-label="返回上一页"
            >
              <ArrowLeft size={20} />
            </Button>
          ) : (
            <div className="ms-brand">
              <BrandMark size={28} />
            </div>
          )}
          <h1 className="ms-title">{title || "Dashy"}</h1>
        </div>

        <div className="ms-header-right">
          {headerRight && <div className="ms-header-slot">{headerRight}</div>}
          <Button
            variant="plain"
            className="ms-avatar-btn"
            onClick={() => navigate("/account")}
            aria-label="个人账号与设置"
          >
            {showAvatarImage ? (
              <img
                src={wechatProfile?.avatar ?? ""}
                alt={displayName}
                className="ms-avatar-img"
                onError={() => setAvatarBroken(true)}
              />
            ) : (
              <span className="ms-avatar-badge" aria-hidden="true">
                {avatarInitial}
              </span>
            )}
          </Button>
        </div>
      </header>

      <main className={hideTabBar ? "ms-main ms-main--no-tabbar" : "ms-main"}>
        {children}
      </main>

      {!hideTabBar && (
        <nav className="ms-tabbar" aria-label="主导航">
          {MOBILE_TABS.map(tab => {
            const Icon = tab.icon
            const isActive = tab.id === activeTab
            return (
              <Button
                key={tab.id}
                variant="plain"
                className={isActive ? "ms-tab ms-tab--active" : "ms-tab"}
                aria-current={isActive ? "page" : undefined}
                onClick={() => navigate(tab.path)}
              >
                <span className="ms-tab-pill">
                  <Icon size={20} strokeWidth={isActive ? 2.2 : 1.85} />
                </span>
                <span className="ms-tab-label">{tab.label}</span>
              </Button>
            )
          })}
        </nav>
      )}
    </div>
  )
}
