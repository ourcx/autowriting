import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Layers,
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
import { Checkbox, Collapse, Input } from "../FormControls/FormControls"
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
  { id: "evergreen-star", label: "高潜翻新" },
  { id: "refresh-ready", label: "可升级" },
  { id: "series-material", label: "专题素材" },
]

const TIER_DISPLAY_LABEL: Record<EvergreenCandidate["tier"], string> = {
  "evergreen-star": "高潜常青爆文 · 建议翻新",
  "refresh-ready": "可升级翻新",
  "series-material": "适合编入专题合集",
}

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

function getTierBadgeClass(tier: EvergreenCandidate["tier"]): string {
  switch (tier) {
    case "evergreen-star":
      return "gw-tier-badge--emerald"
    case "refresh-ready":
      return "gw-tier-badge--amber"
    case "series-material":
    default:
      return "gw-tier-badge--neutral"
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
      <div className="gw-card-header">
        <div className="gw-header-main">
          <div className="gw-header-icon" aria-hidden="true">
            <Sparkles size={18} />
          </div>
          <div className="gw-header-copy">
            <div className="gw-title-row">
              <h2 id="gw-rules-heading" className="gw-card-title">
                爆文基因提炼 · 反哺写作资产
              </h2>
              {result && (
                <span
                  className={`gw-source-pill ${
                    result.source === "analytics"
                      ? "gw-source-pill--analytics"
                      : "gw-source-pill--local"
                  }`}
                >
                  {result.source === "analytics" ? "微信数据 Top 20%" : "本地成稿结构诊断"}
                </span>
              )}
            </div>
            <p className="gw-card-subtitle">
              分析历史阅读/分享 Top 20% 文章（或本地已写长文）的标题结构、篇幅与小节节奏，一键写入账号写作档案，下次 AI 写稿直接沿用
            </p>
          </div>
        </div>

        <div className="gw-header-actions">
          <Button
            variant="secondary"
            onClick={() => void handleDistill()}
            disabled={busy}
          >
            <RefreshCw size={14} className={distilling ? "gw-spin" : undefined} aria-hidden="true" />
            {distilling ? "提炼中…" : "提炼高转化规则"}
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
            {applying ? "写入中…" : "一键写入写作资产"}
          </Button>
        </div>
      </div>

      {applied && (
        <div className="gw-applied-bar" role="status">
          <span className="gw-applied-badge">
            <CheckCircle2 size={14} aria-hidden="true" />
            已写回账号写作档案
          </span>
          <span className="gw-applied-note">
            新规则已安全合并至账号写作档案，保留你原有的核心定位与人设
          </span>
          <Button
            variant="plain"
            className="gw-profile-link"
            onClick={onNavigateToProfile}
          >
            查看写作档案
            <ArrowUpRight size={14} aria-hidden="true" />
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
        <div className="gw-rules-skeleton" aria-busy="true" aria-label="正在提炼高转化写作规则">
          <div className="gw-kpi-grid">
            {[0, 1, 2, 3].map(idx => (
              <div key={idx} className="gw-kpi-chip gw-skeleton-box" />
            ))}
          </div>
          <div className="gw-skeleton-line" />
          <div className="gw-skeleton-line gw-skeleton-line--short" />
        </div>
      ) : result ? (
        <div className="gw-rules-body">
          <div className="gw-kpi-grid">
            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">样本数</span>
              <strong className="gw-kpi-value">{result.sampleSize} 篇</strong>
              <span className="gw-kpi-meta">
                {result.sampleSize > 0
                  ? `聚焦头部 ${result.topCount} 篇代表作`
                  : "通用编辑部基线"}
              </span>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">Top 标题均长</span>
              <strong className="gw-kpi-value">{result.avgTitleLength} 字</strong>
              <span className="gw-kpi-meta">微信订阅号黄金两行</span>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">建议篇幅</span>
              <strong className="gw-kpi-value">{result.idealWordRange}</strong>
              <span className="gw-kpi-meta">
                {result.avgShareRate > 0
                  ? `Top 均分享率 ${result.avgShareRate}%`
                  : "3–5 分钟深读区间"}
              </span>
            </div>

            <div className="gw-kpi-chip">
              <span className="gw-kpi-label">推荐小节数</span>
              <strong className="gw-kpi-value">{result.avgH2Count} 节</strong>
              <span className="gw-kpi-meta">二级标题节奏锚点</span>
            </div>
          </div>

          <ul className="gw-rule-list">
            {result.rules.map(item => (
              <li key={item.id} className="gw-rule-item">
                <div className="gw-rule-head">
                  <span className={`gw-rule-cat ${getRuleCategoryTone(item.category)}`}>
                    {item.categoryLabel}
                  </span>
                  <span
                    className={`gw-rule-confidence ${
                      item.confidence === "high" ? "is-high" : ""
                    }`}
                  >
                    {item.confidence === "high" ? "高置信规则" : "结构参考"}
                  </span>
                </div>
                <p className="gw-rule-sentence">{item.rule}</p>
                <p className="gw-rule-evidence">{item.evidence}</p>
              </li>
            ))}
          </ul>

          <div className="gw-patch-box">
            <Collapse
              className="gw-patch-collapse"
              defaultOpen
              label={
                <span className="gw-patch-trigger-label">
                  <FileText size={14} aria-hidden="true" />
                  将写入档案的规则摘要
                </span>
              }
            >
              <div className="gw-patch-grid">
                <div className="gw-patch-item">
                  <span className="gw-patch-field">篇幅与结构偏好</span>
                  <p className="gw-patch-value">{result.profilePatch.preferredStructure}</p>
                </div>
                <div className="gw-patch-item">
                  <span className="gw-patch-field">标题与切入角度</span>
                  <p className="gw-patch-value">{result.profilePatch.anglePreference}</p>
                </div>
              </div>
            </Collapse>
          </div>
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
  const [totalArticles, setTotalArticles] = useState(0)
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
      setTotalArticles(typeof data.totalArticles === "number" ? data.totalArticles : nextCandidates.length)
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
        setTotalArticles(typeof data.totalArticles === "number" ? data.totalArticles : nextCandidates.length)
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

  const selectionHelperText =
    selectedIds.length === 0
      ? "勾选 2–5 篇关联旧文，一键整编为高收藏系列专题导读"
      : selectedIds.length === 1
        ? "再选 1 篇即可生成系列专题导读"
        : `已就绪，将按勾选顺序串编 ${selectedIds.length} 篇长文导览`

  return (
    <section className="gw-workshop" aria-labelledby="gw-evergreen-heading">
      <div className="gw-card gw-workshop-head-card">
        <div className="gw-card-header">
          <div className="gw-header-main">
            <div className="gw-header-icon" aria-hidden="true">
              <Layers size={18} />
            </div>
            <div className="gw-header-copy">
              <div className="gw-title-row">
                <h2 id="gw-evergreen-heading" className="gw-card-title">
                  常青爆文翻新 · 系列专题合集工坊
                </h2>
                {!loading && (
                  <span className="gw-count-pill">
                    {candidates.length} 篇候选 / 共 {totalArticles} 篇
                  </span>
                )}
              </div>
              <p className="gw-card-subtitle">
                按历史阅读热度、正文厚度与沉淀时长扫描存量文章：单篇可发起新版翻新重写，勾选 2–5 篇可直接编成系列专题导读
              </p>
            </div>
          </div>

          <div className="gw-header-actions">
            <Button
              variant="secondary"
              onClick={() => void loadCandidates(true)}
              disabled={loading || refreshingList}
            >
              <RefreshCw
                size={14}
                className={refreshingList ? "gw-spin" : undefined}
                aria-hidden="true"
              />
              {refreshingList ? "扫描中…" : "刷新候选"}
            </Button>
          </div>
        </div>
      </div>

      {/* Sticky Series Builder Bar */}
      <div
        className={`gw-series-bar ${selectedIds.length >= MIN_SERIES_SELECTION ? "is-ready" : ""}`}
        role="region"
        aria-label="系列专题合集编排栏"
      >
        <div className="gw-series-status">
          <span
            className={`gw-series-counter ${
              selectedIds.length >= MIN_SERIES_SELECTION ? "is-ready" : ""
            }`}
          >
            已选 {selectedIds.length}/{MAX_SERIES_SELECTION} 篇
          </span>
          <span className="gw-series-hint">{selectionHelperText}</span>
          {selectedIds.length > 0 && (
            <Button
              variant="plain"
              className="gw-clear-select-btn"
              onClick={() => setSelectedIds([])}
              disabled={buildingSeries}
            >
              清空已选
            </Button>
          )}
        </div>

        <div className="gw-series-controls">
          <div className="gw-series-input-wrap">
            <Input
              value={seriesTitle}
              onChange={e => setSeriesTitle(e.target.value)}
              placeholder="留空自动生成专题合集标题"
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
            {buildingSeries ? "整编中…" : "编成系列专题导读"}
          </Button>
        </div>
      </div>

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

      {/* Filter Toolbar + Candidate List Card */}
      <div className="gw-card gw-list-card">
        <div className="gw-list-toolbar">
          <div className="gw-search-box">
            <Search size={14} className="gw-search-icon" aria-hidden="true" />
            <Input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="搜索标题、摘要或翻新建议…"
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
        </div>

        {loading ? (
          <div className="gw-list-skeleton" aria-busy="true" aria-label="正在扫描常青候选文章">
            {[0, 1, 2].map(idx => (
              <div key={idx} className="gw-skeleton-row" />
            ))}
          </div>
        ) : candidates.length === 0 ? (
          <div className="gw-empty-state">
            <div className="gw-empty-icon" aria-hidden="true">
              <BookOpen size={22} />
            </div>
            <h3 className="gw-empty-title">暂无达到常青入库门槛的文章</h3>
            <p className="gw-empty-desc">
              正文满 150 字以上的本地成稿会自动进入常青素材库，支持按沉淀天数与阅读表现筛选新版翻新，或打包为系列专题导读。
            </p>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="gw-empty-state gw-empty-state--compact">
            <p className="gw-empty-desc">当前筛选条件下暂无匹配文章</p>
            <Button
              variant="secondary"
              onClick={() => {
                setSearchQuery("")
                setTierFilter("all")
              }}
            >
              重置筛选条件
            </Button>
          </div>
        ) : (
          <ul className="gw-candidate-list">
            {filteredCandidates.map(candidate => {
              const isSelected = selectedSet.has(candidate.id)
              const selectionFull = !isSelected && selectedIds.length >= MAX_SERIES_SELECTION
              const isRefreshingThis = refreshingArticleId === candidate.id
              const badgeLabel = candidate.tierLabel || TIER_DISPLAY_LABEL[candidate.tier]
              const hasMetrics = candidate.reads > 0 || candidate.shares > 0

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
                      <span className={`gw-tier-badge ${getTierBadgeClass(candidate.tier)}`}>
                        {badgeLabel}
                      </span>
                    </div>

                    <div className="gw-candidate-meta">
                      <span className="gw-meta-item">
                        <FileText size={12} aria-hidden="true" />
                        {candidate.wordCount.toLocaleString()} 字
                      </span>
                      <span className="gw-meta-dot" aria-hidden="true">·</span>
                      <span className="gw-meta-item">{candidate.h2Count} 小节</span>
                      <span className="gw-meta-dot" aria-hidden="true">·</span>
                      <span className="gw-meta-item">
                        <Clock size={12} aria-hidden="true" />
                        沉淀 {candidate.ageDays} 天
                      </span>
                      {hasMetrics && (
                        <>
                          <span className="gw-meta-dot" aria-hidden="true">·</span>
                          <span className="gw-meta-item gw-meta-item--metric">
                            <Eye size={12} aria-hidden="true" />
                            阅读 {candidate.reads.toLocaleString()}
                          </span>
                          <span className="gw-meta-item gw-meta-item--metric">
                            <Share2 size={12} aria-hidden="true" />
                            分享 {candidate.shares.toLocaleString()}
                          </span>
                        </>
                      )}
                      <span className="gw-score-pill">常青分 {candidate.score}</span>
                    </div>

                    <p className="gw-candidate-reason">{candidate.refreshReason}</p>
                  </div>

                  <div className="gw-candidate-action">
                    <Button
                      variant="secondary"
                      onClick={() => void handleRefreshOne(candidate)}
                      disabled={isRefreshingThis || refreshingArticleId !== null}
                    >
                      {isRefreshingThis ? (
                        <Loader2 size={14} className="gw-spin" aria-hidden="true" />
                      ) : (
                        <PenLine size={14} aria-hidden="true" />
                      )}
                      {isRefreshingThis ? "准备中…" : "发起翻新重写"}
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
