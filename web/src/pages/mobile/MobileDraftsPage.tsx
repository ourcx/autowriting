import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Link2,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import MobileShell from "./MobileShell"
import Button from "../../components/Button/Button"
import { showConfirm, toast } from "../../components/Toast/Toast"
import { useAuth } from "../../store/useAuth"
import {
  extractErrorMessage,
  fetchJson,
  fetchWechatBindingStatus,
  fetchWechatSessionStatus,
  publishWechatDraft,
} from "../../utils/apiHelpers"
import {
  getWechatHeaders,
  hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
  loadWechatCredentials,
  loadWechatPublishOptions,
} from "../../utils/accountBindings"
import { DEFAULT_WECHAT_BROWSER_PUBLISH_OPTIONS } from "../../../shared/wechatPublish"
import "./MobileDraftsPage.css"

interface DraftItem {
  media_id: string
  update_time: number
  title: string
  digest: string
  thumb_url: string | null
  url: string | null
  count: number
}

interface DraftListResponse {
  items: DraftItem[]
  total_count: number
  item_count: number
}

interface DraftDetailResponse {
  title?: string
  content?: string
  digest?: string
  thumb_url?: string | null
}

interface DraftDetailState {
  loading: boolean
  paragraphs: string[]
  digest: string
  error: string | null
}

const PAGE_SIZE = 10
const WECHAT_MP_URL = "https://mp.weixin.qq.com"

function wxImg(url: string | null | undefined): string | null {
  if (!url) return null
  const normalized = url.replace(
    /^http:\/\/((?:[a-z0-9-]+\.)?(?:mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn|wx\.qlogo\.cn))(?=\/|$)/i,
    "https://$1",
  )
  return `/api/wechat/proxy-img?url=${encodeURIComponent(normalized)}`
}

function formatTime(ts: number): string {
  if (!ts) return "刚刚"
  const d = new Date(ts * 1000)
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = String(d.getHours()).padStart(2, "0")
  const minutes = String(d.getMinutes()).padStart(2, "0")
  const nowYear = new Date().getFullYear()
  if (d.getFullYear() !== nowYear) {
    return `${d.getFullYear()}年${month}月${day}日`
  }
  return `${month}月${day}日 ${hours}:${minutes}`
}

function extractPlainParagraphs(html: string): string[] {
  if (!html.trim()) return []
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, "text/html")
    doc.querySelectorAll("script, style, noscript").forEach(node => node.remove())
    const blocks = Array.from(
      doc.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, blockquote"),
    )
    const lines: string[] = []
    for (const block of blocks) {
      const text = (block.textContent ?? "").replace(/\s+/g, " ").trim()
      if (text && lines[lines.length - 1] !== text) {
        lines.push(text)
      }
    }
    if (lines.length > 0) return lines
    const fallbackText = (doc.body.textContent ?? "").replace(/\s+/g, " ").trim()
    return fallbackText ? [fallbackText] : []
  } catch {
    const stripped = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    return stripped ? [stripped] : []
  }
}

function openWechatMpBackend(): void {
  window.open(WECHAT_MP_URL, "_blank", "noopener,noreferrer")
}

