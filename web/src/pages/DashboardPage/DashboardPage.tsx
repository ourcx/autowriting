import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import Dashboard from "../Dashboard/Dashboard"
import OnboardingGuide from "../../components/OnboardingGuide/OnboardingGuide"
import { useAIReadiness } from "../../store/useConfigStore"
import { useAuth } from "../../store/useAuth"
import { articleEditorUrl } from "../../utils/articleNavigation"
import { hasCompletedGuide } from "../../utils/userExperience"
import "./DashboardPage.css"

export default function DashboardPage() {
  const navigate = useNavigate()
  const { articleReady: apiKeyReady } = useAIReadiness()
  const { user, isAdmin } = useAuth()
  const [showOnboarding, setShowOnboarding] = useState(false)

  useEffect(() => {
    if (user && !hasCompletedGuide(user.id, "dashboard")) {
      setShowOnboarding(true)
    }
  }, [user])

  return (
    <div className="dp-root">
      <WorkspaceLayout
        activePath="/"
        breadcrumb="文章工作台"
        onShowOnboarding={() => setShowOnboarding(true)}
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
      </WorkspaceLayout>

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
