import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  Flame,
  Heart,
  Loader2,
  PenLine,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react"
import {
  isLegacyFakeRadarPitch,
  type HotTrendItem,
  type HotTrendPlatform,
  type RadarFeedItem,
  type RadarPitchCard,
  type RadarSource,
} from "../../../shared/growthEngine"
import { focusedRadarPitches } from "../../../shared/radarFocus"
import {
  rankWechatArticles,
  type WechatAnalyticsSnapshot,
} from "../../../shared/wechatAnalytics"
import Button from "../../components/Button/Button"
import { Input } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import { trackEvent } from "../../utils/analytics"
import {
  extractErrorMessage,
  fetchRadarHotTrends,
  fetchRadarPitches,
  fetchRadarSources,
  fetchWechatAnalytics,
  readRadarSourceUrl,
  saveArticle,
  scanRadarTopics,
  searchRadarLive,
  type DashboardAgentInsight,
  type WechatAnalyticsState,
} from "../../utils/apiHelpers"
import { articleEditorUrl } from "../../utils/articleNavigation"
import MobileShell from "./MobileShell"
import "./MobileInsightsPage.css"

type SegmentTab = "radar" | "overview"
type PlatformFilter = "all" | HotTrendPlatform

const PLATFORM_TABS: ReadonlyArray<{ id: PlatformFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "baidu", label: "百度" },
  { id: "toutiao", label: "头条" },
  { id: "bilibili", label: "B站" },
  { id: "thepaper", label: "澎湃" },
]

function safeExternalUrl(raw: string | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null
  } catch {
    return null
  }
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  const timeStr = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const isSameDay =
    date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  if (isSameDay) return `今天 ${timeStr}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${timeStr}`
}

function formatPublishedLabel(raw: string | undefined): string {
  if (!raw) return "近期线索"
  const clock = formatClockTime(raw)
  if (clock) return clock
  return raw.slice(0, 16)
}

function formatShortPeriod(start: string, end: string): string {
  const toShort = (iso: string) => {
    const parts = iso.split("-")
    return parts.length === 3 ? `${parts[1]}/${parts[2]}` : iso
  }
  return `${toShort(start)}–${toShort(end)}`
}

function buildPitchFromHotTrend(item: HotTrendItem): RadarPitchCard {
  const now = new Date().toISOString()
  const rawMaterials = [
    `## 实时热点：${item.title}`,
    `- 来源平台：${item.platformLabel}`,
    item.hotValue ? `- 实时热度：${item.hotValue}` : "",
    `- 原文链接：${item.url}`,
    "",
    "### 新闻摘要",
    item.summary || "点击原文链接查看最新事件进展与一手报道。",
  ].filter(Boolean).join("\n")

  const suggestedTask = [
    `结合今日热点事件「${item.title}」写一篇有独立观点的公众号文章。`,
    `- 事实来源：${item.platformLabel}（${item.url}）`,
    item.summary ? `- 核心背景：${item.summary}` : "",
    "- 要求：不复述通稿，结合读者关心的问题给出清晰拆解与判断。",
  ].filter(Boolean).join("\n")

  return {
    id: `hot-${item.id}`,
    title: item.title,
    angle: item.platformLabel,
    differentiation: item.summary || `${item.platformLabel}实时热点`,
    sourceName: item.platformLabel,
    sourceTitle: item.title,
    sourceUrl: item.url,
    rawMaterials,
    suggestedTask,
    tags: [item.platformLabel],
    origin: "hot_board",
    generatedAt: now,
  }
}

function buildPitchFromSearchItem(item: RadarFeedItem, idx: number): RadarPitchCard {
  const now = new Date().toISOString()
  const rawMaterials = [
    `## 联网实搜线索：${item.title}`,
    `- 来源站点：${item.sourceName}`,
    item.matchedKeyword ? `- 检索关键词：${item.matchedKeyword}` : "",
    item.link ? `- 原文链接：${item.link}` : "",
    item.publishedAt ? `- 时间：${item.publishedAt}` : "",
    "",
    "### 原文摘要",
    item.summary || "请点开原文链接核实详细内容。",
  ].filter(Boolean).join("\n")

  const suggestedTask = [
    `围绕「${item.title}」撰写一篇原创公众号文章。`,
    item.matchedKeyword ? `- 关注主题：${item.matchedKeyword}` : "",
    `- 事实来源：${item.sourceName}${item.link ? `（${item.link}）` : ""}`,
    item.summary ? `- 线索摘要：${item.summary}` : "",
    "- 要求：基于真实一手信息展开，切入贴近读者的具体视角。",
  ].filter(Boolean).join("\n")

  return {
    id: `search-${Date.now()}-${idx}`,
    title: item.title,
    angle: item.matchedKeyword ? `实搜 · ${item.matchedKeyword}` : "联网实搜",
    differentiation: item.summary || `来自 ${item.sourceName} 的真实动态`,
    sourceName: item.sourceName,
    sourceTitle: item.title,
    sourceUrl: item.link,
    rawMaterials,
    suggestedTask,
    tags: [item.sourceName],
    origin: item.origin || "web_search",
    matchedKeyword: item.matchedKeyword,
    publishedAt: item.publishedAt,
    generatedAt: now,
  }
}

