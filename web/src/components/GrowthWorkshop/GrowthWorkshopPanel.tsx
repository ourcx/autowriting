import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Eye,
  Loader2,
  PenLine,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  X,
} from "lucide-react"
import type {
  DistilledRuleItem,
  DistilledRulesResult,
  EvergreenCandidate,
} from "../../../shared/growthEngine"
import {
  buildSeriesOutlineDraft,
  distillWechatWinningRules,
  extractErrorMessage,
  fetchEvergreenCandidates,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { Checkbox, Input } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import "./GrowthWorkshopPanel.css"

export interface WinningRulesCardProps {
  onNavigateToProfile: () => void
}

export interface EvergreenWorkshopPanelProps {
  onRefreshArticle: (candidate: EvergreenCandidate) => Promise<void> | void
  onCreateSeriesArticle: (draft: {
    title: string
    task: string
    materials: string
    article: string
  }) => Promise<void> | void
}

type TierFilter = "all" | EvergreenCandidate["tier"]

const MAX_SERIES_SELECTION = 5
const MIN_SERIES_SELECTION = 2

const TIER_TABS: ReadonlyArray<{ id: TierFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "evergreen-star", label: "高潜" },
  { id: "refresh-ready", label: "可升级" },
  { id: "series-material", label: "专题" },
]

function getRuleCategoryTone(category: DistilledRuleItem["category"]): string {
  switch (category) {
    case "title":
      return "gw-rule-cat--emerald"
    case "opening":
      return "gw-rule-cat--amber"
    case "topic":
      return "gw-rule-cat--indigo"
    case "rhythm":
    case "structure":
    default:
      return "gw-rule-cat--stone"
  }
}

