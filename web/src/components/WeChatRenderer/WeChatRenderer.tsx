import { Checkbox, Collapse, Input, Textarea } from "../FormControls/FormControls"
import Button from "../Button/Button"
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { toast } from '../Toast/Toast'
import {
  Copy, Check, Minus, Plus, ExternalLink, Send, Loader2, Image as ImageIcon,
  Settings, Palette, Sparkles, Wand2, Code2, ChevronDown, ClipboardPaste,
  Smartphone, Monitor, Sun, Moon, SlidersHorizontal, Activity, RotateCcw,
  Eye, Layers, ImagePlus,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import MarkdownIt from 'markdown-it'
import { markdownItMath } from '../../utils/mathPlugin'
import { fetchAllTemplates, BUILTIN_TEMPLATES, TemplateItem } from '../../utils/templateStore'
import {
  DEFAULT_WECHAT_TEMPLATE_ID,
  TEMPLATE_CATEGORIES,
  WECHAT_SEMANTIC_BASE_CSS,
  getTemplateCategory,
  type TemplateCategory,
} from '../../../shared/defaultStyleTemplates'
import {
  READING_RHYTHM_PRESETS,
  analyzeWechatReadability,
  buildRhythmOverrideCss,
  insertImageAfterLine,
  loadWechatTypographyOptions,
  saveWechatTypographyOptions,
  type ReadingRhythmPreset,
  type VisualDryZone,
  type WechatTypographyOptions,
} from '../../../shared/wechatTypography'
import { renderWechatMarkdown } from '../../utils/wechatMarkdown'
import { hydrateWechatDiagramsInContainer, rasterizeWechatDiagramsInHtml } from '../../utils/wechatDiagrams'
import { buildWechatExportHtml, copyWechatHtmlToClipboard } from '../../utils/wechatInliner'
import { ImageLibrary } from '../ImageLibrary/ImageLibrary'
import WeChatFeedSimulator from '../WeChatFeedSimulator/WeChatFeedSimulator'
import SocialCardStudio from '../SocialCardStudio/SocialCardStudio'
import VisualCraftModal from '../VisualCraftModal/VisualCraftModal'
import {
  enhanceWechatLayout,
  extractErrorMessage,
  generateCoverImage,
  generateXiaohongshuArticleMetadata,
  publishToutiaoArticle,
  publishXiaohongshuNote,
  pushWechatDraft,
  runArticleVisualQA,
  uploadBase64Image,
  uploadWechatThumb,
  fetchArticle,
  fetchUploadedArticleImages,
  confirmWechatDraft,
  type EnhanceWechatLayoutMode,
  type MultimodalVisualQAResult,
} from '../../utils/apiHelpers'
import type { ArticleWorkflow } from '../../../shared/articleWorkflow'
import { hasXiaohongshuCookies, loadXiaohongshuCookies } from '../../utils/accountBindings'
import { loadAIConfig } from '../../utils/aiConfig'
import { normalizePlatformCookieInput } from '../../utils/platformCookieInput'
import { sanitizeHtml } from '../../utils/sanitizeHtml'
import { trackEvent } from '../../utils/analytics'
import './WeChatRenderer.css'

type PlatformMode = 'wechat' | 'toutiao' | 'xiaohongshu'

interface WeChatRendererProps {
  content: string
  title?: string
  articleId?: string
  platformMode?: PlatformMode
  coverImageUrl?: string | null
  onCoverChange?: (nextUrl: string | null) => void
  onDraftPushed?: (context: { templateId: string }) => void
  onContentChange?: (nextContent: string) => void
  onTitleChange?: (nextTitle: string) => void
}

const ENHANCE_MODES: Array<{ id: EnhanceWechatLayoutMode; label: string; desc: string }> = [
  { id: 'editorial', label: '编辑部专栏', desc: '拆长段 + 关键高亮 + 导读卡' },
  { id: 'deep-read', label: '商业深度', desc: '提炼数据指标条与清晰论点' },
  { id: 'tutorial', label: '实用教程', desc: '步骤清单 + 实用建议/避坑卡' },
  { id: 'story', label: '人文叙事', desc: '克制拆段与金句引文留白' },
]

interface SavedMiniProgramPreset {
  appid: string
  name: string
  path: string
  image: string
}

const SAVED_MP_STORAGE_KEY = 'wechat_saved_miniprograms'

function loadSavedMiniPrograms(): SavedMiniProgramPreset[] {
  try {
    const raw = localStorage.getItem(SAVED_MP_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is SavedMiniProgramPreset =>
        Boolean(item && typeof item === 'object' && typeof (item as SavedMiniProgramPreset).appid === 'string'),
    ).slice(0, 8)
  } catch {
    return []
  }
}

function saveMiniProgramPreset(preset: SavedMiniProgramPreset): SavedMiniProgramPreset[] {
  const existing = loadSavedMiniPrograms().filter(item => item.appid !== preset.appid)
  const next = [preset, ...existing].slice(0, 8)
  try { localStorage.setItem(SAVED_MP_STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  return next
}

const RICH_WECHAT_BLOCKS: Array<{ id: string; label: string; desc: string; snippet: string }> = [
  {
    id: 'compare',
    label: '双栏对比卡',
    desc: '左右并排对照（如 A vs B、误区 vs 现实）',
    snippet: '> [!COMPARE]\n> 方案 A | 方案 B\n> 优势与核心特点一 | 优势与核心特点一\n> 适用人群与边界 | 适用人群与边界',
  },
  {
    id: 'timeline',
    label: '时间轴 / 流程卡',
    desc: '按时间节点或步骤清晰展开',
    snippet: '> [!TIMELINE]\n> 01 | 确认时间窗口 | 先核对截止日期与必要材料\n> 02 | 提交审批与申请 | 按对应归口提交并留存回执\n> 03 | 核验最终凭证 | 结束前一周确认盖章或证明',
  },
  {
    id: 'metrics',
    label: '关键数据指标条',
    desc: '2–3 列大字号核心数字卡',
    snippet: '> [!METRICS]\n> 49 天 | 寒假总时长 | 整整 7 周\n> 3 周 | 节前黄金期 | 最适合集中推进\n> 100% | 微信兼容 | 纯内联表格渲染',
  },
  {
    id: 'fold',
    label: '可折叠延伸卡',
    desc: '默认折叠，点击展开答案或参考资料',
    snippet: '> [!FOLD] 点击展开：补充说明与参考清单\n> 这里填写延伸资料、政策原文或互动答案，默认收起不占屏。',
  },
  {
    id: 'follow',
    label: '文末互动引导卡',
    desc: '克制干净的点赞 / 转发 / 关注收尾卡',
    snippet: '> [!FOLLOW] 觉得这篇有用，欢迎转发给身边的朋友\n> 关注公众号，持续分享一线实操与深度观察。',
  },
  {
    id: 'summary',
    label: '导读摘要卡',
    desc: '放在开头，三句话讲清全文结论',
    snippet: '> [!SUMMARY]\n> 这里放 2–3 句核心结论，让读者 10 秒看懂全文重点。',
  },
]

// ── 主组件 ──────────────────────────────────────────────────────────────────

// ── 今日头条 Cookie 工具函数 ──────────────────────────────────────────────────
const TT_COOKIE_KEY = 'toutiao_cookies'
const XIAOHONGSHU_TEMPLATES = ['简约基础', '清晰明朗', '黑白极简', '优雅几何', '平实叙事', '逻辑结构', '理性现代', '线条复古', '拼接色块', '杂志先锋', '交叉拓扑', '灵感备忘', '手帐书写', '札记集尘', '素雅底纹', '文艺清新', '黄昏手稿', '涂鸦马克', '大图纯享', '轻感明快']

function getTtCookies(): string {
  return localStorage.getItem(TT_COOKIE_KEY) ?? ''
}
function saveTtCookies(raw: string) {
  localStorage.setItem(TT_COOKIE_KEY, raw)
}
function hasTtCookies(): boolean {
  const raw = getTtCookies().trim()
  if (!raw) return false
  try { const arr = JSON.parse(raw); return Array.isArray(arr) && arr.length > 0 } catch { return false }
}

// ── 从 localStorage 读取公众号凭据 ────────────────────────────────────────────
const WX_STORAGE_KEY = 'wechat_credentials'
function getWxHeaders(): Record<string, string> {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return {}
    const { appId, appSecret } = JSON.parse(raw)
    if (!appId || !appSecret) return {}
    return { 'X-Wx-AppId': appId, 'X-Wx-AppSecret': appSecret }
  } catch { return {} }
}
function hasWxCreds(): boolean {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return false
    const { appId, appSecret } = JSON.parse(raw)
    return !!(appId && appSecret)
  } catch { return false }
}

export const WeChatRenderer: React.FC<WeChatRendererProps> = ({ content, title, articleId, platformMode = 'wechat', coverImageUrl: externalCoverUrl, onCoverChange, onDraftPushed, onContentChange, onTitleChange }) => {
  const navigate = useNavigate()

  // 从服务端加载模板，初始用内置副本保证无白屏
  const [templates, setTemplates] = useState<TemplateItem[]>(BUILTIN_TEMPLATES)
  const [templateId, setTemplateId] = useState(DEFAULT_WECHAT_TEMPLATE_ID)
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory | 'all'>('editorial')
  const [editedCss, setEditedCss] = useState(() => (
    BUILTIN_TEMPLATES.find(t => t.id === DEFAULT_WECHAT_TEMPLATE_ID)?.css
    ?? BUILTIN_TEMPLATES[0]?.css
    ?? ''
  ))
  const [cssEditorOpen, setCssEditorOpen] = useState(false)
  const [fontSize, setFontSize] = useState(16)
  const [previewWidthMode, setPreviewWidthMode] = useState<'mobile' | 'desktop'>('mobile')
  const [wechatDarkMode, setWechatDarkMode] = useState(false)
  const [typography, setTypography] = useState<WechatTypographyOptions>(() => loadWechatTypographyOptions())
  const [openPopover, setOpenPopover] = useState<'typography' | 'health' | 'ai' | 'blocks' | null>(null)
  const [blocksTab, setBlocksTab] = useState<'miniprogram' | 'layout'>('miniprogram')
  const [savedMiniPrograms, setSavedMiniPrograms] = useState<SavedMiniProgramPreset[]>(() => loadSavedMiniPrograms())
  const [mpAppId, setMpAppId] = useState('')
  const [mpPath, setMpPath] = useState('pages/index/index')
  const [mpName, setMpName] = useState('')
  const [mpTitle, setMpTitle] = useState('')
  const [mpImage, setMpImage] = useState('')
  const [mpType, setMpType] = useState<'card' | 'text'>('card')
  const [enhanceMode, setEnhanceMode] = useState<EnhanceWechatLayoutMode>('editorial')
  const [enhancingLayout, setEnhancingLayout] = useState(false)
  const [enhancedDraft, setEnhancedDraft] = useState<{ markdown: string; summary: string[] } | null>(null)
  const [showFeedSimulator, setShowFeedSimulator] = useState(false)
  const [showSocialStudio, setShowSocialStudio] = useState(false)
  const [showVisualCraft, setShowVisualCraft] = useState(false)
  const [runningVisualQa, setRunningVisualQa] = useState(false)
  const [visualQaResult, setVisualQaResult] = useState<MultimodalVisualQAResult | null>(null)
  const [fillingDryZoneId, setFillingDryZoneId] = useState<string | null>(null)
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState(false)
  const [ttCopied, setTtCopied] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)

  const updateTypography = useCallback((patch: Partial<WechatTypographyOptions>) => {
    setTypography(prev => {
      const next = { ...prev, ...patch }
      saveWechatTypographyOptions(next)
      return next
    })
  }, [])

  // 推送草稿状态（公众号）
  const [wxBound, setWxBound] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [pushDone, setPushDone] = useState(false)
  const [receipt, setReceipt] = useState<ArticleWorkflow["draftReceipt"]>()
  const [confirmationId, setConfirmationId] = useState("")
  const pushLock = useRef(false)
  const refreshReceipt = useCallback(async () => {
    if (!articleId || articleId.startsWith("local:")) return
    const result = await fetchArticle(articleId)
    setReceipt(result.workflow?.draftReceipt)
  }, [articleId])
  useEffect(() => { void refreshReceipt().catch(() => {}) }, [refreshReceipt])

  // 今日头条：Cookie 配置弹窗 + 自动推送状态
  const [showTtCookieModal, setShowTtCookieModal] = useState(false)
  const [ttCookieDraft, setTtCookieDraft] = useState('')
  const [ttCookieBound, setTtCookieBound] = useState(false)
  const [ttPushing, setTtPushing] = useState(false)
  const [ttPushDone, setTtPushDone] = useState(false)
  // 小红书长文：会话与平台侧卡片配置
  const [xhsBound, setXhsBound] = useState(false)
  const [xhsPushing, setXhsPushing] = useState(false)
  const [xhsGenerating, setXhsGenerating] = useState(false)
  const [xhsPushDone, setXhsPushDone] = useState(false)
  const [xhsSummary, setXhsSummary] = useState('')
  const [xhsFinalTitle, setXhsFinalTitle] = useState(title ?? '')
  const previousTitle = useRef(title ?? '')
  const [xhsTopics, setXhsTopics] = useState<string[]>([])
  const [xhsTemplateName, setXhsTemplateName] = useState(XIAOHONGSHU_TEMPLATES[0])
  const [xhsCoverType, setXhsCoverType] = useState<'with_image' | 'without_image'>('with_image')
  const [xhsShowAuthor, setXhsShowAuthor] = useState(true)
  const [xhsShowReadingTime, setXhsShowReadingTime] = useState(false)
  const [xhsShowSummary, setXhsShowSummary] = useState(true)
  // 今日头条：Chromium 安装状态 + 日志面板
  const [chromiumStatus, setChromiumStatus] = useState<'checking' | 'ready' | 'installing' | 'failed'>('checking')
  const [chromiumMsg, setChromiumMsg] = useState('正在检测浏览器环境...')
  const [showInstallLogs, setShowInstallLogs] = useState(false)
  const [installLogs, setInstallLogs] = useState<string[]>([])

  // 图片库选择器状态
  const [showImageLibrary, setShowImageLibrary] = useState(false)
  // 初始化时优先使用父组件传入的封面，其次从 localStorage 读取（CoverGenerator 粘贴/生成后会写入）
  const [selectedCoverImage, setSelectedCoverImage] = useState<{ id: string; imageUrl: string } | null>(() => {
    if (externalCoverUrl?.trim()) return { id: 'prop', imageUrl: externalCoverUrl.trim() }
    if (!articleId) return null
    try {
      const saved = localStorage.getItem(`cover_image_${articleId}`)
      if (saved) return { id: 'pasted', imageUrl: saved }
    } catch { /* ignore */ }
    return null
  })
  useEffect(() => {
    const trimmed = externalCoverUrl?.trim()
    if (trimmed) {
      setSelectedCoverImage(prev => (prev?.imageUrl === trimmed ? prev : { id: 'prop', imageUrl: trimmed }))
      return
    }
    if (!articleId) {
      setSelectedCoverImage(null)
      return
    }
    try {
      const saved = localStorage.getItem(`cover_image_${articleId}`)
      if (saved) {
        setSelectedCoverImage({ id: 'saved', imageUrl: saved })
        return
      }
    } catch { /* ignore */ }
    setSelectedCoverImage(null)
    if (articleId.startsWith('local:')) return
    let active = true
    fetchUploadedArticleImages(articleId)
      .then(rows => {
        if (!active) return
        const latestCover = rows.find(row => /^cover-/i.test(row.alt))
        if (!latestCover) return
        setSelectedCoverImage({ id: 'uploaded', imageUrl: latestCover.src })
        onCoverChange?.(latestCover.src)
        try { localStorage.setItem(`cover_image_${articleId}`, latestCover.src) } catch { /* ignore */ }
      })
      .catch(() => { /* ignore */ })
    return () => { active = false }
  }, [articleId, externalCoverUrl, onCoverChange])
  // 正文变更时若用户未点应用，保留当前 AI 预览；文章切换时重置 AI 预览
  useEffect(() => {
    setEnhancedDraft(null)
    setVisualQaResult(null)
  }, [articleId])
  // 修改正文、排版或封面后，可以保存新版本；旧回执仍作为历史记录展示。
  useEffect(() => { setPushDone(false) }, [content, enhancedDraft?.markdown, title, templateId, editedCss, fontSize, typography, selectedCoverImage?.imageUrl])

  // 拖拽分栏宽度
  const [sidebarWidth, setSidebarWidth] = useState(260)
  const resizerRef = useRef<HTMLDivElement>(null)
  const isDraggingRef = useRef(false)
  const dragStartXRef = useRef(0)
  const dragStartWidthRef = useRef(0)

  const handleResizerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingRef.current = true
    dragStartXRef.current = e.clientX
    dragStartWidthRef.current = sidebarWidth
    resizerRef.current?.classList.add('dragging')
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current) return
      const delta = e.clientX - dragStartXRef.current
      const newWidth = Math.min(480, Math.max(180, dragStartWidthRef.current + delta))
      setSidebarWidth(newWidth)
    }

    const onMouseUp = () => {
      isDraggingRef.current = false
      resizerRef.current?.classList.remove('dragging')
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
    }

    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
  }, [sidebarWidth])

  // 首次挂载：从 localStorage 检查公众号凭据 + 头条 Cookie 是否存在
  useEffect(() => {
    setWxBound(hasWxCreds())
    setTtCookieBound(hasTtCookies())
    setXhsBound(hasXiaohongshuCookies())
  }, [])

  useEffect(() => {
    const previous = previousTitle.current
    const next = title ?? ''
    // Follow platform titles unless the user has already customized the publish title.
    setXhsFinalTitle(current => !current || current === previous ? next : current)
    previousTitle.current = next
  }, [title])

  useEffect(() => {
    fetchAllTemplates().then(all => {
      setTemplates(all)
      const defaultTemplate = all.find(t => t.id === DEFAULT_WECHAT_TEMPLATE_ID) ?? all[0]
      if (defaultTemplate) {
        setTemplateId(defaultTemplate.id)
        setEditedCss(defaultTemplate.css)
      }
    }).catch(() => { })
  }, [])

  // 监听 StyleEditor 发出的模板更新事件
  useEffect(() => {
    const sync = () => {
      fetchAllTemplates().then(all => {
        setTemplates(all)
        const still = all.find(t => t.id === templateId)
        if (still) {
          setEditedCss(still.css)
        } else {
          const defaultTemplate = all.find(t => t.id === DEFAULT_WECHAT_TEMPLATE_ID) ?? all[0]
          setTemplateId(defaultTemplate?.id ?? DEFAULT_WECHAT_TEMPLATE_ID)
          setEditedCss(defaultTemplate?.css ?? '')
        }
      }).catch(() => { })
    }
    window.addEventListener('wxtemplates-updated', sync)
    return () => window.removeEventListener('wxtemplates-updated', sync)
  }, [templateId])

  const activeContent = enhancedDraft?.markdown ?? content
  const html = useMemo(() => renderWechatMarkdown(activeContent, typography), [activeContent, typography])
  const readability = useMemo(() => analyzeWechatReadability(activeContent), [activeContent])
  const charCount = readability.charCount
  const effectiveCss = useMemo(
    () => `${WECHAT_SEMANTIC_BASE_CSS}\n${editedCss}\n${buildRhythmOverrideCss(typography.rhythmPreset)}`,
    [editedCss, typography.rhythmPreset],
  )
  const activeTemplateAccent = useMemo(
    () => templates.find(t => t.id === templateId)?.accentColor || '#065f46',
    [templates, templateId],
  )
  const filteredTemplates = useMemo(() => {
    if (templateCategory === 'all') return templates
    return templates.filter(t => getTemplateCategory(t.id, t.isBuiltin) === templateCategory)
  }, [templates, templateCategory])
  const categoryCounts = useMemo(() => {
    const counts = Object.fromEntries(
      TEMPLATE_CATEGORIES.map(c => [c.id, 0]),
    ) as Record<TemplateCategory, number>
    counts.custom = 0
    templates.forEach(t => {
      const cat = getTemplateCategory(t.id, t.isBuiltin)
      counts[cat] = (counts[cat] || 0) + 1
    })
    return counts
  }, [templates])
  const enabledEnhanceCount = useMemo(() => (
    [
      typography.panguSpacing,
      typography.smartPunctuation,
      typography.externalLinksToFootnotes,
      typography.autoChapterNumbers,
      typography.multiImageGallery,
      typography.macCodeWindow,
      typography.leadParagraph,
      typography.endColophon,
    ].filter(Boolean).length
  ), [typography])

  // 今日头条：轮询 Chromium 安装状态，直到 ready 或 failed
  useEffect(() => {
    if (platformMode !== 'toutiao') return
    let timer: ReturnType<typeof setInterval> | undefined // eslint-disable-line prefer-const
    const authHeader = { 'Authorization': `Bearer ${localStorage.getItem('auth_token') ?? ''}` }

    const poll = async () => {
      try {
        const r = await fetch('/api/toutiao/status', { headers: authHeader })
        const d = await r.json()
        setChromiumStatus(d.status ?? 'failed')
        setChromiumMsg(d.message ?? '')
        if (d.status === 'ready' || d.status === 'failed') {
          clearInterval(timer)
        }
      } catch {
        // 网络错误忽略，继续轮询
      }
    }

    const fetchLogs = async () => {
      try {
        const r = await fetch('/api/toutiao/install-logs', { headers: authHeader })
        const d = await r.json()
        if (d.lines?.length) setInstallLogs(d.lines)
      } catch { /* 忽略 */ }
    }

    poll()
    fetchLogs()
    timer = setInterval(() => { poll(); fetchLogs() }, 5000)
    return () => clearInterval(timer)
  }, [platformMode])

  // 实时把 CSS 注入到 <head>，驱动预览
  useEffect(() => {
    const id = 'wr-template-style'
    let el = document.getElementById(id) as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = id
      document.head.appendChild(el)
    }
    el.textContent = `#wemd { font-size: ${fontSize}px; }\n${effectiveCss}`
    return () => { if (el) el.textContent = '' }
  }, [effectiveCss, fontSize])

  // 渲染预览中的 Mermaid 流程图与声明式数据柱状图/时间线（自动套用当前刊物主题色）
  useEffect(() => {
    if (!previewRef.current) return
    void hydrateWechatDiagramsInContainer(previewRef.current, activeTemplateAccent)
  }, [html, activeTemplateAccent])

  const uploadDiagramPng = useCallback(async (dataUrl: string, filename: string) => {
    const uploaded = await uploadBase64Image({
      data: dataUrl,
      mimeType: 'image/png',
      originalName: filename,
      articleId: articleId && !articleId.startsWith('local:') ? articleId : undefined,
    })
    return uploaded.url
  }, [articleId])

  const handleFillDryZone = useCallback(async (zone: VisualDryZone) => {
    if (!onContentChange && !enhancedDraft) {
      toast.warn('当前模式不支持直接写回正文')
      return
    }
    setFillingDryZoneId(zone.id)
    try {
      const promptPrefix = selectedCoverImage
        ? '沿用当前文章封面的暖石与刊物摄影质感，画面统一克制无文字：'
        : ''
      const result = await generateCoverImage({
        title: zone.sectionTitle,
        content: zone.excerpt,
        color: activeTemplateAccent,
        customPrompt: `${promptPrefix}${zone.suggestedPrompt}`,
        aiConfig: loadAIConfig(),
      })
      const nextMarkdown = insertImageAfterLine(
        activeContent,
        zone.insertAfterLine,
        result.imageUrl,
        zone.suggestedCaption,
      )
      if (enhancedDraft) {
        setEnhancedDraft({ ...enhancedDraft, markdown: nextMarkdown })
      } else {
        onContentChange?.(nextMarkdown)
      }
      toast.success(`已为「${zone.sectionTitle}」补齐统一画风插图并插入图注`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '一键补图失败，请稍后重试')
    } finally {
      setFillingDryZoneId(null)
    }
  }, [activeContent, activeTemplateAccent, enhancedDraft, onContentChange, selectedCoverImage])

  const handleSelectTemplate = (t: TemplateItem) => {
    setTemplateId(t.id)
    setEditedCss(t.css)
  }

  const handleEnhanceLayout = useCallback(async (modeOverride?: EnhanceWechatLayoutMode) => {
    const source = content?.trim()
    if (!source) {
      toast.warn('正文为空，无法执行 AI 智能排版')
      return
    }
    const targetMode = modeOverride ?? enhanceMode
    setEnhancingLayout(true)
    setOpenPopover(null)
    try {
      const result = await enhanceWechatLayout(
        { content: source, title: title?.trim(), mode: targetMode },
        loadAIConfig(),
      )
      setEnhancedDraft({ markdown: result.enhancedMarkdown, summary: result.summary })
      toast.success('已完成 AI 刊物级版式编排，可预览后一键应用到正文')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'AI 智能排版失败')
    } finally {
      setEnhancingLayout(false)
    }
  }, [content, title, enhanceMode])

  const handleApplyEnhancedDraft = useCallback(() => {
    if (!enhancedDraft) return
    if (onContentChange) {
      onContentChange(enhancedDraft.markdown)
      setEnhancedDraft(null)
      toast.success('已将美化后的版式写回文章正文，记得保存')
    } else {
      toast.info('当前预览已生效，可直接复制排版或推送草稿箱')
    }
  }, [enhancedDraft, onContentChange])

  const handleInsertMarkdownBlock = useCallback((snippet: string, label: string) => {
    if (!onContentChange) {
      toast.warn('当前预览为只读模式，请返回编辑区手动粘贴')
      return
    }
    const base = (enhancedDraft?.markdown ?? content).trimEnd()
    const next = base ? `${base}\n\n${snippet}\n` : `${snippet}\n`
    if (enhancedDraft) {
      setEnhancedDraft({ ...enhancedDraft, markdown: next })
    }
    onContentChange(next)
    setOpenPopover(null)
    toast.success(`已插入「${label}」，可在预览中查看效果`)
  }, [content, enhancedDraft, onContentChange])

  const handleInsertMiniProgram = useCallback(() => {
    const cleanAppId = mpAppId.trim()
    if (!cleanAppId) {
      toast.warn('请先填写已关联小程序的 AppID（例如 wx...）')
      return
    }
    const cleanPath = mpPath.trim() || 'pages/index/index'
    const cleanName = mpName.trim() || '微信小程序'
    const cleanTitle = mpTitle.trim() || cleanName
    const cleanImage = mpImage.trim()
    const lines = [
      '> [!MINIPROGRAM]',
      `> appid: ${cleanAppId}`,
      `> path: ${cleanPath}`,
      `> name: ${cleanName}`,
      `> title: ${cleanTitle}`,
      ...(cleanImage ? [`> image: ${cleanImage}`] : []),
      `> type: ${mpType}`,
    ]
    setSavedMiniPrograms(saveMiniProgramPreset({
      appid: cleanAppId,
      name: cleanName,
      path: cleanPath,
      image: cleanImage,
    }))
    handleInsertMarkdownBlock(lines.join('\n'), mpType === 'card' ? '小程序卡片' : '小程序文字链接')
  }, [mpAppId, mpPath, mpName, mpTitle, mpImage, mpType, handleInsertMarkdownBlock])

  const handleCopy = useCallback(async () => {
    let exportHtml = html
    let convertedDiagrams = 0
    if (html.includes('wx-diagram-block')) {
      setCopying(true)
      try {
        const rasterized = await rasterizeWechatDiagramsInHtml(html, activeTemplateAccent, uploadDiagramPng)
        exportHtml = rasterized.html
        convertedDiagrams = rasterized.convertedCount
      } catch {
        // 单个图表栅格化异常时仍允许复制正文
      } finally {
        setCopying(false)
      }
    }
    const ok = copyWechatHtmlToClipboard(exportHtml, effectiveCss, fontSize)
    if (ok) {
      setCopied(true)
      if (convertedDiagrams > 0) {
        toast.success(`已复制排版（含 ${convertedDiagrams} 张 2× 高清信息图）`)
      }
      setTimeout(() => setCopied(false), 2500)
    } else {
      toast.warn('复制失败，请手动全选 (Ctrl+A) 后复制')
    }
  }, [html, effectiveCss, fontSize, activeTemplateAccent, uploadDiagramPng])

  // 今日头条：复制原始 Markdown
  const handleCopyMarkdown = useCallback(async () => {
    if (!content?.trim()) return

    // 用 markdown-it 把 Markdown 转成 HTML，粘贴到头条编辑器时会识别为富文本
    const mdRenderer = new MarkdownIt({ html: false, breaks: true, linkify: true }).use(markdownItMath)
    const htmlContent = mdRenderer.render(content)

    try {
      // 同时写入 text/html 和 text/plain
      // 头条 ProseMirror 编辑器粘贴时会优先使用 text/html
      const clipItem = new ClipboardItem({
        'text/html': new Blob([htmlContent], { type: 'text/html' }),
        'text/plain': new Blob([content], { type: 'text/plain' }),
      })
      await navigator.clipboard.write([clipItem])
      setTtCopied(true)
      setTimeout(() => setTtCopied(false), 2500)
      toast.success('已复制富文本，打开今日头条编辑器 → 直接 Ctrl+V 粘贴')
    } catch {
      // 降级：只复制纯文本（部分浏览器不支持 ClipboardItem）
      try {
        await navigator.clipboard.writeText(content)
      } catch {
        const ta = document.createElement('textarea')
        ta.value = content
        ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      setTtCopied(true)
      setTimeout(() => setTtCopied(false), 2500)
      toast.success('已复制（纯文本模式），粘贴后格式可能需要手动调整')
    }
  }, [content])

  // 今日头条：保存 Cookie 配置
  const handleSaveTtCookie = useCallback(() => {
    const raw = ttCookieDraft.trim()
    if (!raw) {
      toast.warn('Cookie 不能为空')
      return
    }
    try {
      const normalized = normalizePlatformCookieInput(raw, 'toutiao')
      saveTtCookies(normalized.cookiesJson)
      setTtCookieBound(true)
      setShowTtCookieModal(false)
      toast.success(`已保存 ${normalized.count} 个 Cookie`)
    } catch (error) {
      toast.warn(error instanceof Error ? error.message : '登录信息格式不正确')
    }
  }, [ttCookieDraft])

  const pasteTtCookie = useCallback(async () => {
    if (!navigator.clipboard?.readText) {
      toast.warn('当前浏览器不支持读取剪贴板，请在输入框中直接粘贴')
      return
    }
    try {
      const normalized = normalizePlatformCookieInput(await navigator.clipboard.readText(), 'toutiao')
      setTtCookieDraft(normalized.cookiesJson)
      toast.success(`已识别 ${normalized.count} 个 Cookie`)
    } catch (error) {
      toast.warn(error instanceof Error ? error.message : '剪贴板内容无法识别')
    }
  }, [])

  const handleTtCookiePaste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text')
    try {
      const normalized = normalizePlatformCookieInput(pasted, 'toutiao')
      event.preventDefault()
      setTtCookieDraft(normalized.cookiesJson)
    } catch (error) {
      if (/^\s*curl(?:\s|$)/i.test(pasted)) {
        event.preventDefault()
        toast.warn(error instanceof Error ? error.message : 'cURL 中没有找到 Cookie')
      }
    }
  }, [])

  // 今日头条：自动推送
  const handleTtPublish = useCallback(async () => {
    if (!ttCookieBound) {
      toast.warn('请先配置今日头条 Cookie')
      setShowTtCookieModal(true)
      return
    }
    if (!title?.trim()) {
      toast.warn('文章标题不能为空')
      return
    }
    if (title.trim().length > 30) {
      toast.warn('今日头条标题不能超过 30 个字，请先修改标题')
      return
    }
    if (!content?.trim()) {
      toast.warn('文章内容不能为空')
      return
    }
    setTtPushing(true)
    try {
      // Cookie 放 body 而非 Header，避免 Header 超长导致 fetch 报错
      const cookiesJson = getTtCookies()
      const result = await publishToutiaoArticle({
        title: title.trim(),
        content,
        cookies: cookiesJson,
        coverImageUrl: selectedCoverImage?.imageUrl ?? null,
      })
      setTtPushDone(true)
      trackEvent('article_published', { channel: 'toutiao', success: true })
      toast.success(result.message ?? '文章已发布到今日头条！', {
        duration: 0,
        action: { label: '去头条号', onClick: () => window.open('https://mp.toutiao.com/profile_v4/graphic/articles', '_blank') },
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : '推送失败，请检查网络'
      trackEvent('article_published', { channel: 'toutiao', success: false })
      if (message.includes('Cookie')) {
        toast.error('Cookie 已失效，请重新配置', {
          duration: 0,
          action: { label: '重新配置', onClick: () => setShowTtCookieModal(true) },
        })
      } else {
        toast.error(message)
      }
    } finally {
      setTtPushing(false)
    }
  }, [ttCookieBound, title, content, selectedCoverImage])

  const handleXhsPublish = useCallback(async () => {
    if (!xhsBound) {
      toast.warn('请先在用户页绑定小红书账号', {
        action: { label: '去绑定', onClick: () => navigate('/account') },
      })
      return
    }
    if (!title?.trim() || title.trim().length < 2) {
      toast.warn('小红书长文标题至少需要 2 个字')
      return
    }
    if (!content?.trim()) {
      toast.warn('文章内容为空，无法发布小红书长文')
      return
    }

    setXhsPushing(true)
    try {
      const result = await publishXiaohongshuNote({
        cookies: loadXiaohongshuCookies(),
        contentType: 'article',
        title: title.trim(),
        content,
        imageUrls: [],
        articleOptions: {
          summary: xhsSummary.trim(),
          templateName: xhsTemplateName,
          coverType: xhsCoverType,
          showAuthor: xhsShowAuthor,
          showReadingTime: xhsShowReadingTime,
          showSummary: xhsShowSummary,
          finalTitle: xhsFinalTitle.trim(),
          topics: xhsTopics,
          original: true,
        },
      })
      setXhsPushDone(true)
      trackEvent('article_published', { channel: 'xiaohongshu', success: true })
      const noteUrl = result.noteUrl
      toast.success('文章已同步到小红书长文并完成发布', {
        duration: 0,
        action: noteUrl ? { label: '打开发布页', onClick: () => window.open(noteUrl, '_blank') } : undefined,
      })
    } catch (error) {
      trackEvent('article_published', { channel: 'xiaohongshu', success: false })
      toast.error(error instanceof Error ? error.message : '小红书长文发布失败')
    } finally {
      setXhsPushing(false)
    }
  }, [
    content, navigate, title, xhsBound, xhsCoverType, xhsFinalTitle, xhsShowAuthor,
    xhsShowReadingTime, xhsShowSummary, xhsSummary, xhsTemplateName, xhsTopics,
  ])

  const handleXhsGenerateMetadata = useCallback(async () => {
    if (!title?.trim() || !content?.trim()) {
      toast.warn('标题或正文为空，无法生成小红书发布信息')
      return
    }
    setXhsGenerating(true)
    try {
      const metadata = await generateXiaohongshuArticleMetadata({
        title: title.trim(),
        content,
        aiConfig: loadAIConfig(),
      })
      setXhsFinalTitle(metadata.title)
      setXhsSummary(metadata.summary)
      setXhsTopics(metadata.topics)
      toast.success('已生成发布标题、摘要和话题，可确认后发布')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'AI 生成发布信息失败')
    } finally {
      setXhsGenerating(false)
    }
  }, [content, title])

  // 从 HTML 字符串提取第一张图片的 src
  function extractFirstImageSrc(htmlStr: string): string | null {
    const match = htmlStr.match(/<img[^>]+src=["']([^"']+)["']/i)
    return match ? match[1] : null
  }

  // 推送草稿到公众号草稿箱
  const handlePushDraft = useCallback(async () => {
    if (pushLock.current) return
    if (!wxBound) {
      toast.warn('请先绑定公众号', {
        duration: 2500,
        action: {
          label: '去绑定',
          onClick: () => navigate('/account'),
        },
      })
      return
    }
    if (!title?.trim() || !html?.trim()) {
      toast.warn('标题或内容为空，无法推送草稿')
      return
    }
    pushLock.current = true
    setPushing(true)
    try {
      // 将 Mermaid / Chart 图表自动栅格化为 2× 高清 PNG 并上传托管，突破微信不支持 SVG 的限制
      let preparedHtml = html
      let convertedDiagrams = 0
      if (html.includes('wx-diagram-block')) {
        const rasterized = await rasterizeWechatDiagramsInHtml(html, activeTemplateAccent, uploadDiagramPng)
        preparedHtml = rasterized.html
        convertedDiagrams = rasterized.convertedCount
      }
      // 用零失真内联引擎构建微信草稿 HTML（实体化伪元素 + 过滤冗余边框 + 手机安全边距）
      const inlinedHtml = buildWechatExportHtml(preparedHtml, effectiveCss, fontSize)
      const digest = title.trim()

      // 简单估算 UTF-8 字节数（中文 3 字节，ASCII 1 字节）
      const byteLen = new Blob([inlinedHtml]).size
      if (byteLen > 600_000) {
        toast.warn(`内联样式后 HTML 约 ${Math.round(byteLen / 1024)}KB，可能超出微信限制，仍尝试推送…`)
      }

      // 优先使用用户从图片库选择的封面，其次尝试提取文章内容中的第一张图片
      let thumb_media_id: string | undefined
      let coverImageUrl: string | undefined

      if (selectedCoverImage) {
        // 使用用户选择的图片库图片
        coverImageUrl = selectedCoverImage.imageUrl
      } else {
        // 尝试从文章内容中提取第一张图片
        const firstImgSrc = extractFirstImageSrc(html)
        if (firstImgSrc) {
          coverImageUrl = firstImgSrc
        }
      }

      if (coverImageUrl) {
        try {
          thumb_media_id = await uploadWechatThumb(coverImageUrl, getWxHeaders())
        } catch (error) {
          toast.warn(`封面图上传失败，将使用默认白色封面：${error instanceof Error ? error.message : ''}`)
        }
      }

      const d = await pushWechatDraft({
        title: title.trim(),
        content: inlinedHtml,
        digest,
        thumbMediaId: thumb_media_id,
        articleId: articleId && !articleId.startsWith("local:") ? articleId : undefined,
        sourceArticle: activeContent,
        templateId,
        coverImageUrl,
      }, getWxHeaders())
      setPushDone(true)
      trackEvent('article_published', { channel: 'wechat_draft', success: true })
      onDraftPushed?.({ templateId })
      if (Array.isArray(d.failed_images) && d.failed_images.length > 0) {
        toast.warn(`有 ${d.failed_images.length} 张正文图片未能转存到微信，发布后可能仍不显示`, { duration: 5000 })
      } else if ((d.rewritten_images ?? 0) > 0 || convertedDiagrams > 0) {
        const diagramNote = convertedDiagrams > 0 ? `（含 ${convertedDiagrams} 张 2× 高清图表）` : ''
        toast.success(`正文图片已同步到微信，共处理 ${d.rewritten_images ?? convertedDiagrams} 张${diagramNote}`, { duration: 2500 })
      }
      // 推送成功后显示带跳转链接的提示
      toast.success('草稿已推送到微信！点击前往公众平台发布', {
        duration: 0, // 不自动消失
        action: {
          label: '去发布',
          onClick: () => window.open('https://mp.weixin.qq.com', '_blank'),
        },
      })
    } catch (e) {
      trackEvent('article_published', { channel: 'wechat_draft', success: false })
      toast.error(e instanceof Error ? e.message : '推送失败')
    } finally {
      pushLock.current = false
      setPushing(false)
      void refreshReceipt().catch(() => {})
    }
  }, [html, effectiveCss, fontSize, title, activeContent, selectedCoverImage, onDraftPushed, navigate, templateId, wxBound, articleId, refreshReceipt, activeTemplateAccent, uploadDiagramPng])

  const confirmReceipt = async (confirmedAbsent = false) => {
    if (!articleId || pushing) return
    if (confirmedAbsent && !window.confirm("请先检查微信草稿箱。确认没有本次草稿后才允许重试，继续吗？")) return
    setPushing(true)
    try {
      const result = await confirmWechatDraft(articleId, confirmedAbsent ? { confirmedAbsent } : { mediaId: confirmationId }, getWxHeaders())
      setReceipt(result.draftReceipt)
      if (!confirmedAbsent) onDraftPushed?.({ templateId })
      toast.success(confirmedAbsent ? "已记录核对结果，可以重试" : "已确认微信草稿")
    } catch { toast.error("未能核对草稿，请检查 media_id 和公众号绑定") }
    finally { setPushing(false) }
  }

  // 空状态
  if (!content?.trim()) {
    return (
      <div className="wr-root">
        <div className="wr-empty">
          <div className="wr-empty-icon">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <path d="M8 12h8M8 8h5M8 16h6" />
            </svg>
          </div>
          <p className="wr-empty-title">暂无文章内容</p>
          <p className="wr-empty-desc">在「文章内容」标签页生成或编写文章后，此处自动渲染</p>
        </div>
      </div>
    )
  }

  return (
    <div className="wr-root">
      {/* ── 公众号模式 ── */}
      {platformMode === 'wechat' && (
        <>
          {receipt && <div className="wr-receipt" role="status">
            {receipt.status === "succeeded" ? <>
              <Check size={14} /><span>最近一次已保存到微信草稿箱 · {new Date(receipt.at).toLocaleString()}</span>
              <a href="/drafts">查看微信草稿</a>
              <Collapse className="wr-receipt-details" label="回执详情">
                <code>{receipt.mediaId}</code>
              </Collapse>
            </>
              : receipt.status === "failed" ? "上次推送未成功，可以重试。" : <>
                上次请求的结果尚未确认。请先打开<a href="/drafts" target="_blank" rel="noreferrer">微信草稿箱</a>核对。
                <Input className="wr-receipt-input" aria-label="草稿 media_id" value={confirmationId} onChange={event => setConfirmationId(event.target.value)} placeholder="已找到草稿的 media_id" />
                <Button variant="secondary" className="wr-receipt-btn" disabled={pushing || !confirmationId.trim()} onClick={() => void confirmReceipt()}>核对回执</Button>
                <Button variant="secondary" className="wr-receipt-btn" disabled={pushing} onClick={() => void confirmReceipt(true)}>已核对，草稿未生成</Button>
              </>}
          </div>}
          {/* 顶部排版控制台 */}
          <div className="wr-toolbar">
            <div className="wr-toolbar-left">
              {/* 字号控制 */}
              <div className="wr-fontsize">
                <Button variant="plain" className="wr-fontsize-btn" onClick={() => setFontSize(s => Math.max(13, s - 1))} title="减小字号">
                  <Minus size={11} />
                </Button>
                <span className="wr-fontsize-value">{fontSize}px</span>
                <Button variant="plain" className="wr-fontsize-btn" onClick={() => setFontSize(s => Math.min(20, s + 1))} title="增大字号">
                  <Plus size={11} />
                </Button>
              </div>

              {/* 阅读节奏分段 */}
              <div className="wr-segmented" role="group" aria-label="阅读节奏">
                {(['compact', 'editorial', 'airy'] as ReadingRhythmPreset[]).map(preset => (
                  <Button
                    key={preset}
                    variant="plain"
                    className={`wr-seg-btn ${typography.rhythmPreset === preset ? 'is-active' : ''}`}
                    onClick={() => updateTypography({ rhythmPreset: preset })}
                    title={READING_RHYTHM_PRESETS[preset].desc}
                  >
                    {preset === 'compact' ? '紧凑' : preset === 'editorial' ? '标准' : '疏朗'}
                  </Button>
                ))}
              </div>

              {/* 手机 375px / 宽屏 600px 切换 */}
              <div className="wr-segmented" role="group" aria-label="预览视口">
                <Button
                  variant="plain"
                  className={`wr-seg-btn ${previewWidthMode === 'mobile' ? 'is-active' : ''}`}
                  onClick={() => setPreviewWidthMode('mobile')}
                  title="微信手机实机宽度（375px）"
                >
                  <Smartphone size={12} />
                  <span>375px</span>
                </Button>
                <Button
                  variant="plain"
                  className={`wr-seg-btn ${previewWidthMode === 'desktop' ? 'is-active' : ''}`}
                  onClick={() => setPreviewWidthMode('desktop')}
                  title="桌面宽屏预览（600px）"
                >
                  <Monitor size={12} />
                  <span>宽屏</span>
                </Button>
              </div>

              {/* 微信深色模式模拟 */}
              <Button
                variant="plain"
                className={`wr-tool-pill ${wechatDarkMode ? 'is-active' : ''}`}
                onClick={() => setWechatDarkMode(dark => !dark)}
                title="模拟微信深色模式下的可读性"
              >
                {wechatDarkMode ? <Moon size={13} /> : <Sun size={13} />}
                <span>{wechatDarkMode ? '深色模拟' : '浅色'}</span>
              </Button>

              <span className="wr-stat">{charCount.toLocaleString()} 字 · 约 {readability.readingMinutes} 分钟</span>
            </div>

            <div className="wr-toolbar-controls">
              {/* 微排版增强选项 */}
              <div className="wr-popover-anchor">
                <Button
                  variant="plain"
                  className={`wr-tool-pill ${openPopover === 'typography' ? 'is-active' : ''}`}
                  onClick={() => setOpenPopover(p => p === 'typography' ? null : 'typography')}
                  aria-expanded={openPopover === 'typography'}
                >
                  <SlidersHorizontal size={13} />
                  <span>微排版</span>
                  <span className="wr-pill-badge">{enabledEnhanceCount}</span>
                </Button>
                {openPopover === 'typography' && (
                  <div className="wr-popover-card wr-popover-card--wide" role="dialog" aria-label="微排版增强设置">
                    <div className="wr-popover-head">
                      <strong>中文微排版与组件增强</strong>
                      <span>实时生效，同步到复制与草稿箱</span>
                    </div>
                    <div className="wr-typo-checks">
                      <Checkbox checked={typography.panguSpacing} onCheckedChange={v => updateTypography({ panguSpacing: Boolean(v) })}>
                        盘古之白（中英/数字自动细间距）
                      </Checkbox>
                      <Checkbox checked={typography.smartPunctuation} onCheckedChange={v => updateTypography({ smartPunctuation: Boolean(v) })}>
                        中文标点微调（破折号/省略号/弯引号）
                      </Checkbox>
                      <Checkbox checked={typography.externalLinksToFootnotes} onCheckedChange={v => updateTypography({ externalLinksToFootnotes: Boolean(v) })}>
                        站外链接自动转文末「参考资料」脚注
                      </Checkbox>
                      <Checkbox checked={typography.autoChapterNumbers} onCheckedChange={v => updateTypography({ autoChapterNumbers: Boolean(v) })}>
                        H2 自动生成真实 DOM 章节序标（01/02）
                      </Checkbox>
                      <Checkbox checked={typography.multiImageGallery} onCheckedChange={v => updateTypography({ multiImageGallery: Boolean(v) })}>
                        连续多图自动升级双图并排 / 横滑相册
                      </Checkbox>
                      <Checkbox checked={typography.macCodeWindow} onCheckedChange={v => updateTypography({ macCodeWindow: Boolean(v) })}>
                        Mac 风格代码顶栏与完整语法高亮
                      </Checkbox>
                      <Checkbox checked={typography.leadParagraph} onCheckedChange={v => updateTypography({ leadParagraph: Boolean(v) })}>
                        首段短导语自动卡片化
                      </Checkbox>
                      <Checkbox checked={typography.endColophon} onCheckedChange={v => updateTypography({ endColophon: Boolean(v) })}>
                        文末追加极简 — END — 刊物尾标
                      </Checkbox>
                    </div>
                  </div>
                )}
              </div>

              {/* 手机端阅读体检 */}
              <div className="wr-popover-anchor">
                <Button
                  variant="plain"
                  className={`wr-tool-pill wr-health-pill ${openPopover === 'health' ? 'is-active' : ''} ${readability.score < 80 ? 'is-warn' : ''}`}
                  onClick={() => setOpenPopover(p => p === 'health' ? null : 'health')}
                  aria-expanded={openPopover === 'health'}
                >
                  <Activity size={13} />
                  <span>阅读体检 {readability.score}分</span>
                </Button>
                {openPopover === 'health' && (
                  <div className="wr-popover-card wr-popover-card--wide" role="dialog" aria-label="手机阅读体检报告">
                    <div className="wr-popover-head">
                      <strong>手机端阅读节奏体检</strong>
                      <span className={`wr-health-score ${readability.score >= 85 ? 'is-good' : 'is-warn'}`}>{readability.score} / 100</span>
                    </div>
                    <div className="wr-health-metrics">
                      <div><strong>{readability.longParagraphs.length}</strong><span>超长段(&gt;110字)</span></div>
                      <div><strong>{readability.dryZones.length}</strong><span>视觉干涸区</span></div>
                      <div><strong>{readability.externalLinkCount}</strong><span>已转脚注外链</span></div>
                      <div><strong>{readability.imageGalleryGroups}</strong><span>自动画廊组</span></div>
                    </div>
                    <ul className="wr-health-tips">
                      {readability.tips.map((tip, idx) => <li key={idx}>{tip}</li>)}
                    </ul>
                    {readability.dryZones.length > 0 && (
                      <div className="wr-health-dry-list">
                        <p className="wr-health-sub">视觉干涸区（超过 480 字无配图）：</p>
                        {readability.dryZones.slice(0, 3).map(zone => (
                          <div key={zone.id} className="wr-health-dry-item">
                            <div className="wr-health-dry-copy">
                              <span>{zone.sectionTitle} · {zone.charCount} 字</span>
                              <p>{zone.excerpt}</p>
                            </div>
                            <Button
                              variant="secondary"
                              className="wr-dry-fill-btn"
                              disabled={Boolean(fillingDryZoneId) || (!onContentChange && !enhancedDraft)}
                              onClick={() => void handleFillDryZone(zone)}
                            >
                              {fillingDryZoneId === zone.id ? <Loader2 size={12} className="wr-spin" /> : <ImagePlus size={12} />}
                              <span>{fillingDryZoneId === zone.id ? '补图中…' : '一键补图'}</span>
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {readability.longParagraphs.length > 0 && (
                      <div className="wr-health-long-list">
                        <p className="wr-health-sub">超长段落定位：</p>
                        {readability.longParagraphs.slice(0, 3).map(item => (
                          <div key={item.index} className="wr-health-long-item">
                            <span>第 {item.index} 段 · {item.length} 字</span>
                            <p>{item.preview}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="wr-visual-qa-box">
                      <div className="wr-visual-qa-head">
                        <span>多模态视觉体检</span>
                        <Button
                          variant="secondary"
                          className="wr-dry-fill-btn"
                          disabled={runningVisualQa || !html.trim()}
                          onClick={async () => {
                            setRunningVisualQa(true)
                            try {
                              const data = await runArticleVisualQA(articleId || 'draft', {
                                title: title || '',
                                html,
                                aiConfig: loadAIConfig() as unknown as Record<string, unknown>,
                              })
                              setVisualQaResult(data)
                              if (!data.visionEnabled) {
                                toast.info(data.verdict)
                              } else {
                                toast.success(`多模态看图体检完成：${data.overallScore} 分`)
                              }
                            } catch (err) {
                              toast.error(extractErrorMessage(err, '多模态视觉体检失败'))
                            } finally {
                              setRunningVisualQa(false)
                            }
                          }}
                        >
                          {runningVisualQa ? <Loader2 size={12} className="wr-spin" /> : <Eye size={12} />}
                          <span>{runningVisualQa ? '看图审视中…' : visualQaResult ? '重新看图体检' : '看图体检'}</span>
                        </Button>
                      </div>
                      {visualQaResult && (
                        <div className="wr-visual-qa-report">
                          <p className="wr-visual-qa-verdict">
                            {visualQaResult.visionEnabled && <strong>{visualQaResult.overallScore} 分 · </strong>}
                            {visualQaResult.verdict}
                          </p>
                          {visualQaResult.visionEnabled && (
                            <div className="wr-visual-qa-dims">
                              <span>排版呼吸 <b>{visualQaResult.dimensions.typography}</b></span>
                              <span>图文节奏 <b>{visualQaResult.dimensions.visualRhythm}</b></span>
                              <span>手机可读 <b>{visualQaResult.dimensions.mobileReadability}</b></span>
                              <span>首屏抓力 <b>{visualQaResult.dimensions.coverImpact}</b></span>
                            </div>
                          )}
                          {visualQaResult.issues.length > 0 && (
                            <ul className="wr-visual-qa-issues">
                              {visualQaResult.issues.slice(0, 4).map((issue, idx) => (
                                <li key={idx} data-severity={issue.severity}>
                                  <strong>{issue.area}：</strong>{issue.problem} — <em>{issue.suggestion}</em>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* AI 定制信息图工坊（HTML+SVG 生成 → 2× 渲染 → DeepSeek 视觉自检修复） */}
              <Button
                variant="plain"
                className="wr-tool-pill"
                onClick={() => {
                  setOpenPopover(null)
                  setShowVisualCraft(true)
                }}
                title="DeepSeek V4.1 定制刊物级信息图、架构图与对比卡，离线 2× 渲染并自动视觉自检修复"
              >
                <Wand2 size={13} />
                <span>信息图工坊</span>
              </Button>

              {/* 微信 3 场景实机信息流模拟 & 标题实验室 */}
              <Button
                variant="plain"
                className="wr-tool-pill"
                onClick={() => {
                  setOpenPopover(null)
                  setShowFeedSimulator(true)
                }}
                title="模拟订阅号头条 2.35:1 / 次条 1:1 / 朋友圈转发与 AI 标题对比"
              >
                <Eye size={13} />
                <span>信息流模拟</span>
              </Button>

              {/* 小红书 3:4 杂志滑卡 & 朋友圈金句海报工坊 */}
              <Button
                variant="plain"
                className="wr-tool-pill"
                onClick={() => {
                  setOpenPopover(null)
                  setShowSocialStudio(true)
                }}
                title="一键生成小红书 3:4 杂志图集与朋友圈金句海报"
              >
                <Layers size={13} />
                <span>社媒出图</span>
              </Button>

              {/* 插入小程序与高级微信排版组件 */}
              {onContentChange && (
                <div className="wr-popover-anchor">
                  <Button
                    variant="plain"
                    className={`wr-tool-pill ${openPopover === 'blocks' ? 'is-active' : ''}`}
                    onClick={() => setOpenPopover(p => p === 'blocks' ? null : 'blocks')}
                    aria-expanded={openPopover === 'blocks'}
                    title="插入小程序卡片或微信原生高级排版组件"
                  >
                    <Plus size={13} />
                    <span>组件</span>
                  </Button>
                  {openPopover === 'blocks' && (
                    <div className="wr-popover-card wr-popover-card--wide wr-blocks-popover" role="dialog" aria-label="插入小程序与排版组件">
                      <div className="wr-blocks-tabs" role="tablist">
                        <Button
                          variant="plain"
                          role="tab"
                          aria-selected={blocksTab === 'miniprogram'}
                          className={`wr-blocks-tab ${blocksTab === 'miniprogram' ? 'is-active' : ''}`}
                          onClick={() => setBlocksTab('miniprogram')}
                        >
                          插入小程序
                        </Button>
                        <Button
                          variant="plain"
                          role="tab"
                          aria-selected={blocksTab === 'layout'}
                          className={`wr-blocks-tab ${blocksTab === 'layout' ? 'is-active' : ''}`}
                          onClick={() => setBlocksTab('layout')}
                        >
                          高级排版组件
                        </Button>
                      </div>

                      {blocksTab === 'miniprogram' ? (
                        <div className="wr-mp-form">
                          {savedMiniPrograms.length > 0 && (
                            <div className="wr-mp-presets">
                              <span className="wr-mp-presets-label">常用小程序：</span>
                              <div className="wr-mp-preset-chips">
                                {savedMiniPrograms.map(preset => (
                                  <Button
                                    key={preset.appid}
                                    variant="plain"
                                    className="wr-mp-preset-chip"
                                    onClick={() => {
                                      setMpAppId(preset.appid)
                                      setMpName(preset.name)
                                      setMpPath(preset.path)
                                      setMpImage(preset.image)
                                    }}
                                  >
                                    {preset.name || preset.appid}
                                  </Button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="wr-mp-type-row">
                            <Button
                              variant="plain"
                              className={`wr-mp-type-btn ${mpType === 'card' ? 'is-active' : ''}`}
                              onClick={() => setMpType('card')}
                            >
                              小程序卡片
                            </Button>
                            <Button
                              variant="plain"
                              className={`wr-mp-type-btn ${mpType === 'text' ? 'is-active' : ''}`}
                              onClick={() => setMpType('text')}
                            >
                              文字链接
                            </Button>
                          </div>

                          <label className="wr-mp-field">
                            <span>小程序 AppID *</span>
                            <Input
                              value={mpAppId}
                              onChange={e => setMpAppId(e.target.value)}
                              placeholder="wx1234567890abcdef（需已在公众号后台关联）"
                            />
                          </label>
                          <label className="wr-mp-field">
                            <span>小程序名称</span>
                            <Input
                              value={mpName}
                              onChange={e => setMpName(e.target.value)}
                              placeholder="例如：广大小助手"
                            />
                          </label>
                          <label className="wr-mp-field">
                            <span>展示标题</span>
                            <Input
                              value={mpTitle}
                              onChange={e => setMpTitle(e.target.value)}
                              placeholder="例如：点击查看寒假实习报名入口"
                            />
                          </label>
                          <label className="wr-mp-field">
                            <span>页面路径</span>
                            <Input
                              value={mpPath}
                              onChange={e => setMpPath(e.target.value)}
                              placeholder="pages/index/index"
                            />
                          </label>
                          {mpType === 'card' && (
                            <label className="wr-mp-field">
                              <span>卡片封面图链接（可选，推送时自动转存微信图床）</span>
                              <Input
                                value={mpImage}
                                onChange={e => setMpImage(e.target.value)}
                                placeholder="/api/images/uploads/... 或 https://..."
                              />
                            </label>
                          )}
                          <div className="wr-popover-actions">
                            <Button variant="brand" onClick={handleInsertMiniProgram}>
                              <Plus size={14} />
                              插入到文章末尾
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="wr-ai-mode-list">
                          {RICH_WECHAT_BLOCKS.map(block => (
                            <Button
                              key={block.id}
                              variant="plain"
                              className="wr-ai-mode-item"
                              onClick={() => handleInsertMarkdownBlock(block.snippet, block.label)}
                            >
                              <strong>{block.label}</strong>
                              <span>{block.desc}</span>
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* AI 智能版式编排 */}
              <div className="wr-popover-anchor">
                <Button
                  variant="plain"
                  className={`wr-ai-layout-btn ${openPopover === 'ai' || enhancedDraft ? 'is-active' : ''}`}
                  onClick={() => setOpenPopover(p => p === 'ai' ? null : 'ai')}
                  disabled={enhancingLayout}
                  aria-expanded={openPopover === 'ai'}
                >
                  {enhancingLayout ? <Loader2 size={13} className="wr-spin" /> : <Sparkles size={13} />}
                  <span>{enhancingLayout ? 'AI 编排中…' : 'AI 智能排版'}</span>
                </Button>
                {openPopover === 'ai' && (
                  <div className="wr-popover-card wr-popover-card--wide" role="dialog" aria-label="AI 智能版式编排">
                    <div className="wr-popover-head">
                      <strong>AI 刊物级版式编排</strong>
                      <span>不改事实、不丢图，仅优化结构节奏</span>
                    </div>
                    <div className="wr-ai-mode-list">
                      {ENHANCE_MODES.map(m => (
                        <Button
                          key={m.id}
                          variant="plain"
                          className={`wr-ai-mode-item ${enhanceMode === m.id ? 'is-active' : ''}`}
                          onClick={() => setEnhanceMode(m.id)}
                        >
                          <strong>{m.label}</strong>
                          <span>{m.desc}</span>
                        </Button>
                      ))}
                    </div>
                    <div className="wr-popover-actions">
                      <Button
                        variant="brand"
                        onClick={() => void handleEnhanceLayout()}
                        disabled={enhancingLayout}
                      >
                        <Wand2 size={14} />
                        立即美化当前文章
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* AI 智能排版预览横幅 */}
          {enhancedDraft && (
            <div className="wr-ai-banner" role="status">
              <div className="wr-ai-banner-info">
                <span className="wr-ai-banner-tag"><Sparkles size={12} /> AI 版式编排预览中</span>
                <div className="wr-ai-banner-chips">
                  {enhancedDraft.summary.map((s, i) => <span key={i} className="wr-ai-banner-chip">{s}</span>)}
                </div>
              </div>
              <div className="wr-ai-banner-actions">
                <Button variant="secondary" onClick={() => setEnhancedDraft(null)}>
                  <RotateCcw size={13} />
                  撤回原稿
                </Button>
                {onContentChange && (
                  <Button variant="brand" onClick={handleApplyEnhancedDraft}>
                    <Check size={13} />
                    应用到正文
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* 图片库选择器（浮层） */}
          {showImageLibrary && (
            <div className="wr-image-library-modal">
              <div className="wr-image-library-overlay" onClick={() => setShowImageLibrary(false)} />
              <div className="wr-image-library-panel">
                <div className="wr-image-library-header">
                  <h3>选择推文封面</h3>
                  <Button variant="plain"
                    className="wr-image-library-close"
                    onClick={() => setShowImageLibrary(false)}
                    title="关闭"
                  >
                    ✕
                  </Button>
                </div>
                <div className="wr-image-library-content">
                  <ImageLibrary
                    selectedImageUrl={selectedCoverImage?.imageUrl}
                    onImageSelect={(image) => {
                      setSelectedCoverImage({ id: image.id, imageUrl: image.imageUrl })
                      onCoverChange?.(image.imageUrl)
                      if (articleId) {
                        try { localStorage.setItem(`cover_image_${articleId}`, image.imageUrl) } catch { /* quota exceeded */ }
                      }
                      setShowImageLibrary(false)
                      toast.success('已选择封面图片')
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 主体：左侧模板 + 拖拽条 + 右侧预览 */}
          <div className="wr-main">
            {/* 左侧边栏 */}
            <div className="wr-sidebar" style={{ width: sidebarWidth }}>
              <div className="wr-sidebar-header">
                <p className="wr-sidebar-section-label">样式模板</p>
                <Button variant="plain"
                  className="wr-manage-styles-btn"
                  onClick={() => navigate('/styles')}
                  title="管理样式模板"
                >
                  <ExternalLink size={12} />
                  管理
                </Button>
              </div>
              <div className="wr-cat-tabs" role="tablist" aria-label="样式分组">
                {TEMPLATE_CATEGORIES.filter(cat => cat.id !== 'custom' || categoryCounts.custom > 0).map(cat => (
                  <Button
                    key={cat.id}
                    variant="plain"
                    role="tab"
                    aria-selected={templateCategory === cat.id}
                    className={`wr-cat-tab ${templateCategory === cat.id ? 'is-active' : ''}`}
                    onClick={() => setTemplateCategory(cat.id)}
                  >
                    <span>{cat.label}</span>
                    <em>{categoryCounts[cat.id]}</em>
                  </Button>
                ))}
                <Button
                  variant="plain"
                  role="tab"
                  aria-selected={templateCategory === 'all'}
                  className={`wr-cat-tab ${templateCategory === 'all' ? 'is-active' : ''}`}
                  onClick={() => setTemplateCategory('all')}
                >
                  <span>全部</span>
                  <em>{templates.length}</em>
                </Button>
              </div>
              <div className="wr-template-list">
                {filteredTemplates.map(t => (
                  <Button variant="plain"
                    key={t.id}
                    className={`wr-tmpl-item ${templateId === t.id ? 'active' : ''}`}
                    onClick={() => handleSelectTemplate(t)}
                  >
                    <span className="wr-tmpl-dot" style={{ background: t.accentColor }} />
                    <div className="wr-tmpl-info">
                      <span className="wr-tmpl-name">
                        {t.name}
                        {t.id === DEFAULT_WECHAT_TEMPLATE_ID && <span className="wr-default-badge">旗舰</span>}
                      </span>
                      <span className="wr-tmpl-desc">{t.desc}</span>
                    </div>
                    {templateId === t.id && <span className="wr-tmpl-check"><Check size={12} /></span>}
                  </Button>
                ))}
              </div>

              <div className={`wr-css-editor-wrap${cssEditorOpen ? ' is-open' : ''}`}>
                <Button variant="plain" className="wr-css-editor-toggle" onClick={() => setCssEditorOpen(open => !open)}>
                  <Code2 size={13} />
                  <span>高级 CSS</span>
                  <span className="wr-css-hint">实时预览</span>
                  <ChevronDown size={13} className="wr-css-chevron" />
                </Button>
                {cssEditorOpen ? (
                  <Textarea
                    className="wr-css-textarea"
                    value={editedCss}
                    onChange={e => { setEditedCss(e.target.value); setTemplateId('custom') }}
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                  />
                ) : (
                  <p className="wr-css-editor-summary">选择模板即可预览；需要微调时再展开 CSS。</p>
                )}
              </div>
            </div>

            {/* 拖拽手柄 */}
            <div
              className="wr-resizer"
              ref={resizerRef}
              onMouseDown={handleResizerMouseDown}
              title="拖拽调整宽度"
            />

            {/* 右侧预览 */}
            <div className={`wr-preview ${wechatDarkMode ? 'is-wechat-dark-bg' : ''}`} onClick={() => { if (openPopover) setOpenPopover(null) }}>
              <div className={`wr-article-card ${previewWidthMode === 'mobile' ? 'is-mobile-frame' : ''} ${wechatDarkMode ? 'is-wechat-dark' : ''}`}>
                {previewWidthMode === 'mobile' && (
                  <div className="wr-phone-statusbar" aria-hidden="true">
                    <span>09:41</span>
                    <span className="wr-phone-pill">微信实机 · 375px{wechatDarkMode ? ' · 深色模式' : ''}</span>
                    <span>5G</span>
                  </div>
                )}
                {title && (
                  <div className="wr-article-header">
                    <h2 className="wr-article-title">{title}</h2>
                    <div className="wr-article-meta">
                      <span className="wr-article-account">公众号原创</span>
                      <span>{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</span>
                      <span>约 {readability.readingMinutes} 分钟读完</span>
                    </div>
                  </div>
                )}
                <div
                  id="wemd"
                  ref={previewRef}
                  dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }}
                />
              </div>
            </div>
          </div>
          <footer className="wr-publish-dock">
            <span className="wr-publish-note" tabIndex={0} data-tooltip="这里保存排版与封面到微信草稿箱，最终发布在草稿箱中操作">微信草稿</span>
            <div className="wr-toolbar-right">
              <Button variant="plain" className={`wr-copy-btn ${copied ? 'success' : ''}`} onClick={() => void handleCopy()} disabled={copying}>
                {copying ? <Loader2 size={15} className="wr-spin" /> : copied ? <Check size={15} /> : <Copy size={15} />}
                {copying ? '图表转高清图中...' : copied ? '已复制' : '复制排版'}
              </Button>
              <Button variant="plain"
                className={`wr-cover-btn ${selectedCoverImage ? 'selected' : ''}`}
                onClick={() => setShowImageLibrary(!showImageLibrary)}
                title="从图片库选择或更换封面"
              >
                {selectedCoverImage ? <img className="wr-cover-thumb" src={selectedCoverImage.imageUrl} alt="当前封面" /> : <ImageIcon size={15} />}
                {selectedCoverImage ? '更换封面' : '选择封面'}
              </Button>
              <Button variant="plain"
                className={`wr-push-btn ${pushDone ? 'success' : ''}`}
                onClick={handlePushDraft}
                disabled={pushing || pushDone || receipt?.status === "unknown" || receipt?.status === "sending"}
                title="保存当前排版和封面到公众号草稿箱"
              >
                {pushing ? <Loader2 size={15} className="wr-spin" /> : pushDone ? <Check size={15} /> : <Send size={15} />}
                {pushing ? '保存中...' : pushDone ? '已保存微信草稿' : receipt?.status === "unknown" || receipt?.status === "sending" ? "待核对推送结果" : '保存草稿并去发布'}
              </Button>
              {(pushDone || receipt?.status === "succeeded") && <a className="wr-drafts-link" href="/drafts">前往发布<ExternalLink size={13} /></a>}
            </div>
          </footer>
        </>
      )}

      {/* ── 今日头条模式 ── */}
      {platformMode === 'toutiao' && (
        <>
          {/* Cookie 配置弹窗 */}
          {showTtCookieModal && (
            <div className="wr-image-library-modal">
              <div className="wr-image-library-overlay" onClick={() => setShowTtCookieModal(false)} />
              <div className="wr-tt-cookie-panel">
                <div className="wr-image-library-header">
                  <h3>配置今日头条 Cookie</h3>
                  <Button variant="plain" className="wr-image-library-close" onClick={() => setShowTtCookieModal(false)}>✕</Button>
                </div>
                <div className="wr-tt-cookie-body">
                  <div className="wr-tt-cookie-guide">
                    <p className="wr-tt-cookie-guide-title">无需安装插件</p>
                    <ol>
                      <li>在浏览器中登录 <a href="https://mp.toutiao.com" target="_blank" rel="noopener noreferrer">mp.toutiao.com</a></li>
                      <li>按 F12（Mac 按 ⌥⌘I），在 Network 面板刷新页面</li>
                      <li>右键任一头条请求，选择 Copy → Copy as cURL</li>
                      <li>点击下方“从剪贴板粘贴”，系统只会提取 Cookie</li>
                    </ol>
                  </div>
                  <Textarea
                    className="wr-tt-cookie-textarea"
                    placeholder="粘贴“复制为 cURL”的内容，也兼容 Cookie 请求头或 JSON"
                    value={ttCookieDraft}
                    onChange={e => setTtCookieDraft(e.target.value)}
                    onPaste={handleTtCookiePaste}
                    spellCheck={false}
                  />
                  <div className="wr-tt-cookie-actions">
                    <Button variant="plain" className="wr-tt-cookie-paste" onClick={() => void pasteTtCookie()}>
                      <ClipboardPaste size={14} />
                      从剪贴板粘贴
                    </Button>
                    {ttCookieBound && (
                      <Button variant="plain"
                        className="wr-tt-cookie-clear"
                        onClick={() => {
                          localStorage.removeItem(TT_COOKIE_KEY)
                          setTtCookieBound(false)
                          setTtCookieDraft('')
                          setTtPushDone(false)
                          toast.success('Cookie 已清除')
                          setShowTtCookieModal(false)
                        }}
                      >
                        清除已保存的 Cookie
                      </Button>
                    )}
                    <Button variant="plain" className="wr-tt-cookie-save" onClick={handleSaveTtCookie}>
                      <Check size={14} />
                      保存 Cookie
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 安装日志面板（浮层） */}
          {showInstallLogs && (
            <div className="wr-image-library-modal">
              <div className="wr-image-library-overlay" onClick={() => setShowInstallLogs(false)} />
              <div className="wr-install-log-panel">
                <div className="wr-image-library-header">
                  <h3>Chromium 安装日志</h3>
                  <Button variant="plain" className="wr-image-library-close" onClick={() => setShowInstallLogs(false)}>✕</Button>
                </div>
                <div className={`wr-install-log-status wr-chromium-status--${chromiumStatus}`}>
                  {(chromiumStatus === 'checking' || chromiumStatus === 'installing') && <Loader2 size={13} className="wr-spin" />}
                  {chromiumStatus === 'ready' && <Check size={13} />}
                  {chromiumStatus === 'failed' && <span>✕</span>}
                  {chromiumMsg}
                </div>
                <pre className="wr-install-log-pre">
                  {installLogs.length ? installLogs.join('\n') : '暂无日志，等待安装开始...'}
                </pre>
              </div>
            </div>
          )}

          {/* 今日头条工具栏 */}
          <div className="wr-toolbar">
            <div className="wr-toolbar-left">
              <span className="wr-stat">{charCount.toLocaleString()} 字</span>
              {/* Chromium 安装状态指示器 + 查看日志按钮 */}
              <span
                className={`wr-chromium-status wr-chromium-status--${chromiumStatus}`}
                onClick={() => setShowInstallLogs(true)}
                title="点击查看安装日志"
                style={{ cursor: 'pointer' }}
              >
                {chromiumStatus === 'checking' && <Loader2 size={12} className="wr-spin" />}
                {chromiumStatus === 'installing' && <Loader2 size={12} className="wr-spin" />}
                {chromiumStatus === 'ready' && <Check size={12} />}
                {chromiumStatus === 'failed' && <span style={{ fontSize: 12 }}>✕</span>}
                {chromiumMsg}
              </span>
            </div>
            <div className="wr-toolbar-right">
              {ttCopied ? (
                <span className="wr-copy-hint wr-copy-hint-success">
                  已复制富文本，打开头条编辑器 → 直接 Ctrl+V 粘贴
                </span>
              ) : (
                <span className="wr-copy-hint">
                  复制富文本后粘贴到今日头条编辑器，标题/加粗等格式自动保留
                </span>
              )}
              <Button variant="plain"
                className={`wr-copy-btn wr-copy-btn--toutiao ${ttCopied ? 'success' : ''}`}
                onClick={handleCopyMarkdown}
              >
                {ttCopied ? <Check size={15} /> : <Copy size={15} />}
                {ttCopied ? '已复制！' : '复制富文本'}
              </Button>

              {/* Cookie 配置按钮 */}
              <Button variant="plain"
                className={`wr-tt-cookie-btn ${ttCookieBound ? 'bound' : ''}`}
                onClick={() => {
                  setTtCookieDraft(getTtCookies())
                  setShowTtCookieModal(true)
                }}
                title={ttCookieBound ? 'Cookie 已配置，点击修改' : '配置 Cookie 以启用自动推送'}
              >
                <Settings size={14} />
                {ttCookieBound ? 'Cookie 已配置' : '配置 Cookie'}
              </Button>

              {/* 发布按钮 */}
              <Button variant="plain"
                className={`wr-push-btn wr-push-btn--toutiao ${ttPushDone ? 'success' : ''} ${!ttCookieBound ? 'disabled' : ''}`}
                onClick={handleTtPublish}
                disabled={ttPushing || ttPushDone}
                title={ttCookieBound ? '自动登录头条，携带当前所选封面发布文章' : '请先配置 Cookie'}
              >
                {ttPushing
                  ? <Loader2 size={15} className="wr-spin" />
                  : ttPushDone
                    ? <Check size={15} />
                    : <Send size={15} />
                }
                {ttPushing ? '发布中...' : ttPushDone ? '发布成功！' : '发布到头条'}
              </Button>

              <a
                href="https://mp.toutiao.com/profile_v4/graphic/publish"
                target="_blank"
                rel="noopener noreferrer"
                className="wr-tt-open-btn"
              >
                <ExternalLink size={14} />
                打开头条编辑器
              </a>
            </div>
          </div>

          {/* 今日头条预览主体 */}
          <div className="wr-main">
            <div className="wr-tt-preview">
              <div className="wr-tt-card">
                {title && (
                  <div className="wr-tt-header">
                    <span className="wr-tt-badge">今日头条预览</span>
                    <h2 className="wr-tt-title">{title}</h2>
                  </div>
                )}
                <div className="wr-tt-body">
                  <div
                    className="wr-tt-md-render"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }}
                  />
                </div>
                <div className="wr-tt-md-source">
                  <div className="wr-tt-source-label">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="16 18 22 12 16 6"/>
                      <polyline points="8 6 2 12 8 18"/>
                    </svg>
                    原始 Markdown（点击上方按钮复制）
                  </div>
                  <pre className="wr-tt-md-pre">{content}</pre>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── 小红书长文模式 ── */}
      {platformMode === 'xiaohongshu' && (
        <>
          <div className="wr-toolbar wr-xhs-toolbar">
            <div className="wr-xhs-toolbar-context">
              <div className="wr-xhs-toolbar-mark">小</div>
              <div>
                <span>小红书长文</span>
                <small>当前文章已同步 · {charCount.toLocaleString()} 字</small>
              </div>
            </div>
            <div className="wr-xhs-toolbar-actions">
              <span className={`wr-xhs-status ${xhsBound ? 'is-bound' : ''}`}>{xhsBound ? '账号已绑定' : '未绑定账号'}</span>
              <Button variant="plain"
                className="wr-xhs-action wr-xhs-action--open"
                onClick={() => setShowSocialStudio(true)}
              >
                <Layers size={14} />
                3:4 杂志图集出图
              </Button>
              <Button variant="plain"
                className="wr-xhs-action wr-xhs-action--ai"
                onClick={handleXhsGenerateMetadata}
                disabled={xhsGenerating || xhsPushing}
              >
                {xhsGenerating ? <Loader2 size={15} className="wr-spin" /> : <Wand2 size={15} />}
                {xhsGenerating ? 'AI 生成中...' : 'AI 生成发布信息'}
              </Button>
              <Button variant="plain"
                className={`wr-xhs-action wr-xhs-action--publish ${xhsPushDone ? 'success' : ''}`}
                onClick={handleXhsPublish}
                disabled={xhsPushing || xhsPushDone}
              >
                {xhsPushing ? <Loader2 size={15} className="wr-spin" /> : xhsPushDone ? <Check size={15} /> : <Send size={15} />}
                {xhsPushing ? '同步发布中...' : xhsPushDone ? '已同步发布！' : '一键发布长文'}
              </Button>
              <a
                href="https://creator.xiaohongshu.com/publish/publish?from=menu&target=video"
                target="_blank"
                rel="noopener noreferrer"
                className="wr-xhs-action wr-xhs-action--open"
              >
                <ExternalLink size={14} />
                平台预览
              </a>
            </div>
          </div>

          <div className="wr-xhs-main">
            <aside className="wr-xhs-sidebar">
              <div className="wr-xhs-sidebar-header">
                <div>
                  <p>长文发布设置</p>
                  <span>同步当前文章，不修改原文</span>
                </div>
              </div>
              <div className="wr-xhs-settings-card wr-xhs-settings-card--lavender">
                <div className="wr-xhs-settings-title"><Wand2 size={15} /><span>发布信息</span></div>
                <label className="wr-xhs-field">
                  <span>最终发布标题 <em>{Array.from(xhsFinalTitle).length} 字</em></span>
                  <Input
                    value={xhsFinalTitle}
                    onChange={event => setXhsFinalTitle(event.target.value)}
                    placeholder="AI 生成后可在此调整"
                  />
                </label>
                <label className="wr-xhs-field">
                  <span>封面摘要 <em>{xhsSummary.length}/60</em></span>
                  <Textarea
                    value={xhsSummary}
                    maxLength={60}
                    onChange={event => setXhsSummary(event.target.value)}
                    placeholder="为封面补充一句简短摘要"
                    rows={3}
                  />
                </label>
                <div className="wr-xhs-option-group">
                  <p>发布话题</p>
                  <div className="wr-xhs-topics">
                    {xhsTopics.length ? xhsTopics.map((topic, index) => (
                      <span key={`${topic}-${index}`}>#{topic}<Button variant="plain" onClick={() => setXhsTopics(current => current.filter((_, itemIndex) => itemIndex !== index))}>×</Button></span>
                    )) : <small>用 AI 自动生成 3–5 个相关话题</small>}
                  </div>
                </div>
              </div>
              <div className="wr-xhs-settings-card">
                <div className="wr-xhs-settings-title"><Palette size={15} /><span>卡片排版</span></div>
                <section className="wr-xhs-option-group">
                  <p>选择模板</p>
                  <div className="wr-xhs-option-list">
                    {XIAOHONGSHU_TEMPLATES.map(templateName => (
                      <Button variant="plain"
                        key={templateName}
                        className={xhsTemplateName === templateName ? 'active' : ''}
                        onClick={() => setXhsTemplateName(templateName)}
                      >
                        {templateName}
                      </Button>
                    ))}
                  </div>
                </section>
                <section className="wr-xhs-option-group">
                  <p>封面类型</p>
                  <div className="wr-xhs-option-list">
                    <Button variant="plain" className={xhsCoverType === 'with_image' ? 'active' : ''} onClick={() => setXhsCoverType('with_image')}>有图封面</Button>
                    <Button variant="plain" className={xhsCoverType === 'without_image' ? 'active' : ''} onClick={() => setXhsCoverType('without_image')}>无图封面</Button>
                  </div>
                </section>
              </div>
              <div className="wr-xhs-settings-card wr-xhs-settings-card--mint">
                <div className="wr-xhs-settings-title"><Sparkles size={15} /><span>封面信息</span></div>
                <Checkbox className="wr-xhs-toggle" checked={xhsShowAuthor} onCheckedChange={setXhsShowAuthor}>显示作者</Checkbox>
                <Checkbox className="wr-xhs-toggle" checked={xhsShowReadingTime} disabled={charCount < 1500} onCheckedChange={setXhsShowReadingTime}>显示字数和时长 {charCount < 1500 ? '（满 1500 字可用）' : ''}</Checkbox>
                <Checkbox className="wr-xhs-toggle" checked={xhsShowSummary} onCheckedChange={setXhsShowSummary}>显示摘要</Checkbox>
              </div>
              <p className="wr-xhs-note">流程：同步排版到“写长文” → 选择模板与封面 → 等待自动保存 → 进入下一步 → 填入 AI 生成的标题、话题与原创声明 → 发布。地点、可见范围和定时不自动修改。</p>
            </aside>

            <div className="wr-xhs-preview">
              <article className="wr-xhs-card">
                <div className="wr-xhs-card-cover">
                  <span>小红书长文预览</span>
                  <h2>{xhsFinalTitle || title}</h2>
                  {xhsShowSummary && xhsSummary && <p>{xhsSummary}</p>}
                  <footer>{xhsShowAuthor ? '当前账号' : ''}{xhsShowAuthor && xhsShowReadingTime ? ' · ' : ''}{xhsShowReadingTime ? `${charCount.toLocaleString()} 字` : ''}</footer>
                </div>
                <div className="wr-xhs-card-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />
              </article>
            </div>
          </div>
        </>
      )}

      {showFeedSimulator && (
        <WeChatFeedSimulator
          title={title || ''}
          content={activeContent}
          coverImageUrl={selectedCoverImage?.imageUrl ?? extractFirstImageSrc(html)}
          onApplyTitle={onTitleChange}
          onClose={() => setShowFeedSimulator(false)}
        />
      )}

      {showSocialStudio && (
        <SocialCardStudio
          title={title || ''}
          markdown={activeContent}
          accentColor={activeTemplateAccent}
          coverImageUrl={selectedCoverImage?.imageUrl ?? extractFirstImageSrc(html)}
          onClose={() => setShowSocialStudio(false)}
        />
      )}

      {showVisualCraft && (
        <VisualCraftModal
          articleId={articleId || 'draft'}
          title={title || ''}
          markdown={activeContent}
          accentColor={activeTemplateAccent}
          onInsertImage={onContentChange ? (block) => {
            const next = `${activeContent.trimEnd()}${block}`
            if (enhancedDraft) {
              setEnhancedDraft({ ...enhancedDraft, markdown: next })
            }
            onContentChange(next)
          } : undefined}
          onClose={() => setShowVisualCraft(false)}
        />
      )}
    </div>
  )
}

export default WeChatRenderer
