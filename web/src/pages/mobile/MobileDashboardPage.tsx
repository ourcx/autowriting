import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Eye,
  FileText,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { slugifyArticleTitle } from "../../../shared/articleUrl"
import Button from "../../components/Button/Button"
import { Input } from "../../components/FormControls/FormControls"
import { showConfirm, toast } from "../../components/Toast/Toast"
import {
  deleteArticle,
  extractErrorMessage,
  fetchArticleList,
  saveArticle,
} from "../../utils/apiHelpers"
import { articleEditorUrl } from "../../utils/articleNavigation"
import MobileShell from "./MobileShell"
import "./MobileDashboardPage.css"

type ArticleStatus =
  | "brief"
  | "materials"
  | "drafting"
  | "review"
  | "ready"
  | "wechat_draft"
  | "draft"
  | "generated"
  | "published"

interface Article {
  id: string
  date: string
  title: string
  status: ArticleStatus
  createdAt: string
}

type StatusTone = "neutral" | "amber" | "indigo" | "brand"

const STATUS_META: Record<ArticleStatus, { label: string; tone: StatusTone }> = {
  brief: { label: "补充任务", tone: "indigo" },
  materials: { label: "收集素材", tone: "indigo" },
  drafting: { label: "编辑中", tone: "indigo" },
  draft: { label: "编辑中", tone: "indigo" },
  review: { label: "待核对回执", tone: "amber" },
  generated: { label: "待审核", tone: "amber" },
  ready: { label: "待推送", tone: "brand" },
  wechat_draft: { label: "已同步草稿", tone: "brand" },
  published: { label: "已发布", tone: "brand" },
}

type FilterId = "all" | "writing" | "review" | "ready" | "published"

interface FilterOption {
  id: FilterId
  label: string
  statuses: readonly ArticleStatus[] | null
}

const FILTER_OPTIONS: readonly FilterOption[] = [
  { id: "all", label: "全部", statuses: null },
  { id: "writing", label: "写作中", statuses: ["brief", "materials", "drafting", "draft"] },
  { id: "review", label: "待审核", statuses: ["review", "generated"] },
  { id: "ready", label: "待推送", statuses: ["ready"] },
  { id: "published", label: "已发布", statuses: ["wechat_draft", "published"] },
]