function buildPitchFromInsightTopic(
  topic: { title: string; reason: string; sourceTitle?: string; sourceUrl?: string },
  idx: number,
): RadarPitchCard {
  const now = new Date().toISOString()
  const rawMaterials = [
    `## AI 数据洞察推荐选题：${topic.title}`,
    topic.reason ? `- 推荐理由：${topic.reason}` : "",
    topic.sourceTitle ? `- 参考线索：${topic.sourceTitle}` : "",
    topic.sourceUrl ? `- 原文链接：${topic.sourceUrl}` : "",
  ].filter(Boolean).join("\n")

  const suggestedTask = [
    `围绕「${topic.title}」撰写一篇原创公众号文章。`,
    topic.reason ? `- 切入理由：${topic.reason}` : "",
    topic.sourceUrl ? `- 参考来源：${topic.sourceTitle || topic.sourceUrl}（${topic.sourceUrl}）` : "",
  ].filter(Boolean).join("\n")

  return {
    id: `insight-topic-${Date.now()}-${idx}`,
    title: topic.title,
    angle: "AI 洞察推荐",
    differentiation: topic.reason,
    sourceName: topic.sourceTitle || "数据分析推荐",
    sourceTitle: topic.sourceTitle || topic.title,
    sourceUrl: topic.sourceUrl || "",
    rawMaterials,
    suggestedTask,
    tags: ["AI 洞察"],
    origin: "web_search",
    generatedAt: now,
  }
}

