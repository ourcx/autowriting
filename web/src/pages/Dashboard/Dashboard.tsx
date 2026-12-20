import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  HardDrive,
  Layers,
  LayoutList,
  MessageCircle,
  Newspaper,
  PenLine,
  Plus,
  RefreshCw,
  Rows,
  Search,
  Send,
  Server,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import type { UserQuotaSnapshot } from "../../../shared/platformAiConfig"
import { Collapse, Input, SelectField } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import {
  deleteArticle,
  fetchArticleList,
  fetchArticleWorkflowMetrics,
  saveArticle,
  type WorkflowMetrics,
} from "../../utils/apiHelpers"
import { showConfirm, toast } from "../../components/Toast/Toast"
import type { PublishPlatform } from "../../utils/articleNavigation"
import { slugifyArticleTitle } from "../../../shared/articleUrl"
import "./Dashboard.css"

const LOCAL_ARTICLES_KEY = "local_articles"

function loadLocalArticles(): Article[] {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_ARTICLES_KEY) || "[]")
  } catch {
    return []
  }
}

function saveLocalArticles(articles: Article[]) {
  localStorage.setItem(LOCAL_ARTICLES_KEY, JSON.stringify(articles))
}

function deleteLocalArticle(articleId: string) {
  const articles = loadLocalArticles().filter(a => a.id !== articleId)
  saveLocalArticles(articles)
}

function addLocalArticle(article: Article) {
  const articles = loadLocalArticles()
  if (!articles.find(a => a.id === article.id)) {
    articles.unshift(article)
    saveLocalArticles(articles)
  }
}

function getArticleCoverPreview(articleId: string): string | null {
  try {
    return localStorage.getItem(`cover_image_${articleId}`)
  } catch {
    return null
  }
}

function formatArticleDate(date?: string): string {
  if (!date || date.length < 8) return ""
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
}

function formatEditedTime(createdAt?: string, date?: string): string {
  if (createdAt) {
    const parsed = new Date(createdAt)
    if (!Number.isNaN(parsed.getTime())) {
      const month = parsed.getMonth() + 1
      const day = parsed.getDate()
      const hours = String(parsed.getHours()).padStart(2, "0")
      const minutes = String(parsed.getMinutes()).padStart(2, "0")
      const nowYear = new Date().getFullYear()
      if (parsed.getFullYear() !== nowYear) {
        return `${parsed.getFullYear()}年${month}月${day}日`
      }
      return `${month}月${day}日 ${hours}:${minutes}`
    }
  }
  return formatArticleDate(date) || "—"
}

function getArticleTimestamp(article: Article): number {
  if (article.createdAt) {
    const t = Date.parse(article.createdAt)
    if (!Number.isNaN(t)) return t
  }
  if (article.date && article.date.length >= 8) {
    const t = Date.parse(`${article.date.slice(0, 4)}-${article.date.slice(4, 6)}-${article.date.slice(6, 8)}`)
    if (!Number.isNaN(t)) return t
  }
  return 0
}

interface Article {
  id: string
  date: string
  title: string
  status: "brief" | "materials" | "drafting" | "review" | "ready" | "wechat_draft" | "draft" | "generated" | "published"
  createdAt: string
}

type ArticleWithSource = Article & { _local: boolean }

interface DashboardProps {
  quota?: UserQuotaSnapshot
  articleReady?: boolean
  isAdmin?: boolean
  onCreateArticle: (articleId: string, title?: string) => void
  onQuickStartArticle?: (articleId: string, title: string, preset?: string) => void
  onEditArticle?: (articleId: string, title?: string) => void
  onPublishArticle: (articleId: string, title: string, platform: PublishPlatform) => void
  onOpenAdminAI?: () => void
}

const QUICK_START_EXAMPLES = [
  {
    title: "为什么越来越多年轻人下班后不想回工作消息",
    preset: "sharp-commentary",
    task: "围绕“年轻人下班后拒绝随时在线”写一篇有共鸣、说人话的公众号深度评论：从具体职场日常切入，拆解隐形加班与边界感缺失的真实痛点，观点犀利、不端水、不写空泛建议。",
  },
  {
    title: "普通人用 AI 提效最容易踩的 3 个坑",
    preset: "practical-talk",
    task: "用熟人聊天、大实话的口吻写一篇公众号文章，讲清楚普通人用 AI 写东西或办公时最常犯的 3 个误区，用具体前后对比说话，不要教科书式罗列。",
  },
  {
    title: "热门专业突然降温背后，家长和学生最容易看错什么",
    preset: "contrarian-insight",
    task: "写一篇反常识视角的公众号深度分析：打破“追当年最热专业就稳了”的常见误区，结合四年周期错配与真实就业现实，把底层逻辑讲透，有痛感、有温度。",
  },
] as const