export function WinningRulesCard({ onNavigateToProfile }: WinningRulesCardProps) {
  const [result, setResult] = useState<DistilledRulesResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [distilling, setDistilling] = useState(false)
  const [applying, setApplying] = useState(false)
  const [applied, setApplied] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError("")
    distillWechatWinningRules(false)
      .then(data => {
        if (cancelled) return
        setResult(data)
        if (data.appliedToProfile) setApplied(true)
      })
      .catch(err => {
        if (cancelled) return
        setError(extractErrorMessage(err, "暂时无法提炼爆文规则，请稍后重试"))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleDistill = useCallback(async () => {
    setDistilling(true)
    setError("")
    try {
      const data = await distillWechatWinningRules(false)
      setResult(data)
      toast.success("已重新提炼高转化写作规则")
    } catch (err) {
      const msg = extractErrorMessage(err, "提炼高转化规则失败")
      setError(msg)
      toast.error(msg)
    } finally {
      setDistilling(false)
    }
  }, [])

  const handleApplyToProfile = useCallback(async () => {
    setApplying(true)
    setError("")
    try {
      const data = await distillWechatWinningRules(true)
      setResult(data)
      setApplied(true)
      toast.success("高转化规则已写入账号写作档案，下次 AI 写稿将自动沿用")
    } catch (err) {
      const msg = extractErrorMessage(err, "写入写作资产失败")
      setError(msg)
      toast.error(msg)
    } finally {
      setApplying(false)
    }
  }, [])

  const busy = loading || distilling || applying

  return (
    <section className="gw-card gw-rules-card" aria-labelledby="gw-rules-heading">
      <div className="gw-card-header gw-card-header--compact">
        <div className="gw-title-row">
          <h2 id="gw-rules-heading" className="gw-card-title">爆文写作规律</h2>
          {result && (
            <span
              className={`gw-source-pill ${
                result.source === "analytics"
                  ? "gw-source-pill--analytics"
                  : "gw-source-pill--local"
              }`}
            >
              {result.source === "analytics" ? "微信 Top 20%" : "本地成稿诊断"}
            </span>
          )}
        </div>

        <div className="gw-header-actions">
          <Button
            variant="secondary"
            onClick={() => void handleDistill()}
            disabled={busy}
          >
            <RefreshCw size={14} className={distilling ? "gw-spin" : undefined} aria-hidden="true" />
            {distilling ? "提炼中…" : "重新提炼"}
          </Button>
          <Button
            variant="brand"
            onClick={() => void handleApplyToProfile()}
            disabled={busy}
          >
            {applying ? (
              <Loader2 size={14} className="gw-spin" aria-hidden="true" />
            ) : (
              <Sparkles size={14} aria-hidden="true" />
            )}
            {applying ? "写入中…" : "写入写作资产"}
          </Button>
        </div>
      </div>

      {applied && (
        <div className="gw-applied-bar" role="status">
          <span className="gw-applied-badge">
            <CheckCircle2 size={13} aria-hidden="true" />
            已写入账号写作档案
          </span>
          <Button
            variant="plain"
            className="gw-profile-link"
            onClick={onNavigateToProfile}
          >
            查看档案
            <ArrowUpRight size={13} aria-hidden="true" />
          </Button>
        </div>
      )}

      {error && (
        <div className="gw-error-banner" role="alert">
          <div className="gw-error-text">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button variant="secondary" onClick={() => void handleDistill()} disabled={busy}>
            重试
          </Button>
        </div>
      )}

      {loading && !result ? (
        <div className="gw-rules-skeleton" aria-busy="true" aria-label="正在提炼写作规律">
          <div className="gw-kpi-grid">
            {[0, 1, 2, 3].map(idx => (
              <div key={idx} className="gw-kpi-chip gw-skeleton-box" />
            ))}
          </div>
        </div>
      ) : result ? (
        <div className="gw-rules-body">
          <div className="gw-kpi-grid">
            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">分析样本</span>
              <strong className="gw-kpi-value">{result.sampleSize} 篇</strong>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">标题均长</span>
              <strong className="gw-kpi-value">{result.avgTitleLength} 字</strong>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">建议篇幅</span>
              <strong className="gw-kpi-value">{result.idealWordRange}</strong>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">推荐小节</span>
              <strong className="gw-kpi-value">{result.avgH2Count} 节</strong>
            </div>
          </div>

          <ul className="gw-rule-list">
            {result.rules.map(item => (
              <li key={item.id} className="gw-rule-item">
                <div className="gw-rule-head">
                  <span className={`gw-rule-cat ${getRuleCategoryTone(item.category)}`}>
                    {item.categoryLabel}
                  </span>
                </div>
                <p className="gw-rule-sentence">{item.rule}</p>
                <p className="gw-rule-evidence">{item.evidence}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

export function EvergreenWorkshopPanel({
  onRefreshArticle,
  onCreateSeriesArticle,
}: EvergreenWorkshopPanelProps) {
  const [candidates, setCandidates] = useState<EvergreenCandidate[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshingList, setRefreshingList] = useState(false)
  const [error, setError] = useState("")

  const [searchQuery, setSearchQuery] = useState("")
  const [tierFilter, setTierFilter] = useState<TierFilter>("all")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [seriesTitle, setSeriesTitle] = useState("")
  const [buildingSeries, setBuildingSeries] = useState(false)
  const [refreshingArticleId, setRefreshingArticleId] = useState<string | null>(null)

  const loadCandidates = useCallback(async (isManualRefresh: boolean) => {
    if (isManualRefresh) {
      setRefreshingList(true)
    } else {
      setLoading(true)
    }
    setError("")
    try {
      const data = await fetchEvergreenCandidates()
      const nextCandidates = Array.isArray(data.candidates) ? data.candidates : []
      setCandidates(nextCandidates)
      const validIds = new Set(nextCandidates.map(item => item.id))
      setSelectedIds(prev => prev.filter(id => validIds.has(id)))
      if (isManualRefresh) {
        toast.success(`已刷新常青资产库，共 ${nextCandidates.length} 篇候选文章`)
      }
    } catch (err) {
      const msg = extractErrorMessage(err, "读取常青爆文候选失败")
      setError(msg)
      if (isManualRefresh) toast.error(msg)
    } finally {
      setLoading(false)
      setRefreshingList(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError("")
    fetchEvergreenCandidates()
      .then(data => {
        if (!active) return
        const nextCandidates = Array.isArray(data.candidates) ? data.candidates : []
        setCandidates(nextCandidates)
      })
      .catch(err => {
        if (!active) return
        setError(extractErrorMessage(err, "读取常青爆文候选失败"))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const tierCounts = useMemo(() => {
    const counts: Record<TierFilter, number> = {
      all: candidates.length,
      "evergreen-star": 0,
      "refresh-ready": 0,
      "series-material": 0,
    }
    for (const item of candidates) {
      counts[item.tier] += 1
    }
    return counts
  }, [candidates])

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return candidates.filter(item => {
      if (tierFilter !== "all" && item.tier !== tierFilter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q)
        || item.refreshReason.toLowerCase().includes(q)
        || item.excerpt.toLowerCase().includes(q)
      )
    })
  }, [candidates, searchQuery, tierFilter])

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const toggleSelect = useCallback((id: string, checked: boolean) => {
    setSelectedIds(prev => {
      if (!checked) return prev.filter(item => item !== id)
      if (prev.includes(id)) return prev
      if (prev.length >= MAX_SERIES_SELECTION) {
        toast.warn(`单次系列专题最多勾选 ${MAX_SERIES_SELECTION} 篇文章`)
        return prev
      }
      return [...prev, id]
    })
  }, [])

  const handleBuildSeries = useCallback(async () => {
    if (selectedIds.length < MIN_SERIES_SELECTION || selectedIds.length > MAX_SERIES_SELECTION) {
      return
    }
    setBuildingSeries(true)
    try {
      const customTitle = seriesTitle.trim() || undefined
      const draft = await buildSeriesOutlineDraft(selectedIds, customTitle)
      await onCreateSeriesArticle(draft)
      setSelectedIds([])
      setSeriesTitle("")
      toast.success("已生成系列专题导读草稿")
    } catch (err) {
      toast.error(extractErrorMessage(err, "生成系列专题导读失败"))
    } finally {
      setBuildingSeries(false)
    }
  }, [onCreateSeriesArticle, selectedIds, seriesTitle])

  const handleRefreshOne = useCallback(
    async (candidate: EvergreenCandidate) => {
      setRefreshingArticleId(candidate.id)
      try {
        await onRefreshArticle(candidate)
      } catch (err) {
        toast.error(extractErrorMessage(err, "发起翻新重写失败"))
      } finally {
        setRefreshingArticleId(current => (current === candidate.id ? null : current))
      }
    },
    [onRefreshArticle],
  )

  const canCreateSeries =
    selectedIds.length >= MIN_SERIES_SELECTION
    && selectedIds.length <= MAX_SERIES_SELECTION
    && !buildingSeries

  return (
    <section className="gw-workshop" aria-label="常青爆文翻新与专题合集">
      {error && (
        <div className="gw-error-banner" role="alert">
          <div className="gw-error-text">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button variant="secondary" onClick={() => void loadCandidates(true)}>
            重试
          </Button>
        </div>
      )}

      {/* Single Unified List Card */}
      <div className="gw-card gw-list-card">
        <div className="gw-list-toolbar">
          <div className="gw-search-box">
            <Search size={14} className="gw-search-icon" aria-hidden="true" />
            <Input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="搜索标题…"
              aria-label="筛选常青候选文章"
              className="gw-search-input"
            />
            {searchQuery && (
              <Button
                variant="plain"
                className="gw-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="清空搜索关键词"
              >
                <X size={13} aria-hidden="true" />
              </Button>
            )}
          </div>

          <div className="gw-toolbar-right">
            <div className="gw-tier-tabs" role="tablist" aria-label="候选分层筛选">
              {TIER_TABS.map(tab => {
                const active = tierFilter === tab.id
                return (
                  <Button
                    key={tab.id}
                    variant="plain"
                    role="tab"
                    aria-selected={active}
                    className={`gw-tier-tab ${active ? "is-active" : ""}`}
                    onClick={() => setTierFilter(tab.id)}
                  >
                    <span>{tab.label}</span>
                    <span className="gw-tier-tab-count">{tierCounts[tab.id]}</span>
                  </Button>
                )
              })}
            </div>

            <Button
              variant="secondary"
              className="gw-toolbar-refresh"
              onClick={() => void loadCandidates(true)}
              disabled={loading || refreshingList}
              title="刷新候选"
            >
              <RefreshCw
                size={14}
                className={refreshingList ? "gw-spin" : undefined}
                aria-hidden="true"
              />
              刷新
            </Button>
          </div>
        </div>

        {/* Contextual Batch Series Bar — Only Appears When Items Selected */}
        {selectedIds.length > 0 ? (
          <div
            className={`gw-series-inline ${selectedIds.length >= MIN_SERIES_SELECTION ? "is-ready" : ""}`}
            role="region"
            aria-label="系列专题合集编排栏"
          >
            <div className="gw-series-status">
              <span
                className={`gw-series-counter ${
                  selectedIds.length >= MIN_SERIES_SELECTION ? "is-ready" : ""
                }`}
              >
                已选 {selectedIds.length}/{MAX_SERIES_SELECTION}
              </span>
              {selectedIds.length === 1 && (
                <span className="gw-series-hint">再勾选 1 篇即可编成系列专题</span>
              )}
              <Button
                variant="plain"
                className="gw-clear-select-btn"
                onClick={() => setSelectedIds([])}
                disabled={buildingSeries}
              >
                清空
              </Button>
            </div>

            <div className="gw-series-controls">
              <div className="gw-series-input-wrap">
                <Input
                  value={seriesTitle}
                  onChange={e => setSeriesTitle(e.target.value)}
                  placeholder="专题合集标题（留空自动生成）"
                  aria-label="系列专题合集标题"
                  maxLength={80}
                  disabled={buildingSeries}
                />
              </div>
              <Button
                variant="brand"
                onClick={() => void handleBuildSeries()}
                disabled={!canCreateSeries}
              >
                {buildingSeries ? (
                  <Loader2 size={14} className="gw-spin" aria-hidden="true" />
                ) : (
                  <BookOpen size={14} aria-hidden="true" />
                )}
                {buildingSeries ? "整编中…" : "编成专题导读"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="gw-list-subhead">
            <span>勾选 2–5 篇旧文可一键整编系列专题</span>
            <div className="gw-list-subhead-cols">
              <span>常青分</span>
              <span>操作</span>
            </div>
          </div>
        )}

        {loading ? (
          <div className="gw-list-skeleton" aria-busy="true" aria-label="正在扫描常青候选文章">
            {[0, 1, 2].map(idx => (
              <div key={idx} className="gw-skeleton-row" />
            ))}
          </div>
        ) : candidates.length === 0 ? (
          <div className="gw-empty-state">
            <BookOpen size={20} aria-hidden="true" />
            <h3 className="gw-empty-title">暂无常青候选文章</h3>
            <p className="gw-empty-desc">
              完成 150 字以上本地成稿后将自动收录，可用于新版翻新或专题整编。
            </p>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="gw-empty-state gw-empty-state--compact">
            <p className="gw-empty-desc">当前筛选下没有匹配文章</p>
            <Button
              variant="secondary"
              onClick={() => {
                setSearchQuery("")
                setTierFilter("all")
              }}
            >
              重置筛选
            </Button>
          </div>
        ) : (
          <ul className="gw-candidate-list">
            {filteredCandidates.map(candidate => {
              const isSelected = selectedSet.has(candidate.id)
              const selectionFull = !isSelected && selectedIds.length >= MAX_SERIES_SELECTION
              const isRefreshingThis = refreshingArticleId === candidate.id
              const hasMetrics = candidate.reads > 0 || candidate.sharesReported

              return (
                <li
                  key={candidate.id}
                  className={`gw-candidate-row ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="gw-candidate-check">
                    <Checkbox
                      checked={isSelected}
                      disabled={selectionFull || buildingSeries}
                      onCheckedChange={checked => toggleSelect(candidate.id, checked)}
                      className="gw-row-checkbox"
                    >
                      <span className="gw-sr-only">勾选《{candidate.title}》编入系列专题</span>
                    </Checkbox>
                  </div>

                  <div className="gw-candidate-body">
                    <div className="gw-candidate-top">
                      <h3 className="gw-candidate-title">{candidate.title}</h3>
                      {candidate.tier === "evergreen-star" && (
                        <span className="gw-tier-badge gw-tier-badge--emerald">高潜</span>
                      )}
                    </div>

                    <div className="gw-candidate-meta">
                      <span>{candidate.wordCount.toLocaleString()} 字</span>
                      <span className="gw-meta-dot" aria-hidden="true">·</span>
                      <span>{candidate.h2Count} 小节</span>
                      <span className="gw-meta-dot" aria-hidden="true">·</span>
                      <span>{candidate.ageDays} 天前</span>
                      {hasMetrics && (
                        <>
                          <span className="gw-meta-dot" aria-hidden="true">·</span>
                          <span className="gw-meta-item gw-meta-item--metric">
                            <Eye size={12} aria-hidden="true" />
                            {candidate.reads.toLocaleString()}
                          </span>
                          {candidate.sharesReported && <span className="gw-meta-item gw-meta-item--metric" title="发表以来累计转发">
                            <Share2 size={12} aria-hidden="true" />
                            {candidate.shares.toLocaleString()}
                          </span>}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="gw-candidate-right">
                    <span className="gw-score-pill">{candidate.score}</span>
                    <Button
                      variant="secondary"
                      className="gw-refresh-one-btn"
                      onClick={() => void handleRefreshOne(candidate)}
                      disabled={isRefreshingThis || refreshingArticleId !== null}
                    >
                      {isRefreshingThis ? (
                        <Loader2 size={13} className="gw-spin" aria-hidden="true" />
                      ) : (
                        <PenLine size={13} aria-hidden="true" />
                      )}
                      {isRefreshingThis ? "准备中…" : "翻新重写"}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

export default EvergreenWorkshopPanel
