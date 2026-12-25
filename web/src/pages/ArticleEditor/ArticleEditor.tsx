import { Input, Select, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { toast } from '../../components/Toast/Toast'
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  GripVertical,
  Headphones,
  HelpCircle,
  Image,
  LayoutList,
  Link2,
  Link2Off,
  MessageCircle,
  Mic,
  Newspaper,
  Palette,
  Pencil,
  Plus,
  Save,
  Settings,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  Volume2,
  X,
  Zap,
} from 'lucide-react'
import { useAIReadiness, fetchServerStatus } from '../../store/useConfigStore'
import { refreshAuthUser, useAuth } from '../../store/useAuth'
import { useEditingActivity } from './useEditingActivity'
import {
  appendArticleMaterials,
  fetchArticle,
  fetchCreatorWritingProfile,
  fetchUploadedArticleImages,
  generateArticleOutline,
  recordArticleWorkflowEvent,
  refineArticleMaterials,
  saveArticle,
  type TitleSuggestionItem,
} from '../../utils/apiHelpers'
import { replaceLeadingMarkdownTitle } from '../../../shared/titleSuggestions'
import {
  ArticleData,
  createEmptyArticleData,
  getLocalArticleStorageKey,
  loadLocalArticleData,
  normalizeArticleData,
} from '../../utils/articleData'
import { renderWechatMarkdown } from '../../utils/wechatMarkdown'
import { hydrateWechatDiagramsInContainer } from '../../utils/wechatDiagrams'
import { loadWechatTypographyOptions } from '../../../shared/wechatTypography'
import { sanitizeHtml } from '../../utils/sanitizeHtml'
import { bucketCharLength, trackEvent } from '../../utils/analytics'
import CoverGenerator from '../../components/CoverGenerator/CoverGenerator'
import ImageLibrary from '../../components/ImageLibrary/ImageLibrary'
import MarkdownEditor from '../../components/MarkdownEditor/MarkdownEditor'
import ContentStats from '../../components/ContentStats/ContentStats'
import WeChatRenderer from '../../components/WeChatRenderer/WeChatRenderer'
import GenerateModal from '../../components/GenerateModal/GenerateModal'
import PostGenTitleBar from '../../components/PostGenTitleBar/PostGenTitleBar'
import { isExplorationPresetChoice, type ExplorationPresetChoice } from '../../../shared/writingExploration'
import DeepSeekReadAloud from './DeepSeekReadAloud'
import MaterialsCollector from '../../components/MaterialsCollector/MaterialsCollector'
import TaskTemplateModal from '../../components/TaskTemplateModal/TaskTemplateModal'
import VoiceDictationModal from '../../components/VoiceDictation/VoiceDictationModal'
import AudioPodcastStudio from '../../components/AudioPodcastStudio/AudioPodcastStudio'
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
type LeftMode = 'article' | 'task'
type RightTab = 'preview' | 'materials' | 'candidates' | 'review' | 'cover'
type MobilePane = 'left' | 'right'

const PUBLISH_PLATFORMS = [
  { id: 'wechat', label: '公众号', shortLabel: '公众号', icon: MessageCircle },
  { id: 'toutiao', label: '今日头条', shortLabel: '今日头条', icon: Newspaper },
  { id: 'xiaohongshu', label: '小红书', shortLabel: '小红书', icon: BookOpen },
] as const

