import { useEffect, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import AppShell from "../components/AppShell/AppShell"
import { useAIReadiness, fetchServerStatus } from "../store/useConfigStore"
import { useAuth, logout } from "../store/useAuth"
import { fetchWechatSessionStatus } from "../utils/apiHelpers"
import {
  hasToutiaoCookies,
  hasWechatAnalyticsCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
} from "../utils/accountBindings"

interface WechatProfileCache {
  avatar: string | null
  accountName: string | null
  connected: boolean
}

const wechatProfileCache = new Map<string, WechatProfileCache>()

export interface WorkspaceLayoutProps {
  activePath: string
  breadcrumb: string
  headerActions?: ReactNode
  fullBleed?: boolean
  onShowOnboarding?: () => void
  children: ReactNode
}

export default function WorkspaceLayout({
  activePath,
  breadcrumb,
  headerActions,
  fullBleed = false,
  onShowOnboarding,
  children,
}: WorkspaceLayoutProps) {
  const navigate = useNavigate()
  const { articleReady: apiKeyReady } = useAIReadiness()
  const { user, isAdmin } = useAuth()
  const [wechatProfile, setWechatProfile] = useState<WechatProfileCache | null>(() => (
    user ? wechatProfileCache.get(user.id) ?? null : null
  ))

  useEffect(() => {
    fetchServerStatus()
  }, [])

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
    return () => { cancelled = true }
  }, [user?.id])

  const connectedPlatforms =
    Number(Boolean(wechatProfile?.connected) || Boolean(loadWechatCredentials()) || (user ? hasWechatAnalyticsCookies(user.id) : false)) +
    Number(hasToutiaoCookies()) +
    Number(hasXiaohongshuCookies())

  const quotaLabel = user?.quota
    ? user.quota.unlimited
      ? "管理员 · 无限额度"
      : `免费额度 剩余 ${user.quota.remaining ?? 0}/${user.quota.total} 篇`
    : undefined

  return (
    <AppShell
      activePath={activePath}
      breadcrumb={breadcrumb}
      username={user?.username}
      avatarUrl={wechatProfile?.avatar}
      wechatAccountName={wechatProfile?.accountName}
      isAdmin={isAdmin}
      apiKeyReady={apiKeyReady}
      connectedPlatforms={connectedPlatforms}
      quotaLabel={quotaLabel}
      headerActions={headerActions}
      fullBleed={fullBleed}
      onNavigate={path => navigate(path)}
      onShowOnboarding={onShowOnboarding}
      onLogout={() => {
        if (user?.id) wechatProfileCache.delete(user.id)
        logout()
        navigate("/login")
      }}
    >
      {children}
    </AppShell>
  )
}
