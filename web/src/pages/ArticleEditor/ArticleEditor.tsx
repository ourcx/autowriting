import { Input, Select, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { useState, useEffect, useCallback, useRef } from 'react'
import { toast } from '../../components/Toast/Toast'
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { Zap, Save, Edit3, Palette, Settings, AlertTriangle, Plus, Trash2, Pencil, Sparkles, LayoutList, CheckCircle, ChevronRight, GripVertical, User, Newspaper, BookOpen, MessageCircle, HelpCircle, Image, Link2, Link2Off } from 'lucide-react'
import { useAIReadiness, fetchServerStatus } from '../../store/useConfigStore'
import { refreshAuthUser, useAuth } from '../../store/useAuth'
import { useEditingActivity } from './useEditingActivity'
import {
  appendArticleMaterials,
  fetchArticle,
  fetchCreatorWritingProfile,
  generateArticleOutline,
  recordArticleWorkflowEvent,
  refineArticleMaterials,
  saveArticle,
} from '../../utils/apiHelpers'
import {
  ArticleData,
  createEmptyArticleData,
  getLocalArticleStorageKey,
  loadLocalArticleData,
  normalizeArticleData,
} from '../../utils/articleData'
import CoverGenerator from '../../components/CoverGenerator/CoverGenerator'
import ImageLibrary from '../../components/ImageLibrary/ImageLibrary'
import MarkdownEditor from '../../components/MarkdownEditor/MarkdownEditor'
import ContentStats from '../../components/ContentStats/ContentStats'
import WeChatRenderer from '../../components/WeChatRenderer/WeChatRenderer'
import GenerateModal from '../../components/GenerateModal/GenerateModal'
import { isExplorationPresetChoice, type ExplorationPresetChoice } from '../../../shared/writingExploration'
import DeepSeekReadAloud from "./DeepSeekReadAloud"
import MaterialsCollector from '../../components/MaterialsCollector/MaterialsCollector'
import TaskTemplateModal from '../../components/TaskTemplateModal/TaskTemplateModal'
import ProductionGuidance, { PlatformVersionSummary } from '../../components/ProductionGuidance/ProductionGuidance'
import {
  TaskTemplate,
  loadAllTaskTemplates,
  deleteCustomTaskTemplate,
} from '../../utils/taskTemplateStore'
import './ArticleEditor.css'
import { articleEditorUrl, resolveEditorTab, resolvePublishPlatform, type EditorTab, type PublishPlatform } from '../../utils/articleNavigation'
import {
  normalizeArticleWorkflow,
  type ArticleWorkflow,
  type ArticleWorkflowEvent,
} from '../../../shared/articleWorkflow'
import type { CandidatePlatform } from '../../../shared/generationCandidate'
import {
  hasToutiaoCookies,
  hasXiaohongshuCookies,
  loadWechatCredentials,
} from '../../utils/accountBindings'
import OnboardingGuide from '../../components/OnboardingGuide/OnboardingGuide'
import { hasCompletedGuide, type GuidePage } from '../../utils/userExperience'

type TabId = EditorTab

const PUBLISH_PLATFORMS = [
  { id: 'wechat', label: '公众号', icon: MessageCircle },
  { id: 'toutiao', label: '今日头条', icon: Newspaper },
  { id: 'xiaohongshu', label: '小红书', icon: BookOpen },
] as const

const MAIN_FLOW_STEPS = [
  { id: 'materials', label: '准备素材' },
  { id: 'target', label: '填目标' },
  { id: 'cover', label: '封面' },
  { id: 'layout', label: '排版' },
  { id: 'publish', label: '发布' },
] as const

type MainFlowStep = typeof MAIN_FLOW_STEPS[number]['id']

const FLOW_TAB: Record<MainFlowStep, TabId> = {
  materials: 'materials',
  target: 'task',
  cover: 'cover',
  layout: 'publish',
  publish: 'publish',
}

function titleFromArticle(data: ArticleData): string {
  return data.title.trim() || data.article.split('\n')[0]?.replace(/^#+\s*/, '').trim() || ''
}

function localArticleTitle(articleId: string): string {
  try {
    const articles: Array<{ id: string; title?: string }> = JSON.parse(localStorage.getItem('local_articles') || '[]')
    return articles.find(article => article.id === articleId)?.title?.trim() || ''
  } catch {
    return ''
  }
}

export default function ArticleEditor() {
  const { articleId = '', articleSlug } = useParams<{ articleId: string; articleSlug: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const [data, setData] = useState<ArticleData>(createEmptyArticleData)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [showGenerateModal, setShowGenerateModal] = useState(false)
  const [initialGenerationPreset, setInitialGenerationPreset] = useState<ExplorationPresetChoice>('auto')
  const [defaultGenerationPlatform, setDefaultGenerationPlatform] = useState<CandidatePlatform>('wechat')
  const [showGuide, setShowGuide] = useState(false)
  const [guidePage, setGuidePage] = useState<GuidePage>('editor')
  const [editingTitle, setEditingTitle] = useState(false)
  // 封面是否已存在（从 localStorage 读取，CoverGenerator 生成/粘贴后更新）
  const [hasCover, setHasCover] = useState(false)
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>(null)
  const [workflow, setWorkflow] = useState<ArticleWorkflow>(() => normalizeArticleWorkflow(null, createEmptyArticleData()))
  const { user, isAdmin } = useAuth()
  const savedData = useRef(createEmptyArticleData())
  const [dirty, setDirty] = useState(false)
  const [recovery, setRecovery] = useState<ArticleData | null>(null)
  const [urlTitle, setUrlTitle] = useState('')
  const recoveryKey = `article_recovery:${user?.id || "anonymous"}:${articleId}`
  // URL records the workspace, not production progress. Refreshing never marks a step complete.
  const activeTab = resolveEditorTab(searchParams.get('tab'), workflow.currentStage)
  const publishPlatform = resolvePublishPlatform(searchParams.get('platform'))
  const setActiveTab = useCallback((tab: TabId) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      next.set('tab', tab)
      return next
    }, { replace: true })
  }, [setSearchParams])
  const selectPublishPlatform = (platform: PublishPlatform) => {
    setSearchParams({ tab: 'publish', platform }, { replace: true })
  }
  useEffect(() => {
    if (loading || loadError || searchParams.has('tab')) return
    const next = new URLSearchParams(searchParams)
    next.set('tab', resolveEditorTab(null, workflow.currentStage))
    setSearchParams(next, { replace: true })
  }, [loading, loadError, searchParams, setSearchParams, workflow.currentStage])

  // articleId 确定后同步检查封面状态（刷新后也能正确勾选）
  useEffect(() => {
    if (!articleId) return
    const savedCover = localStorage.getItem(`cover_image_${articleId}`)
    setCoverImageUrl(savedCover)
    setHasCover(!!savedCover)
  }, [articleId])

  // 写作任务模板
  const [taskTemplates, setTaskTemplates] = useState<TaskTemplate[]>(() => loadAllTaskTemplates())
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<TaskTemplate | undefined>(undefined)

  // AI 生成大纲
  const [generatingOutline, setGeneratingOutline] = useState(false)
  // 大纲编辑态：null=未生成, string=待确认的大纲内容
  const [pendingOutline, setPendingOutline] = useState<string | null>(null)

  // AI 整理素材
  const [refiningMaterials, setRefiningMaterials] = useState(false)

  const reloadTemplates = useCallback(() => {
    setTaskTemplates(loadAllTaskTemplates())
  }, [])

  useEffect(() => {
    window.addEventListener('wx-task-templates-updated', reloadTemplates)
    return () => window.removeEventListener('wx-task-templates-updated', reloadTemplates)
  }, [reloadTemplates])

  // 从 store 读取配置就绪状态（本地 + 服务端综合判断）
  const {
    localConfig: aiConfig,
    articleReady: apiKeyReady,
    serverStatus,
    deepseekReady,
  } = useAIReadiness()

  // 首次挂载时拉一次服务端状态
  useEffect(() => { fetchServerStatus() }, [])

  useEffect(() => {
    fetchCreatorWritingProfile()
      .then(profile => {
        const preferred = profile.defaultPlatforms.find(platform => platform === 'wechat' || platform === 'toutiao')
        if (preferred) setDefaultGenerationPlatform(preferred)
      })
      .catch(() => {})
  }, [])

  // ── 本地文章读写（local: 前缀） ───────────────────────────────────────────
  const isLocalArticle = articleId.startsWith('local:')
  useEditingActivity(articleId, !loading && !loadError && !isLocalArticle)

  useEffect(() => {
    if (loading || loadError) return
    const changed = JSON.stringify(data) !== JSON.stringify(savedData.current)
    setDirty(changed)
    if (changed) {
      try { sessionStorage.setItem(recoveryKey, JSON.stringify(data)) } catch { /* Storage can be full; saving remains available. */ }
    }
    const warn = (event: BeforeUnloadEvent) => { if (changed) { event.preventDefault(); event.returnValue = "" } }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [data, loading, loadError, recoveryKey])

  const saveLocalData = useCallback((d: ArticleData) => {
    localStorage.setItem(getLocalArticleStorageKey(articleId), JSON.stringify(d))
    // 同步更新本地文章列表中的标题
    const title = d.title || d.article.split('\n')[0]?.replace(/^#+\s*/, '') || ''
    if (title) {
      const articles: Array<{ id: string; title: string }> = JSON.parse(localStorage.getItem('local_articles') || '[]')
      const updated = articles.map(a => a.id === articleId ? { ...a, title, status: d.article ? 'generated' : 'draft' } : a)
      localStorage.setItem('local_articles', JSON.stringify(updated))
    }
  }, [articleId])

  const fetchArticleData = useCallback(async () => {
    try {
      setLoading(true)
      setLoadError(null)
      if (isLocalArticle) {
        const localData = loadLocalArticleData(articleId)
        if (!localData.title) localData.title = localArticleTitle(articleId)
        setData(localData)
        savedData.current = localData
        setUrlTitle(titleFromArticle(localData))
        const stored = localStorage.getItem(`article_workflow_${articleId}`)
        setWorkflow(normalizeArticleWorkflow(stored ? JSON.parse(stored) : null, localData))
      } else {
        const d = await fetchArticle(articleId)
        const normalized = normalizeArticleData(d)
        const pendingTitle = localStorage.getItem(`article_title_${articleId}`)?.trim()
        if (!normalized.title && pendingTitle) normalized.title = pendingTitle
        setData(normalized)
        savedData.current = normalized
        setUrlTitle(titleFromArticle(normalized))
        setWorkflow(normalizeArticleWorkflow(d.workflow, d))
      }
      try {
        const cached = sessionStorage.getItem(recoveryKey)
        setRecovery(cached && cached !== JSON.stringify(savedData.current) ? normalizeArticleData(JSON.parse(cached)) : null)
      } catch { setRecovery(null) }
      setDirty(false)
    } catch (err) {
      console.error('加载文章失败', err)
      setLoadError('文章加载失败。为保护原文，当前页面已禁止保存，请重试加载。')
    } finally {
      setLoading(false)
    }
  }, [articleId, isLocalArticle, recoveryKey])

  async function handleMaterialsSaved(content: string) {
    if (savingRef.current) throw new Error('正在保存文章，请稍后再试')
    const append = (existing: string) => existing.trimEnd() ? `${existing.trimEnd()}\n\n---\n\n${content}` : content
    savingRef.current = true
    try {
      if (isLocalArticle) {
        saveLocalData({ ...savedData.current, materials: append(savedData.current.materials) })
      } else {
        await appendArticleMaterials(articleId, content)
      }
      // 追加只更新素材字段，保留编辑器里的未保存内容。
      savedData.current = { ...savedData.current, materials: append(savedData.current.materials) }
      setData(prev => ({ ...prev, materials: append(prev.materials) }))
    } finally {
      savingRef.current = false
    }
  }

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (savingRef.current || loading || loadError) return false
    try {
      savingRef.current = true
      setSaving(true)
      if (isLocalArticle) {
        saveLocalData(data)
        toast.success('已保存到本地')
      } else {
        const result = await saveArticle(articleId, data)
        if (result.workflow) setWorkflow(result.workflow)
        toast.success('保存成功')
      }
      savedData.current = data
      setUrlTitle(titleFromArticle(data))
      setDirty(false)
      setRecovery(null)
      sessionStorage.removeItem(recoveryKey)
      localStorage.removeItem(`article_title_${articleId}`)
      return true
    } catch {
      toast.error('保存失败，请重试')
      return false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [articleId, data, isLocalArticle, loadError, loading, saveLocalData, recoveryKey])

  const handleWorkflowEvent = useCallback(async (event: ArticleWorkflowEvent, metadata?: { templateId?: string }) => {
    try {
      if (isLocalArticle) {
        const now = new Date().toISOString()
        const next = { ...workflow, updatedAt: now }
        if (event === 'generated' && !next.firstGeneratedAt) next.firstGeneratedAt = now
        if (event === 'generated') {
          delete next.lastReviewedAt
          delete next.wechatDraftOpenedAt
          delete next.wechatDraftAt
        }
        if (event === 'reviewed') next.lastReviewedAt = now
        if (event === 'wechat_draft_opened') next.wechatDraftOpenedAt = now
        if (event === 'wechat_draft_pushed') {
          next.wechatDraftAt = now
          next.firstWechatDraftAt ||= now
          if (metadata?.templateId) next.publishContext = { templateId: metadata.templateId }
        }
        const normalized = normalizeArticleWorkflow(next, data, next.createdAt)
        localStorage.setItem(`article_workflow_${articleId}`, JSON.stringify(normalized))
        setWorkflow(normalized)
        return
      }
      setWorkflow(await recordArticleWorkflowEvent(articleId, event, metadata))
    } catch {
      toast.warn('正文操作已完成，但文章进度记录失败')
    }
  }, [articleId, data, isLocalArticle, workflow])

  const handlePreview = useCallback(async (platform: PublishPlatform = 'wechat') => {
    const content = platform === 'toutiao' ? data.articleToutiao : data.article
    if (!content.trim()) return
    const saved = await handleSave()
    if (!saved) {
      toast.error('保存成功后才能进入预览，原文未被修改')
      return
    }
    setSearchParams({ tab: 'publish', platform }, { replace: true })
    if (platform === 'wechat') void handleWorkflowEvent('wechat_draft_opened')
  }, [data.article, data.articleToutiao, handleSave, handleWorkflowEvent, setSearchParams])

  const handleGenerate = useCallback(() => {
    if (!data.task.trim()) {
      setGenerateError('请先填写写作任务，再生成候选稿。')
      setActiveTab('task')
      return
    }
    if (!apiKeyReady) {
      setGenerateError(isAdmin
        ? '平台 AI 服务尚未配置，请先前往「管理后台 → AI 平台配置」完成设置。'
        : '平台 AI 服务暂未就绪，请联系管理员配置后再试。')
      return
    }
    setGenerateError(null)
    setShowGenerateModal(true)
  }, [apiKeyReady, data.task, isAdmin, setActiveTab])

  // 从工作台「60 秒一键试写」进入时自动唤起生成弹窗并带入所选写作视角
  const autoStartTriggeredRef = useRef(false)
  useEffect(() => {
    if (loading || autoStartTriggeredRef.current) return
    if (searchParams.get('autostart') !== '1') return
    if (!data.task.trim()) return
    autoStartTriggeredRef.current = true
    const rawPreset = searchParams.get('preset')
    if (isExplorationPresetChoice(rawPreset)) {
      setInitialGenerationPreset(rawPreset)
    }
    const next = new URLSearchParams(searchParams)
    next.delete('autostart')
    next.delete('preset')
    setSearchParams(next, { replace: true })
    if (apiKeyReady) {
      setShowGenerateModal(true)
    }
  }, [apiKeyReady, data.task, loading, searchParams, setSearchParams])

  useEffect(() => {
    if (!articleId) return
    void fetchArticleData()
  }, [articleId, fetchArticleData])

  useEffect(() => {
    if (loading || !user || showGuide) return
    const page: GuidePage = activeTab === 'publish' ? 'publish' : 'editor'
    const isRealTaskEntry = page === 'publish' || (activeTab === 'materials' && !data.task.trim())
    if (isRealTaskEntry && !hasCompletedGuide(user.id, page)) {
      setGuidePage(page)
      setShowGuide(true)
    }
  }, [activeTab, data.task, loading, showGuide, user])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        void handleSave()
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'g') {
        e.preventDefault()
        if (data.task.trim()) handleGenerate()
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
        e.preventDefault()
        void handlePreview()
      }
      if (e.key === 'Escape') {
        setShowGenerateModal(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [data, handleGenerate, handlePreview, handleSave])

  // ── AI：生成大纲 → 追加到 materials ─────────────────────────────────────
  const handleGenerateOutline = async () => {
    if (!data.task.trim()) {
      toast.warn('请先填写写作要求')
      return
    }
    setGeneratingOutline(true)
    try {
      const apiId = isLocalArticle ? articleId.slice(6) : articleId
      // 不直接追加，而是进入「待确认」状态让用户先编辑
      setPendingOutline(await generateArticleOutline(apiId, data.task, aiConfig))
      setActiveTab('materials')
      toast.success('大纲已生成，请确认后追加到素材库')
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '生成大纲失败')
    }
    setGeneratingOutline(false)
  }

  // ── AI：整理素材 ──────────────────────────────────────────────────────────
  const handleRefineMaterials = async () => {
    if (!data.materials || data.materials.trim().length < 30) {
      toast.warn('素材库内容太少，请先采集一些素材')
      return
    }
    setRefiningMaterials(true)
    try {
      const apiId = isLocalArticle ? articleId.slice(6) : articleId
      const refined = await refineArticleMaterials(apiId, data.materials, data.task, aiConfig)
      setData(prev => ({ ...prev, materials: refined }))
      toast.success('素材已整理完毕')
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '整理素材失败')
    }
    setRefiningMaterials(false)
  }

  const handleGenerateComplete = async (article: string, articleToutiao: string, platforms: 'both' | 'wechat' | 'toutiao', candidateId?: string) => {
    const next = { ...data, ...(article ? { article } : {}), ...(articleToutiao ? { articleToutiao } : {}) }
    // Candidate generation never writes the mother draft. Persist selection before closing the dialog.
    if (isLocalArticle) saveLocalData(next)
    else {
      const result = await saveArticle(articleId, { ...next, ...(platforms === 'wechat' ? { selectedCandidateId: candidateId } : {}) })
      if (result.workflow) setWorkflow(result.workflow)
    }
    savedData.current = next
    setDirty(false)
    sessionStorage.removeItem(recoveryKey)
    setData(next)
    // 跳转到对应 tab
    if (platforms === 'toutiao') {
      setActiveTab('toutiao')
    } else {
      setActiveTab('article')
    }
    const msg = platforms === 'wechat' ? '公众号文章已生成'
      : platforms === 'toutiao' ? '今日头条文章已生成'
      : '公众号 + 今日头条两篇文章已生成'
    toast.success(msg)
    if (platforms !== 'toutiao' && isLocalArticle) void handleWorkflowEvent('generated')
  }

  const articleTitle = titleFromArticle(data) || `文章 ${articleId}`

  useEffect(() => {
    if (loading || loadError || !articleId || !articleSlug || !urlTitle) return
    const canonicalPath = articleEditorUrl(articleId, { title: urlTitle })
    if (location.pathname !== canonicalPath) {
      navigate(`${canonicalPath}${location.search}`, { replace: true })
    }
  }, [articleId, articleSlug, loadError, loading, location.pathname, location.search, navigate, urlTitle])

  const generationPlatform: CandidatePlatform = activeTab === 'toutiao'
    || (activeTab === 'publish' && publishPlatform === 'toutiao')
    ? 'toutiao'
    : activeTab === 'article' || activeTab === 'task' || activeTab === 'materials'
      ? 'wechat'
      : defaultGenerationPlatform
  const activeFlowStep: MainFlowStep = activeTab === 'materials'
    ? 'materials'
    : activeTab === 'cover' || activeTab === 'library'
      ? 'cover'
      : activeTab === 'publish'
        ? 'layout'
        : 'target'
  const publishAccountConnected = publishPlatform === 'wechat'
    ? Boolean(loadWechatCredentials())
    : publishPlatform === 'toutiao'
      ? hasToutiaoCookies()
      : hasXiaohongshuCookies()

  const openFlowStep = (step: MainFlowStep) => {
    if (step === 'publish') {
      void handleSave().then(saved => { if (saved) navigate('/drafts') })
      return
    }
    if (step === 'layout') {
      void handlePreview()
      return
    }
    setActiveTab(FLOW_TAB[step])
  }

  const nextActionLabel = activeTab === 'materials'
    ? '下一步：填目标'
    : activeTab === 'task' || activeTab === 'article' || activeTab === 'analysis'
      ? data.article.trim() ? '下一步：封面' : '生成正文'
      : activeTab === 'toutiao'
        ? data.articleToutiao.trim() ? '下一步：发布今日头条' : '生成今日头条版本'
        : activeTab === 'xiaohongshu'
          ? '下一步：发布小红书'
          : activeTab === 'cover' || activeTab === 'library'
            ? '下一步：排版'
            : ''
  const nextActionDisabled = activeTab === 'materials'
    ? false
    : activeTab === 'task' || activeTab === 'article' || activeTab === 'analysis'
      ? !data.article.trim() && (!data.task.trim() || !apiKeyReady)
      : activeTab === 'cover' || activeTab === 'library' || activeTab === 'xiaohongshu'
        ? !data.article.trim()
        : activeTab === 'toutiao'
          ? data.articleToutiao.trim()
            ? false
            : !data.task.trim() || !apiKeyReady
          : false
  const showGenerateAction = ((activeTab === 'task' || activeTab === 'article' || activeTab === 'analysis') && Boolean(data.article.trim()))
    || activeTab === 'toutiao'
  const generationReady = Boolean(data.task.trim() && apiKeyReady)
  const generationActionLabel = generationPlatform === 'toutiao'
    ? data.articleToutiao.trim() ? '继续生成头条候选稿' : '生成头条候选稿'
    : data.article.trim() ? '重新生成正文' : '生成正文'
  const generationActionTitle = !data.task.trim()
    ? '请先填写写作任务'
    : !apiKeyReady
      ? '请先配置 AI API Key'
      : generationActionLabel

  function handleNextAction() {
    if (activeTab === 'materials') setActiveTab('task')
    else if (activeTab === 'task' || activeTab === 'article' || activeTab === 'analysis') {
      if (data.article.trim()) setActiveTab('cover')
      else handleGenerate()
    }
    else if (activeTab === 'toutiao') {
      if (data.articleToutiao.trim()) void handlePreview('toutiao')
      else handleGenerate()
    }
    else if (activeTab === 'xiaohongshu') void handlePreview('xiaohongshu')
    else if (activeTab === 'cover' || activeTab === 'library') {
      if (data.article.trim()) void handlePreview()
      else setActiveTab('article')
    }
  }

  const publishContent = publishPlatform === 'toutiao' ? data.articleToutiao : data.article
  const publishTitle = publishPlatform === 'xiaohongshu' ? data.xiaohongshuTitle || articleTitle : articleTitle

  if (loading) {
    return (
      <div className="editor-loading">
        <div className="spinner" />
        <p>加载中...</p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="editor-loading">
        <AlertTriangle size={24} />
        <p>{loadError}</p>
        <Button variant="plain" className="btn btn-primary" onClick={() => void fetchArticleData()}>
          重新加载
        </Button>
      </div>
    )
  }

  return (
    <div className="editor">
      {/* ── 未配置 Key 提示横幅 ── */}
      {!apiKeyReady && (
        <div className="editor-setup-banner">
          <AlertTriangle size={15} />
          <span>{isAdmin ? '平台 AI 模型尚未配置，请前往管理后台配置后开始生成' : '平台 AI 服务暂未就绪，请联系管理员'}</span>
          {isAdmin && <Button variant="plain" onClick={() => navigate('/admin?tab=ai')}>前往配置</Button>}
        </div>
      )}

      {/* ── 生成错误横幅 ── */}
      {generateError && (
        <div className="editor-error-banner">
          <AlertTriangle size={15} />
          <span>{generateError}</span>
          {isAdmin && (generateError.includes('API Key') || generateError.includes('管理后台')) && (
            <Button variant="plain" onClick={() => navigate('/admin?tab=ai')}>去配置</Button>
          )}
          <Button variant="plain" className="editor-error-close" onClick={() => setGenerateError(null)}>✕</Button>
        </div>
      )}

      <header className="page-header editor-topbar">
        <div className="editor-topbar-left">
          <Button
            variant="plain"
            className="editor-brand"
            onClick={() => navigate('/')}
            aria-label="返回文章工作台"
            title="返回文章工作台"
          >
            <span className="editor-brand-mark" aria-hidden="true">D</span>
            <span className="editor-brand-name">Dashy</span>
          </Button>
          <span className="editor-topbar-sep" aria-hidden="true" />
          <nav className="editor-breadcrumb" aria-label="当前位置">
            <Button
              variant="plain"
              className="editor-crumb-root"
              onClick={() => navigate('/')}
            >
              文章
            </Button>
            <ChevronRight size={13} className="editor-crumb-sep" aria-hidden="true" />
            <div className="header-title">
              {editingTitle ? (
                <Input
                  type="text"
                  value={data.title}
                  onChange={e => setData(prev => ({ ...prev, title: e.target.value }))}
                  onBlur={() => setEditingTitle(false)}
                  onKeyDown={e => { if (e.key === 'Enter') setEditingTitle(false) }}
                  autoFocus
                  className="title-input"
                  aria-label="文章标题"
                  placeholder="输入文章标题..."
                />
              ) : (
                <h1>
                  <Button variant="plain" className="editor-title-button" title="编辑文章标题" onClick={() => setEditingTitle(true)}>
                    <span>{articleTitle}</span>
                    <Edit3 size={14} className="edit-icon" />
                  </Button>
                </h1>
              )}
            </div>
          </nav>
        </div>
        <div className="header-actions editor-topbar-right">
          <div className="editor-icon-actions">
            <Button variant="plain"
              className="btn btn-ghost"
              onClick={() => navigate('/account?tab=writing')}
              title="管理写作 DNA、长期背景和创作证据"
              aria-label="写作资产"
            >
              <User size={16} />
            </Button>
            {isAdmin && (
              <Button variant="plain"
                className="btn btn-ghost"
                onClick={() => navigate('/admin?tab=ai')}
                title="平台 AI 模型与生图配置（管理员）"
                aria-label="AI 平台配置"
              >
                <Settings size={16} />
              </Button>
            )}
            <Button variant="plain"
              className="btn btn-ghost"
              onClick={() => navigate('/styles')}
              title="管理 CSS 样式模板"
              aria-label="管理样式"
            >
              <Palette size={16} />
            </Button>
            <Button variant="plain"
              className="btn btn-ghost"
              onClick={() => {
                setGuidePage(activeTab === 'publish' ? 'publish' : 'editor')
                setShowGuide(true)
              }}
              title="查看当前页引导"
              aria-label="查看当前页引导"
            >
              <HelpCircle size={16} />
            </Button>
          </div>
          <span className="editor-topbar-sep editor-topbar-sep--actions" aria-hidden="true" />
          <span
            className={`editor-flow-status editor-save-pill ${saving ? 'is-saving' : dirty ? 'is-dirty' : 'is-saved'}`}
            role="status"
            tabIndex={0}
            data-tooltip={`${dirty ? '未保存的修改已保留恢复副本' : isLocalArticle ? '保存在此浏览器' : '已保存到服务器'}；活跃编辑约 ${Math.round((workflow.activeEditingMs || 0) / 60000)} 分钟，返工 ${workflow.reworkCount || 0} 次${workflow.selectedCandidateId ? '，已选稿' : ''}`}
          >
            <span className="editor-save-dot" aria-hidden="true" />
            {saving ? '保存中…' : dirty ? '未保存' : '已保存'}
          </span>
          <Button
            variant="plain"
            className="btn btn-primary editor-save-btn"
            title={saving ? '保存中' : '保存'}
            aria-label={saving ? '保存中' : '保存'}
            onClick={() => void handleSave()}
            disabled={saving || loading}
          >
            <Save size={15} />
            {saving ? '保存中' : '保存'}
          </Button>
        </div>
      </header>

      {/* Tabs + 内容区 */}
      <div className="editor-container">

        {/* ── 流程进度条 ── */}
        <div className="editor-flow-wrap" data-onboarding="editor-workflow">
          <div className="editor-flow-bar">
            {MAIN_FLOW_STEPS.map((step, idx) => {
              const isActive = activeFlowStep === step.id
              const isDone = step.id === 'materials'
                ? Boolean(data.materials.trim())
                : step.id === 'target'
                  ? Boolean(data.article.trim())
                  : step.id === 'cover'
                    ? hasCover
                    : step.id === 'layout'
                      ? Boolean(workflow.wechatDraftAt)
                      : false
              return (
                <Button variant="plain"
                  key={step.id}
                  className={`flow-step ${isActive ? 'flow-step--active' : ''} ${isDone ? 'flow-step--done' : ''}`.trim()}
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => openFlowStep(step.id)}
                  disabled={saving || (step.id === 'layout' && !data.article.trim())}
                >
                  <span className="flow-step-num">
                    {idx + 1}
                  </span>
                  <span className="flow-step-label">{step.label}</span>
                </Button>
              )
            })}
          </div>
          {activeFlowStep === 'target' && <nav className="editor-tool-nav" aria-label="目标与正文">
            {([
              ['task', '目标模板', Zap],
              ['article', '正文', Edit3],
              ['analysis', '审稿', CheckCircle],
            ] as const).map(([tab, label, Icon]) => <Button variant="plain" key={tab} aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}><Icon size={14} />{label}</Button>)}
          </nav>}
          {activeFlowStep === 'cover' && <nav className="editor-tool-nav" aria-label="封面工具">
            {([
              ['cover', '封面', Image],
              ['library', '图片库', LayoutList],
            ] as const).map(([tab, label, Icon]) => <Button variant="plain" key={tab} aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}><Icon size={14} />{label}</Button>)}
          </nav>}
        </div>

        <div className="editor-content">
          {recovery && <div className="editor-save-status">
            检测到上次未保存的修改。
            <Button variant="plain" className="btn btn-secondary btn-small" onClick={() => { setData(recovery); setRecovery(null) }}>恢复修改</Button>
            <Button variant="plain" className="btn btn-secondary btn-small" onClick={() => { sessionStorage.removeItem(recoveryKey); setRecovery(null) }}>使用已保存版本</Button>
          </div>}
          {activeTab === 'task' && (
            <div className="editor-panel editor-panel--task editor-panel--target">
              {/* 模板选择栏 */}
              <div className="task-template-bar">
                <div className="task-template-list">
                  {taskTemplates.map(t => (
                    <div
                      key={t.id}
                      className="task-tmpl-chip"
                      title={t.desc}
                    >
                      <Button variant="plain"
                        className="task-tmpl-chip-btn"
                        aria-pressed={data.task === t.content}
                        data-tooltip={t.desc}
                        onClick={() => setData(prev => ({ ...prev, task: t.content }))}
                      >
                        {t.name}
                      </Button>
                      {!t.isBuiltin && (
                        <span className="task-tmpl-chip-actions">
                          <Button variant="plain"
                            className="task-tmpl-icon-btn"
                            title="编辑"
                            onClick={() => { setEditingTemplate(t); setShowTemplateModal(true) }}
                          >
                            <Pencil size={11} />
                          </Button>
                          <Button variant="plain"
                            className="task-tmpl-icon-btn task-tmpl-icon-btn--del"
                            title="删除"
                            onClick={() => {
                              if (confirm(`删除模板「${t.name}」？`)) {
                                deleteCustomTaskTemplate(t.id)
                                reloadTemplates()
                              }
                            }}
                          >
                            <Trash2 size={11} />
                          </Button>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                <div className="task-template-actions">
                  <Button variant="plain"
                    className="task-tmpl-new-btn"
                    onClick={() => { setEditingTemplate(undefined); setShowTemplateModal(true) }}
                  >
                    <Plus size={13} />
                    新建模板
                  </Button>
                  <Button variant="plain" className="task-tmpl-secondary-btn" onClick={() => setActiveTab('article')} disabled={!data.article.trim()}>
                    <Edit3 size={13} />编辑正文
                  </Button>
                  <Button variant="plain"
                    className="task-tmpl-outline-btn"
                    onClick={handleGenerateOutline}
                    disabled={generatingOutline || !data.task}
                    title="根据任务要求生成写作大纲，追加到素材库"
                  >
                    {generatingOutline
                      ? <><span className="task-outline-spin" />生成中...</>
                      : <><LayoutList size={13} />生成大纲</>}
                  </Button>
                </div>
              </div>

              {/* 编辑区 */}
              <Textarea
                aria-label="写作目标"
                value={data.task}
                onChange={e => setData(prev => ({ ...prev, task: e.target.value }))}
                placeholder="选择上方模板后修改，或直接填写主题、目标读者、核心结论和篇幅要求"
                className="editor-input-sheet"
              />
            </div>
          )}

          {activeTab === 'materials' && <div className="editor-panel editor-panel--prepare">
            <div className="editor-panel editor-panel--materials">
              {/* 左侧：素材采集 */}
              <div className="materials-collector-pane">
                <div className="panel-header materials-panel-header">
                  <h3>素材采集</h3>
                  <Button variant="plain" className="editor-info-tip" aria-label="素材采集说明" data-tooltip="搜索、解析链接或粘贴内容，勾选后写入右侧素材库"><HelpCircle size={14} /></Button>
                </div>
                <MaterialsCollector
                  key={articleId}
                  articleId={articleId}
                  searchApiKey={aiConfig.searchApiKey || ''}
                  searchProvider={aiConfig.searchProvider || 'serper'}
                  searchEngine={aiConfig.searchEngine || 'google'}
                  searxngUrl={aiConfig.searxngUrl || ''}
                  glmApiKey={aiConfig.zhipuApiKey || aiConfig.glmApiKey || (aiConfig.articleProvider === 'deepseek' ? '' : aiConfig.articleApiKey) || ''}
                  jinaApiKey={aiConfig.jinaApiKey || ''}
                  wechatCollectorReady={serverStatus?.wechatCollectorReady}
                  deepseekReady={deepseekReady}
                  onSave={handleMaterialsSaved}
                />
              </div>

              {/* 右侧：素材库编辑器 */}
              <div className="materials-editor-pane">
                <div className="panel-header materials-panel-header">
                  <div className="materials-header-top">
                    <h3>素材库</h3>
                    <Button variant="plain" className="editor-info-tip" aria-label="素材库说明" data-tooltip="可直接粘贴和编辑资料，也可从左侧采集后写入"><HelpCircle size={14} /></Button>
                    <Button variant="plain"
                      className="materials-refine-btn"
                      onClick={handleRefineMaterials}
                      disabled={refiningMaterials || !data.materials}
                      title="AI 读取当前素材，整理为结构化格式（会自动去重）"
                    >
                      {refiningMaterials
                        ? <><span className="task-outline-spin" />整理中...</>
                        : <><Sparkles size={12} />AI 整理+去重</>}
                    </Button>
                  </div>
                </div>

                {/* 大纲待确认卡片 */}
                {pendingOutline !== null && (
                  <div className="outline-confirm-card">
                    <div className="outline-confirm-header">
                      <div className="outline-confirm-title">
                        <GripVertical size={14} />
                        AI 生成大纲（可编辑后追加）
                      </div>
                      <Button variant="plain" className="outline-confirm-close" onClick={() => setPendingOutline(null)}>✕</Button>
                    </div>
                    <Textarea
                      className="outline-confirm-editor"
                      value={pendingOutline}
                      onChange={e => setPendingOutline(e.target.value)}
                    />
                    <div className="outline-confirm-actions">
                      <Button variant="plain" className="outline-btn-cancel" onClick={() => setPendingOutline(null)}>放弃</Button>
                      <Button variant="plain"
                        className="outline-btn-apply"
                        onClick={() => {
                          const block = `\n\n---\n\n## AI 生成大纲\n\n${pendingOutline}`
                          setData(prev => ({ ...prev, materials: prev.materials + block }))
                          setPendingOutline(null)
                          toast.success('大纲已追加到素材库')
                        }}
                      >
                        追加到素材库
                      </Button>
                    </div>
                  </div>
                )}

                <Textarea
                  value={data.materials}
                  onChange={e => setData(prev => ({ ...prev, materials: e.target.value }))}
                  placeholder={`# 素材整理\n\n## 核心数据\n- [数据点 1]\n\n## 踩过的坑\n### 坑1：[问题描述]\n- **问题**：\n- **原因**：\n- **解决**：\n\n## 个人观点\n- [观点 1]`}
                  className="editor-input-sheet"
                />
              </div>
            </div>
          </div>}

          {activeTab === 'article' && (
            <div className="editor-panel">
              <div className="editor-platform-label editor-platform-label--wechat">{data.article.trim() ? '编辑公众号正文 · 选用候选稿后仍可继续修改' : '可以直接写正文，也可以在下方生成候选稿'}</div>
              <MarkdownEditor
                value={data.article}
                onChange={value => setData(prev => ({ ...prev, article: value }))}
                placeholder="公众号文章将在这里显示..."
                height="600px"
                articleId={articleId}
              />
            </div>
          )}

          {activeTab === 'toutiao' && (
            <div className="editor-panel">
              <div className="platform-edit-head">
                <div className="editor-platform-label editor-platform-label--toutiao">今日头条版本</div>
              </div>
              <PlatformVersionSummary source={data.article} target={data.articleToutiao} platform="toutiao" />
              <MarkdownEditor
                value={data.articleToutiao}
                onChange={value => setData(prev => ({ ...prev, articleToutiao: value }))}
                placeholder="今日头条文章将在这里显示..."
                height="600px"
                articleId={articleId}
              />
            </div>
          )}

          {activeTab === 'xiaohongshu' && (
            <div className="editor-panel editor-panel--xiaohongshu">
              <div className="platform-edit-head">
                <div className="editor-platform-label editor-platform-label--xiaohongshu">小红书长文</div>
              </div>
              <div className="xiaohongshu-title-card">
                <div>
                  <h3>复用公众号正文</h3>
                  <p>小红书不会额外生成文章，发布时直接使用公众号正文；仅需设置独立标题。</p>
                </div>
                <label className="xiaohongshu-title-field">
                  <span>小红书标题 <em>{Array.from(data.xiaohongshuTitle).length} 字</em></span>
                  <Input
                    value={data.xiaohongshuTitle}
                    onChange={event => setData(prev => ({ ...prev, xiaohongshuTitle: event.target.value }))}
                    placeholder={articleTitle || '输入小红书发布标题'}
                  />
                </label>
              </div>
              <MarkdownEditor
                value={data.article}
                onChange={value => setData(prev => ({ ...prev, article: value }))}
                placeholder="请先在公众号页生成或编辑文章正文..."
                height="500px"
                articleId={articleId}
              />
            </div>
          )}

          {activeTab === 'analysis' && (
            <div className="editor-panel">
              {deepseekReady && data.article.trim() && (
                <DeepSeekReadAloud key={articleId} content={data.article} />
              )}
              <ProductionGuidance article={data.article} materials={data.materials} articleToutiao={data.articleToutiao} workflow={workflow}
                articleId={isLocalArticle ? undefined : articleId} onBeforeFeedback={handleSave} onWorkflow={setWorkflow} />
              <ContentStats
                title={articleTitle}
                content={data.article}
                articleId={isLocalArticle ? articleId.slice(6) : articleId}
                task={data.task}
                onArticleChange={value => setData(prev => ({ ...prev, article: value }))}
                onReviewCompleted={() => void (async () => { if (await handleSave()) await handleWorkflowEvent('reviewed') })()}
              />
            </div>
          )}

          {activeTab === 'publish' && (
            <div className="editor-panel editor-panel--publish">
              <div className="publish-workbench-head">
                <div>
                  <h3>排版</h3>
                </div>
              <nav className="publish-edit-tools" aria-label="排版工具">
                <Button variant="plain" onClick={() => setActiveTab(publishPlatform === 'wechat' ? 'article' : publishPlatform)}><Edit3 size={14} />返回正文</Button>
                <Button variant="plain" onClick={() => setActiveTab('cover')} data-tooltip="生成、上传或粘贴封面，已有封面会保留"><Image size={14} />封面</Button>
                <Button variant="plain" onClick={() => setActiveTab('library')}><LayoutList size={14} />图片库</Button>
              </nav>
                <div className="publish-platform-picker">
                  <Select label="发布平台" value={publishPlatform} onValueChange={value => selectPublishPlatform(resolvePublishPlatform(value))}
                    options={PUBLISH_PLATFORMS.map(platform => ({ value: platform.id, label: platform.label }))} />
                </div>
                <div className={`publish-account-status ${publishAccountConnected ? 'is-ready' : ''}`} data-onboarding="publish-account-status">
                  <Button variant="plain" onClick={() => navigate('/account')}
                    data-tooltip={publishAccountConnected ? '账号已连接，点击管理公众号与平台账号' : '账号未连接，点击配置'}>
                    {publishAccountConnected ? <Link2 size={15} /> : <Link2Off size={15} />}
                    {publishAccountConnected ? '已连接' : '连接账号'}
                  </Button>
                </div>
              </div>
              <div className="publish-workbench-body" data-onboarding="publish-workbench">
                {publishContent.trim() ? <WeChatRenderer
                  content={publishContent}
                  title={publishTitle}
                  articleId={articleId}
                  platformMode={publishPlatform}
                  onDraftPushed={() => navigate('/drafts')}
                /> : <div className="publish-empty">
                  <span className="publish-empty-icon" aria-hidden="true"><BookOpen size={24} /></span>
                  <h3>{publishPlatform === 'toutiao' ? '今日头条版本尚未生成' : '尚未添加正文'}</h3>
                  <p>{publishPlatform === 'toutiao' ? '请先在编辑页生成或撰写今日头条版本，再进入排版预览。' : '先撰写或生成正文内容，再进行排版与发布推送。'}</p>
                  <div className="publish-empty-actions">
                    <Button variant="plain" className="btn btn-primary" onClick={() => setActiveTab(publishPlatform === 'toutiao' ? 'toutiao' : 'article')}>
                      <Edit3 size={15} />去编辑正文
                    </Button>
                    <Button variant="plain" className="btn btn-secondary" onClick={handleGenerate} disabled={!data.task.trim() || !apiKeyReady}>
                      <Zap size={15} />生成文章
                    </Button>
                  </div>
                </div>}
              </div>
            </div>
          )}

          {activeTab === 'cover' && (
            <div className="editor-panel">
              <div className="panel-header"><h3>公众号封面</h3><p>{hasCover ? '已有封面，更换后会用于本篇草稿' : '生成、上传或粘贴封面，再返回排版页'}</p></div>
              <CoverGenerator
                title={articleTitle}
                content={data.article}
                articleId={articleId}
                onCoverGenerated={(imageUrl) => {
                  setCoverImageUrl(imageUrl)
                  setHasCover(true)
                }}
              />
            </div>
          )}

          {activeTab === 'library' && (
            <div className="editor-panel">
              <ImageLibrary
                selectedImageUrl={coverImageUrl}
                onImageSelect={(image) => {
                  try {
                    localStorage.setItem(`cover_image_${articleId}`, image.imageUrl)
                    setCoverImageUrl(image.imageUrl)
                    setHasCover(true)
                    toast.success('已设为当前文章封面')
                  } catch {
                    toast.error('封面保存失败，请清理浏览器存储后重试')
                  }
                }}
              />
            </div>
          )}
        </div>
        {nextActionLabel && (
          <div className={`editor-next-dock ${showGenerateAction ? 'editor-next-dock--with-generate' : ''}`}>
            {showGenerateAction && (
              <Button variant="plain"
                className="flow-generate-action"
                onClick={handleGenerate}
                disabled={saving || !generationReady}
                title={generationActionTitle}
              >
                <Zap size={16} />
                {generationActionLabel}
              </Button>
            )}
            <Button variant="plain"
              className="flow-next-action"
              onClick={handleNextAction}
              disabled={saving || nextActionDisabled}
              data-onboarding="next-action"
            >
              {nextActionLabel}
              <ChevronRight size={16} />
            </Button>
          </div>
        )}
      </div>

      {showGenerateModal && (
        <GenerateModal
          articleId={articleId}
          task={data.task}
          materials={data.materials}
          sourceArticle={data.article}
          aiConfig={aiConfig as unknown as Record<string, unknown>}
          initialPlatform={generationPlatform}
          initialPreset={initialGenerationPreset}
          onGenerationDone={() => { void refreshAuthUser() }}
          onComplete={handleGenerateComplete}
          onClose={() => setShowGenerateModal(false)}
        />
      )}

      {showTemplateModal && (
        <TaskTemplateModal
          initial={editingTemplate}
          onClose={() => setShowTemplateModal(false)}
          onSaved={() => reloadTemplates()}
        />
      )}
      {showGuide && user && (
        <OnboardingGuide page={guidePage} userId={user.id} run={showGuide} onClose={() => setShowGuide(false)} />
      )}
    </div>
  )
}