interface MaterialPreviewItem {
  title: string
  meta: string
  kind: 'link' | 'note'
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

function stripLeadingDuplicateTitle(markdown: string, title: string): string {
  const trimmed = markdown.trimStart()
  const match = trimmed.match(/^#\s+([^\n]+)(?:\n+|$)/)
  if (!match) return markdown
  if (match[1].trim() === title.trim()) {
    return trimmed.slice(match[0].length)
  }
  return markdown
}

function formatPreviewDate(iso?: string): string {
  const date = iso ? new Date(iso) : new Date()
  if (Number.isNaN(date.getTime())) {
    const now = new Date()
    return `${now.getMonth() + 1}月${now.getDate()}日`
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function summarizeTaskText(task: string): string {
  return task
    .split('\n')
    .map(line => line.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').replace(/\*\*/g, '').trim())
    .filter(line => line && line !== '写作任务要求' && line !== '基本信息')
    .join(' · ')
}

function parseMaterialItems(materials: string): MaterialPreviewItem[] {
  const trimmed = materials.trim()
  if (!trimmed) return []

  const dividerChunks = trimmed
    .split(/\n\s*---+\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)

  const segments = dividerChunks.length > 1
    ? dividerChunks
    : trimmed.split(/\n(?=##\s+)/).map(part => part.trim()).filter(Boolean)

  return segments.map((chunk, idx) => {
    const firstLine = chunk.split('\n').find(line => line.trim()) || ''
    const cleanTitle = firstLine
      .replace(/^#+\s*/, '')
      .replace(/^\*\*|\*\*$/g, '')
      .replace(/^[-*]\s*/, '')
      .trim() || `素材 ${idx + 1}`
    const hasLink = /https?:\/\//.test(chunk)
    const charLen = chunk.replace(/\s/g, '').length
    return {
      title: cleanTitle.slice(0, 64),
      meta: `${hasLink ? '参考文章' : '素材笔记'} · ${charLen} 字`,
      kind: hasLink ? 'link' : 'note',
    }
  })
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
  const [showPostGenTitles, setShowPostGenTitles] = useState(false)
  const [creatingSuggestedTitle, setCreatingSuggestedTitle] = useState<string | null>(null)
  const [initialGenerationPreset, setInitialGenerationPreset] = useState<ExplorationPresetChoice>('auto')
  const [defaultGenerationPlatform, setDefaultGenerationPlatform] = useState<CandidatePlatform>('wechat')
  const [showGuide, setShowGuide] = useState(false)
  const [guidePage, setGuidePage] = useState<GuidePage>('editor')
  const [editingTitle, setEditingTitle] = useState(false)
  const [hasCover, setHasCover] = useState(false)
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>(null)
  const [workflow, setWorkflow] = useState<ArticleWorkflow>(() => normalizeArticleWorkflow(null, createEmptyArticleData()))
  const { user, isAdmin } = useAuth()
  const savedData = useRef(createEmptyArticleData())
  const [dirty, setDirty] = useState(false)
  const [recovery, setRecovery] = useState<ArticleData | null>(null)
  const [urlTitle, setUrlTitle] = useState('')
  const recoveryKey = `article_recovery:${user?.id || "anonymous"}:${articleId}`

  // ── 2-Pane Studio local view state (synced cleanly with URL ?tab=) ──
  const [leftMode, setLeftMode] = useState<LeftMode>('article')
  const [editPlatform, setEditPlatform] = useState<PublishPlatform>('wechat')
  const [rightTab, setRightTab] = useState<RightTab>('preview')
  const [materialsSubView, setMaterialsSubView] = useState<'library' | 'collector'>('library')
  const [mobilePane, setMobilePane] = useState<MobilePane>('left')
  const [showPlatformMenu, setShowPlatformMenu] = useState(false)
  const [showReadAloudStrip, setShowReadAloudStrip] = useState(false)
  const platformMenuRef = useRef<HTMLDivElement>(null)
  const materialsEditorRef = useRef<HTMLTextAreaElement>(null)
  const lastSyncedUrlTabRef = useRef<TabId | null>(null)

  const explicitTab = searchParams.get('tab')
  const defaultStudioTab: TabId = data.article.trim() ? 'article' : 'task'
  const activeTab: TabId = explicitTab
    ? resolveEditorTab(explicitTab, workflow.currentStage)
    : defaultStudioTab
  const publishPlatform = resolvePublishPlatform(searchParams.get('platform'))
  const isFullPageMode = activeTab === 'publish' || activeTab === 'cover' || activeTab === 'library'

  const setActiveTab = useCallback((tab: TabId) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      next.set('tab', tab)
      if (tab !== 'publish') next.delete('platform')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const selectPublishPlatform = useCallback((platform: PublishPlatform) => {
    setSearchParams({ tab: 'publish', platform }, { replace: true })
  }, [setSearchParams])

  // Write canonical default ?tab= after article loads if absent
  useEffect(() => {
    if (loading || loadError || searchParams.has('tab')) return
    const next = new URLSearchParams(searchParams)
    next.set('tab', data.article.trim() ? 'article' : 'task')
    setSearchParams(next, { replace: true })
  }, [data.article, loading, loadError, searchParams, setSearchParams])

  // Synchronize external URL ?tab= changes -> 2-pane Studio left/right state
  useEffect(() => {
    if (loading || loadError) return
    if (lastSyncedUrlTabRef.current === activeTab) return
    lastSyncedUrlTabRef.current = activeTab

    if (activeTab === 'task') {
      setLeftMode('task')
      setRightTab('materials')
    } else if (activeTab === 'materials') {
      setLeftMode('article')
      setRightTab('materials')
    } else if (activeTab === 'analysis') {
      setLeftMode('article')
      setRightTab('review')
    } else if (activeTab === 'article') {
      setLeftMode('article')
      setEditPlatform('wechat')
      setRightTab('preview')
    } else if (activeTab === 'toutiao') {
      setLeftMode('article')
      setEditPlatform('toutiao')
      setRightTab('preview')
    } else if (activeTab === 'xiaohongshu') {
      setLeftMode('article')
      setEditPlatform('xiaohongshu')
      setRightTab('preview')
    }
  }, [activeTab, loadError, loading])

  // Close compact platform menu when clicking outside
  useEffect(() => {
    if (!showPlatformMenu) return
    const handlePointerDown = (event: MouseEvent) => {
      if (platformMenuRef.current && !platformMenuRef.current.contains(event.target as Node)) {
        setShowPlatformMenu(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [showPlatformMenu])

  // Check cover state on articleId change (localStorage first, fallback to server uploaded cover)
  useEffect(() => {
    if (!articleId) return
    const savedCover = localStorage.getItem(`cover_image_${articleId}`)
    if (savedCover) {
      setCoverImageUrl(savedCover)
      setHasCover(true)
      return
    }
    setCoverImageUrl(null)
    setHasCover(false)
    if (articleId.startsWith('local:')) return
    let active = true
    fetchUploadedArticleImages(articleId)
      .then(rows => {
        if (!active) return
        const latestCover = rows.find(row => /^cover-/i.test(row.alt))
        if (!latestCover) return
        setCoverImageUrl(latestCover.src)
        setHasCover(true)
        try { localStorage.setItem(`cover_image_${articleId}`, latestCover.src) } catch { /* ignore */ }
      })
      .catch(() => { /* ignore */ })
    return () => { active = false }
  }, [articleId])

  // 写作任务模板
  const [taskTemplates, setTaskTemplates] = useState<TaskTemplate[]>(() => loadAllTaskTemplates())
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<TaskTemplate | undefined>(undefined)
  const [showVoiceModal, setShowVoiceModal] = useState(false)
  const [showPodcastStudio, setShowPodcastStudio] = useState(false)

  // AI 生成大纲
  const [generatingOutline, setGeneratingOutline] = useState(false)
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

  // AI readiness
  const {
    localConfig: aiConfig,
    articleReady: apiKeyReady,
    serverStatus,
    deepseekReady,
  } = useAIReadiness()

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
      lastSyncedUrlTabRef.current = null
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
      trackEvent('article_saved', {
        isLocal: isLocalArticle,
        lengthBucket: bucketCharLength(data.article.length),
      })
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
    if (content.trim() && dirty) {
      const saved = await handleSave()
      if (!saved) {
        toast.error('保存成功后才能进入排版，原文未被修改')
        return
      }
    }
    setSearchParams({ tab: 'publish', platform }, { replace: true })
    if (platform === 'wechat' && content.trim()) {
      void handleWorkflowEvent('wechat_draft_opened')
    }
  }, [data.article, data.articleToutiao, dirty, handleSave, handleWorkflowEvent, setSearchParams])

  const openTaskOnLeft = useCallback(() => {
    lastSyncedUrlTabRef.current = 'task'
    setLeftMode('task')
    setRightTab('materials')
    setMobilePane('left')
    setActiveTab('task')
  }, [setActiveTab])

  const openArticleOnLeft = useCallback((platform?: PublishPlatform) => {
    const nextPlatform = platform ?? editPlatform
    const nextTab: TabId = nextPlatform === 'wechat' ? 'article' : nextPlatform
    lastSyncedUrlTabRef.current = nextTab
    setLeftMode('article')
    setEditPlatform(nextPlatform)
    setRightTab('preview')
    setMobilePane('left')
    setActiveTab(nextTab)
  }, [editPlatform, setActiveTab])

  const selectEditPlatform = useCallback((platform: PublishPlatform) => {
    const nextTab: TabId = platform === 'wechat' ? 'article' : platform
    lastSyncedUrlTabRef.current = nextTab
    setLeftMode('article')
    setEditPlatform(platform)
    setShowPlatformMenu(false)
    setActiveTab(nextTab)
  }, [setActiveTab])

  const selectRightTab = useCallback((tab: RightTab) => {
    setRightTab(tab)
    setMobilePane('right')
    if (leftMode === 'article' && editPlatform === 'wechat') {
      if (tab === 'preview') {
        lastSyncedUrlTabRef.current = 'article'
        setActiveTab('article')
      } else if (tab === 'materials') {
        lastSyncedUrlTabRef.current = 'materials'
        setActiveTab('materials')
      } else if (tab === 'review') {
        lastSyncedUrlTabRef.current = 'analysis'
        setActiveTab('analysis')
      }
    }
  }, [editPlatform, leftMode, setActiveTab])

  const handleGenerate = useCallback(() => {
    if (!data.task.trim()) {
      setGenerateError('请先填写写作目标，再生成候选稿。')
      openTaskOnLeft()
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
  }, [apiKeyReady, data.task, isAdmin, openTaskOnLeft])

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
    setShowPostGenTitles(false)
    setCreatingSuggestedTitle(null)
  }, [articleId])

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
        if (activeTab === 'publish') {
          openArticleOnLeft(publishPlatform)
        } else {
          void handlePreview(editPlatform)
        }
      }
      if (e.key === 'Escape') {
        setShowGenerateModal(false)
        setShowPlatformMenu(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [data, editPlatform, handleGenerate, handlePreview, handleSave])

  // ── AI：生成大纲 → 右侧素材面板待确认 ─────────────────────────────────
  const handleGenerateOutline = async () => {
    if (!data.task.trim()) {
      toast.warn('请先填写写作要求')
      return
    }
    setGeneratingOutline(true)
    try {
      const apiId = isLocalArticle ? articleId.slice(6) : articleId
      setPendingOutline(await generateArticleOutline(apiId, data.task, aiConfig))
      setMaterialsSubView('library')
      setRightTab('materials')
      setMobilePane('right')
      toast.success('大纲已生成，请在右侧素材区确认后追加')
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

  const handleGenerateComplete = async (
    article: string,
    articleToutiao: string,
    platforms: 'both' | 'wechat' | 'toutiao',
    candidateId?: string,
  ) => {
    const next = {
      ...data,
      ...(article ? { article } : {}),
      ...(articleToutiao ? { articleToutiao } : {}),
    }
    if (isLocalArticle) saveLocalData(next)
    else {
      const result = await saveArticle(articleId, {
        ...next,
        ...(platforms === 'wechat' ? { selectedCandidateId: candidateId } : {}),
      })
      if (result.workflow) setWorkflow(result.workflow)
    }
    savedData.current = next
    setDirty(false)
    sessionStorage.removeItem(recoveryKey)
    setData(next)

    if (platforms === 'toutiao') {
      openArticleOnLeft('toutiao')
    } else {
      openArticleOnLeft('wechat')
    }

    const msg = platforms === 'wechat'
      ? '公众号文章已生成'
      : platforms === 'toutiao'
        ? '今日头条文章已生成'
        : '公众号 + 今日头条两篇文章已生成'
    toast.success(msg)
    if (platforms !== 'toutiao' && isLocalArticle) void handleWorkflowEvent('generated')
    if (apiKeyReady) {
      setShowPostGenTitles(true)
    }
  }

  const handleReplacePostGenTitle = async (item: TitleSuggestionItem) => {
    if (creatingSuggestedTitle) return
    const nextTitle = item.title.trim()
    if (!nextTitle) return
    setCreatingSuggestedTitle(nextTitle)
    try {
      const next: ArticleData = {
        ...data,
        title: nextTitle,
        article: replaceLeadingMarkdownTitle(data.article, nextTitle),
        articleToutiao: data.articleToutiao
          ? replaceLeadingMarkdownTitle(data.articleToutiao, nextTitle)
          : data.articleToutiao,
      }
      if (isLocalArticle) {
        saveLocalData(next)
      } else {
        const result = await saveArticle(articleId, next)
        if (result.workflow) setWorkflow(result.workflow)
      }
      savedData.current = next
      setDirty(false)
      setData(next)
      setUrlTitle(nextTitle)
      toast.success(`标题已替换为：${nextTitle}`)
    } catch {
      toast.error('替换标题失败，请重试')
    } finally {
      setCreatingSuggestedTitle(null)
    }
  }

  const articleTitle = titleFromArticle(data) || `文章 ${articleId}`

  useEffect(() => {
    if (loading || loadError || !articleId || !articleSlug || !urlTitle) return
    const canonicalPath = articleEditorUrl(articleId, { title: urlTitle })
    if (location.pathname !== canonicalPath) {
      navigate(`${canonicalPath}${location.search}`, { replace: true })
    }
  }, [articleId, articleSlug, loadError, loading, location.pathname, location.search, navigate, urlTitle])

  const generationPlatform: CandidatePlatform = editPlatform === 'toutiao'
    || (activeTab === 'publish' && publishPlatform === 'toutiao')
    ? 'toutiao'
    : leftMode === 'article' || leftMode === 'task'
      ? 'wechat'
      : defaultGenerationPlatform

  const publishAccountConnected = publishPlatform === 'wechat'
    ? Boolean(loadWechatCredentials())
    : publishPlatform === 'toutiao'
      ? hasToutiaoCookies()
      : hasXiaohongshuCookies()

  const publishContent = publishPlatform === 'toutiao' ? data.articleToutiao : data.article
  const publishTitle = publishPlatform === 'xiaohongshu' ? data.xiaohongshuTitle || articleTitle : articleTitle

  const activePreviewMarkdown = editPlatform === 'toutiao' ? data.articleToutiao : data.article
  const activePreviewTitle = editPlatform === 'xiaohongshu'
    ? (data.xiaohongshuTitle.trim() || articleTitle)
    : articleTitle

  const sanitizedPreviewHtml = useMemo(() => {
    const body = stripLeadingDuplicateTitle(activePreviewMarkdown, activePreviewTitle)
    if (!body.trim()) return ''
    return sanitizeHtml(renderWechatMarkdown(body, loadWechatTypographyOptions()))
  }, [activePreviewMarkdown, activePreviewTitle])

  const studioPreviewRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!studioPreviewRef.current || !sanitizedPreviewHtml) return
    void hydrateWechatDiagramsInContainer(studioPreviewRef.current, '#065f46')
  }, [sanitizedPreviewHtml])

  const materialItems = useMemo(() => parseMaterialItems(data.materials), [data.materials])
  const taskSummary = useMemo(() => summarizeTaskText(data.task), [data.task])
  const materialsCharCount = useMemo(() => data.materials.replace(/\s/g, '').length, [data.materials])
  const articleCharCount = useMemo(() => data.article.replace(/\s/g, '').length, [data.article])
  const toutiaoCharCount = useMemo(() => data.articleToutiao.replace(/\s/g, '').length, [data.articleToutiao])
  const taskCharCount = useMemo(() => data.task.replace(/\s/g, '').length, [data.task])
  const hasMultiPlatformDrafts = Boolean(
    data.articleToutiao.trim() || data.xiaohongshuTitle.trim() || editPlatform !== 'wechat',
  )
  const previewDateLabel = useMemo(() => formatPreviewDate(workflow.updatedAt), [workflow.updatedAt])
  const previewAuthorLabel = user?.username || '公众号草稿'
  const previewFooterLabel = editPlatform === 'toutiao'
    ? '今日头条阅读效果'
    : editPlatform === 'xiaohongshu'
      ? '小红书阅读效果'
      : '公众号阅读效果'

  const saveTooltip = `${dirty ? '有未保存的修改（已保留恢复副本）' : isLocalArticle ? '保存在此浏览器' : '已保存到服务器'}；活跃编辑约 ${Math.round((workflow.activeEditingMs || 0) / 60000)} 分钟，返工 ${workflow.reworkCount || 0} 次${workflow.selectedCandidateId ? '，已选稿' : ''}`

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
      {/* ── 未配置 AI 服务提示横幅 ── */}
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
          <Button variant="plain" className="editor-error-close" onClick={() => setGenerateError(null)} aria-label="关闭提示">✕</Button>
        </div>
      )}

      {/* ── Single Clean 56px Topbar ── */}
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
                  <Button
                    variant="plain"
                    className="editor-title-button"
                    title="点击编辑文章标题"
                    onClick={() => setEditingTitle(true)}
                  >
                    <span>{articleTitle}</span>
                    <Edit3 size={13} className="edit-icon" />
                  </Button>
                </h1>
              )}
            </div>
          </nav>
        </div>

        <div className="header-actions editor-topbar-right">
          {/* ── 常驻三段式主工作流切换（写作 / 封面 / 排版与发布，进退位置完全固定） ── */}
          <div className="editor-stage-switcher" role="tablist" aria-label="文章创作阶段">
            <Button
              variant="plain"
              role="tab"
              aria-selected={!isFullPageMode}
              className={`editor-stage-tab ${!isFullPageMode ? 'is-active' : ''}`}
              onClick={() => openArticleOnLeft(isFullPageMode ? publishPlatform : editPlatform)}
              title="回到双栏写作与实时预览"
            >
              <Edit3 size={13} aria-hidden="true" />
              <span>写作</span>
            </Button>
            <Button
              variant="plain"
              role="tab"
              aria-selected={activeTab === 'cover' || activeTab === 'library'}
              className={`editor-stage-tab ${activeTab === 'cover' || activeTab === 'library' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('cover')}
              title={hasCover ? '已设置封面，点击更换或重新生成' : '一键制作文章封面'}
            >
              <Image size={13} aria-hidden="true" />
              <span>封面</span>
              {hasCover && <span className="editor-stage-dot" aria-hidden="true" />}
            </Button>
            <Button
              variant="plain"
              role="tab"
              aria-selected={activeTab === 'publish'}
              className={`editor-stage-tab editor-stage-tab--publish ${activeTab === 'publish' ? 'is-active' : ''}`}
              onClick={() => void handlePreview(isFullPageMode ? publishPlatform : editPlatform)}
              disabled={saving}
              data-onboarding="next-action"
              title="进入排版与草稿推送 (⌘P 快速往返)"
            >
              <Smartphone size={13} aria-hidden="true" />
              <span>排版与发布</span>
            </Button>
          </div>
          <span className="editor-topbar-sep editor-topbar-sep--actions" aria-hidden="true" />

          <div className="editor-icon-actions">
            <Button
              variant="plain"
              className={`editor-icon-btn ${showVoiceModal ? 'is-active' : ''}`}
              onClick={() => setShowVoiceModal(true)}
              title="语音口述 · 去口水话直出素材或初稿（0 AI 味）"
              aria-label="语音口述"
            >
              <Mic size={15} />
            </Button>
            <Button
              variant="plain"
              className={`editor-icon-btn ${showPodcastStudio ? 'is-active' : ''}`}
              onClick={() => setShowPodcastStudio(true)}
              title="文章转音频导读 / 双人对谈播客工坊"
              aria-label="音频播客"
            >
              <Headphones size={15} />
            </Button>
            <Button
              variant="plain"
              className="editor-icon-btn"
              onClick={() => navigate('/account?tab=writing')}
              title="账号与写作资产"
              aria-label="账号与资产"
            >
              <User size={15} />
            </Button>
            {isAdmin && (
              <Button
                variant="plain"
                className="editor-icon-btn"
                onClick={() => navigate('/admin?tab=ai')}
                title="AI 平台配置（管理员）"
                aria-label="AI 平台配置"
              >
                <Settings size={15} />
              </Button>
            )}
            <Button
              variant="plain"
              className="editor-icon-btn"
              onClick={() => navigate('/styles')}
              title="管理样式库"
              aria-label="样式库"
            >
              <Palette size={15} />
            </Button>
            {deepseekReady && data.article.trim() && (
              <Button
                variant="plain"
                className={`editor-icon-btn ${showReadAloudStrip ? 'is-active' : ''}`}
                onClick={() => setShowReadAloudStrip(prev => !prev)}
                title="DeepSeek 朗读正文"
                aria-label="朗读"
                aria-pressed={showReadAloudStrip}
              >
                <Volume2 size={15} />
              </Button>
            )}
            <Button
              variant="plain"
              className="editor-icon-btn"
              onClick={() => {
                setGuidePage(activeTab === 'publish' ? 'publish' : 'editor')
                setShowGuide(true)
              }}
              title="查看当前页引导"
              aria-label="引导"
            >
              <HelpCircle size={15} />
            </Button>
          </div>

          <span className="editor-topbar-sep editor-topbar-sep--actions" aria-hidden="true" />

          <span
            className={`editor-save-indicator ${saving ? 'is-saving' : dirty ? 'is-dirty' : 'is-saved'}`}
            role="status"
            tabIndex={0}
            data-tooltip={saveTooltip}
            title={saveTooltip}
          >
            {saving ? (
              <span className="editor-save-dot" aria-hidden="true" />
            ) : dirty ? (
              <span className="editor-save-dot" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={14} className="editor-save-check" aria-hidden="true" />
            )}
            <span className="editor-save-label">
              {saving ? '保存中…' : dirty ? '有未保存修改' : '已保存'}
            </span>
          </span>

          <Button
            variant="plain"
            className="editor-btn-secondary"
            title={saving ? '保存中' : '保存 (⌘S)'}
            aria-label={saving ? '保存中' : '保存'}
            onClick={() => void handleSave()}
            disabled={saving || loading}
          >
            <Save size={14} className="editor-save-icon-mobile" />
            <span>{saving ? '保存中' : '保存'}</span>
          </Button>
        </div>
      </header>

      {/* ── 可折叠朗读条（点击顶栏朗读图标时展示） ── */}
      {showReadAloudStrip && deepseekReady && data.article.trim() && (
        <div className="editor-readaloud-strip">
          <DeepSeekReadAloud key={`strip-${articleId}`} content={data.article} />
          <Button
            variant="plain"
            className="editor-strip-close"
            onClick={() => setShowReadAloudStrip(false)}
            aria-label="关闭朗读条"
          >
            <X size={14} />
          </Button>
        </div>
      )}

      {/* ── 未保存恢复提示条 ── */}
      {recovery && (
        <div className="editor-recovery-banner">
          <span>检测到上次未保存的修改。</span>
          <div className="editor-recovery-actions">
            <Button
              variant="plain"
              className="editor-btn-secondary editor-btn-xs"
              onClick={() => { setData(recovery); setRecovery(null) }}
            >
              恢复修改
            </Button>
            <Button
              variant="plain"
              className="editor-btn-ghost editor-btn-xs"
              onClick={() => { sessionStorage.removeItem(recoveryKey); setRecovery(null) }}
            >
              使用已保存版本
            </Button>
          </div>
        </div>
      )}

      {/* ── 主工作区 ── */}
      <main className="editor-workspace">
        {!isFullPageMode ? (
          <div className="studio-wrapper">
            {/* 移动端双栏切换条（<= 900px 可见） */}
            <div className="studio-mobile-switcher" role="tablist" aria-label="切换编辑与预览">
              <Button
                variant="plain"
                role="tab"
                aria-selected={mobilePane === 'left'}
                className={`studio-mobile-tab ${mobilePane === 'left' ? 'is-active' : ''}`}
                onClick={() => setMobilePane('left')}
              >
                {leftMode === 'task' ? '写作目标' : '正文'}
              </Button>
              <Button
                variant="plain"
                role="tab"
                aria-selected={mobilePane === 'right'}
                className={`studio-mobile-tab ${mobilePane === 'right' ? 'is-active' : ''}`}
                onClick={() => setMobilePane('right')}
              >
                预览与工具
              </Button>
            </div>

            {/* ── 2-Pane Split Editorial Studio ── */}
            <div className="studio-grid">
              {/* ════════════ LEFT PANE: Writing / Goal Card ════════════ */}
              <section
                className={`studio-card studio-left-pane ${mobilePane === 'left' ? 'is-mobile-active' : ''}`}
                aria-label={leftMode === 'task' ? '写作目标' : '正文编辑'}
              >
                <div className="studio-card-header">
                  {leftMode === 'article' ? (
                    <>
                      <div className="studio-left-header-title">
                        <Edit3 size={15} className="studio-header-icon" aria-hidden="true" />
                        <h2>正文编辑</h2>
                        {hasMultiPlatformDrafts ? (
                          <div className="studio-platform-pills" role="group" aria-label="编辑平台版本">
                            {PUBLISH_PLATFORMS.map(platform => (
                              <Button
                                key={platform.id}
                                variant="plain"
                                className={`studio-platform-pill ${editPlatform === platform.id ? 'is-active' : ''}`}
                                aria-pressed={editPlatform === platform.id}
                                onClick={() => selectEditPlatform(platform.id)}
                              >
                                {platform.shortLabel}
                              </Button>
                            ))}
                          </div>
                        ) : (
                          <div className="studio-platform-dropdown" ref={platformMenuRef}>
                            <Button
                              variant="plain"
                              className="studio-platform-trigger"
                              onClick={() => setShowPlatformMenu(prev => !prev)}
                              aria-expanded={showPlatformMenu}
                              aria-haspopup="menu"
                              title="切换多平台版本（公众号 / 今日头条 / 小红书）"
                            >
                              <span>公众号</span>
                              <ChevronDown size={12} />
                            </Button>
                            {showPlatformMenu && (
                              <div className="studio-platform-menu" role="menu">
                                {PUBLISH_PLATFORMS.map(platform => {
                                  const Icon = platform.icon
                                  return (
                                    <Button
                                      key={platform.id}
                                      variant="plain"
                                      role="menuitem"
                                      className={`studio-platform-menu-item ${editPlatform === platform.id ? 'is-active' : ''}`}
                                      onClick={() => selectEditPlatform(platform.id)}
                                    >
                                      <Icon size={14} />
                                      <span>{platform.label}</span>
                                    </Button>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="studio-left-header-actions">
                        {data.task.trim() && (
                          <Button
                            variant="plain"
                            className="studio-header-generate-btn"
                            onClick={handleGenerate}
                            disabled={!apiKeyReady}
                            title={apiKeyReady ? '打开候选稿工作台 (⌘G)' : '请先配置 AI 服务'}
                          >
                            <Sparkles size={13} />
                            <span>生成候选稿</span>
                          </Button>
                        )}
                        {data.article.trim() && apiKeyReady && !showPostGenTitles && (
                          <Button
                            variant="plain"
                            className="studio-header-link-btn"
                            onClick={() => setShowPostGenTitles(true)}
                            title="为本文生成备选标题并一键替换"
                          >
                            推荐标题
                          </Button>
                        )}
                        <Button
                          variant="plain"
                          className="studio-header-link-btn"
                          onClick={openTaskOnLeft}
                          data-onboarding="editor-prepare"
                        >
                          写作目标
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="studio-left-header-title">
                        <FileText size={15} className="studio-header-icon" aria-hidden="true" />
                        <h2>写作目标</h2>
                      </div>
                      <div className="studio-left-header-actions">
                        <Button
                          variant="plain"
                          className="studio-header-back-btn"
                          onClick={() => openArticleOnLeft(editPlatform)}
                        >
                          <ArrowLeft size={14} />
                          <span>返回正文</span>
                        </Button>
                      </div>
                    </>
                  )}
                </div>

                <div className="studio-left-body">
                  {leftMode === 'article' ? (
                    <div className="studio-editor-surface">
                      {editPlatform === 'toutiao' && (
                        <div className="studio-platform-strip">
                          <PlatformVersionSummary source={data.article} target={data.articleToutiao} platform="toutiao" />
                        </div>
                      )}

                      {editPlatform === 'xiaohongshu' && (
                        <div className="studio-xhs-strip">
                          <div className="studio-xhs-note">
                            <strong>小红书长文 · 复用公众号正文</strong>
                            <span>只需填写独立标题，正文修改会同步回公众号母稿</span>
                          </div>
                          <label className="studio-xhs-field">
                            <span>小红书标题 <em>{Array.from(data.xiaohongshuTitle).length} 字</em></span>
                            <Input
                              value={data.xiaohongshuTitle}
                              onChange={event => setData(prev => ({ ...prev, xiaohongshuTitle: event.target.value }))}
                              placeholder={articleTitle || '输入小红书发布标题'}
                            />
                          </label>
                        </div>
                      )}

                      {showPostGenTitles && apiKeyReady && (
                        <PostGenTitleBar
                          articleId={articleId}
                          currentTitle={articleTitle}
                          articleContent={editPlatform === 'toutiao' ? (data.articleToutiao || data.article) : data.article}
                          busyTitle={creatingSuggestedTitle}
                          onReplaceTitle={handleReplacePostGenTitle}
                          onClose={() => setShowPostGenTitles(false)}
                        />
                      )}

                      <MarkdownEditor
                        value={editPlatform === 'toutiao' ? data.articleToutiao : data.article}
                        onChange={value => {
                          if (editPlatform === 'toutiao') {
                            setData(prev => ({ ...prev, articleToutiao: value }))
                          } else {
                            setData(prev => ({ ...prev, article: value }))
                          }
                        }}
                        placeholder={
                          editPlatform === 'toutiao'
                            ? '今日头条版本将在这里显示，也可直接撰写或通过「候选稿」生成...'
                            : '开始撰写公众号正文，或点击右上角「写作目标」后生成候选稿...'
                        }
                        height="100%"
                        articleId={articleId}
                      />
                    </div>
                  ) : (
                    <div className="studio-task-sheet">
                      <Input
                        type="text"
                        value={data.title}
                        onChange={e => setData(prev => ({ ...prev, title: e.target.value }))}
                        className="studio-task-title-input"
                        aria-label="文章标题"
                        placeholder={articleTitle || '输入文章标题...'}
                      />

                      <div className="studio-task-templates">
                        <div className="studio-task-field-head">
                          <span className="studio-task-label">写作模板</span>
                          <div className="studio-task-template-tools">
                            <Button
                              variant="plain"
                              className="studio-mini-btn"
                              onClick={() => { setEditingTemplate(undefined); setShowTemplateModal(true) }}
                            >
                              <Plus size={12} />
                              <span>新建模板</span>
                            </Button>
                            <Button
                              variant="plain"
                              className="studio-mini-btn"
                              onClick={handleGenerateOutline}
                              disabled={generatingOutline || !data.task.trim()}
                              title="根据写作目标生成大纲，并放到右侧素材区确认"
                            >
                              {generatingOutline
                                ? <><span className="task-outline-spin task-outline-spin--dark" />生成中…</>
                                : <><LayoutList size={12} />生成大纲</>}
                            </Button>
                          </div>
                        </div>
                        <div className="task-template-list">
                          {taskTemplates.map(t => (
                            <div key={t.id} className="task-tmpl-chip" title={t.desc}>
                              <Button
                                variant="plain"
                                className="task-tmpl-chip-btn"
                                aria-pressed={data.task === t.content}
                                data-tooltip={t.desc}
                                onClick={() => setData(prev => ({ ...prev, task: t.content }))}
                              >
                                {t.name}
                              </Button>
                              {!t.isBuiltin && (
                                <span className="task-tmpl-chip-actions">
                                  <Button
                                    variant="plain"
                                    className="task-tmpl-icon-btn"
                                    title="编辑模板"
                                    aria-label={`编辑模板 ${t.name}`}
                                    onClick={() => { setEditingTemplate(t); setShowTemplateModal(true) }}
                                  >
                                    <Pencil size={11} />
                                  </Button>
                                  <Button
                                    variant="plain"
                                    className="task-tmpl-icon-btn task-tmpl-icon-btn--del"
                                    title="删除模板"
                                    aria-label={`删除模板 ${t.name}`}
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
                      </div>

                      <div className="studio-task-editor-group">
                        <div className="studio-task-field-head">
                          <label className="studio-task-label" htmlFor="studio-task-textarea">写作要求</label>
                          <span className="studio-task-hint">{taskCharCount} 字</span>
                        </div>
                        <Textarea
                          id="studio-task-textarea"
                          aria-label="写作目标"
                          value={data.task}
                          onChange={e => setData(prev => ({ ...prev, task: e.target.value }))}
                          placeholder="选择上方模板后修改，或直接写明：目标读者、期望篇幅、希望读者读完记住什么，以及结构与风格要求..."
                          className="studio-task-textarea"
                        />
                      </div>

                      <div className="studio-task-actions">
                        <Button
                          variant="plain"
                          className="editor-btn-primary studio-task-open-btn"
                          onClick={() => openArticleOnLeft(editPlatform)}
                        >
                          <Edit3 size={14} />
                          <span>打开正文</span>
                        </Button>
                        <Button
                          variant="plain"
                          className="editor-btn-secondary"
                          onClick={handleGenerate}
                          disabled={!data.task.trim() || !apiKeyReady}
                          title={!data.task.trim() ? '请先填写写作要求' : !apiKeyReady ? '平台 AI 服务尚未配置' : '基于当前目标与素材生成候选稿'}
                        >
                          生成候选稿
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* ════════════ RIGHT PANE: Live Inspector Card ════════════ */}
              <aside
                className={`studio-card studio-right-pane ${mobilePane === 'right' ? 'is-mobile-active' : ''}`}
                aria-label="实时预览与创作工具"
              >
                <nav
                  className="studio-right-tabs"
                  role="tablist"
                  aria-label="右侧工具栏"
                  data-onboarding="editor-workflow"
                >
                  <Button
                    variant="plain"
                    role="tab"
                    aria-selected={rightTab === 'preview'}
                    className={`studio-right-tab ${rightTab === 'preview' ? 'is-active' : ''}`}
                    onClick={() => selectRightTab('preview')}
                  >
                    <span>实时预览</span>
                  </Button>
                  <Button
                    variant="plain"
                    role="tab"
                    aria-selected={rightTab === 'materials'}
                    className={`studio-right-tab ${rightTab === 'materials' ? 'is-active' : ''}`}
                    onClick={() => selectRightTab('materials')}
                  >
                    <span>素材</span>
                    {materialItems.length > 0 && (
                      <span className="studio-tab-count">{materialItems.length}</span>
                    )}
                  </Button>
                  <Button
                    variant="plain"
                    role="tab"
                    aria-selected={rightTab === 'candidates'}
                    className={`studio-right-tab ${rightTab === 'candidates' ? 'is-active' : ''}`}
                    onClick={() => selectRightTab('candidates')}
                  >
                    <span>候选稿</span>
                    {workflow.selectedCandidateId && <span className="studio-tab-dot" aria-hidden="true" />}
                  </Button>
                  <Button
                    variant="plain"
                    role="tab"
                    aria-selected={rightTab === 'review'}
                    className={`studio-right-tab ${rightTab === 'review' ? 'is-active' : ''}`}
                    onClick={() => selectRightTab('review')}
                  >
                    <span>审稿</span>
                  </Button>
                  <Button
                    variant="plain"
                    role="tab"
                    aria-selected={rightTab === 'cover'}
                    className={`studio-right-tab ${rightTab === 'cover' ? 'is-active' : ''}`}
                    onClick={() => selectRightTab('cover')}
                  >
                    <span>封面</span>
                    {hasCover && <span className="studio-tab-dot" aria-hidden="true" />}
                  </Button>
                </nav>

                <div className="studio-right-body">
                  {/* ── Tab 1: 实时预览 ── */}
                  {rightTab === 'preview' && (
                    <div className="studio-preview-pane">
                      <div className="studio-preview-scroll">
                        <article className="studio-preview-article">
                          {coverImageUrl ? (
                            <Button
                              variant="plain"
                              className="studio-preview-cover-pill"
                              onClick={() => selectRightTab('cover')}
                              title="点击快速更换或重新生成封面"
                            >
                              <img src={coverImageUrl} alt="封面缩略图" />
                              <span>已设封面</span>
                              <em>更换</em>
                            </Button>
                          ) : (
                            <Button
                              variant="plain"
                              className="studio-preview-cover-pill studio-preview-cover-pill--empty"
                              onClick={() => selectRightTab('cover')}
                              title="为当前文章制作 2.35:1 封面"
                            >
                              <Image size={14} aria-hidden="true" />
                              <span>暂未设置封面</span>
                              <em>去制作</em>
                            </Button>
                          )}

                          <h1 className="studio-preview-title">{activePreviewTitle}</h1>

                          <div className="studio-preview-meta">
                            <span className="studio-preview-author">{previewAuthorLabel}</span>
                            <span className="studio-preview-date">{previewDateLabel}</span>
                            {editPlatform !== 'wechat' && (
                              <span className="studio-preview-platform-tag">
                                {editPlatform === 'toutiao' ? '今日头条' : '小红书'}
                              </span>
                            )}
                          </div>

                          {sanitizedPreviewHtml ? (
                            <div
                              ref={studioPreviewRef}
                              className="studio-preview-content"
                              dangerouslySetInnerHTML={{ __html: sanitizedPreviewHtml }}
                            />
                          ) : (
                            <div className="studio-empty-state">
                              <span className="studio-empty-icon" aria-hidden="true">
                                <BookOpen size={20} />
                              </span>
                              <h3>正文还没有内容</h3>
                              <p>在左侧直接输入文字，右侧会实时渲染公众号阅读效果；也可以先写好目标后生成候选稿。</p>
                              <div className="studio-empty-actions">
                                <Button
                                  variant="plain"
                                  className="editor-btn-secondary"
                                  onClick={openTaskOnLeft}
                                >
                                  填写写作目标
                                </Button>
                                <Button
                                  variant="plain"
                                  className="editor-btn-primary"
                                  onClick={handleGenerate}
                                  disabled={!apiKeyReady}
                                >
                                  <Sparkles size={14} />
                                  <span>生成候选稿</span>
                                </Button>
                              </div>
                            </div>
                          )}
                        </article>
                      </div>

                      <div className="studio-right-footer">
                        <span className="studio-right-footer-note">{previewFooterLabel}</span>
                        <Button
                          variant="plain"
                          className="editor-btn-secondary studio-check-layout-btn"
                          onClick={() => void handlePreview(editPlatform)}
                          disabled={saving}
                        >
                          <Smartphone size={14} />
                          <span>检查排版</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* ── Tab 2: 素材 ── */}
                  {rightTab === 'materials' && (
                    <div className="studio-materials-pane">
                      <div className="studio-materials-header">
                        <h3>写作素材</h3>
                        <div className="studio-materials-header-actions">
                          {materialsSubView === 'library' ? (
                            <>
                              {data.materials.trim() && (
                                <Button
                                  variant="plain"
                                  className="studio-mini-btn"
                                  onClick={handleRefineMaterials}
                                  disabled={refiningMaterials}
                                  title="AI 读取当前素材，整理为结构化格式并去重"
                                >
                                  {refiningMaterials
                                    ? <><span className="task-outline-spin task-outline-spin--dark" />整理中…</>
                                    : <><Sparkles size={12} />AI 整理</>}
                                </Button>
                              )}
                              <Button
                                variant="plain"
                                className="editor-btn-secondary studio-materials-add-btn"
                                onClick={() => setMaterialsSubView('collector')}
                              >
                                <Plus size={14} />
                                <span>添加</span>
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="plain"
                              className="editor-btn-secondary studio-materials-add-btn"
                              onClick={() => setMaterialsSubView('library')}
                            >
                              <ArrowLeft size={14} />
                              <span>返回素材库</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {materialsSubView === 'collector' ? (
                        <div className="studio-materials-collector-wrap">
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
                      ) : (
                        <div className="studio-materials-library">
                          {/* 写作目标摘要块（对齐 Penpot 02 选题与目标） */}
                          <div className="studio-materials-goal-card">
                            <div className="studio-materials-section-head">
                              <span>写作目标</span>
                              <Button
                                variant="plain"
                                className="studio-inline-link"
                                onClick={openTaskOnLeft}
                              >
                                编辑
                              </Button>
                            </div>
                            <p className={taskSummary ? 'studio-materials-goal-text' : 'studio-materials-goal-empty'}>
                              {taskSummary || '尚未填写写作目标，点击「编辑」补充目标读者、篇幅与要求。'}
                            </p>
                          </div>

                          {/* 大纲待确认卡片 */}
                          {pendingOutline !== null && (
                            <div className="outline-confirm-card">
                              <div className="outline-confirm-header">
                                <div className="outline-confirm-title">
                                  <GripVertical size={14} />
                                  AI 生成大纲（可编辑后追加）
                                </div>
                                <Button
                                  variant="plain"
                                  className="outline-confirm-close"
                                  onClick={() => setPendingOutline(null)}
                                  aria-label="关闭大纲"
                                >
                                  ✕
                                </Button>
                              </div>
                              <Textarea
                                className="outline-confirm-editor"
                                value={pendingOutline}
                                onChange={e => setPendingOutline(e.target.value)}
                              />
                              <div className="outline-confirm-actions">
                                <Button variant="plain" className="outline-btn-cancel" onClick={() => setPendingOutline(null)}>
                                  放弃
                                </Button>
                                <Button
                                  variant="plain"
                                  className="outline-btn-apply"
                                  onClick={() => {
                                    const block = `${data.materials.trimEnd() ? '\n\n---\n\n' : ''}## AI 生成大纲\n\n${pendingOutline}`
                                    setData(prev => ({ ...prev, materials: prev.materials.trimEnd() + block }))
                                    setPendingOutline(null)
                                    toast.success('大纲已追加到素材库')
                                  }}
                                >
                                  追加到素材库
                                </Button>
                              </div>
                            </div>
                          )}

                          {/* 本篇素材条清单（有素材时提供结构化速览） */}
                          <div className="studio-materials-list-block">
                            <div className="studio-materials-section-head">
                              <span>本篇素材</span>
                              <span className="studio-materials-count">
                                {materialItems.length > 0 ? `${materialItems.length} 条` : '0 条'}
                              </span>
                            </div>

                            {materialItems.length > 0 && (
                              <ul className="studio-material-rows">
                                {materialItems.slice(0, 6).map((item, index) => (
                                  <li key={`${item.title}-${index}`} className="studio-material-row">
                                    <span className="studio-material-row-icon" aria-hidden="true">
                                      {item.kind === 'link' ? <Newspaper size={14} /> : <FileText size={14} />}
                                    </span>
                                    <div className="studio-material-row-main">
                                      <strong>{item.title}</strong>
                                      <span>{item.meta}</span>
                                    </div>
                                    <Button
                                      variant="plain"
                                      className="studio-inline-link"
                                      onClick={() => materialsEditorRef.current?.focus()}
                                    >
                                      查看
                                    </Button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          {/* 素材原文编辑区 */}
                          <div className="studio-materials-editor-block">
                            <div className="studio-materials-section-head">
                              <label htmlFor="studio-materials-textarea">素材正文</label>
                              <span className="studio-materials-count">{materialsCharCount} 字</span>
                            </div>
                            <Textarea
                              ref={materialsEditorRef}
                              id="studio-materials-textarea"
                              value={data.materials}
                              onChange={e => setData(prev => ({ ...prev, materials: e.target.value }))}
                              placeholder={`粘贴采访记录、数据、链接摘录或个人观点；也可用右上角「+ 添加」直接采集网页和公众号文章。`}
                              className="studio-materials-textarea"
                            />
                          </div>
                        </div>
                      )}

                      <div className="studio-right-footer">
                        <span className="studio-right-footer-note">
                          {materialsCharCount > 0 ? `共 ${materialsCharCount} 字素材` : '点击右上角「+ 添加」采集资料'}
                        </span>
                        <Button
                          variant="plain"
                          className="editor-btn-primary"
                          onClick={handleGenerate}
                          disabled={!apiKeyReady}
                          title={!data.task.trim() ? '将引导您先填写写作目标' : '基于当前目标与素材生成候选稿'}
                        >
                          生成候选稿
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* ── Tab 3: 候选稿 ── */}
                  {rightTab === 'candidates' && (
                    <div className="studio-candidates-pane">
                      <div className="studio-pane-intro">
                        <h3>候选稿工作台</h3>
                        <p>结合写作目标与本篇素材，一次生成多视角候选稿并逐段对比；选定应用前不会覆盖已有正文。</p>
                      </div>

                      <div className="studio-readiness-list">
                        <div className="studio-readiness-row">
                          <span className={`studio-readiness-dot ${data.task.trim() ? 'is-ok' : 'is-warn'}`} />
                          <div className="studio-readiness-body">
                            <strong>写作目标</strong>
                            <span>{data.task.trim() ? `已填写（${taskCharCount} 字）` : '尚未填写，生成前请先补充主题与要求'}</span>
                          </div>
                          <Button variant="plain" className="studio-inline-link" onClick={openTaskOnLeft}>
                            {data.task.trim() ? '修改' : '去填写'}
                          </Button>
                        </div>

                        <div className="studio-readiness-row">
                          <span className={`studio-readiness-dot ${data.materials.trim() ? 'is-ok' : 'is-idle'}`} />
                          <div className="studio-readiness-body">
                            <strong>参考素材</strong>
                            <span>
                              {data.materials.trim()
                                ? `已准备 ${materialItems.length} 条（${materialsCharCount} 字）`
                                : '可选，补充事实与案例可提升成稿准确度'}
                            </span>
                          </div>
                          <Button variant="plain" className="studio-inline-link" onClick={() => selectRightTab('materials')}>
                            {data.materials.trim() ? '查看' : '去添加'}
                          </Button>
                        </div>

                        <div className="studio-readiness-row">
                          <span className={`studio-readiness-dot ${apiKeyReady ? 'is-ok' : 'is-error'}`} />
                          <div className="studio-readiness-body">
                            <strong>AI 写作服务</strong>
                            <span>{apiKeyReady ? '已就绪，可发起流式生成' : '尚未配置平台 AI 模型'}</span>
                          </div>
                          {!apiKeyReady && isAdmin && (
                            <Button variant="plain" className="studio-inline-link" onClick={() => navigate('/admin?tab=ai')}>
                              去配置
                            </Button>
                          )}
                        </div>
                      </div>

                      {(articleCharCount > 0 || toutiaoCharCount > 0) && (
                        <div className="studio-draft-summary">
                          <div className="studio-draft-summary-head">
                            <span>当前稿件状态</span>
                            {workflow.selectedCandidateId && <span className="studio-badge-emerald">已选用候选稿</span>}
                          </div>
                          <div className="studio-draft-metrics">
                            <div>
                              <strong>{articleCharCount.toLocaleString()}</strong>
                              <span>公众号字数</span>
                            </div>
                            <div>
                              <strong>{toutiaoCharCount.toLocaleString()}</strong>
                              <span>今日头条字数</span>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="studio-candidates-cta">
                        <Button
                          variant="plain"
                          className="editor-btn-primary studio-candidates-primary-btn"
                          onClick={handleGenerate}
                          disabled={!apiKeyReady}
                        >
                          <Sparkles size={15} />
                          <span>{data.article.trim() ? '打开候选稿工作台 / 重新生成' : '开始生成候选稿'}</span>
                        </Button>
                        <p className="studio-candidates-hint">
                          快捷键 <code>⌘G</code> 可随时呼出候选稿工作台（当前目标平台：{generationPlatform === 'toutiao' ? '今日头条' : '微信公众号'}）。
                        </p>
                      </div>
                    </div>
                  )}

                  {/* ── Tab 4: 审稿 ── */}
                  {rightTab === 'review' && (
                    <div className="studio-review-pane">
                      {deepseekReady && data.article.trim() && !showReadAloudStrip && (
                        <div className="studio-review-readaloud-card">
                          <DeepSeekReadAloud key={`review-${articleId}`} content={data.article} />
                        </div>
                      )}
                      <ProductionGuidance
                        article={data.article}
                        materials={data.materials}
                        articleToutiao={data.articleToutiao}
                        workflow={workflow}
                        articleId={isLocalArticle ? undefined : articleId}
                        onBeforeFeedback={handleSave}
                        onWorkflow={setWorkflow}
                      />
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

                  {/* ── Tab 5: 封面（直接在双栏内一步制作，无需二次跳转） ── */}
                  {rightTab === 'cover' && (
                    <div className="studio-cover-pane studio-cover-pane--inline">
                      <div className="studio-cover-head">
                        <div>
                          <h3>文章封面</h3>
                          <p>推荐 2.35:1 横版封面，生成后自动同步到草稿推送。</p>
                        </div>
                        <div className="studio-cover-head-actions">
                          <Button
                            variant="plain"
                            className="studio-mini-btn"
                            onClick={() => setActiveTab('library')}
                            title="从图片库选择历史封面"
                          >
                            <LayoutList size={12} />
                            <span>图片库</span>
                          </Button>
                          <Button
                            variant="plain"
                            className="studio-mini-btn"
                            onClick={() => setActiveTab('cover')}
                            title="全屏展开封面工作室"
                          >
                            <span>全屏展开</span>
                          </Button>
                        </div>
                      </div>

                      <div className="studio-cover-inline-generator">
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
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        ) : (
          /* ════════════ FULL-WIDTH STUDIO VIEWS: Publish / Cover / Library ════════════ */
          <div className="editor-fullpage-shell">
            {activeTab === 'publish' && (
              <div className="editor-panel editor-panel--publish">
                <div className="publish-workbench-head">
                  <div className="publish-workbench-title">
                    <h3>排版与草稿</h3>
                    <div className="publish-platform-tabs" role="tablist" aria-label="发布平台" data-onboarding="publish-platforms">
                      {PUBLISH_PLATFORMS.map(platform => {
                        const Icon = platform.icon
                        return (
                          <Button
                            key={platform.id}
                            variant="plain"
                            role="tab"
                            aria-selected={publishPlatform === platform.id}
                            className={`publish-platform-chip ${publishPlatform === platform.id ? 'is-active' : ''}`}
                            onClick={() => selectPublishPlatform(platform.id)}
                          >
                            <Icon size={14} />
                            <span>{platform.label}</span>
                          </Button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="publish-workbench-right">
                    <Button
                      variant="plain"
                      className={`publish-cover-shortcut ${hasCover ? 'is-ready' : ''}`}
                      onClick={() => setActiveTab('cover')}
                      title={hasCover ? '更换文章封面' : '一键制作文章封面'}
                    >
                      {coverImageUrl ? (
                        <img src={coverImageUrl} alt="" className="publish-cover-thumb" />
                      ) : (
                        <Image size={14} aria-hidden="true" />
                      )}
                      <span>{hasCover ? '更换封面' : '制作封面'}</span>
                    </Button>
                    <div className="publish-platform-picker-mobile">
                      <Select
                        label="发布平台"
                        value={publishPlatform}
                        onValueChange={value => selectPublishPlatform(resolvePublishPlatform(value))}
                        options={PUBLISH_PLATFORMS.map(platform => ({ value: platform.id, label: platform.label }))}
                      />
                    </div>
                    <div
                      className={`publish-account-status ${publishAccountConnected ? 'is-ready' : ''}`}
                      data-onboarding="publish-account-status"
                    >
                      <Button
                        variant="plain"
                        onClick={() => navigate('/account')}
                        data-tooltip={publishAccountConnected ? '账号已连接，点击管理公众号与平台账号' : '账号未连接，点击配置'}
                      >
                        {publishAccountConnected ? <Link2 size={14} /> : <Link2Off size={14} />}
                        <span>{publishAccountConnected ? '账号已连接' : '连接账号'}</span>
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="publish-workbench-body" data-onboarding="publish-workbench">
                  {publishContent.trim() ? (
                    <WeChatRenderer
                      content={publishContent}
                      title={publishTitle}
                      articleId={articleId}
                      platformMode={publishPlatform}
                      coverImageUrl={coverImageUrl}
                      onCoverChange={(nextUrl) => {
                        setCoverImageUrl(nextUrl)
                        setHasCover(Boolean(nextUrl))
                      }}
                      onDraftPushed={() => navigate('/drafts')}
                      onTitleChange={nextTitle => {
                        if (publishPlatform === 'xiaohongshu') {
                          setData(prev => ({ ...prev, xiaohongshuTitle: nextTitle }))
                        } else {
                          setData(prev => ({ ...prev, title: nextTitle }))
                        }
                      }}
                      onContentChange={next => {
                        if (publishPlatform === 'toutiao') {
                          setData(prev => ({ ...prev, articleToutiao: next }))
                        } else {
                          setData(prev => ({ ...prev, article: next }))
                        }
                      }}
                    />
                  ) : (
                    <div className="publish-empty">
                      <span className="publish-empty-icon" aria-hidden="true"><BookOpen size={24} /></span>
                      <h3>{publishPlatform === 'toutiao' ? '今日头条版本尚未生成' : '尚未添加正文'}</h3>
                      <p>
                        {publishPlatform === 'toutiao'
                          ? '请先在双栏写作区生成或撰写今日头条版本，再进入排版预览。'
                          : '先在双栏写作区撰写或生成正文内容，再进行排版与草稿推送。'}
                      </p>
                      <div className="publish-empty-actions">
                        <Button
                          variant="plain"
                          className="editor-btn-primary"
                          onClick={() => openArticleOnLeft(publishPlatform)}
                        >
                          <Edit3 size={14} />
                          <span>返回双栏写作</span>
                        </Button>
                        <Button
                          variant="plain"
                          className="editor-btn-secondary"
                          onClick={handleGenerate}
                          disabled={!data.task.trim() || !apiKeyReady}
                        >
                          <Zap size={14} />
                          <span>生成候选稿</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'cover' && (
              <div className="editor-panel editor-panel--studio-full">
                <div className="fullpage-section-head">
                  <div>
                    <h2>封面工作室</h2>
                    <p>{hasCover ? '已有封面，更换后会自动同步到本篇草稿' : 'AI 生成、本地上传或直接粘贴 2.35:1 封面图'}</p>
                  </div>
                  <div className="fullpage-section-actions">
                    <Button variant="plain" className="editor-btn-secondary" onClick={() => setActiveTab('library')}>
                      <LayoutList size={14} />
                      <span>图片库</span>
                    </Button>
                    <Button variant="plain" className="editor-btn-primary" onClick={() => void handlePreview(publishPlatform)}>
                      前往排版与草稿
                    </Button>
                  </div>
                </div>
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
              <div className="editor-panel editor-panel--studio-full">
                <div className="fullpage-section-head">
                  <div>
                    <h2>图片库</h2>
                    <p>选择历史封面或已保存图片，一键设为当前文章封面</p>
                  </div>
                  <div className="fullpage-section-actions">
                    <Button variant="plain" className="editor-btn-secondary" onClick={() => setActiveTab('cover')}>
                      <Image size={14} />
                      <span>生成新封面</span>
                    </Button>
                    <Button variant="plain" className="editor-btn-primary" onClick={() => void handlePreview(publishPlatform)}>
                      前往排版与草稿
                    </Button>
                  </div>
                </div>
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
        )}
      </main>

      {/* ── Modals ── */}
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

      {showVoiceModal && (
        <VoiceDictationModal
          articleId={articleId}
          title={articleTitle}
          deepseekReady={deepseekReady}
          onApplyToMaterials={markdown => {
            setData(prev => ({
              ...prev,
              materials: prev.materials.trimEnd()
                ? `${prev.materials.trimEnd()}\n\n---\n\n${markdown}`
                : markdown,
            }))
            selectRightTab('materials')
          }}
          onApplyToArticle={markdown => {
            setData(prev => ({
              ...prev,
              article: prev.article.trimEnd()
                ? `${prev.article.trimEnd()}\n\n${markdown}`
                : markdown,
            }))
            openArticleOnLeft('wechat')
          }}
          onClose={() => setShowVoiceModal(false)}
        />
      )}

      {showPodcastStudio && (
        <AudioPodcastStudio
          articleId={articleId}
          title={articleTitle}
          content={data.article}
          deepseekReady={deepseekReady}
          onInsertIntroCard={markdownCard => {
            setData(prev => ({
              ...prev,
              article: `${markdownCard}\n\n${prev.article.trimStart()}`,
            }))
            toast.success('已在文章开头插入音频导读摘要卡')
          }}
          onClose={() => setShowPodcastStudio(false)}
        />
      )}

      {showGuide && user && (
        <OnboardingGuide page={guidePage} userId={user.id} run={showGuide} onClose={() => setShowGuide(false)} />
      )}
    </div>
  )
}