export default function MobileDraftsPage() {
  const navigate = useNavigate()
  const { user } = useAuth()

  const [bound, setBound] = useState<boolean | null>(null)
  const [serverSessionReady, setServerSessionReady] = useState(false)
  const [sessionAccountName, setSessionAccountName] = useState<string | null>(null)

  const [drafts, setDrafts] = useState<DraftItem[]>([])
  const [draftTotal, setDraftTotal] = useState(0)
  const [draftOffset, setDraftOffset] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({})
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [detailCache, setDetailCache] = useState<Record<string, DraftDetailState>>({})
  const [publishingId, setPublishingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const hasHostedSession =
    serverSessionReady || Boolean(user && hasWechatAnalyticsCookies(user.id))

  const fetchDrafts = useCallback(async (offset: number) => {
    const isInitial = offset === 0
    if (isInitial) {
      setLoading(true)
    } else {
      setLoadingMore(true)
    }
    setError(null)
    try {
      const data = await fetchJson<DraftListResponse>(
        `/api/wechat/drafts?offset=${offset}&count=${PAGE_SIZE}`,
        { headers: getWechatHeaders() },
      )
      const items = Array.isArray(data.items) ? data.items : []
      if (isInitial) {
        setDrafts(items)
        setBrokenThumbs({})
      } else {
        setDrafts(prev => {
          const seen = new Set(prev.map(item => item.media_id))
          const next = items.filter(item => !seen.has(item.media_id))
          return [...prev, ...next]
        })
      }
      setDraftTotal(typeof data.total_count === "number" ? data.total_count : items.length)
      setDraftOffset(offset + (typeof data.item_count === "number" ? data.item_count : items.length))
    } catch (err) {
      setError(extractErrorMessage(err, "拉取微信草稿箱失败"))
    } finally {
      if (isInitial) {
        setLoading(false)
      } else {
        setLoadingMore(false)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const localBound = Boolean(loadWechatCredentials())

    void fetchWechatBindingStatus(getWechatHeaders())
      .then(status => {
        if (cancelled) return
        setBound(Boolean(status.bound || localBound))
      })
      .catch(() => {
        if (cancelled) return
        setBound(localBound)
      })

    void fetchWechatSessionStatus()
      .then(session => {
        if (cancelled) return
        setServerSessionReady(Boolean(session.connected))
        setSessionAccountName(session.connected ? (session.accountName ?? null) : null)
      })
      .catch(() => {
        if (cancelled) return
        setServerSessionReady(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (bound) {
      void fetchDrafts(0)
    }
  }, [bound, fetchDrafts])

  const handleRefresh = useCallback(() => {
    if (!bound || loading) return
    setExpandedId(null)
    setDetailCache({})
    void fetchDrafts(0)
  }, [bound, loading, fetchDrafts])

  const loadDraftDetail = useCallback(async (item: DraftItem) => {
    setDetailCache(prev => ({
      ...prev,
      [item.media_id]: {
        loading: true,
        paragraphs: prev[item.media_id]?.paragraphs ?? [],
        digest: item.digest,
        error: null,
      },
    }))
    try {
      const data = await fetchJson<DraftDetailResponse>(
        `/api/wechat/draft/${encodeURIComponent(item.media_id)}`,
        { headers: getWechatHeaders() },
      )
      const paragraphs = extractPlainParagraphs(data.content ?? "")
      setDetailCache(prev => ({
        ...prev,
        [item.media_id]: {
          loading: false,
          paragraphs,
          digest: (data.digest ?? item.digest ?? "").trim(),
          error: null,
        },
      }))
    } catch (err) {
      setDetailCache(prev => ({
        ...prev,
        [item.media_id]: {
          loading: false,
          paragraphs: [],
          digest: item.digest,
          error: extractErrorMessage(err, "加载草稿正文失败"),
        },
      }))
    }
  }, [])

  const handleToggleExpand = useCallback((item: DraftItem) => {
    if (expandedId === item.media_id) {
      setExpandedId(null)
      return
    }
    setExpandedId(item.media_id)
    const cached = detailCache[item.media_id]
    if (!cached || cached.error) {
      void loadDraftDetail(item)
    }
  }, [expandedId, detailCache, loadDraftDetail])

  const executePublish = useCallback(async (item: DraftItem, index: number) => {
    if (publishingId) return
    const localCookies = user ? loadWechatAnalyticsCookies(user.id) : ""
    if (!serverSessionReady && !localCookies) {
      toast.warn("微信托管会话未连接，请前往公众号后台手动发布", {
        action: { label: "前往后台", onClick: openWechatMpBackend },
      })
      return
    }
    const options = user
      ? loadWechatPublishOptions(user.id)
      : DEFAULT_WECHAT_BROWSER_PUBLISH_OPTIONS

    setPublishingId(item.media_id)
    try {
      const result = await publishWechatDraft(
        {
          mediaId: item.media_id,
          index,
          ...(serverSessionReady ? { useServerSession: true } : { cookies: localCookies }),
          options,
        },
        getWechatHeaders(),
      )
      toast.success(
        result.status === "reviewing"
          ? `「${item.title || "草稿"}」已提交微信审核`
          : `「${item.title || "草稿"}」已确认发表`,
        {
          duration: 0,
          action: { label: "查看后台", onClick: openWechatMpBackend },
        },
      )
      setDraftOffset(0)
      await fetchDrafts(0)
    } catch (err) {
      toast.error(extractErrorMessage(err, "发布到公众号失败"))
    } finally {
      setPublishingId(null)
    }
  }, [publishingId, user, serverSessionReady, fetchDrafts])

  const handlePublishClick = useCallback((item: DraftItem, index: number) => {
    if (publishingId) return
    if (!hasHostedSession) {
      showConfirm({
        message: "尚未连接微信托管会话",
        detail: "当前未检测到可用的公众号托管登录态，请前往微信公众平台后台手动发布，或先在账号页扫码连接。",
        confirmText: "前往公众号后台",
        cancelText: "稍后再说",
        onConfirm: openWechatMpBackend,
      })
      return
    }
    showConfirm({
      message: `确认发布「${item.title || "未命名草稿"}」？`,
      detail: "将通过已连接的微信托管会话提交发布，请确认标题、封面与正文内容无误。",
      confirmText: "确认发布",
      cancelText: "取消",
      onConfirm: () => {
        void executePublish(item, index)
      },
    })
  }, [publishingId, hasHostedSession, executePublish])

  const executeDelete = useCallback(async (item: DraftItem) => {
    if (deletingId) return
    setDeletingId(item.media_id)
    try {
      await fetchJson(`/api/wechat/draft/${encodeURIComponent(item.media_id)}`, {
        method: "DELETE",
        headers: getWechatHeaders(),
      })
      setDrafts(prev => prev.filter(draft => draft.media_id !== item.media_id))
      setDraftTotal(prev => Math.max(0, prev - 1))
      if (expandedId === item.media_id) {
        setExpandedId(null)
      }
      toast.success(`草稿「${item.title || "未命名草稿"}」已删除`)
    } catch (err) {
      toast.error(extractErrorMessage(err, "删除草稿失败"))
    } finally {
      setDeletingId(null)
    }
  }, [deletingId, expandedId])

  const handleDeleteClick = useCallback((item: DraftItem) => {
    if (deletingId) return
    showConfirm({
      message: `确定删除草稿「${item.title || "未命名草稿"}」？`,
      detail: "删除后会同步从微信公众号草稿箱移除，此操作不可撤销。",
      confirmText: "确认删除",
      cancelText: "取消",
      danger: true,
      onConfirm: () => {
        void executeDelete(item)
      },
    })
  }, [deletingId, executeDelete])

  const headerRefreshButton = (
    <Button
      variant="plain"
      className="m-dr-header-refresh"
      aria-label="刷新草稿箱"
      disabled={loading || bound !== true}
      onClick={handleRefresh}
    >
      <RefreshCw size={18} className={loading ? "m-dr-spin" : ""} />
    </Button>
  )

  const hasMore = drafts.length < draftTotal

  return (
    <MobileShell
      activeTab="drafts"
      title="微信草稿箱"
      headerRight={headerRefreshButton}
    >
      <div className="m-dr-page">
        {bound === null && (
          <div className="m-dr-state-card" role="status" aria-live="polite">
            <Loader2 size={26} className="m-dr-spin m-dr-state-spinner" />
            <p className="m-dr-state-title">正在检查公众号连接状态…</p>
          </div>
        )}

        {bound === false && (
          <section className="m-dr-guide-card" aria-label="绑定微信公众号引导">
            <div className="m-dr-guide-icon" aria-hidden="true">
              <Link2 size={26} />
            </div>
            <h2 className="m-dr-guide-title">连接微信公众号</h2>
            <p className="m-dr-guide-desc">
              绑定公众号 AppID 与 AppSecret 后，即可在手机端随时查看、预览、发布或清理微信草稿箱内容。
            </p>
            <Button
              variant="brand"
              className="m-dr-guide-btn"
              onClick={() => navigate("/account?bind=wechat")}
            >
              立即绑定
            </Button>
          </section>
        )}

        {bound === true && (
          <>
            <section className="m-dr-status-bar" aria-label="草稿箱状态概览">
              <div className="m-dr-status-info">
                <span className="m-dr-status-dot" aria-hidden="true" />
                <span className="m-dr-status-text">
                  {sessionAccountName ? `${sessionAccountName} · ` : ""}
                  共 {draftTotal} 篇草稿
                </span>
              </div>
              {hasHostedSession ? (
                <span className="m-dr-session-pill m-dr-session-pill--ready">
                  <ShieldCheck size={13} />
                  支持一键发布
                </span>
              ) : (
                <Button
                  variant="plain"
                  className="m-dr-session-pill m-dr-session-pill--mp"
                  onClick={openWechatMpBackend}
                >
                  <span>公众号后台</span>
                  <ExternalLink size={12} />
                </Button>
              )}
            </section>

            {error && (
              <div className="m-dr-error-card" role="alert">
                <div className="m-dr-error-copy">
                  <AlertCircle size={18} className="m-dr-error-icon" />
                  <span>{error}</span>
                </div>
                <Button
                  variant="secondary"
                  className="m-dr-retry-btn"
                  onClick={() => void fetchDrafts(0)}
                >
                  重试
                </Button>
              </div>
            )}

            {loading && drafts.length === 0 && (
              <div className="m-dr-state-card" role="status" aria-live="polite">
                <Loader2 size={26} className="m-dr-spin m-dr-state-spinner" />
                <p className="m-dr-state-title">正在拉取微信草稿箱…</p>
              </div>
            )}

            {!loading && !error && drafts.length === 0 && (
              <section className="m-dr-state-card" aria-label="空草稿箱提示">
                <div className="m-dr-empty-icon" aria-hidden="true">
                  <FileText size={26} />
                </div>
                <h2 className="m-dr-state-title">草稿箱还是空的</h2>
                <p className="m-dr-state-desc">
                  在排版页点击「保存到微信草稿」后，点击右上角刷新即可在这里查看与发布。
                </p>
                <Button
                  variant="secondary"
                  className="m-dr-empty-btn"
                  onClick={handleRefresh}
                >
                  <RefreshCw size={15} />
                  重新拉取
                </Button>
              </section>
            )}

            {drafts.length > 0 && (
              <section className="m-dr-list" aria-label="微信草稿列表">
                {drafts.map((item, index) => {
                  const thumbSrc = wxImg(item.thumb_url)
                  const showThumb = Boolean(thumbSrc && !brokenThumbs[item.media_id])
                  const isExpanded = expandedId === item.media_id
                  const detail = detailCache[item.media_id]
                  const isPublishing = publishingId === item.media_id
                  const isDeleting = deletingId === item.media_id
                  const isBusy = isPublishing || isDeleting

                  return (
                    <article key={item.media_id} className="m-dr-card">
                      <div className="m-dr-card-body">
                        <div className="m-dr-thumb">
                          {showThumb ? (
                            <img
                              src={thumbSrc ?? ""}
                              alt={`《${item.title || "未命名草稿"}》封面`}
                              className="m-dr-thumb-img"
                              loading="lazy"
                              onError={() =>
                                setBrokenThumbs(prev => ({ ...prev, [item.media_id]: true }))
                              }
                            />
                          ) : (
                            <div className="m-dr-thumb-placeholder" aria-hidden="true">
                              <FileText size={22} />
                            </div>
                          )}
                        </div>

                        <div className="m-dr-card-copy">
                          <h2 className="m-dr-card-title">
                            {item.title || "未命名草稿"}
                          </h2>
                          <p className="m-dr-card-digest">
                            {item.digest ? item.digest : "暂无摘要，点击下方查看全文预览"}
                          </p>
                          <div className="m-dr-card-meta">
                            <span className="m-dr-meta-item">
                              <Clock size={12} />
                              {formatTime(item.update_time)}
                            </span>
                            <span className="m-dr-meta-badge">
                              <Layers size={12} />
                              {Math.max(1, item.count)} 篇图文
                            </span>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="m-dr-expand-panel">
                          {(detail?.digest || item.digest) && (
                            <div className="m-dr-expand-block">
                              <span className="m-dr-expand-label">完整摘要</span>
                              <p className="m-dr-expand-digest">
                                {detail?.digest || item.digest}
                              </p>
                            </div>
                          )}

                          <div className="m-dr-expand-block">
                            <span className="m-dr-expand-label">正文预览</span>
                            {detail?.loading ? (
                              <div className="m-dr-expand-loading">
                                <Loader2 size={15} className="m-dr-spin" />
                                <span>正在读取草稿全文…</span>
                              </div>
                            ) : detail?.error ? (
                              <div className="m-dr-expand-error">
                                <span>{detail.error}</span>
                                <Button
                                  variant="plain"
                                  className="m-dr-expand-retry"
                                  onClick={() => void loadDraftDetail(item)}
                                >
                                  重试
                                </Button>
                              </div>
                            ) : detail && detail.paragraphs.length > 0 ? (
                              <div className="m-dr-expand-content">
                                {detail.paragraphs.map((paragraph, pIdx) => (
                                  <p key={pIdx} className="m-dr-expand-para">
                                    {paragraph}
                                  </p>
                                ))}
                              </div>
                            ) : (
                              <p className="m-dr-expand-empty">
                                该草稿暂无可预览的正文文本。
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="m-dr-actions" role="group" aria-label="草稿操作">
                        <Button
                          variant="plain"
                          className="m-dr-action-btn"
                          aria-expanded={isExpanded}
                          disabled={isBusy}
                          onClick={() => handleToggleExpand(item)}
                        >
                          {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          <span>{isExpanded ? "收起正文" : "查看全文"}</span>
                        </Button>

                        <span className="m-dr-action-divider" aria-hidden="true" />

                        <Button
                          variant="plain"
                          className="m-dr-action-btn m-dr-action-btn--brand"
                          disabled={isBusy}
                          onClick={() => handlePublishClick(item, index)}
                        >
                          {isPublishing ? (
                            <Loader2 size={16} className="m-dr-spin" />
                          ) : (
                            <Send size={15} />
                          )}
                          <span>{isPublishing ? "发布中…" : "发布公众号"}</span>
                        </Button>

                        <span className="m-dr-action-divider" aria-hidden="true" />

                        <Button
                          variant="plain"
                          className="m-dr-action-btn m-dr-action-btn--danger"
                          disabled={isBusy}
                          onClick={() => handleDeleteClick(item)}
                        >
                          {isDeleting ? (
                            <Loader2 size={16} className="m-dr-spin" />
                          ) : (
                            <Trash2 size={15} />
                          )}
                          <span>{isDeleting ? "删除中…" : "删除"}</span>
                        </Button>
                      </div>
                    </article>
                  )
                })}
              </section>
            )}

            {hasMore && (
              <div className="m-dr-load-more-wrap">
                <Button
                  variant="secondary"
                  className="m-dr-load-more-btn"
                  disabled={loadingMore}
                  onClick={() => void fetchDrafts(draftOffset)}
                >
                  {loadingMore ? (
                    <>
                      <Loader2 size={16} className="m-dr-spin" />
                      正在加载更多…
                    </>
                  ) : (
                    `加载更多草稿（已显示 ${drafts.length} / ${draftTotal}）`
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </MobileShell>
  )
}