const QUICK_START_PRESETS = [
  { id: "sharp-commentary", label: "犀利深评" },
  { id: "story-driven", label: "现场故事" },
  { id: "contrarian-insight", label: "反常识破局" },
  { id: "practical-talk", label: "朋友实话聊" },
] as const

const STATUS_META: Record<string, { label: string; tone: "neutral" | "amber" | "indigo" | "brand"; summary: string }> = {
  brief:        { label: "补充任务",     tone: "indigo",  summary: "已创建主题任务，继续补充要点即可起草。" },
  materials:    { label: "收集素材",     tone: "indigo",  summary: "素材采集中，整理完成后可生成候选稿。" },
  drafting:     { label: "编辑中",       tone: "indigo",  summary: "正文和封面已保存，随时回到编辑器继续润色。" },
  draft:        { label: "编辑中",       tone: "indigo",  summary: "草稿已保存到工作区，继续完善正文与配图。" },
  review:       { label: "待核对回执",   tone: "amber",   summary: "候选稿已生成，先核对正文与细节再决定推送。" },
  generated:    { label: "待审核",       tone: "amber",   summary: "已有候选版本可以对比和定稿。" },
  ready:        { label: "候选稿已完成", tone: "brand",   summary: "排版与封面已就绪，可直接预览并同步微信草稿箱。" },
  wechat_draft: { label: "已同步草稿",   tone: "brand",   summary: "已同步至微信公众号草稿箱，可继续微调或发表。" },
  published:    { label: "已发布",       tone: "brand",   summary: "文章已发布，可回看内容或复用结构。" },
}

type StorageMode = "server" | "local"
type ArticleViewMode = "list" | "status"
type SortMode = "recent" | "oldest" | "title"
type ArticleFilterId = "all" | "writing" | "review" | "ready" | "done"

const ARTICLE_FILTERS = [
  { id: "all", label: "全部", statuses: null },
  { id: "writing", label: "写作中", statuses: ["brief", "materials", "drafting", "draft"] },
  { id: "review", label: "待审核", statuses: ["review", "generated"] },
  { id: "ready", label: "待推送", statuses: ["ready"] },
  { id: "done", label: "已同步 / 发布", statuses: ["wechat_draft", "published"] },
] as const

function matchesArticleFilter(article: Article, id: ArticleFilterId): boolean {
  const statuses: readonly string[] | null = ARTICLE_FILTERS.find(item => item.id === id)?.statuses || null
  return !statuses || statuses.includes(article.status)
}

const ARTICLE_PAGE_SIZE = 16
const STATUS_PREVIEW_SIZE = 4

async function migrateLocalToServer(articles: Article[]): Promise<{ ok: number; fail: number }> {
  let ok = 0
  let fail = 0
  for (const a of articles) {
    try {
      const raw = localStorage.getItem(`local_article_data_${a.id}`)
      if (!raw) continue
      const data = JSON.parse(raw)
      const serverId = a.id.replace(/^local:/, "")
      await saveArticle(serverId, data)
      localStorage.removeItem(`local_article_data_${a.id}`)
      ok++
    } catch {
      fail++
    }
  }
  const remaining = loadLocalArticles().filter(a => !articles.find(b => b.id === a.id) || fail > 0)
  saveLocalArticles(remaining)
  return { ok, fail }
}