const DEFAULT_HERO_COVER = "/assets/ui/article-cover-default.webp"
const PENDING_STATUSES: readonly ArticleStatus[] = ["review", "ready", "generated"]
const PUBLISHABLE_STATUSES: readonly ArticleStatus[] = [
  "review",
  "ready",
  "wechat_draft",
  "generated",
  "published",
]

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
        return `${parsed.getFullYear()}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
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

function getTodayDateString(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function matchesFilter(article: Article, filterId: FilterId): boolean {
  const option = FILTER_OPTIONS.find(item => item.id === filterId)
  if (!option || !option.statuses) return true
  return option.statuses.includes(article.status)
}

function getStatusIcon(status: ArticleStatus) {
  if (status === "published" || status === "wechat_draft") return CheckCircle2
  if (status === "ready") return Send
  if (status === "review" || status === "generated") return Eye
  if (status === "drafting" || status === "draft") return PenLine
  return FileText
}

export default function MobileDashboardPage() {
  const navigate = useNavigate()
  const [articles, setArticles] = useState<Article[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [newDate, setNewDate] = useState(getTodayDateString)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<FilterId>("all")
  const [heroCoverBroken, setHeroCoverBroken] = useState(false)
  const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({})
  const titleInputRef = useRef<HTMLInputElement>(null)

  const loadArticles = useCallback(async () => {
    try {
      setLoading(true)
      setLoadError(false)
      const list = await fetchArticleList()
      setArticles(list)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadArticles()
  }, [loadArticles])

  useEffect(() => {
    if (showCreateForm) {
      window.setTimeout(() => titleInputRef.current?.focus(), 60)
    }
  }, [showCreateForm])

  const sortedArticles = useMemo(() => {
    return [...articles].sort((a, b) => getArticleTimestamp(b) - getArticleTimestamp(a))
  }, [articles])

  const resumeArticle = useMemo(() => {
    return sortedArticles.find(article => article.status === "ready")
      || sortedArticles.find(article => article.status === "review" || article.status === "generated")
      || sortedArticles.find(article => article.status !== "wechat_draft" && article.status !== "published")
      || sortedArticles[0]
      || null
  }, [sortedArticles])

  const resumeCover = useMemo(() => {
    if (!resumeArticle) return null
    return getArticleCoverPreview(resumeArticle.id)
  }, [resumeArticle])

  const pendingArticles = useMemo(() => {
    return sortedArticles.filter(
      article =>
        article.id !== resumeArticle?.id &&
        PENDING_STATUSES.includes(article.status),
    )
  }, [sortedArticles, resumeArticle?.id])

  const canPublishResume = Boolean(
    resumeArticle && PUBLISHABLE_STATUSES.includes(resumeArticle.status),
  )

  useEffect(() => {
    setHeroCoverBroken(false)
  }, [resumeArticle?.id, resumeCover])

  const stats = useMemo(() => {
    const generated = articles.filter(a =>
      a.status === "review"
      || a.status === "ready"
      || a.status === "wechat_draft"
      || a.status === "generated"
      || a.status === "published",
    ).length
    const writing = articles.filter(a =>
      a.status === "brief"
      || a.status === "materials"
      || a.status === "drafting"
      || a.status === "draft",
    ).length
    return {
      total: articles.length,
      generated,
      writing,
    }
  }, [articles])

  const filterCounts = useMemo(() => {
    const counts: Record<FilterId, number> = {
      all: articles.length,
      writing: 0,
      review: 0,
      ready: 0,
      published: 0,
    }
    for (const article of articles) {
      if (matchesFilter(article, "writing")) counts.writing += 1
      if (matchesFilter(article, "review")) counts.review += 1
      if (matchesFilter(article, "ready")) counts.ready += 1
      if (matchesFilter(article, "published")) counts.published += 1
    }
    return counts
  }, [articles])

  const visibleArticles = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return sortedArticles.filter(article => {
      if (!matchesFilter(article, filter)) return false
      if (!keyword) return true
      return `${article.title} ${article.date}`.toLowerCase().includes(keyword)
    })
  }, [sortedArticles, filter, query])

  const handleToggleCreate = () => {
    setShowCreateForm(prev => {
      const next = !prev
      if (next) {
        window.scrollTo({ top: 0, behavior: "smooth" })
      }
      return next
    })
  }

  const handleCreateArticle = async () => {
    if (creating) return
    if (!newDate) {
      toast.warn("请选择文章日期")
      return
    }
    const dateStr = newDate.replace(/-/g, "")
    const trimmedTitle = newTitle.trim()
    const slug = trimmedTitle ? slugifyArticleTitle(trimmedTitle).slice(0, 48).replace(/-+$/g, "") : ""
    const articleId = slug ? `${dateStr}-${slug}` : `${dateStr}-${Date.now()}`

    setCreating(true)
    try {
      await saveArticle(articleId, {
        title: trimmedTitle || undefined,
      })
      if (trimmedTitle) {
        try {
          localStorage.setItem(`article_title_${articleId}`, trimmedTitle)
        } catch {
          // 忽略本地存储配额异常
        }
      }
      setNewTitle("")
      setShowCreateForm(false)
      navigate(articleEditorUrl(articleId, { title: trimmedTitle || undefined }))
    } catch (err) {
      toast.error(extractErrorMessage(err, "创建文章失败，请重试"))
    } finally {
      setCreating(false)
    }
  }

  const handleDeleteArticle = (article: Article) => {
    showConfirm({
      message: "确定删除这篇文章？",
      detail: `「${article.title || "未命名文章"}」删除后无法恢复。`,
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        try {
          await deleteArticle(article.id)
          toast.success("已删除文章")
          await loadArticles()
        } catch (err) {
          toast.error(extractErrorMessage(err, "删除失败，请重试"))
        }
      },
    })
  }

  const openEditor = (article: Article) => {
    navigate(articleEditorUrl(article.id, { title: article.title }))
  }

  const openAiGenerate = (article: Article) => {
    navigate(`/m/articles/${encodeURIComponent(article.id)}/generate`)
  }

  const openPublish = (article: Article) => {
    navigate(`/m/articles/${encodeURIComponent(article.id)}/publish`)
  }

  const resumeMeta = resumeArticle ? (STATUS_META[resumeArticle.status] || STATUS_META.draft) : null
  const heroImageSrc = !heroCoverBroken && resumeCover ? resumeCover : DEFAULT_HERO_COVER

  return (
    <MobileShell
      activeTab="home"
      title="文章工作台"
      headerRight={(
        <Button
          variant="plain"
          className={showCreateForm ? "md-new-btn md-new-btn--active" : "md-new-btn"}
          onClick={handleToggleCreate}
        >
          {showCreateForm ? <X size={15} /> : <Plus size={15} />}
          <span>{showCreateForm ? "收起" : "新建"}</span>
        </Button>
      )}
    >
      <div className="md-page">
        {/* ── 可展开「新建文章」卡片 ── */}
        {showCreateForm && (
          <section className="md-create-card" aria-label="新建文章">
            <div className="md-create-head">
              <h2 className="md-section-title">新建文章</h2>
              <Button
                variant="plain"
                className="md-icon-close"
                onClick={() => setShowCreateForm(false)}
                aria-label="关闭新建卡片"
              >
                <X size={18} />
              </Button>
            </div>

            <div className="md-create-fields">
              <label className="md-field">
                <span className="md-field-label">文章标题（选填）</span>
                <Input
                  ref={titleInputRef}
                  type="text"
                  className="md-input"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  placeholder="输入题目，或留空稍后由 AI 拟题"
                  maxLength={100}
                />
              </label>

              <label className="md-field">
                <span className="md-field-label">发布日期</span>
                <div className="md-date-wrap">
                  <Calendar size={16} className="md-date-icon" />
                  <Input
                    type="date"
                    className="md-input md-input--date"
                    value={newDate}
                    onChange={e => setNewDate(e.target.value)}
                  />
                </div>
              </label>
            </div>

            <div className="md-create-actions">
              <Button
                variant="plain"
                className="md-btn md-btn--secondary"
                onClick={() => setShowCreateForm(false)}
                disabled={creating}
              >
                取消
              </Button>
              <Button
                variant="plain"
                className="md-btn md-btn--primary"
                onClick={() => void handleCreateArticle()}
                disabled={creating}
              >
                <Plus size={16} />
                <span>{creating ? "创建中..." : "创建并进入编辑"}</span>
              </Button>
            </div>
          </section>
        )}

        {/* ── 首屏「继续编辑」主卡 ── */}
        {resumeArticle && resumeMeta && (
          <section className="md-hero-card" aria-label="继续编辑">
            <div className="md-hero-cover-wrap">
              <img
                src={heroImageSrc}
                alt={resumeArticle.title || "文章封面"}
                className="md-hero-cover"
                onError={() => {
                  if (!heroCoverBroken) setHeroCoverBroken(true)
                }}
              />
              <span className="md-hero-eyebrow">继续编辑</span>
            </div>

            <div className="md-hero-body">
              <div className="md-hero-meta">
                <span className={`md-pill md-pill--${resumeMeta.tone}`}>
                  {resumeMeta.label}
                </span>
                <span className="md-date-pill">
                  <Calendar size={12} />
                  <span>{formatArticleDate(resumeArticle.date) || formatEditedTime(resumeArticle.createdAt)}</span>
                </span>
              </div>

              <h2 className="md-hero-title">
                {resumeArticle.title || "未命名文章"}
              </h2>

              <div className={canPublishResume ? "md-hero-actions md-hero-actions--triple" : "md-hero-actions"}>
                <Button
                  variant="plain"
                  className="md-btn md-btn--primary"
                  onClick={() => openEditor(resumeArticle)}
                >
                  <PenLine size={15} />
                  <span>继续编辑</span>
                </Button>
                <Button
                  variant="plain"
                  className="md-btn md-btn--emerald-soft"
                  onClick={() => openAiGenerate(resumeArticle)}
                >
                  <Sparkles size={15} />
                  <span>{canPublishResume ? "AI 生成" : "AI 全屏生成"}</span>
                </Button>
                {canPublishResume && (
                  <Button
                    variant="plain"
                    className="md-btn md-btn--secondary"
                    onClick={() => openPublish(resumeArticle)}
                  >
                    <Send size={15} />
                    <span>推文发布</span>
                  </Button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── 待处理提醒条 ── */}
        {pendingArticles.length > 0 && (
          <section className="md-pending-card" aria-label="待处理提醒">
            <div className="md-pending-head">
              <div className="md-pending-title-wrap">
                <Bell size={14} className="md-pending-icon" />
                <span className="md-pending-title">
                  待处理（{pendingArticles.length} 项）
                </span>
              </div>
              {pendingArticles.length > 2 && (
                <Button
                  variant="plain"
                  className="md-pending-more"
                  onClick={() => setFilter("review")}
                >
                  查看全部
                </Button>
              )}
            </div>
            <ul className="md-pending-list">
              {pendingArticles.slice(0, 2).map(article => {
                const meta = STATUS_META[article.status] || STATUS_META.review
                const isReady = article.status === "ready"
                return (
                  <li key={article.id}>
                    <Button
                      variant="plain"
                      className="md-pending-row"
                      onClick={() => (isReady ? openPublish(article) : openEditor(article))}
                    >
                      <span className={`md-pill md-pill--${meta.tone}`}>{meta.label}</span>
                      <span className="md-pending-row-title">
                        {article.title || "未命名文章"}
                      </span>
                      <span className="md-pending-row-cta">
                        <span>{isReady ? "去发布" : "去处理"}</span>
                        <ChevronRight size={14} />
                      </span>
                    </Button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {/* ── 快捷数据概览条 ── */}
        <section className="md-stats-grid" aria-label="稿件概览">
          <Button
            variant="plain"
            className="md-stat-card"
            onClick={() => setFilter("all")}
          >
            <span className="md-stat-value">{stats.total}</span>
            <span className="md-stat-label">全部稿件</span>
          </Button>
          <Button
            variant="plain"
            className="md-stat-card"
            onClick={() => setFilter("ready")}
          >
            <span className="md-stat-value md-stat-value--brand">{stats.generated}</span>
            <span className="md-stat-label">已成稿</span>
          </Button>
          <Button
            variant="plain"
            className="md-stat-card"
            onClick={() => setFilter("writing")}
          >
            <span className="md-stat-value md-stat-value--indigo">{stats.writing}</span>
            <span className="md-stat-label">写作中</span>
          </Button>
        </section>

        {/* ── 搜索框 + 横向状态筛选胶囊 ── */}
        <section className="md-filter-section" aria-label="筛选稿件">
          <div className="md-search-box">
            <Search size={17} className="md-search-icon" />
            <Input
              type="search"
              className="md-search-input"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索标题或日期..."
              aria-label="搜索稿件"
            />
            {query && (
              <Button
                variant="plain"
                className="md-search-clear"
                onClick={() => setQuery("")}
                aria-label="清空搜索"
              >
                <X size={15} />
              </Button>
            )}
          </div>

          <div className="md-chips" role="tablist" aria-label="文章状态筛选">
            {FILTER_OPTIONS.map(option => {
              const isActive = option.id === filter
              const count = filterCounts[option.id]
              return (
                <Button
                  key={option.id}
                  variant="plain"
                  role="tab"
                  aria-selected={isActive}
                  className={isActive ? "md-chip md-chip--active" : "md-chip"}
                  onClick={() => setFilter(option.id)}
                >
                  <span>{option.label}</span>
                  <span className="md-chip-count">{count}</span>
                </Button>
              )
            })}
          </div>
        </section>

        {/* ── 卡片式稿件列表 ── */}
        <section className="md-list-section" aria-label="稿件列表">
          {loading ? (
            <div className="md-skeleton-list" aria-busy="true">
              {[0, 1, 2].map(idx => (
                <div key={idx} className="md-skeleton-card">
                  <div className="md-skeleton-thumb" />
                  <div className="md-skeleton-lines">
                    <div className="md-skeleton-line md-skeleton-line--long" />
                    <div className="md-skeleton-line md-skeleton-line--short" />
                  </div>
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="md-empty-card">
              <p className="md-empty-title">加载稿件列表失败</p>
              <p className="md-empty-desc">请检查网络连接后重试。</p>
              <Button
                variant="plain"
                className="md-btn md-btn--secondary md-empty-cta"
                onClick={() => void loadArticles()}
              >
                <RefreshCw size={15} />
                <span>重新加载</span>
              </Button>
            </div>
          ) : visibleArticles.length === 0 ? (
            <div className="md-empty-card">
              <p className="md-empty-title">
                {query || filter !== "all" ? "没有匹配的稿件" : "还没有文章"}
              </p>
              <p className="md-empty-desc">
                {query || filter !== "all"
                  ? "试试换个关键词，或切换回「全部」查看所有稿件。"
                  : "点右上角「新建」，随时在手机上起草第一篇文章。"}
              </p>
              {(query || filter !== "all") ? (
                <Button
                  variant="plain"
                  className="md-btn md-btn--secondary md-empty-cta"
                  onClick={() => {
                    setQuery("")
                    setFilter("all")
                  }}
                >
                  清除筛选
                </Button>
              ) : (
                <Button
                  variant="plain"
                  className="md-btn md-btn--primary md-empty-cta"
                  onClick={() => setShowCreateForm(true)}
                >
                  <Plus size={16} />
                  <span>新建第一篇文章</span>
                </Button>
              )}
            </div>
          ) : (
            <ul className="md-article-list">
              {visibleArticles.map(article => {
                const meta = STATUS_META[article.status] || STATUS_META.draft
                const cover = getArticleCoverPreview(article.id)
                const showCover = Boolean(cover && !brokenCovers[article.id])
                const StatusIcon = getStatusIcon(article.status)
                const timeLabel = formatEditedTime(article.createdAt, article.date)

                return (
                  <li key={article.id} className="md-article-card">
                    <Button
                      variant="plain"
                      className="md-article-main"
                      onClick={() => openEditor(article)}
                    >
                      <div className={showCover ? "md-thumb" : `md-thumb md-thumb--${meta.tone}`}>
                        {showCover ? (
                          <img
                            src={cover ?? ""}
                            alt=""
                            className="md-thumb-img"
                            onError={() => {
                              setBrokenCovers(prev => ({ ...prev, [article.id]: true }))
                            }}
                          />
                        ) : (
                          <StatusIcon size={18} />
                        )}
                      </div>

                      <div className="md-article-info">
                        <h3 className="md-article-title">
                          {article.title || "未命名文章"}
                        </h3>
                        <div className="md-article-meta">
                          <span className={`md-pill md-pill--${meta.tone}`}>
                            {meta.label}
                          </span>
                          <span className="md-article-date">{timeLabel}</span>
                        </div>
                      </div>
                    </Button>

                    <div className="md-article-actions">
                      <Button
                        variant="plain"
                        className="md-action-btn"
                        onClick={() => openEditor(article)}
                      >
                        <PenLine size={14} />
                        <span>编辑</span>
                      </Button>
                      <Button
                        variant="plain"
                        className="md-action-btn md-action-btn--ai"
                        onClick={() => openAiGenerate(article)}
                      >
                        <Sparkles size={14} />
                        <span>AI 生文</span>
                      </Button>
                      <Button
                        variant="plain"
                        className="md-action-btn md-action-btn--publish"
                        onClick={() => openPublish(article)}
                      >
                        <Send size={14} />
                        <span>发布</span>
                      </Button>
                      <Button
                        variant="plain"
                        className="md-action-btn md-action-btn--danger"
                        onClick={() => handleDeleteArticle(article)}
                      >
                        <Trash2 size={14} />
                        <span>删除</span>
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </MobileShell>
  )
}