export default function MobileInsightsPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const scanInFlightRef = useRef(false)

  const initialSegment: SegmentTab =
    searchParams.get("tab") === "analytics" || searchParams.get("tab") === "overview"
      ? "overview"
      : "radar"
  const [segment, setSegment] = useState<SegmentTab>(initialSegment)

  // ── 雷达与热榜状态 ──
  const [sources, setSources] = useState<RadarSource[]>([])
  const [pitches, setPitches] = useState<RadarPitchCard[]>([])
  const [scannedAt, setScannedAt] = useState<string | null>(null)
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [loadingRadar, setLoadingRadar] = useState(true)
  const [scanningRadar, setScanningRadar] = useState(false)

  const [hotItems, setHotItems] = useState<HotTrendItem[]>([])
  const [hotUpdatedAt, setHotUpdatedAt] = useState<string | null>(null)
  const [loadingHot, setLoadingHot] = useState(true)
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all")
  const [hotExpanded, setHotExpanded] = useState(true)

  const [searchInput, setSearchInput] = useState("")
  const [activeSearchQuery, setActiveSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<RadarFeedItem[]>([])
  const [searchingLive, setSearchingLive] = useState(false)
  const [searchWebAvailable, setSearchWebAvailable] = useState(true)

  const [creatingId, setCreatingId] = useState<string | null>(null)

  // ── 数据概览状态 ──
  const [snapshots, setSnapshots] = useState<WechatAnalyticsSnapshot[]>([])
  const [analyticsState, setAnalyticsState] = useState<WechatAnalyticsState>({ status: "idle" })
  const [agentInsight, setAgentInsight] = useState<DashboardAgentInsight | null>(null)
  const [loadingAnalytics, setLoadingAnalytics] = useState(true)
  const [analyticsError, setAnalyticsError] = useState("")

  const switchSegment = (next: SegmentTab) => {
    setSegment(next)
    setSearchParams(next === "radar" ? {} : { tab: "analytics" }, { replace: true })
  }

  const loadRadarInitial = useCallback(async (forceRefreshHot = false) => {
    setLoadingRadar(true)
    setLoadingHot(true)
    try {
      const [sourcesRes, pitchesRes, hotRes] = await Promise.allSettled([
        fetchRadarSources(),
        fetchRadarPitches(),
        fetchRadarHotTrends({ refresh: forceRefreshHot }),
      ])

      if (sourcesRes.status === "fulfilled") {
        setSources(Array.isArray(sourcesRes.value.sources) ? sourcesRes.value.sources : [])
      }

      if (pitchesRes.status === "fulfilled") {
        const res = pitchesRes.value
        const legacyRagCache = Boolean(res.ragUsedCount || res.ragReferences?.length)
        const clean = (legacyRagCache ? [] : Array.isArray(res.pitches) ? res.pitches : [])
          .filter(item => !isLegacyFakeRadarPitch(item) && !item.ragConnection)
        setPitches(clean)
        setScannedAt(clean.length > 0 ? (res.scannedAt ?? null) : null)
        setScanNotice(res.notice || null)
      }

      if (hotRes.status === "fulfilled") {
        setHotItems(Array.isArray(hotRes.value.items) ? hotRes.value.items : [])
        setHotUpdatedAt(hotRes.value.updatedAt || null)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "加载热点选题雷达失败"))
    } finally {
      setLoadingRadar(false)
      setLoadingHot(false)
    }
  }, [])

  const loadAnalytics = useCallback(async () => {
    setLoadingAnalytics(true)
    try {
      const res = await fetchWechatAnalytics()
      setSnapshots(Array.isArray(res.snapshots) ? res.snapshots : [])
      setAnalyticsState(res.state)
      if (res.agentInsight) {
        setAgentInsight(res.agentInsight)
      }
      setAnalyticsError("")
    } catch (error: unknown) {
      setAnalyticsError(extractErrorMessage(error, "数据概览未能加载，请刷新重试"))
    } finally {
      setLoadingAnalytics(false)
    }
  }, [])

  useEffect(() => {
    void loadRadarInitial(false)
    void loadAnalytics()
  }, [loadRadarInitial, loadAnalytics])

  const handleScanTopics = useCallback(async () => {
    if (scanInFlightRef.current) return
    scanInFlightRef.current = true
    setScanningRadar(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await scanRadarTopics(aiPayload, true)
      const fresh = (Array.isArray(res.pitches) ? res.pitches : [])
        .filter(item => !isLegacyFakeRadarPitch(item) && !item.ragConnection)
      setPitches(fresh)
      setScannedAt(res.scannedAt || new Date().toISOString())
      setScanNotice(res.notice || null)
      if (fresh.length > 0) {
        toast.success(`已刷新 ${fresh.length} 个热点选题`)
      } else {
        toast.warn(res.notice || "暂未抓到新的热点报道")
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "抓取热点选题失败"))
    } finally {
      scanInFlightRef.current = false
      setScanningRadar(false)
    }
  }, [])

  const runLiveSearch = useCallback(async (queryText: string) => {
    const q = queryText.trim()
    if (!q || searchingLive) return
    setSearchInput(q)
    setActiveSearchQuery(q)
    setSearchingLive(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await searchRadarLive(q, aiPayload)
      const items = Array.isArray(res.items) ? res.items : []
      setSearchResults(items)
      setSearchWebAvailable(Boolean(res.webSearchAvailable))
      if (items.length === 0) {
        toast.info(`暂未搜到「${q}」的近期报道，可换个关键词试试`)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "实时搜索失败"))
    } finally {
      setSearchingLive(false)
    }
  }, [searchingLive])

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const q = searchInput.trim()
    if (!q) {
      setActiveSearchQuery("")
      setSearchResults([])
      return
    }
    trackEvent("radar_searched", { queryLength: q.length })
    void runLiveSearch(q)
  }

  const handleClearSearch = () => {
    setSearchInput("")
    setActiveSearchQuery("")
    setSearchResults([])
  }

  const handleCreateArticleFromPitch = async (rowId: string, pitch: RadarPitchCard) => {
    if (creatingId) return
    setCreatingId(rowId)
    try {
      let enrichedMaterials = pitch.rawMaterials
      let fetchedFullText = Boolean(pitch.bodyRead)
      if (!pitch.bodyRead && pitch.sourceUrl && /^https?:\/\//i.test(pitch.sourceUrl)) {
        try {
          const fetched = await readRadarSourceUrl(pitch.sourceUrl)
          if (fetched.fetched && fetched.content.trim()) {
            enrichedMaterials = `${pitch.rawMaterials}\n\n### 原文抓取正文\n\n${fetched.content.trim()}`
            fetchedFullText = true
          }
        } catch {
          // 抓不到原文时保留已有摘要与原文链接
        }
      }

      const today = new Date().toLocaleDateString("sv-SE").replace(/-/g, "")
      const articleId = `${today}-热点-${crypto.randomUUID().slice(0, 8)}`
      await saveArticle(articleId, {
        title: pitch.title,
        task: pitch.suggestedTask,
        materials: enrichedMaterials,
        article: "",
      })
      trackEvent("radar_topic_adopted", {
        origin: pitch.origin || "unknown",
        tagCount: pitch.tags.length,
      })
      toast.success(fetchedFullText ? "已抓取原文素材并建稿" : "已载入热点线索并建稿")
      navigate(articleEditorUrl(articleId, { title: pitch.title }))
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "一键建稿失败，请稍后重试"))
    } finally {
      setCreatingId(null)
    }
  }

  const handleHeaderRefresh = async () => {
    if (segment === "radar") {
      if (activeSearchQuery) {
        await runLiveSearch(activeSearchQuery)
        return
      }
      await loadRadarInitial(true)
      toast.success("已刷新热点选题与实时热榜")
      return
    }
    await loadAnalytics()
    toast.success("已刷新数据概览")
  }

  const isHeaderRefreshing = segment === "radar"
    ? (loadingRadar || loadingHot || scanningRadar || searchingLive)
    : loadingAnalytics

  const visiblePitches = useMemo(
    () => focusedRadarPitches(pitches, sources),
    [pitches, sources],
  )

  const visibleHotItems = useMemo(
    () => (platformFilter === "all" ? hotItems : hotItems.filter(item => item.platform === platformFilter)),
    [hotItems, platformFilter],
  )

  // ── 数据概览指标聚合 ──
  const latestSnapshot = snapshots[0] ?? null
  const rankedArticles = useMemo(
    () => (latestSnapshot ? rankWechatArticles(latestSnapshot) : []),
    [latestSnapshot],
  )

  const overviewMetrics = useMemo(() => {
    if (!latestSnapshot) return null
    const daily = latestSnapshot.dashboard.daily ?? []
    const dailyTotals = daily.reduce(
      (acc, item) => ({
        readers: acc.readers + item.readers,
        sharers: acc.sharers + item.sharers,
        collectors: acc.collectors + item.collectors,
      }),
      { readers: 0, sharers: 0, collectors: 0 },
    )
    const articleReadsSum = latestSnapshot.articles.reduce((sum, item) => sum + item.reads, 0)
    const totalReads = daily.length > 0 ? dailyTotals.readers : articleReadsSum
    const articleCount = latestSnapshot.articles.length
    const avgReads = articleCount > 0 ? Math.round(articleReadsSum / articleCount) : 0

    const totalLikes = latestSnapshot.interaction?.likes
      ?? latestSnapshot.articles.reduce((sum, item) => sum + (item.likes ?? 0), 0)
    const totalWows = latestSnapshot.interaction?.wows
      ?? latestSnapshot.articles.reduce((sum, item) => sum + (item.wows ?? 0), 0)
    const totalLikeWow = totalLikes + totalWows

    return {
      totalReads,
      avgReads,
      totalLikes,
      totalWows,
      totalLikeWow,
      totalShares: dailyTotals.sharers,
      articleCount,
      periodLabel: formatShortPeriod(latestSnapshot.period.start, latestSnapshot.period.end),
    }
  }, [latestSnapshot])

  const visibleAgentInsight = useMemo(() => {
    if (!agentInsight) return null
    if (agentInsight.ragUsedCount || agentInsight.ragConnections.length > 0) return null
    if (latestSnapshot && agentInsight.snapshotCollectedAt && agentInsight.snapshotCollectedAt !== latestSnapshot.collectedAt) {
      return null
    }
    return agentInsight
  }, [agentInsight, latestSnapshot])

  const topArticles = useMemo(() => rankedArticles.slice(0, 8), [rankedArticles])

  return (
    <MobileShell
      activeTab="insights"
      title="看板与选题"
      headerRight={
        <Button
          variant="plain"
          className="mi-header-refresh"
          disabled={isHeaderRefreshing}
          onClick={() => void handleHeaderRefresh()}
          aria-label="刷新当前数据"
        >
          <RefreshCw size={18} className={isHeaderRefreshing ? "mi-spin" : ""} aria-hidden="true" />
        </Button>
      }
    >
      <div className="mi-page">
        {/* ── 顶部 2 段式切换胶囊 ── */}
        <div className="mi-segment-wrap" role="tablist" aria-label="看板与选题切换">
          <Button
            variant="plain"
            role="tab"
            aria-selected={segment === "radar"}
            className={`mi-segment-btn ${segment === "radar" ? "is-active" : ""}`}
            onClick={() => switchSegment("radar")}
          >
            <Compass size={15} aria-hidden="true" />
            <span>热点选题雷达</span>
          </Button>
          <Button
            variant="plain"
            role="tab"
            aria-selected={segment === "overview"}
            className={`mi-segment-btn ${segment === "overview" ? "is-active" : ""}`}
            onClick={() => switchSegment("overview")}
          >
            <BarChart3 size={15} aria-hidden="true" />
            <span>数据概览</span>
          </Button>
        </div>

        {segment === "radar" ? (
          <div className="mi-radar-view">
            {/* ── 实时搜索框 ── */}
            <form className="mi-search-form" onSubmit={handleSearchSubmit}>
              <div className="mi-search-box">
                <Search size={16} className="mi-search-icon" aria-hidden="true" />
                <Input
                  type="text"
                  className="mi-search-input"
                  value={searchInput}
                  onChange={event => setSearchInput(event.target.value)}
                  placeholder="搜热点关键词，直出公开报道线索…"
                  maxLength={60}
                  aria-label="搜索热点关键词"
                />
                {searchInput && (
                  <Button
                    variant="plain"
                    className="mi-search-clear"
                    onClick={handleClearSearch}
                    aria-label="清空搜索"
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                )}
              </div>
              <Button
                variant="brand"
                type="submit"
                className="mi-search-submit"
                disabled={searchingLive || !searchInput.trim()}
              >
                {searchingLive ? <Loader2 size={15} className="mi-spin" aria-hidden="true" /> : "搜索"}
              </Button>
            </form>

            {/* ── 实时搜索结果态 ── */}
            {activeSearchQuery && (
              <section className="mi-section" aria-label="实时搜索结果">
                <div className="mi-section-head">
                  <div className="mi-section-title-group">
                    <h2 className="mi-section-title">「{activeSearchQuery}」实时线索</h2>
                    {!searchingLive && (
                      <span className="mi-count-badge">{searchResults.length} 条</span>
                    )}
                  </div>
                  <Button
                    variant="plain"
                    className="mi-text-action"
                    onClick={handleClearSearch}
                  >
                    返回雷达
                  </Button>
                </div>

                {searchingLive ? (
                  <div className="mi-state-card">
                    <Loader2 size={20} className="mi-spin mi-accent-icon" aria-hidden="true" />
                    <p className="mi-state-text">正在全网检索「{activeSearchQuery}」最新报道…</p>
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="mi-state-card">
                    <p className="mi-state-text">
                      {searchWebAvailable
                        ? `暂未搜到「${activeSearchQuery}」的近期公开报道，试试更简短的关键词。`
                        : "当前未开启联网搜索服务，仅检索今日热榜且暂无命中。"}
                    </p>
                  </div>
                ) : (
                  <div className="mi-card-list">
                    {searchResults.map((item, idx) => {
                      const rowId = `search-${idx}-${item.link}`
                      const isCreating = creatingId === rowId
                      const href = safeExternalUrl(item.link)
                      return (
                        <article key={rowId} className="mi-pitch-card">
                          <div className="mi-pitch-meta">
                            <span className="mi-source-pill">{item.sourceName}</span>
                            <span className="mi-time-label">
                              <Clock size={11} aria-hidden="true" />
                              {formatPublishedLabel(item.publishedAt)}
                            </span>
                          </div>
                          <h3 className="mi-pitch-title">{item.title}</h3>
                          {item.summary && (
                            <p className="mi-pitch-angle">{item.summary}</p>
                          )}
                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mi-source-link"
                            >
                              查看原文报道
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          )}
                          <Button
                            variant="brand"
                            className="mi-pitch-cta"
                            disabled={Boolean(creatingId)}
                            onClick={() => void handleCreateArticleFromPitch(rowId, buildPitchFromSearchItem(item, idx))}
                          >
                            {isCreating
                              ? <Loader2 size={16} className="mi-spin" aria-hidden="true" />
                              : <PenLine size={16} aria-hidden="true" />}
                            <span>{isCreating ? "正在抓取素材建稿…" : "一键建稿写作"}</span>
                          </Button>
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            )}

            {/* ── 推荐选题卡片列表 ── */}
            {!activeSearchQuery && (
              <section className="mi-section" aria-label="推荐选题卡片">
                <div className="mi-section-head">
                  <div className="mi-section-title-group">
                    <Sparkles size={15} className="mi-accent-icon" aria-hidden="true" />
                    <h2 className="mi-section-title">推荐选题</h2>
                    {visiblePitches.length > 0 && (
                      <span className="mi-count-badge">{visiblePitches.length}</span>
                    )}
                  </div>
                  <Button
                    variant="secondary"
                    className="mi-scan-btn"
                    disabled={scanningRadar}
                    onClick={() => void handleScanTopics()}
                  >
                    {scanningRadar
                      ? <Loader2 size={13} className="mi-spin" aria-hidden="true" />
                      : <Sparkles size={13} aria-hidden="true" />}
                    <span>{scanningRadar ? "抓取中…" : "抓取新线索"}</span>
                  </Button>
                </div>

                {scannedAt && (
                  <p className="mi-sub-caption">
                    更新于 {formatClockTime(scannedAt)}
                    {scanNotice ? ` · ${scanNotice}` : ""}
                  </p>
                )}

                {loadingRadar || scanningRadar ? (
                  <div className="mi-state-card">
                    <Loader2 size={20} className="mi-spin mi-accent-icon" aria-hidden="true" />
                    <p className="mi-state-text">
                      {scanningRadar ? "正在联网读取原文并提炼切入角度…" : "正在加载推荐选题…"}
                    </p>
                  </div>
                ) : visiblePitches.length === 0 ? (
                  <div className="mi-state-card">
                    <Compass size={26} className="mi-muted-icon" aria-hidden="true" />
                    <strong className="mi-state-title">还没有缓存的推荐选题</strong>
                    <p className="mi-state-text">
                      {scanNotice || "点击下方按钮，立即结合关注方向抓取一手报道并生成选题。"}
                    </p>
                    <Button
                      variant="brand"
                      className="mi-state-cta"
                      disabled={scanningRadar}
                      onClick={() => void handleScanTopics()}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      <span>立即抓取热点选题</span>
                    </Button>
                  </div>
                ) : (
                  <div className="mi-card-list">
                    {visiblePitches.map(pitch => {
                      const isCreating = creatingId === pitch.id
                      const sourceHref = safeExternalUrl(pitch.sourceUrl)
                      const angleDesc = pitch.event || pitch.readerQuestion || pitch.differentiation
                      return (
                        <article key={pitch.id} className="mi-pitch-card">
                          <div className="mi-pitch-meta">
                            <span className="mi-source-pill">{pitch.sourceName}</span>
                            {pitch.angle && (
                              <span className="mi-angle-pill">{pitch.angle}</span>
                            )}
                            {typeof pitch.fitScore === "number" && (
                              <span className={`mi-fit-pill ${pitch.fitScore >= 4 ? "is-high" : ""}`}>
                                契合 {pitch.fitScore}/5
                              </span>
                            )}
                            <span className="mi-time-label">
                              <Clock size={11} aria-hidden="true" />
                              {formatPublishedLabel(pitch.publishedAt || pitch.generatedAt)}
                            </span>
                          </div>

                          <h3 className="mi-pitch-title">{pitch.title}</h3>

                          {angleDesc && (
                            <p className="mi-pitch-angle">{angleDesc}</p>
                          )}

                          {pitch.fitReason && (
                            <p className="mi-pitch-reason">切入建议：{pitch.fitReason}</p>
                          )}

                          {sourceHref && (
                            <a
                              href={sourceHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mi-source-link"
                            >
                              原文：{pitch.sourceTitle || pitch.sourceName}
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          )}

                          <Button
                            variant="brand"
                            className="mi-pitch-cta"
                            disabled={Boolean(creatingId)}
                            onClick={() => void handleCreateArticleFromPitch(pitch.id, pitch)}
                          >
                            {isCreating
                              ? <Loader2 size={16} className="mi-spin" aria-hidden="true" />
                              : <PenLine size={16} aria-hidden="true" />}
                            <span>{isCreating ? "正在准备素材建稿…" : "一键建稿写作"}</span>
                          </Button>
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            )}

            {/* ── 实时热榜折叠/列表 ── */}
            {!activeSearchQuery && (
              <section className="mi-section mi-hot-section" aria-label="全网实时热榜">
                <Button
                  variant="plain"
                  className="mi-hot-collapse-head"
                  aria-expanded={hotExpanded}
                  onClick={() => setHotExpanded(prev => !prev)}
                >
                  <div className="mi-section-title-group">
                    <Flame size={16} className="mi-hot-icon" aria-hidden="true" />
                    <span className="mi-section-title">全网实时热榜</span>
                    {hotItems.length > 0 && (
                      <span className="mi-count-badge">{visibleHotItems.length}</span>
                    )}
                  </div>
                  <div className="mi-hot-collapse-right">
                    {hotUpdatedAt && (
                      <span className="mi-time-label">{formatClockTime(hotUpdatedAt)}</span>
                    )}
                    {hotExpanded
                      ? <ChevronUp size={16} aria-hidden="true" />
                      : <ChevronDown size={16} aria-hidden="true" />}
                  </div>
                </Button>

                {hotExpanded && (
                  <div className="mi-hot-body">
                    <div className="mi-platform-scroll" role="group" aria-label="热榜平台筛选">
                      {PLATFORM_TABS.map(tab => (
                        <Button
                          key={tab.id}
                          variant="plain"
                          className={`mi-platform-pill ${platformFilter === tab.id ? "is-active" : ""}`}
                          onClick={() => setPlatformFilter(tab.id)}
                        >
                          {tab.label}
                        </Button>
                      ))}
                    </div>

                    {loadingHot && visibleHotItems.length === 0 ? (
                      <div className="mi-state-card mi-state-card--compact">
                        <Loader2 size={18} className="mi-spin mi-accent-icon" aria-hidden="true" />
                        <p className="mi-state-text">正在拉取百度、头条、B站、澎湃热榜…</p>
                      </div>
                    ) : visibleHotItems.length === 0 ? (
                      <div className="mi-state-card mi-state-card--compact">
                        <p className="mi-state-text">当前平台暂无热榜数据，点击右上角刷新重试。</p>
                      </div>
                    ) : (
                      <ul className="mi-hot-list">
                        {visibleHotItems.slice(0, 20).map((item, idx) => {
                          const rowId = `hot-${item.id}`
                          const isCreating = creatingId === rowId
                          const displayRank = platformFilter === "all" ? idx + 1 : item.rank
                          return (
                            <li key={item.id} className="mi-hot-row">
                              <Button
                                variant="plain"
                                className="mi-hot-row-btn"
                                disabled={Boolean(creatingId)}
                                onClick={() => void handleCreateArticleFromPitch(rowId, buildPitchFromHotTrend(item))}
                              >
                                <span className={`mi-hot-rank ${displayRank <= 3 ? "is-top" : ""}`}>
                                  {String(displayRank).padStart(2, "0")}
                                </span>
                                <div className="mi-hot-content">
                                  <span className="mi-hot-title">{item.title}</span>
                                  <div className="mi-hot-meta">
                                    <span className="mi-hot-platform">{item.platformLabel}</span>
                                    {item.hotValue && (
                                      <span className="mi-hot-val">热度 {item.hotValue}</span>
                                    )}
                                  </div>
                                </div>
                                <span className="mi-hot-action">
                                  {isCreating
                                    ? <Loader2 size={14} className="mi-spin" aria-hidden="true" />
                                    : <PenLine size={14} aria-hidden="true" />}
                                  <span>{isCreating ? "建稿中" : "写这篇"}</span>
                                </span>
                              </Button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : (
          /* ── Tab 2：数据概览 ── */
          <div className="mi-overview-view">
            {analyticsError && (
              <div role="alert" className="mi-error-banner">
                <span>{analyticsError}</span>
                <Button variant="secondary" onClick={() => void loadAnalytics()}>
                  重试
                </Button>
              </div>
            )}

            {loadingAnalytics && !latestSnapshot ? (
              <div className="mi-state-card">
                <Loader2 size={20} className="mi-spin mi-accent-icon" aria-hidden="true" />
                <p className="mi-state-text">正在加载公众号数据表现…</p>
              </div>
            ) : !latestSnapshot || !overviewMetrics ? (
              <section className="mi-empty-analytics" aria-label="暂无公众号数据">
                <div className="mi-empty-icon-wrap">
                  <BarChart3 size={28} aria-hidden="true" />
                </div>
                <h2 className="mi-empty-title">暂无公众号表现数据</h2>
                <p className="mi-empty-desc">
                  绑定微信公众号后台会话后，Dashy 将自动同步近期阅读、点赞在看与头部文章，并生成 AI 选题复盘。
                </p>
                <Button
                  variant="brand"
                  className="mi-bind-cta"
                  onClick={() => navigate("/account?bind=wechat")}
                >
                  <span>前往绑定微信公众号</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Button>
              </section>
            ) : (
              <>
                <div className="mi-account-bar">
                  <span className="mi-account-name">{latestSnapshot.accountName}</span>
                  <span className="mi-account-sync">
                    {analyticsState.lastSuccessAt
                      ? `同步于 ${formatClockTime(analyticsState.lastSuccessAt)}`
                      : `统计 ${overviewMetrics.periodLabel}`}
                  </span>
                </div>

                {/* ── 2×2 紧凑核心指标卡 ── */}
                <section className="mi-kpi-grid" aria-label="核心表现指标">
                  <div className="mi-kpi-card">
                    <span className="mi-kpi-label">总阅读</span>
                    <strong className="mi-kpi-value">{overviewMetrics.totalReads.toLocaleString()}</strong>
                    <span className="mi-kpi-sub">{overviewMetrics.periodLabel}</span>
                  </div>

                  <div className="mi-kpi-card">
                    <span className="mi-kpi-label">平均阅读</span>
                    <strong className="mi-kpi-value">{overviewMetrics.avgReads.toLocaleString()}</strong>
                    <span className="mi-kpi-sub">单篇均值</span>
                  </div>

                  <div className="mi-kpi-card">
                    <span className="mi-kpi-label">点赞 / 在看</span>
                    <strong className="mi-kpi-value">
                      {overviewMetrics.totalLikeWow > 0
                        ? overviewMetrics.totalLikeWow.toLocaleString()
                        : overviewMetrics.totalShares.toLocaleString()}
                    </strong>
                    <span className="mi-kpi-sub">
                      {overviewMetrics.totalLikeWow > 0
                        ? `赞 ${overviewMetrics.totalLikes} · 在看 ${overviewMetrics.totalWows}`
                        : `分享 ${overviewMetrics.totalShares}`}
                    </span>
                  </div>

                  <div className="mi-kpi-card">
                    <span className="mi-kpi-label">发文数</span>
                    <strong className="mi-kpi-value">{overviewMetrics.articleCount.toLocaleString()}</strong>
                    <span className="mi-kpi-sub">统计窗口内</span>
                  </div>
                </section>

                {/* ── AI 洞察结论与下一步建议卡 ── */}
                {visibleAgentInsight && (
                  <section className="mi-insight-card" aria-label="AI 洞察结论">
                    <div className="mi-insight-head">
                      <div className="mi-section-title-group">
                        <Sparkles size={15} className="mi-accent-icon" aria-hidden="true" />
                        <h2 className="mi-section-title">AI 洞察与下一步建议</h2>
                      </div>
                      <span className="mi-insight-badge">
                        {visibleAgentInsight.agentModelUsed ? "AI 结论" : "规则统计"}
                      </span>
                    </div>

                    <p className="mi-insight-summary">{visibleAgentInsight.summary}</p>

                    {visibleAgentInsight.highlights.length > 0 && (
                      <div className="mi-insight-block">
                        <h3 className="mi-insight-subtitle">本期亮点</h3>
                        <ul className="mi-insight-list">
                          {visibleAgentInsight.highlights.slice(0, 4).map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {((visibleAgentInsight.changeReasons?.length ?? 0) > 0
                      || (visibleAgentInsight.opportunities?.length ?? 0) > 0) && (
                      <div className="mi-insight-block">
                        <h3 className="mi-insight-subtitle">
                          {visibleAgentInsight.changeReasons?.length ? "涨跌归因" : "优化建议"}
                        </h3>
                        <ul className="mi-insight-list">
                          {(visibleAgentInsight.changeReasons?.length
                            ? visibleAgentInsight.changeReasons
                            : visibleAgentInsight.opportunities
                          ).slice(0, 3).map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {visibleAgentInsight.nextTopics.length > 0 && (
                      <div className="mi-insight-block">
                        <h3 className="mi-insight-subtitle">下一步推荐选题</h3>
                        <div className="mi-next-topics">
                          {visibleAgentInsight.nextTopics.slice(0, 3).map((topic, idx) => {
                            const rowId = `insight-${idx}-${topic.title}`
                            const isCreating = creatingId === rowId
                            return (
                              <div key={rowId} className="mi-next-topic-item">
                                <div className="mi-next-topic-copy">
                                  <strong>{topic.title}</strong>
                                  <p>{topic.reason}</p>
                                </div>
                                <Button
                                  variant="secondary"
                                  className="mi-next-topic-btn"
                                  disabled={Boolean(creatingId)}
                                  onClick={() => void handleCreateArticleFromPitch(rowId, buildPitchFromInsightTopic(topic, idx))}
                                >
                                  {isCreating
                                    ? <Loader2 size={13} className="mi-spin" aria-hidden="true" />
                                    : <PenLine size={13} aria-hidden="true" />}
                                  <span>{isCreating ? "建稿中" : "建稿"}</span>
                                </Button>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* ── 近期表现最好文章 TOP 列表 ── */}
                <section className="mi-section" aria-label="近期表现最好文章">
                  <div className="mi-section-head">
                    <div className="mi-section-title-group">
                      <TrendingUp size={15} className="mi-accent-icon" aria-hidden="true" />
                      <h2 className="mi-section-title">近期表现 TOP 文章</h2>
                    </div>
                    <span className="mi-count-badge">TOP {topArticles.length}</span>
                  </div>

                  <div className="mi-top-list">
                    {topArticles.map(item => {
                      const interactionCount = (item.likes ?? 0) + (item.wows ?? 0) + (item.comments ?? 0)
                      const hasLocal = Boolean(item.localArticleId)
                      return (
                        <article key={item.id} className="mi-top-row">
                          <span className={`mi-top-rank ${item.rank <= 3 ? "is-top" : ""}`}>
                            {String(item.rank).padStart(2, "0")}
                          </span>
                          <div className="mi-top-body">
                            <h3 className="mi-top-title">{item.title}</h3>
                            <div className="mi-top-meta">
                              <span className="mi-top-stat">
                                <Eye size={12} aria-hidden="true" />
                                {item.reads.toLocaleString()} 阅读
                              </span>
                              <span className="mi-top-stat">
                                <Heart size={12} aria-hidden="true" />
                                {interactionCount > 0
                                  ? `${interactionCount.toLocaleString()} 互动`
                                  : `占比 ${item.shareOfReads}%`}
                              </span>
                              <span className="mi-top-date">{item.publishedAt}</span>
                            </div>
                          </div>
                          {hasLocal && item.localArticleId && (
                            <Button
                              variant="plain"
                              className="mi-top-open"
                              aria-label={`打开文章 ${item.title}`}
                              onClick={() => navigate(articleEditorUrl(item.localArticleId || "", { title: item.title }))}
                            >
                              <ChevronRight size={16} aria-hidden="true" />
                            </Button>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </MobileShell>
  )
}