export default function Dashboard({
  quota,
  articleReady = true,
  isAdmin = false,
  onCreateArticle,
  onQuickStartArticle,
  onEditArticle,
  onPublishArticle,
  onOpenAdminAI,
}: DashboardProps) {
  const [articles, setArticles] = useState<Article[]>([])
  const [localArticles, setLocalArticles] = useState<Article[]>([])
  const [loading, setLoading] = useState(true)
  const [newDate, setNewDate] = useState(new Date().toISOString().split("T")[0])
  const [creating, setCreating] = useState(false)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [quickTopic, setQuickTopic] = useState("")
  const [quickPreset, setQuickPreset] = useState("sharp-commentary")
  const [quickStarting, setQuickStarting] = useState(false)
  const [quickDismissed, setQuickDismissed] = useState(false)
  const [storageMode, setStorageMode] = useState<StorageMode>("server")
  const [migrating, setMigrating] = useState(false)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<ArticleFilterId>("all")
  const [viewMode, setViewMode] = useState<ArticleViewMode>("list")
  const [sortBy, setSortBy] = useState<SortMode>("recent")
  const [page, setPage] = useState(1)
  const [loadError, setLoadError] = useState(false)
  const [heroCoverBroken, setHeroCoverBroken] = useState(false)
  const [workflowMetrics, setWorkflowMetrics] = useState<WorkflowMetrics>({
    sampleSize: 0,
    medianMinutes: null,
    medianActiveMinutes: null,
    activeSampleSize: 0,
    reworkCount: 0,
  })
  const titleRef = useRef<HTMLInputElement>(null)

  async function loadArticles() {
    try {
      setLoading(true)
      setLoadError(false)
      void fetchArticleWorkflowMetrics().then(setWorkflowMetrics).catch(() => {})
      setArticles(await fetchArticleList())
    } catch (e) {
      console.error("加载文章失败", e)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadArticles()
    setLocalArticles(loadLocalArticles())
  }, [])

  useEffect(() => {
    setPage(1)
  }, [filter, query, viewMode, sortBy])

  useEffect(() => {
    if (showCreateForm) {
      window.setTimeout(() => titleRef.current?.focus(), 60)
    }
  }, [showCreateForm])

  const handleMigrateLocal = async () => {
    if (localArticles.length === 0) return
    setMigrating(true)
    try {
      const { ok, fail } = await migrateLocalToServer(localArticles)
      setLocalArticles(loadLocalArticles())
      await loadArticles()
      if (fail === 0) toast.success(`成功迁移 ${ok} 篇文章到服务端`)
      else toast.warn(`迁移完成：${ok} 篇成功，${fail} 篇失败`)
    } catch {
      toast.error("迁移失败，请重试")
    } finally {
      setMigrating(false)
    }
  }

  const handleCreate = () => {
    if (creating) return
    if (!newDate) {
      toast.warn("请选择文章日期")
      return
    }
    const dateStr = newDate.replace(/-/g, "")
    const title = titleRef.current?.value.trim() || ""
    const slug = title ? slugifyArticleTitle(title).slice(0, 48).replace(/-+$/g, "") : ""
    const articleId = slug ? `${dateStr}-${slug}` : `${dateStr}-${Date.now()}`

    if (storageMode === "local") {
      const localId = `local:${articleId}`
      const newArticle: Article = {
        id: localId,
        date: dateStr,
        title: title || `文章 ${dateStr}`,
        status: "draft",
        createdAt: new Date().toISOString(),
      }
      addLocalArticle(newArticle)
      setLocalArticles(loadLocalArticles())
      setCreating(true)
      onCreateArticle(localId, newArticle.title)
    } else {
      if (title) {
        localStorage.setItem(`article_title_${articleId}`, title)
      }
      setCreating(true)
      onCreateArticle(articleId, title || undefined)
    }
  }

  const handleDelete = (articleId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const isLocal = articleId.startsWith("local:")
    showConfirm({
      message: "确定删除这篇文章？",
      detail: "删除后无法恢复。",
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        try {
          if (isLocal) {
            deleteLocalArticle(articleId)
            setLocalArticles(loadLocalArticles())
          } else {
            await deleteArticle(articleId)
            loadArticles()
          }
        } catch (err) {
          console.error("删除失败", err)
        }
      },
    })
  }

  const allArticles: ArticleWithSource[] = useMemo(() => [
    ...articles.map(a => ({ ...a, _local: false })),
    ...localArticles.map(a => ({ ...a, _local: true })),
  ], [articles, localArticles])

  const visibleArticles = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const filtered = allArticles.filter(article =>
      matchesArticleFilter(article, filter)
      && `${article.title} ${article.date}`.toLowerCase().includes(keyword),
    )
    const sorted = [...filtered]
    if (sortBy === "recent") {
      sorted.sort((a, b) => getArticleTimestamp(b) - getArticleTimestamp(a))
    } else if (sortBy === "oldest") {
      sorted.sort((a, b) => getArticleTimestamp(a) - getArticleTimestamp(b))
    } else if (sortBy === "title") {
      sorted.sort((a, b) => (a.title || "").localeCompare(b.title || "", "zh-CN"))
    }
    return sorted
  }, [allArticles, filter, query, sortBy])

  const pageCount = Math.max(1, Math.ceil(visibleArticles.length / ARTICLE_PAGE_SIZE))
  const pagedArticles = visibleArticles.slice((page - 1) * ARTICLE_PAGE_SIZE, page * ARTICLE_PAGE_SIZE)

  const resumeArticle = allArticles.find(article => article.status === "ready")
    || allArticles.find(article => ["review", "generated"].includes(article.status))
    || allArticles.find(article => !["wechat_draft", "published"].includes(article.status))
    || allArticles[0]

  const pendingItems = allArticles
    .filter(a => ["ready", "review", "generated"].includes(a.status) && a.id !== resumeArticle?.id)
    .slice(0, 3)

  const stats = {
    total: allArticles.length,
    generated: allArticles.filter(a => ["review", "ready", "wechat_draft", "generated", "published"].includes(a.status)).length,
    draft: allArticles.filter(a => ["brief", "materials", "drafting", "draft"].includes(a.status)).length,
  }

  const resumeCover = resumeArticle ? getArticleCoverPreview(resumeArticle.id) : null
  const resumeMeta = resumeArticle ? (STATUS_META[resumeArticle.status] || STATUS_META.draft) : null
  const isResumePublishable = Boolean(
    resumeArticle && ["review", "ready", "wechat_draft", "generated", "published"].includes(resumeArticle.status),
  )

  useEffect(() => {
    setHeroCoverBroken(false)
  }, [resumeArticle?.id, resumeCover])

  function renderArticleTable(list: ArticleWithSource[], emptyText: string, compact = false) {
    if (list.length === 0) {
      return (
        <div className="dash-empty">
          <img src="/assets/ui/empty-desk.webp" alt="" className="dash-empty-img" />
          <h3>{emptyText}</h3>
          <p>{query || filter !== "all" ? "尝试更换搜索关键词或切换到“全部”分类。" : "新建第一篇文章，从素材整理一路顺畅写到微信公众号草稿箱。"}</p>
          <div className="dash-empty-actions">
            {(query || filter !== "all") ? (
              <Button variant="secondary" onClick={() => { setQuery(""); setFilter("all") }}>
                清除筛选
              </Button>
            ) : (
              <Button variant="brand" onClick={() => setShowCreateForm(true)}>
                <Plus size={15} />
                新建第一篇文章
              </Button>
            )}
          </div>
        </div>
      )
    }

    return (
      <div className={compact ? "dash-table dash-table--compact" : "dash-table"}>
        {!compact && (
          <div className="dash-table-head" role="row">
            <span role="columnheader">稿件</span>
            <span role="columnheader">当前状态</span>
            <span role="columnheader">最后编辑</span>
            <span role="columnheader" className="dash-col-actions">操作</span>
          </div>
        )}
        <ul className="dash-article-list">
          {list.map(article => {
            const meta = STATUS_META[article.status] || STATUS_META.draft
            const dateLabel = formatArticleDate(article.date)
            const editedLabel = formatEditedTime(article.createdAt, article.date)
            const canPublish = ["review", "ready", "wechat_draft", "generated", "published"].includes(article.status)
            const isWriting = ["brief", "materials", "drafting", "draft"].includes(article.status)
            const primaryActionLabel = isWriting ? "继续编辑" : (article.status === "review" ? "核对草稿" : "打开")
            const rowCover = getArticleCoverPreview(article.id)
            const RowIcon = article.status === "published" || article.status === "wechat_draft"
              ? CheckCircle2
              : article.status === "ready"
                ? Send
                : article.status === "review" || article.status === "generated"
                  ? Eye
                  : isWriting
                    ? PenLine
                    : FileText

            return (
              <li key={article.id} className="dash-article-item">
                <Button
                  variant="plain"
                  className="dash-article-main"
                  onClick={() => onEditArticle?.(article.id, article.title)}
                  aria-label={`继续编辑：${article.title || "未命名文章"}`}
                >
                  <span className={`dash-article-thumb dash-article-thumb--${meta.tone}`} aria-hidden="true">
                    {rowCover ? (
                      <img
                        src={rowCover}
                        alt=""
                        loading="lazy"
                        onError={event => {
                          event.currentTarget.style.display = "none"
                        }}
                      />
                    ) : (
                      <RowIcon size={15} />
                    )}
                  </span>
                  <span className="dash-article-text">
                    <span className="dash-article-title">{article.title || "未命名文章"}</span>
                    <span className="dash-article-sub">
                      {dateLabel ? <span className="dash-nowrap">{dateLabel}</span> : null}
                      {dateLabel ? <span aria-hidden="true">·</span> : null}
                      {article._local ? (
                        <span className="dash-local-tag">
                          <HardDrive size={11} />
                          仅存本地
                        </span>
                      ) : (
                        <span>工作区稿件</span>
                      )}
                    </span>
                  </span>
                </Button>

                {!compact && (
                  <div className="dash-article-status">
                    <span className={`dash-pill dash-pill--${meta.tone}`}>
                      <span className="dash-pill-dot" aria-hidden="true" />
                      {meta.label}
                    </span>
                  </div>
                )}

                {!compact && (
                  <div className="dash-article-time">{editedLabel}</div>
                )}

                <div className="dash-article-actions">
                  {!compact && canPublish && (
                    <div className="dash-platform-actions">
                      <Button
                        variant="plain"
                        className="dash-icon-action"
                        title="公众号预览与推送"
                        aria-label={`公众号：${article.title}`}
                        onClick={() => onPublishArticle(article.id, article.title, "wechat")}
                      >
                        <MessageCircle size={14} />
                      </Button>
                      <Button
                        variant="plain"
                        className="dash-icon-action"
                        title="今日头条预览与发布"
                        aria-label={`今日头条：${article.title}`}
                        onClick={() => onPublishArticle(article.id, article.title, "toutiao")}
                      >
                        <Newspaper size={14} />
                      </Button>
                      <Button
                        variant="plain"
                        className="dash-icon-action"
                        title="小红书预览与发布"
                        aria-label={`小红书：${article.title}`}
                        onClick={() => onPublishArticle(article.id, article.title, "xiaohongshu")}
                      >
                        <BookOpen size={14} />
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="plain"
                    className="dash-open-link"
                    onClick={() => onEditArticle?.(article.id, article.title)}
                  >
                    {primaryActionLabel}
                  </Button>
                  <Button
                    variant="plain"
                    className="dash-delete-btn"
                    onClick={e => handleDelete(article.id, e)}
                    title="删除"
                    aria-label={`删除：${article.title}`}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  function showFilteredList(nextFilter: typeof filter) {
    setFilter(nextFilter)
    setViewMode("list")
  }

  function renderStatusView() {
    return (
      <div className="dash-status-grid">
        {ARTICLE_FILTERS.slice(1).map(item => {
          const group = allArticles.filter(article => matchesArticleFilter(article, item.id))
          return (
            <section className="dash-status-section" key={item.id} aria-labelledby={`dash-status-${item.id}`}>
              <header>
                <div>
                  <h3 id={`dash-status-${item.id}`}>{item.label}</h3>
                  <span>{group.length} 篇</span>
                </div>
                {group.length > STATUS_PREVIEW_SIZE && (
                  <Button variant="plain" className="dash-text-btn" onClick={() => showFilteredList(item.id)}>
                    查看全部
                    <ArrowRight size={13} />
                  </Button>
                )}
              </header>
              {group.length ? (
                renderArticleTable(group.slice(0, STATUS_PREVIEW_SIZE), "", true)
              ) : (
                <p className="dash-status-empty">当前阶段暂无文章</p>
              )}
            </section>
          )
        })}
      </div>
    )
  }

  async function handleQuickStart(topicText: string, presetId: string, customTask?: string) {
    const cleanTitle = topicText.trim()
    if (!cleanTitle) {
      toast.warn("先输入一个想写的主题，或者直接点下方示例试试")
      return
    }
    setQuickStarting(true)
    try {
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "")
      const slug = slugifyArticleTitle(cleanTitle).slice(0, 32)
      const articleId = `${dateStr}-${slug || Date.now()}`
      const taskBody = customTask || `文章主题：${cleanTitle}\n写作目标：写一篇说人话、有现场感、有清晰判断的公众号深度文章；开篇直接切入真实痛点，不用公文腔和 AI 套话。`
      await saveArticle(articleId, { title: cleanTitle, task: taskBody })
      if (onQuickStartArticle) {
        onQuickStartArticle(articleId, cleanTitle, presetId)
      } else {
        onCreateArticle(articleId, cleanTitle)
      }
    } catch {
      toast.error("快速创建文章失败，请重试")
    } finally {
      setQuickStarting(false)
    }
  }

  const showQuickStartCard = !loading && !loadError && !quickDismissed
    && (allArticles.length === 0 || window.location.search.includes("welcome=1"))

  const heroImageSrc = !heroCoverBroken
    ? (resumeCover || "/assets/ui/article-cover-default.webp")
    : "/assets/ui/article-cover-default.webp"

  return (
    <main className="dash-root">
      <div className="ws-page dash-container">
        {/* ── 顶部标题与新建主操作 ── */}
        <header className="dash-header">
          <div className="dash-header-copy">
            <h1>文章工作台</h1>
          </div>
          <Button
            variant="brand"
            className="dash-new-trigger"
            onClick={() => setShowCreateForm(open => !open)}
            data-onboarding="start-writing"
          >
            {showCreateForm ? <X size={15} /> : <Plus size={15} />}
            {showCreateForm ? "收起新建" : "新建文章"}
          </Button>
        </header>

        {/* ── 可折叠新建文章面板（首篇或点击触发时展开） ── */}
        {(showCreateForm || (!loading && !loadError && allArticles.length === 0)) && (
          <section className="dash-create-card" aria-label="新建文章">
            <div className="dash-create-top">
              <div>
                <h2>新建文章</h2>
              </div>
              <div className="dash-storage-toggle" role="group" aria-label="文章存储位置">
                <Button
                  variant="plain"
                  className={`dash-storage-btn ${storageMode === "server" ? "active" : ""}`}
                  aria-pressed={storageMode === "server"}
                  onClick={() => setStorageMode("server")}
                >
                  <Server size={13} />
                  存服务端
                </Button>
                <Button
                  variant="plain"
                  className={`dash-storage-btn ${storageMode === "local" ? "active" : ""}`}
                  aria-pressed={storageMode === "local"}
                  onClick={() => setStorageMode("local")}
                >
                  <HardDrive size={13} />
                  存本地
                </Button>
              </div>
            </div>

            <div className="dash-create-row">
              <div className="dash-field dash-field--title">
                <label htmlFor="article-title">
                  <FileText size={13} />
                  文章标题
                  <span className="dash-optional">可选</span>
                </label>
                <Input
                  ref={titleRef}
                  id="article-title"
                  type="text"
                  className="dash-input"
                  placeholder="输入暂定标题，留空则按日期命名"
                  onKeyDown={e => { if (e.key === "Enter") handleCreate() }}
                />
              </div>

              <div className="dash-field dash-field--date">
                <label htmlFor="article-date">
                  <Calendar size={13} />
                  日期
                </label>
                <Input
                  type="date"
                  id="article-date"
                  className="dash-input"
                  value={newDate}
                  onChange={e => setNewDate(e.target.value)}
                />
              </div>

              <div className="dash-create-submit">
                <Button
                  variant="brand"
                  className="dash-create-btn"
                  onClick={handleCreate}
                  disabled={creating}
                >
                  {creating ? (
                    <>
                      <RefreshCw size={15} className="dash-spin" />
                      创建中...
                    </>
                  ) : (
                    <>
                      开始写作
                      <ArrowRight size={15} />
                    </>
                  )}
                </Button>
              </div>
            </div>

            {storageMode === "local" && (
              <p className="dash-create-hint">本地模式仅保存在当前浏览器缓存中，清理缓存或更换设备会丢失。</p>
            )}
          </section>
        )}

        {/* ── 本地未同步提醒条 ── */}
        {localArticles.length > 0 && (
          <div className="dash-local-warning" role="status">
            <AlertTriangle size={15} />
            <span>
              有 <strong>{localArticles.length}</strong> 篇文章仅保存在本地浏览器，建议迁移到服务端防止丢失。
            </span>
            <Button
              variant="secondary"
              className="dash-migrate-btn"
              onClick={handleMigrateLocal}
              disabled={migrating}
            >
              <Upload size={13} />
              {migrating ? "迁移中..." : "迁移到服务端"}
            </Button>
          </div>
        )}

        {/* ── 60 秒一键试写 Aha 体验卡（免配置开箱即用） ── */}
        {showQuickStartCard && (
          <section className="dash-quickstart-card" aria-label="60 秒快速体验">
            <div className="dash-quickstart-head">
              <div className="dash-quickstart-title">
                <span className="dash-quickstart-badge">
                  <Sparkles size={13} />
                  免配置 · 60 秒首篇体验
                </span>
                <h2>输入一个想法，立刻写出“说人话”的深度文章</h2>
                <p>
                  {quota?.unlimited
                    ? "当前为管理员账号，不限生成次数。"
                    : quota
                      ? `已为你准备好平台模型，当前剩余 ${quota.remaining ?? 0}/${quota.total} 篇免费体验额度，无需自己填 API Key。`
                      : "已为你准备好平台模型，直接输入选题即可开始。"}
                </p>
              </div>
              {allArticles.length > 0 && (
                <Button variant="plain" className="dash-quickstart-close" onClick={() => setQuickDismissed(true)} aria-label="收起快速体验">
                  <X size={15} />
                </Button>
              )}
            </div>

            {!articleReady && (
              <div className="dash-quickstart-warn">
                <AlertTriangle size={15} />
                <span>{isAdmin ? "平台写作模型尚未配置，请先在管理后台完成配置。" : "平台写作服务正在维护或暂未就绪，请稍后再试。"}</span>
                {isAdmin && onOpenAdminAI && (
                  <Button variant="plain" className="dash-text-btn" onClick={onOpenAdminAI}>去管理后台配置 →</Button>
                )}
              </div>
            )}

            <div className="dash-quickstart-input-row">
              <Input
                value={quickTopic}
                onChange={e => setQuickTopic(e.target.value)}
                placeholder="输入你想写的主题，例如：为什么越努力存钱越焦虑？"
                onKeyDown={e => { if (e.key === "Enter") void handleQuickStart(quickTopic, quickPreset) }}
              />
              <Button
                variant="brand"
                disabled={quickStarting || !articleReady}
                onClick={() => void handleQuickStart(quickTopic, quickPreset)}
              >
                <Sparkles size={15} />
                {quickStarting ? "准备中..." : "立即生成第一篇"}
              </Button>
            </div>

            <div className="dash-quickstart-presets" role="group" aria-label="选择写作视角">
              <span>视角预设：</span>
              {QUICK_START_PRESETS.map(item => (
                <Button
                  key={item.id}
                  variant="plain"
                  className={`dash-preset-chip ${quickPreset === item.id ? "is-active" : ""}`}
                  onClick={() => setQuickPreset(item.id)}
                >
                  {item.label}
                </Button>
              ))}
            </div>

            <div className="dash-quickstart-examples">
              <span>或直接点一个示例开跑：</span>
              <div className="dash-example-list">
                {QUICK_START_EXAMPLES.map(ex => (
                  <Button
                    key={ex.title}
                    variant="plain"
                    className="dash-example-chip"
                    disabled={quickStarting || !articleReady}
                    onClick={() => void handleQuickStart(ex.title, ex.preset, ex.task)}
                  >
                    {ex.title}
                    <ArrowRight size={12} />
                  </Button>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ── 首屏双卡：左“继续编辑”满幅配图主卡 + 右“待处理”卡 ── */}
        {!loading && !loadError && resumeArticle && (
          <section className="dash-hero-grid" aria-label="创作概览">
            <article className="dash-resume-card">
              <div className="dash-resume-copy">
                <div className="dash-resume-kicker">
                  <PenLine size={13} />
                  <span>继续编辑</span>
                </div>
                <h2>{resumeArticle.title || "未命名文章"}</h2>
                <p className="dash-resume-meta">
                  <span>{resumeMeta?.summary || "正文和封面已保存。"}</span>
                  {formatArticleDate(resumeArticle.date) ? (
                    <span className="dash-resume-date">
                      <Calendar size={12} aria-hidden="true" />
                      {formatArticleDate(resumeArticle.date)}
                    </span>
                  ) : null}
                </p>
                <div className="dash-resume-actions">
                  <Button
                    variant="brand"
                    className="dash-resume-cta"
                    onClick={() => onEditArticle?.(resumeArticle.id, resumeArticle.title)}
                  >
                    回到正文
                    <ArrowRight size={15} />
                  </Button>
                  {isResumePublishable && (
                    <Button
                      variant="secondary"
                      onClick={() => onPublishArticle(resumeArticle.id, resumeArticle.title, "wechat")}
                    >
                      <MessageCircle size={14} />
                      预览并推微信
                    </Button>
                  )}
                </div>
              </div>

              <div className="dash-resume-media">
                <img
                  src={heroImageSrc}
                  alt={`${resumeArticle.title || "文章"}封面预览`}
                  onError={() => {
                    if (resumeCover && !heroCoverBroken) setHeroCoverBroken(true)
                  }}
                />
              </div>
            </article>

            <aside className="dash-triage-card" aria-label="待处理事项">
              <div className="dash-triage-head">
                <h3 className="dash-heading-with-icon">
                  <Clock size={15} aria-hidden="true" />
                  待处理
                </h3>
                <span className="dash-triage-count">{pendingItems.length} 项</span>
              </div>

              {pendingItems.length > 0 ? (
                <ul className="dash-triage-list">
                  {pendingItems.map(item => {
                    const isReview = item.status === "review" || item.status === "generated"
                    return (
                      <li key={item.id} className="dash-triage-item">
                        <span className={`dash-triage-icon ${isReview ? "is-warn" : "is-brand"}`} aria-hidden="true">
                          {isReview ? <AlertTriangle size={15} /> : <Layers size={15} />}
                        </span>
                        <div className="dash-triage-item-body">
                          <strong>{item.title || "未命名文章"}</strong>
                          <p>
                            {isReview
                              ? "候选稿已就绪，先核对内容再确认草稿箱。"
                              : "正文与排版已完成，可预览并推入微信草稿。"}
                          </p>
                          <Button
                            variant="plain"
                            className="dash-triage-link"
                            onClick={() => (
                              isReview
                                ? onEditArticle?.(item.id, item.title)
                                : onPublishArticle(item.id, item.title, "wechat")
                            )}
                          >
                            {isReview ? "打开编辑器" : "查看回执"}
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <div className="dash-triage-clear">
                  <CheckCircle2 size={17} />
                  <div>
                    <strong>当前没有积压待办</strong>
                    <p>所有稿件状态清晰，可以安心继续写作或新建主题。</p>
                  </div>
                </div>
              )}

              <div className="dash-triage-foot">
                <div className="dash-triage-summary">
                  <span><Layers size={12} aria-hidden="true" />全部 <strong>{stats.total}</strong></span>
                  <span><CheckCircle2 size={12} aria-hidden="true" />已成稿 <strong className="is-brand">{stats.generated}</strong></span>
                  <span><PenLine size={12} aria-hidden="true" />写作中 <strong>{stats.draft}</strong></span>
                </div>
                <Collapse className="dash-metrics-collapse" label="创作耗时与返工统计">
                  <div className="dash-metrics-detail">
                    <div>
                      <span>首次成稿中位数</span>
                      <strong>
                        {workflowMetrics.medianMinutes === null
                          ? "暂无样本"
                          : workflowMetrics.medianMinutes < 60
                            ? `${workflowMetrics.medianMinutes} 分钟`
                            : `${(workflowMetrics.medianMinutes / 60).toFixed(1)} 小时`}
                      </strong>
                    </div>
                    <div>
                      <span>活跃编辑中位数</span>
                      <strong>{workflowMetrics.medianActiveMinutes !== null ? `${workflowMetrics.medianActiveMinutes} 分钟` : "暂无样本"}</strong>
                    </div>
                    <div>
                      <span>审核后返工次数</span>
                      <strong>{workflowMetrics.reworkCount} 次</strong>
                    </div>
                  </div>
                </Collapse>
              </div>
            </aside>
          </section>
        )}

        {/* ── 主稿件列表卡片（统一 4 列表格） ── */}
        <section className="dash-list-card" aria-label="稿件列表">
          <div className="dash-list-head">
            <h2 className="dash-heading-with-icon">
              <FileText size={16} aria-hidden="true" />
              稿件
            </h2>
            {(viewMode === "list" || query) && (
              <div className="dash-filters" role="group" aria-label="文章进度筛选">
                {ARTICLE_FILTERS.map(item => {
                  const count = allArticles.filter(article => matchesArticleFilter(article, item.id)).length
                  const FilterIcon = item.id === "all"
                    ? Layers
                    : item.id === "writing"
                      ? PenLine
                      : item.id === "review"
                        ? Eye
                        : item.id === "ready"
                          ? Send
                          : CheckCircle2
                  return (
                    <Button
                      variant="plain"
                      key={item.id}
                      aria-pressed={filter === item.id}
                      onClick={() => setFilter(item.id)}
                    >
                      <FilterIcon size={13} aria-hidden="true" />
                      {item.label}
                      <span>{count}</span>
                    </Button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="dash-toolbar">
            <label className="dash-search">
              <Search size={14} />
              <Input
                aria-label="搜索文章"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="搜索文章标题…"
              />
              {query && (
                <Button
                  variant="plain"
                  className="dash-search-clear"
                  title="清除搜索"
                  aria-label="清除搜索"
                  onClick={() => setQuery("")}
                >
                  <X size={13} />
                </Button>
              )}
            </label>

            <div className="dash-toolbar-right">
              <div className="dash-view-switch" role="group" aria-label="文章列表视图">
                <Button
                  variant="plain"
                  aria-pressed={viewMode === "list"}
                  onClick={() => setViewMode("list")}
                  title="全部文章列表"
                >
                  <LayoutList size={14} />
                  列表
                </Button>
                <Button
                  variant="plain"
                  aria-pressed={viewMode === "status"}
                  onClick={() => setViewMode("status")}
                  title="按状态分类"
                >
                  <Rows size={14} />
                  按状态
                </Button>
              </div>

              {viewMode === "list" && (
                <SelectField
                  className="dash-sort-select"
                  aria-label="排序方式"
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as SortMode)}
                >
                  <option value="recent">最近编辑</option>
                  <option value="oldest">最早编辑</option>
                  <option value="title">按标题</option>
                </SelectField>
              )}

              <Button
                variant="plain"
                className="dash-refresh-btn"
                onClick={loadArticles}
                disabled={loading}
                title="刷新"
                aria-label="刷新文章列表"
              >
                <RefreshCw size={14} className={loading ? "dash-spin" : ""} />
              </Button>
            </div>
          </div>

          {loadError ? (
            <div className="dash-empty" role="alert">
              <AlertTriangle size={28} className="dash-error-icon" />
              <h3>文章列表加载失败</h3>
              <p>请检查网络连接或服务端状态后重试。</p>
              <Button variant="secondary" onClick={() => void loadArticles()}>
                重新加载
              </Button>
            </div>
          ) : loading ? (
            <div className="dash-loading">
              <RefreshCw size={20} className="dash-spin" />
              <span>正在加载稿件...</span>
            </div>
          ) : viewMode === "status" && !query ? (
            renderStatusView()
          ) : (
            <>
              {renderArticleTable(pagedArticles, allArticles.length ? "没有匹配的稿件" : "还没有任何稿件")}
              {visibleArticles.length > ARTICLE_PAGE_SIZE && (
                <nav className="dash-pagination" aria-label="文章列表分页">
                  <Button
                    variant="secondary"
                    disabled={page === 1}
                    onClick={() => setPage(current => Math.max(1, current - 1))}
                  >
                    上一页
                  </Button>
                  <span>
                    第 {page} / {pageCount} 页 · 共 {visibleArticles.length} 篇
                  </span>
                  <Button
                    variant="secondary"
                    disabled={page === pageCount}
                    onClick={() => setPage(current => Math.min(pageCount, current + 1))}
                  >
                    下一页
                  </Button>
                </nav>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  )
}
