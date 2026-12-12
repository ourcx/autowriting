import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import AppShell from "../../components/AppShell/AppShell"
import Dashboard from "../Dashboard/Dashboard"
import OnboardingGuide from "../../components/OnboardingGuide/OnboardingGuide"
import { useAIReadiness, fetchServerStatus } from "../../store/useConfigStore"
import { useAuth, logout } from "../../store/useAuth"
import { articleEditorUrl } from "../../utils/articleNavigation"
import {
  hasToutiaoCookies,
  hasWechatAnalyticsCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
} from "../../utils/accountBindings"
import { hasCompletedGuide } from "../../utils/userExperience"
import "./DashboardPage.css"

export default function DashboardPage() {
  const navigate = useNavigate()
  const { articleReady: apiKeyReady } = useAIReadiness()
  const { user, isAdmin } = useAuth()
  const [showOnboarding, setShowOnboarding] = useState(false)

  useEffect(() => {
    fetchServerStatus()
    if (user && !hasCompletedGuide(user.id, "dashboard")) {
      setShowOnboarding(true)
    }
  }, [user])

  const connectedPlatforms = Number(Boolean(loadWechatCredentials()) || (user ? hasWechatAnalyticsCookies(user.id) : false))
    + Number(hasToutiaoCookies())
    + Number(hasXiaohongshuCookies())

  const quotaLabel = user?.quota
    ? user.quota.unlimited
      ? "管理员 · 无限额度"
      : `免费额度 剩余 ${user.quota.remaining ?? 0}/${user.quota.total} 篇`
    : undefined

  return (
    <div className="dp-root">
      <AppShell
        activePath="/"
        breadcrumb="文章工作台"
        username={user?.username}
        isAdmin={isAdmin}
        apiKeyReady={apiKeyReady}
        connectedPlatforms={connectedPlatforms}
        quotaLabel={quotaLabel}
        onNavigate={path => navigate(path)}
        onShowOnboarding={() => setShowOnboarding(true)}
        onLogout={() => {
          logout()
          navigate("/login")
        }}
      >
        <Dashboard
          quota={user?.quota}
          articleReady={apiKeyReady}
          isAdmin={isAdmin}
          onCreateArticle={(id, title) => navigate(articleEditorUrl(id, { title }))}
          onQuickStartArticle={(id, title, preset) => navigate(`${articleEditorUrl(id, { title })}?tab=candidates&autostart=1${preset ? `&preset=${encodeURIComponent(preset)}` : ""}`)}
          onEditArticle={(id, title) => navigate(articleEditorUrl(id, { title }))}
          onPublishArticle={(id, title, platform) => navigate(articleEditorUrl(id, { title, platform }))}
          onOpenAdminAI={() => navigate("/admin?tab=ai")}
        />
      </AppShell>

      {showOnboarding && user && (
        <OnboardingGuide
          page="dashboard"
          userId={user.id}
          run={showOnboarding}
          onClose={() => setShowOnboarding(false)}
        />
      )}
    </div>
  )
}
