import { useEffect, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import AppShell from "../components/AppShell/AppShell"
import { useAIReadiness, fetchServerStatus } from "../store/useConfigStore"
import { useAuth, logout } from "../store/useAuth"
import {
  hasToutiaoCookies,
  hasWechatAnalyticsCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
} from "../utils/accountBindings"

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

  useEffect(() => {
    fetchServerStatus()
  }, [])

  const connectedPlatforms =
    Number(Boolean(loadWechatCredentials()) || (user ? hasWechatAnalyticsCookies(user.id) : false)) +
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
      isAdmin={isAdmin}
      apiKeyReady={apiKeyReady}
      connectedPlatforms={connectedPlatforms}
      quotaLabel={quotaLabel}
      headerActions={headerActions}
      fullBleed={fullBleed}
      onNavigate={path => navigate(path)}
      onShowOnboarding={onShowOnboarding}
      onLogout={() => {
        logout()
        navigate("/login")
      }}
    >
      {children}
    </AppShell>
  )
}
