import { lazy, Suspense, useEffect, useLayoutEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import DashboardPage from './pages/DashboardPage/DashboardPage'
import LoginPage from './pages/LoginPage/LoginPage'
import PublicHomePage from './pages/PublicHomePage/PublicHomePage'
import PrivateRoute from './components/PrivateRoute/PrivateRoute'
import ToastProvider, { toast } from './components/Toast/Toast'
import IconTooltipProvider from './components/IconTooltipProvider/IconTooltipProvider'
import SeoMetadata from './components/SeoMetadata/SeoMetadata'
import { syncAIConfigFromServer } from './utils/aiConfig'
import { autoSyncLegacyBrowserAiConfigForAdmin, resetLegacyBrowserAutoSyncGuard } from './utils/migrateLegacyBrowserAiConfig'
import { initAuth, useAuth } from './store/useAuth'
import { fetchServerStatus } from './store/useConfigStore'
import { identifyAnalyticsUser, resetAnalyticsUser, trackPageView } from './utils/analytics'
import { useIsMobile } from './utils/viewport'
import { articleWorkspacePath, type ArticleWorkspace } from '../shared/articleUrl'

// Keep the landing workspace light; editors and administrative tools load on entry.
const ArticleEditor = lazy(() => import('./pages/ArticleEditor/ArticleEditor'))
const MobileDashboardPage = lazy(() => import('./pages/mobile/MobileDashboardPage'))
const MobileEditorPage = lazy(() => import('./pages/mobile/MobileEditorPage'))
const MobileGeneratePage = lazy(() => import('./pages/mobile/MobileGeneratePage'))
const MobilePublishPage = lazy(() => import('./pages/mobile/MobilePublishPage'))
const MobileDraftsPage = lazy(() => import('./pages/mobile/MobileDraftsPage'))
const MobileInsightsPage = lazy(() => import('./pages/mobile/MobileInsightsPage'))
const MobileAccountPage = lazy(() => import('./pages/mobile/MobileAccountPage'))
const MobileLoginPage = lazy(() => import('./pages/mobile/MobileLoginPage'))
const WeChatPreview = lazy(() => import('./pages/WeChatPreview/WeChatPreview'))
const WeChatDrafts = lazy(() => import('./pages/WeChatDrafts/WeChatDrafts'))
const WeChatMaterials = lazy(() => import('./pages/WeChatMaterials/WeChatMaterials'))
const StyleEditor = lazy(() => import('./pages/StyleEditor/StyleEditor'))
const RagPage = lazy(() => import('./pages/RagPage/RagPage'))
const TokenUsagePage = lazy(() => import('./pages/TokenUsagePage/TokenUsagePage'))
const RegisterPage = lazy(() => import('./pages/RegisterPage/RegisterPage'))
const AdminPage = lazy(() => import('./pages/AdminPage/AdminPage'))
const MonitoringPage = lazy(() => import('./pages/MonitoringPage/MonitoringPage'))
const PromptsPage = lazy(() => import('./pages/PromptsPage/PromptsPage'))
const AccountPage = lazy(() => import('./pages/AccountPage/AccountPage'))
const TopicInsights = lazy(() => import('./pages/TopicInsights/TopicInsights'))
const EditorialCalendar = lazy(() => import('./pages/EditorialCalendar/EditorialCalendar'))

function SettingsRedirect() {
  const { initialized, isAdmin } = useAuth()
  if (!initialized) return <div className="route-loading" role="status">正在打开工作区...</div>
  return <Navigate to={isAdmin ? '/admin?tab=ai' : '/'} replace />
}

function HomeRoute({ isMobile }: { isMobile: boolean }) {
  const { initialized, isLoggedIn } = useAuth()
  if (!initialized) return <div className="route-loading" role="status">正在打开工作区...</div>
  if (!isLoggedIn) return <PublicHomePage />
  return isMobile ? <MobileDashboardPage /> : <DashboardPage />
}

function LegacyArticleRoute({ workspace }: { workspace: ArticleWorkspace }) {
  const { articleId = '' } = useParams<{ articleId: string }>()
  const { search } = useLocation()
  return <Navigate to={`${articleWorkspacePath(workspace, articleId)}${search}`} replace />
}

function AnalyticsRouteTracker() {
  const { pathname } = useLocation()
  useEffect(() => {
    trackPageView(pathname)
  }, [pathname])
  return null
}

function ProductDesignProfile({ isMobile, isLoggedIn }: { isMobile: boolean; isLoggedIn: boolean }) {
  const { pathname } = useLocation()
  const profile = pathname === '/' && !isLoggedIn ? undefined
    : isMobile || pathname.startsWith('/m/') ? 'mobile' : 'desktop'

  useLayoutEffect(() => {
    // 弹层可能挂在 body 上；跟随实际路由的端型，而不是再用屏宽推断一次。
    const root = document.documentElement
    if (profile) root.dataset.uiProfile = profile
    return () => { delete root.dataset.uiProfile }
  }, [profile])
  return null
}

export default function App() {
  const { initialized, isLoggedIn, isAdmin, user } = useAuth()
  const isMobile = useIsMobile()

  useEffect(() => {
    if (!initialized) return
    if (isLoggedIn && user) {
      identifyAnalyticsUser({ id: user.id, role: user.role })
    } else {
      resetAnalyticsUser()
    }
  }, [initialized, isLoggedIn, user])

  useEffect(() => {
    // 先恢复登录态，再同步 AI 配置与平台状态
    initAuth().then((isAuthenticated) => {
      if (isAuthenticated) syncAIConfigFromServer().catch(() => {})
      void fetchServerStatus()
    })
  }, [])

  useEffect(() => {
    if (!initialized) return
    if (!isAdmin) {
      resetLegacyBrowserAutoSyncGuard()
      return
    }
    void autoSyncLegacyBrowserAiConfigForAdmin().then((result) => {
      if (result.migrated) {
        toast.success(`已自动复用本机浏览器历史 AI 配置（含 ${result.secretCount} 项密钥）并加密同步至平台服务端`)
      }
    })
  }, [initialized, isAdmin])

  return (
    <BrowserRouter>
      <ProductDesignProfile isMobile={isMobile} isLoggedIn={isLoggedIn} />
      <AnalyticsRouteTracker />
      <SeoMetadata rootIsPrivate={initialized && isLoggedIn} />
      <ToastProvider />
      <IconTooltipProvider />
      <Suspense fallback={<div className="route-loading" role="status">正在打开工作区...</div>}>
      <Routes>
        {/* 公开路由 */}
        <Route path="/login" element={isMobile ? <MobileLoginPage /> : <LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        {/* 登录保护路由（移动端自动路由至专用移动端页面，不依赖 CSS 媒体查询覆盖） */}
        <Route path="/" element={<HomeRoute isMobile={isMobile} />} />
        <Route path="/setup" element={<Navigate to="/" replace />} />
        <Route path="/articles/:articleId/:articleSlug" element={<PrivateRoute>{isMobile ? <MobileEditorPage /> : <ArticleEditor />}</PrivateRoute>} />
        <Route path="/m/articles/:articleId/generate" element={<PrivateRoute><MobileGeneratePage /></PrivateRoute>} />
        <Route path="/m/articles/:articleId/publish" element={<PrivateRoute><MobilePublishPage /></PrivateRoute>} />
        <Route path="/previews/:articleId/:articleSlug" element={<PrivateRoute>{isMobile ? <MobilePublishPage /> : <WeChatPreview />}</PrivateRoute>} />
        <Route path="/articles/:articleId" element={<PrivateRoute><LegacyArticleRoute workspace="editor" /></PrivateRoute>} />
        <Route path="/previews/:articleId" element={<PrivateRoute><LegacyArticleRoute workspace="preview" /></PrivateRoute>} />
        <Route path="/editor/:articleId" element={<PrivateRoute><LegacyArticleRoute workspace="editor" /></PrivateRoute>} />
        <Route path="/preview/:articleId" element={<PrivateRoute><LegacyArticleRoute workspace="preview" /></PrivateRoute>} />
        <Route path="/drafts" element={<PrivateRoute>{isMobile ? <MobileDraftsPage /> : <WeChatDrafts />}</PrivateRoute>} />
        <Route path="/wechat/materials" element={<PrivateRoute><WeChatMaterials /></PrivateRoute>} />
        <Route path="/styles" element={<PrivateRoute><StyleEditor /></PrivateRoute>} />
        <Route path="/deepseek" element={<Navigate to="/admin?tab=ai" replace />} />
        <Route path="/settings" element={<PrivateRoute><SettingsRedirect /></PrivateRoute>} />
        <Route path="/rag" element={<PrivateRoute><RagPage /></PrivateRoute>} />
        <Route path="/token-usage" element={<PrivateRoute><TokenUsagePage /></PrivateRoute>} />
        <Route path="/prompts" element={<PrivateRoute><PromptsPage /></PrivateRoute>} />
        <Route path="/cron" element={<Navigate to="/" replace />} />
        <Route path="/scores" element={<Navigate to="/insights" replace />} />
        <Route path="/insights" element={<PrivateRoute>{isMobile ? <MobileInsightsPage /> : <TopicInsights />}</PrivateRoute>} />
        <Route path="/calendar" element={<PrivateRoute><EditorialCalendar /></PrivateRoute>} />
        <Route path="/account" element={<PrivateRoute>{isMobile ? <MobileAccountPage /> : <AccountPage />}</PrivateRoute>} />
        <Route path="/canvas" element={<Navigate to="/" replace />} />

        {/* 管理员路由 */}
        <Route path="/admin" element={<PrivateRoute requireAdmin><AdminPage /></PrivateRoute>} />
        <Route path="/monitoring" element={<PrivateRoute requireAdmin><MonitoringPage /></PrivateRoute>} />

        {/* 404 兜底 */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
