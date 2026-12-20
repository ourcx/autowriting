import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react"
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Flame,
  Hash,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  Trash2,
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
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import { trackEvent } from "../../utils/analytics"
import { focusedRadarPitches } from "../../../shared/radarFocus"
import {
  addRadarSource,
  deleteRadarSource,
  extractErrorMessage,
  fetchRadarHotTrends,
  fetchRadarPitches,
  fetchRadarSources,
  scanRadarTopics,
  searchRadarLive,
  updateRadarAutoConfig,
  type RadarAutoConfig,
  type RadarFunnel,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { Checkbox, Input, SelectField } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import "./TopicRadarPanel.css"

export interface TopicRadarPanelProps {
  onCreateArticleFromPitch: (pitch: RadarPitchCard) => Promise<void> | void
}

type RadarPreset = Omit<RadarSource, "id" | "addedAt" | "enabled">
type RightView = "hot" | "pitches"
type PlatformFilter = "all" | HotTrendPlatform

const MAX_RADAR_SOURCES = 20

const PLATFORM_TABS: Array<{ id: PlatformFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "baidu", label: "百度热搜" },
  { id: "toutiao", label: "今日头条" },
  { id: "bilibili", label: "B站热搜" },
  { id: "thepaper", label: "澎湃热点" },
]

function normalizeUrl(raw: string | undefined): string {
  return (raw || "").trim().replace(/\/+$/, "").toLowerCase()
}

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

function formatClockTime(iso: string | null): string {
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

function isPresetAlreadyAdded(preset: RadarPreset, sources: RadarSource[]): boolean {
  const targetUrl = normalizeUrl(preset.url)
  const targetName = preset.name.trim().toLowerCase()
  return sources.some(src => {
    if (targetUrl && src.url && normalizeUrl(src.url) === targetUrl) return true
    return src.name.trim().toLowerCase() === targetName
  })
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
    generatedAt: now,
  }
}

export default function TopicRadarPanel({ onCreateArticleFromPitch }: TopicRadarPanelProps) {
  const formIdPrefix = useId()
  const [rightView, setRightView] = useState<RightView>("pitches")
  // React loading 状态无法同步阻止初始化扫描与点击扫描重入。
  const scanInFlight = useRef(false)
  const sourceVersion = useRef(0)

  // 左侧：关注词 & 订阅源
  const [sources, setSources] = useState<RadarSource[]>([])
  const [presets, setPresets] = useState<RadarPreset[]>([])
  const [derivedFromAccount, setDerivedFromAccount] = useState(false)
  const [keywordInput, setKeywordInput] = useState("")
  const [showRssForm, setShowRssForm] = useState(false)
  const [rssName, setRssName] = useState("")
  const [rssUrl, setRssUrl] = useState("")
  const [addingSource, setAddingSource] = useState(false)
  const [addingPresetName, setAddingPresetName] = useState<string | null>(null)
  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null)

  // 右侧视图 A：全网实时热榜 + 即时搜词
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all")
  const [hotItems, setHotItems] = useState<HotTrendItem[]>([])
  const [hotUpdatedAt, setHotUpdatedAt] = useState<string | null>(null)
  const [loadingHot, setLoadingHot] = useState(true)
  const [searchInput, setSearchInput] = useState("")
  const [activeSearchQuery, setActiveSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<RadarFeedItem[]>([])
  const [searchingLive, setSearchingLive] = useState(false)
  const [searchWebAvailable, setSearchWebAvailable] = useState(true)

  // 视图 B：仅依据外部真实线索分析，不检索知识库旧稿。
  const [pitches, setPitches] = useState<RadarPitchCard[]>([])
  const [scannedAt, setScannedAt] = useState<string | null>(null)
  const [fetchedCount, setFetchedCount] = useState(0)
  const [usedKeywords, setUsedKeywords] = useState<string[]>([])
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [agentAnalyzed, setAgentAnalyzed] = useState(false)
  const [funnel, setFunnel] = useState<RadarFunnel | null>(null)
  const [autoConfig, setAutoConfig] = useState<RadarAutoConfig>({
    enabled: true,
    intervalMinutes: 60,
    autoAgentAnalyze: true,
  })
  const [scanning, setScanning] = useState(false)
  const [expandedMaterials, setExpandedMaterials] = useState<Record<string, boolean>>({})

  const [creatingId, setCreatingId] = useState<string | null>(null)

  const loadHotTrends = useCallback(async (forceRefresh = false) => {
    setLoadingHot(true)
    try {
      const res = await fetchRadarHotTrends({ refresh: forceRefresh })
      setHotItems(Array.isArray(res.items) ? res.items : [])
      setHotUpdatedAt(res.updatedAt || null)
      if (forceRefresh) toast.success(`已刷新 ${res.items.length} 条全网实时热榜`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "实时热榜加载失败"))
    } finally {
      setLoadingHot(false)
    }
  }, [])

  const handleScanPitches = useCallback(async (options: { silent?: boolean; keepTab?: boolean } = {}) => {
    if (scanInFlight.current) return
    scanInFlight.current = true
    const version = sourceVersion.current
    if (!options.keepTab) setRightView("pitches")
    setScanning(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await scanRadarTopics(aiPayload, autoConfig.autoAgentAnalyze)
      if (version !== sourceVersion.current) return
      const nextPitches = (Array.isArray(res.pitches) ? res.pitches : []).filter(p => !isLegacyFakeRadarPitch(p))
      setPitches(nextPitches)
      setScannedAt(res.scannedAt || new Date().toISOString())
      setFetchedCount(typeof res.fetchedCount === "number" ? res.fetchedCount : nextPitches.length)
      setUsedKeywords(Array.isArray(res.usedKeywords) ? res.usedKeywords : [])
      setAgentAnalyzed(Boolean(res.agentAnalyzed))
      setFunnel(res.funnel || null)
      setScanNotice(res.notice || null)
      setExpandedMaterials({})
      if (!options.silent) {
        if (nextPitches.length > 0) {
          toast.success(
            res.agentAnalyzed
              ? `读了 ${res.funnel?.read ?? nextPitches.length} 篇原文，提炼出 ${nextPitches.length} 个选题`
              : `读到 ${nextPitches.length} 篇原文报道`,
          )
        } else {
          toast.warn(res.notice || "没有读到相关报道的原文")
        }
      }
    } catch (error: unknown) {
      if (version === sourceVersion.current) setScanNotice(extractErrorMessage(error, "抓取真实选题失败，请重试"))
      if (!options.silent) toast.error(extractErrorMessage(error, "抓取真实选题失败"))
    } finally {
      scanInFlight.current = false
      setScanning(false)
    }
  }, [autoConfig.autoAgentAnalyze])

  const handleUpdateAutoConfig = async (patch: Partial<RadarAutoConfig>) => {
    try {
      const saved = await updateRadarAutoConfig(patch)
      setAutoConfig(saved)
      toast.success(saved.enabled ? `已开启自动抓取与 Dashy Agent 分析（每 ${saved.intervalMinutes} 分钟）` : "已暂停自动抓取")
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "保存自动抓取设置失败"))
    }
  }

  useEffect(() => {
    let active = true
    const init = async () => {
      try {
        const [sourcesResult, pitchesResult, hotResult] = await Promise.allSettled([
          fetchRadarSources(), fetchRadarPitches(), fetchRadarHotTrends(),
        ])
        if (!active) return
        if (sourcesResult.status !== "fulfilled" || pitchesResult.status !== "fulfilled") {
          throw new Error("关注词或选题加载失败，请刷新页面重试")
        }
        const sourcesRes = sourcesResult.value
        const pitchesRes = pitchesResult.value
        setSources(Array.isArray(sourcesRes.sources) ? sourcesRes.sources : [])
        setPresets(Array.isArray(sourcesRes.presets) ? sourcesRes.presets : [])
        setDerivedFromAccount(Boolean(sourcesRes.derivedFromAccount))

        const legacyRagCache = Boolean(pitchesRes.ragUsedCount || pitchesRes.ragReferences?.length)
        const cleanPitches = (legacyRagCache ? [] : Array.isArray(pitchesRes.pitches) ? pitchesRes.pitches : [])
          .filter(item => !isLegacyFakeRadarPitch(item) && !item.ragConnection)
        setPitches(cleanPitches)
        const nextScannedAt = cleanPitches.length > 0 ? (pitchesRes.scannedAt ?? null) : null
        setScannedAt(nextScannedAt)
        setFetchedCount(cleanPitches.length > 0 && typeof pitchesRes.fetchedCount === "number" ? pitchesRes.fetchedCount : 0)
        setUsedKeywords(Array.isArray(pitchesRes.usedKeywords) ? pitchesRes.usedKeywords : [])
        setAgentAnalyzed(Boolean(pitchesRes.agentAnalyzed))
        setFunnel(pitchesRes.funnel || null)
        setScanNotice(pitchesRes.notice || null)
        if (pitchesRes.autoConfig) {
          setAutoConfig(pitchesRes.autoConfig)
          const intervalMs = pitchesRes.autoConfig.intervalMinutes * 60_000
          const lastMs = nextScannedAt ? Date.parse(nextScannedAt) : 0
          if (pitchesRes.autoConfig.enabled && (!nextScannedAt || !Number.isFinite(lastMs) || Date.now() - lastMs >= intervalMs)) {
            if (scanInFlight.current) return
            scanInFlight.current = true
            setScanning(true)
            const version = sourceVersion.current
            void scanRadarTopics(
              Object.fromEntries(Object.entries(aiRequestConfig(loadAIConfig()))),
              pitchesRes.autoConfig.autoAgentAnalyze,
            ).then(res => {
              if (!active || version !== sourceVersion.current) return
              const fresh = (Array.isArray(res.pitches) ? res.pitches : []).filter(p => !isLegacyFakeRadarPitch(p))
              setPitches(fresh)
              setScannedAt(res.scannedAt || new Date().toISOString())
              setFetchedCount(typeof res.fetchedCount === "number" ? res.fetchedCount : fresh.length)
              setUsedKeywords(Array.isArray(res.usedKeywords) ? res.usedKeywords : [])
              setAgentAnalyzed(Boolean(res.agentAnalyzed))
              setFunnel(res.funnel || null)
              setScanNotice(res.notice || null)
            }).catch(error => {
              if (active && version === sourceVersion.current) setScanNotice(extractErrorMessage(error, "自动检索失败，请点击联网抓真料重试"))
            }).finally(() => {
              scanInFlight.current = false
              if (active) setScanning(false)
            })
          }
        }

        if (hotResult.status === "fulfilled") {
          setHotItems(Array.isArray(hotResult.value.items) ? hotResult.value.items : [])
          setHotUpdatedAt(hotResult.value.updatedAt || null)
        }
      } catch (error: unknown) {
        if (!active) return
        setScanNotice(extractErrorMessage(error, "加载选题雷达失败"))
        toast.error(extractErrorMessage(error, "加载选题雷达失败"))
      } finally {
        if (active) setLoadingHot(false)
      }
    }
    void init()
    return () => {
      active = false
    }
  }, [])

  // 页面内定时自动刷新热榜与 Dashy Agent 选题分析
  useEffect(() => {
    if (!autoConfig.enabled) return
    const ms = Math.max(15, autoConfig.intervalMinutes) * 60_000
    const timer = window.setInterval(() => {
      void loadHotTrends(false)
      void handleScanPitches({ silent: true, keepTab: true })
    }, ms)
    return () => window.clearInterval(timer)
  }, [autoConfig.enabled, autoConfig.intervalMinutes, handleScanPitches, loadHotTrends])

  const invalidatePitches = () => {
    sourceVersion.current += 1
    setPitches([])
    setScannedAt(null)
    setUsedKeywords([])
    setFunnel(null)
    setRightView("pitches")
    setScanNotice("关注词已更新，请点击「联网抓真料」获取新的相关选题")
  }

  const handleAddKeyword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = keywordInput.trim()
    if (!trimmed || addingSource) return
    if (sources.length >= MAX_RADAR_SOURCES) {
      toast.warn(`最多添加 ${MAX_RADAR_SOURCES} 个关注词或订阅源`)
      return
    }
    if (sources.some(s => s.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      toast.info(`「${trimmed}」已在关注列表`)
      setKeywordInput("")
      return
    }
    setAddingSource(true)
    try {
      const created = await addRadarSource({ kind: "keyword", name: trimmed, keywords: trimmed })
      setSources(prev => [created, ...prev])
      invalidatePitches()
      setKeywordInput("")
      toast.success(`已关注「${created.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "添加关注词失败"))
    } finally {
      setAddingSource(false)
    }
  }

  const handleAddRss = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = rssName.trim()
    const url = rssUrl.trim()
    if (!name || !url) {
      toast.warn("请填写 RSS 名称和有效的 http/https 地址")
      return
    }
    if (!/^https?:\/\//i.test(url)) {
      toast.warn("RSS 地址需以 http:// 或 https:// 开头")
      return
    }
    setAddingSource(true)
    try {
      const created = await addRadarSource({ kind: "rss", name, url })
      setSources(prev => [created, ...prev])
      invalidatePitches()
      setRssName("")
      setRssUrl("")
      setShowRssForm(false)
      toast.success(`已添加 RSS「${created.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "添加 RSS 失败"))
    } finally {
      setAddingSource(false)
    }
  }

  const handleAddPreset = async (preset: RadarPreset) => {
    if (addingPresetName || isPresetAlreadyAdded(preset, sources)) return
    if (sources.length >= MAX_RADAR_SOURCES) {
      toast.warn(`最多添加 ${MAX_RADAR_SOURCES} 个关注词`)
      return
    }
    setAddingPresetName(preset.name)
    try {
      const created = await addRadarSource({
        kind: preset.kind,
        name: preset.name,
        ...(preset.url ? { url: preset.url } : {}),
        ...(preset.keywords ? { keywords: preset.keywords } : {}),
      })
      setSources(prev => [created, ...prev])
      invalidatePitches()
      toast.success(`已关注「${created.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "添加关注词失败"))
    } finally {
      setAddingPresetName(null)
    }
  }

  const handleDeleteSource = async (source: RadarSource) => {
    if (deletingSourceId) return
    setDeletingSourceId(source.id)
    try {
      await deleteRadarSource(source.id)
      setSources(prev => prev.filter(item => item.id !== source.id))
      invalidatePitches()
      toast.info(`已移除「${source.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "移除失败"))
    } finally {
      setDeletingSourceId(null)
    }
  }

  const runLiveSearch = async (queryText: string) => {
    const q = queryText.trim()
    if (!q || searchingLive) return
    setRightView("hot")
    setSearchInput(q)
    setActiveSearchQuery(q)
    setSearchingLive(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await searchRadarLive(q, aiPayload)
      setSearchResults(Array.isArray(res.items) ? res.items : [])
      setSearchWebAvailable(Boolean(res.webSearchAvailable))
      if (res.items.length === 0) {
        toast.info(`暂未搜到「${q}」近期公开报道，可换个更通用的词试试`)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "实时检索失败"))
    } finally {
      setSearchingLive(false)
    }
  }

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!searchInput.trim()) {
      setActiveSearchQuery("")
      setSearchResults([])
      return
    }
    trackEvent("radar_searched", { queryLength: searchInput.trim().length })
    void runLiveSearch(searchInput)
  }

  const handleClearSearch = () => {
    setSearchInput("")
    setActiveSearchQuery("")
    setSearchResults([])
  }

  const handleCreate = async (id: string, pitch: RadarPitchCard) => {
    if (creatingId) return
    setCreatingId(id)
    try {
      await onCreateArticleFromPitch(pitch)
      trackEvent("radar_topic_adopted", { origin: pitch.origin || "unknown", tagCount: pitch.tags.length })
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "建稿失败，请稍后重试"))
    } finally {
      setCreatingId(null)
    }
  }

  const visibleHotItems = platformFilter === "all"
    ? hotItems
    : hotItems.filter(item => item.platform === platformFilter)
  const visiblePitches = focusedRadarPitches(pitches, sources)

  return (
    <section className="trp-root" aria-label="实时热点与选题雷达">
      <div className="trp-layout">
        {/* ── 顶部横向栏：关注词与自动 Agent 抓取配置（单栏流式布局） ── */}
        <section className="trp-panel trp-sources-panel" aria-label="关注词与自动抓取管理">
          <div className="trp-sources-top-row">
            <div className="trp-panel-title-wrap">
              <h3 className="trp-panel-title">关注词与订阅</h3>
              <span className="trp-count-pill">{sources.length}/{MAX_RADAR_SOURCES}</span>
            </div>

            <div className="trp-sources-controls">
              <form className="trp-quick-kw-form" onSubmit={e => void handleAddKeyword(e)}>
                <Input
                  id={`${formIdPrefix}-kw`}
                  className="trp-input"
                  value={keywordInput}
                  onChange={e => setKeywordInput(e.target.value)}
                  placeholder="输入领域词或热点词，回车添加…"
                  maxLength={40}
                  disabled={addingSource || sources.length >= MAX_RADAR_SOURCES}
                />
                <Button
                  variant="secondary"
                  type="submit"
                  className="trp-kw-add-btn"
                  disabled={addingSource || !keywordInput.trim() || sources.length >= MAX_RADAR_SOURCES}
                  aria-label="添加关注词"
                >
                  {addingSource ? <Loader2 size={14} className="trp-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                </Button>
              </form>

              <Button
                variant="ghost"
                type="button"
                className="trp-rss-toggle-btn"
                onClick={() => setShowRssForm(v => !v)}
                title="添加自定义 RSS 订阅源"
              >
                <Rss size={12} aria-hidden="true" />
                {showRssForm ? "收起 RSS" : "+ RSS"}
              </Button>

              <div className="trp-auto-controls">
                <Checkbox
                  checked={autoConfig.enabled}
                  onCheckedChange={checked => void handleUpdateAutoConfig({ enabled: checked })}
                >
                  自动抓取 + dsh Agent 分析
                </Checkbox>
                <SelectField
                  aria-label="自动抓取频率"
                  value={autoConfig.intervalMinutes}
                  disabled={!autoConfig.enabled}
                  onChange={e => void handleUpdateAutoConfig({ intervalMinutes: Number(e.target.value) })}
                >
                  <option value={15}>每 15 分钟</option>
                  <option value={30}>每 30 分钟</option>
                  <option value={60}>每 1 小时</option>
                  <option value={180}>每 3 小时</option>
                  <option value={360}>每 6 小时</option>
                </SelectField>
              </div>
            </div>
          </div>

          {showRssForm && (
            <form className="trp-add-form" onSubmit={e => void handleAddRss(e)}>
              <Input
                className="trp-input"
                value={rssName}
                onChange={e => setRssName(e.target.value)}
                placeholder="RSS 名称，如：行业周刊"
                maxLength={60}
                disabled={addingSource}
              />
              <Input
                className="trp-input"
                value={rssUrl}
                onChange={e => setRssUrl(e.target.value)}
                placeholder="https://example.com/feed.xml"
                maxLength={400}
                disabled={addingSource}
              />
              <Button variant="secondary" type="submit" className="trp-add-submit" disabled={addingSource}>
                添加 RSS 订阅
              </Button>
            </form>
          )}

          {/* 已关注列表：点击任意词可直接全网实搜 */}
          <div className="trp-active-block">
            {sources.length === 0 ? (
              <div className="trp-empty-sources">
                添加你的领域词，点击词条即可检索公开报道；也可从下方一键加入。
              </div>
            ) : (
              <ul className="trp-source-list">
                {sources.map(src => {
                  const isRss = src.kind === "rss"
                  const isActiveSearch = !isRss && activeSearchQuery === src.name
                  return (
                    <li key={src.id} className={`trp-source-item ${isActiveSearch ? "is-selected" : ""}`}>
                      <Button
                        variant="plain"
                        type="button"
                        className="trp-source-hit"
                        onClick={() => {
                          if (!isRss) void runLiveSearch(src.name)
                        }}
                        title={isRss ? src.url : `点击立即联网搜「${src.name}」最新动态`}
                      >
                        {isRss
                          ? <Rss size={13} className="trp-source-ico" aria-hidden="true" />
                          : <Hash size={13} className="trp-source-ico" aria-hidden="true" />}
                        <span className="trp-source-name">{src.name}</span>
                        {!isRss && <Search size={12} className="trp-source-search-hint" aria-hidden="true" />}
                      </Button>
                      <Button
                        variant="plain"
                        type="button"
                        className="trp-delete-btn"
                        aria-label={`移除 ${src.name}`}
                        disabled={deletingSourceId === src.id}
                        onClick={() => void handleDeleteSource(src)}
                      >
                        {deletingSourceId === src.id
                          ? <Loader2 size={12} className="trp-spin" aria-hidden="true" />
                          : <Trash2 size={12} aria-hidden="true" />}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {/* 基于你真实历史文章推导的推荐词 */}
          {presets.length > 0 && (
            <div className="trp-presets-block">
              <span className="trp-section-caption">
                {derivedFromAccount ? "按你的历史文章推荐" : "常用热点方向"}
              </span>
              <div className="trp-preset-chips">
                {presets.map(preset => {
                  const added = isPresetAlreadyAdded(preset, sources)
                  const busy = addingPresetName === preset.name
                  return (
                    <Button
                      variant="plain"
                      key={preset.name}
                      type="button"
                      className={`trp-preset-chip ${added ? "is-added" : ""}`}
                      disabled={added || Boolean(addingPresetName) || sources.length >= MAX_RADAR_SOURCES}
                      onClick={() => void handleAddPreset(preset)}
                    >
                      {busy
                        ? <Loader2 size={11} className="trp-spin" aria-hidden="true" />
                        : added
                          ? <Check size={11} aria-hidden="true" />
                          : <Plus size={11} aria-hidden="true" />}
                      <span className="trp-preset-name">{preset.name}</span>
                    </Button>
                  )
                })}
              </div>
            </div>
          )}
        </section>

        {/* ── 下方全宽主面板：实时热榜 / 联网实搜 / Dashy Agent 关键词选题 ── */}
        <div className="trp-panel trp-work-panel">
          <div className="trp-work-head">
            <div className="trp-view-switch" role="tablist" aria-label="热点视图切换">
              <Button
                variant="plain"
                type="button"
                role="tab"
                aria-selected={rightView === "hot"}
                className={`trp-view-tab ${rightView === "hot" ? "is-active" : ""}`}
                onClick={() => setRightView("hot")}
              >
                <Flame size={14} aria-hidden="true" />
                全网实时热榜
              </Button>
              <Button
                variant="plain"
                type="button"
                role="tab"
                aria-selected={rightView === "pitches"}
                className={`trp-view-tab ${rightView === "pitches" ? "is-active" : ""}`}
                onClick={() => setRightView("pitches")}
              >
                <Sparkles size={14} aria-hidden="true" />
                关键词选题
                {visiblePitches.length > 0 && <span className="trp-view-badge">{visiblePitches.length}</span>}
              </Button>
            </div>

            <div className="trp-work-actions">
              {rightView === "hot" ? (
                <>
                  {hotUpdatedAt && (
                    <span className="trp-time-stamp">
                      <Clock size={12} aria-hidden="true" />
                      {formatClockTime(hotUpdatedAt)}
                    </span>
                  )}
                  <Button
                    variant="secondary"
                    type="button"
                    className="trp-head-btn"
                    disabled={loadingHot}
                    onClick={() => void loadHotTrends(true)}
                  >
                    <RefreshCw size={13} className={loadingHot ? "trp-spin" : ""} aria-hidden="true" />
                    刷新热榜
                  </Button>
                </>
              ) : (
                <>
                  {scannedAt && (
                    <span className="trp-time-stamp">
                      <Clock size={12} aria-hidden="true" />
                      {formatClockTime(scannedAt)}
                      {fetchedCount > 0 ? ` · 搜到 ${fetchedCount} 条` : ""}
                    </span>
                  )}
                  <Button
                    variant="brand"
                    type="button"
                    className="trp-head-btn"
                    disabled={scanning || loadingHot}
                    onClick={() => void handleScanPitches()}
                  >
                    {scanning
                      ? <Loader2 size={13} className="trp-spin" aria-hidden="true" />
                      : <Sparkles size={13} aria-hidden="true" />}
                    {scanning ? "抓取分析中…" : "联网抓真料"}
                  </Button>
                </>
              )}
            </div>
          </div>

          {rightView === "hot" ? (
            <div className="trp-hot-stage">
              {/* 平台筛选 + 即时全网搜词 */}
              <div className="trp-hot-toolbar">
                <div className="trp-platform-pills" role="group" aria-label="热榜平台筛选">
                  {PLATFORM_TABS.map(tab => (
                    <Button
                      variant="plain"
                      key={tab.id}
                      type="button"
                      className={`trp-platform-pill ${!activeSearchQuery && platformFilter === tab.id ? "is-active" : ""}`}
                      onClick={() => {
                        setActiveSearchQuery("")
                        setSearchResults([])
                        setPlatformFilter(tab.id)
                      }}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>

                <form className="trp-live-search-form" onSubmit={handleSearchSubmit}>
                  <Search size={13} className="trp-live-search-ico" aria-hidden="true" />
                  <Input
                    type="text"
                    className="trp-live-search-input"
                    value={searchInput}
                    onChange={e => setSearchInput(e.target.value)}
                    placeholder="检索关注主题的公开报道…"
                    maxLength={60}
                  />
                  {searchInput && (
                    <Button
                      variant="plain"
                      type="button"
                      className="trp-live-search-clear"
                      onClick={handleClearSearch}
                      aria-label="清空搜索"
                    >
                      <X size={12} aria-hidden="true" />
                    </Button>
                  )}
                </form>
              </div>

              {/* 实时搜索结果态 */}
              {activeSearchQuery ? (
                <div className="trp-search-stage">
                  <div className="trp-search-banner">
                    <span>
                      「<strong>{activeSearchQuery}</strong>」全网实时检索
                      {!searchingLive ? ` · ${searchResults.length} 条真实动态` : ""}
                    </span>
                    <Button variant="plain" type="button" className="trp-back-hot-btn" onClick={handleClearSearch}>
                      返回全网热榜
                    </Button>
                  </div>

                  {searchingLive ? (
                    <div className="trp-loading-box">
                      <Loader2 size={18} className="trp-spin" aria-hidden="true" />
                      <span>正在联网搜索「{activeSearchQuery}」最新报道…</span>
                    </div>
                  ) : searchResults.length === 0 ? (
                    <div className="trp-empty-stage">
                      <p>
                        {searchWebAvailable
                          ? `暂未搜到「${activeSearchQuery}」的近期公开新闻，建议缩短关键词或切换更通用的词。`
                          : "当前未配置联网搜索服务（如智谱 / Serper），仅在今日热榜中检索且暂无命中；管理员可在「AI 平台配置」中开启联网搜索。"}
                      </p>
                    </div>
                  ) : (
                    <ul className="trp-trend-list">
                      {searchResults.map((item, idx) => {
                        const rowId = `search-${idx}-${item.link}`
                        const href = safeExternalUrl(item.link)
                        const isCreating = creatingId === rowId
                        return (
                          <li key={rowId} className="trp-trend-row">
                            <span className="trp-trend-rank">{String(idx + 1).padStart(2, "0")}</span>
                            <div className="trp-trend-body">
                              <div className="trp-trend-title-line">
                                {href ? (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="trp-trend-link"
                                  >
                                    {item.title}
                                    <ExternalLink size={11} aria-hidden="true" />
                                  </a>
                                ) : (
                                  <span className="trp-trend-title-text">{item.title}</span>
                                )}
                              </div>
                              {item.summary && <p className="trp-trend-summary">{item.summary}</p>}
                              <div className="trp-trend-meta">
                                <span className="trp-platform-tag">{item.sourceName}</span>
                                {item.publishedAt && (
                                  <span className="trp-trend-hot">{formatClockTime(item.publishedAt) || item.publishedAt.slice(0, 10)}</span>
                                )}
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              type="button"
                              className="trp-trend-write-btn"
                              disabled={Boolean(creatingId)}
                              onClick={() => void handleCreate(rowId, buildPitchFromSearchItem(item, idx))}
                            >
                              {isCreating
                                ? <Loader2 size={12} className="trp-spin" aria-hidden="true" />
                                : <PenLine size={12} aria-hidden="true" />}
                              {isCreating ? "抓原文中…" : "带素材建稿"}
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              ) : loadingHot && visibleHotItems.length === 0 ? (
                <div className="trp-loading-box">
                  <Loader2 size={18} className="trp-spin" aria-hidden="true" />
                  <span>正在拉取百度、今日头条、B站、澎湃实时热榜…</span>
                </div>
              ) : visibleHotItems.length === 0 ? (
                <div className="trp-empty-stage">
                  <p>当前未获取到实时热榜数据，点击右上角「刷新热榜」重试。</p>
                </div>
              ) : (
                <ul className="trp-trend-list">
                  {visibleHotItems.slice(0, 28).map((item, idx) => {
                    const rowId = `hot-${item.id}`
                    const href = safeExternalUrl(item.url)
                    const isCreating = creatingId === rowId
                    const displayRank = platformFilter === "all" ? idx + 1 : item.rank
                    return (
                      <li key={item.id} className="trp-trend-row">
                        <span className={`trp-trend-rank ${displayRank <= 3 ? "is-top" : ""}`}>
                          {String(displayRank).padStart(2, "0")}
                        </span>
                        <div className="trp-trend-body">
                          <div className="trp-trend-title-line">
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="trp-trend-link"
                              >
                                {item.title}
                                <ExternalLink size={11} aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="trp-trend-title-text">{item.title}</span>
                            )}
                            {item.tag && <span className="trp-hot-badge">{item.tag}</span>}
                          </div>
                          {item.summary && <p className="trp-trend-summary">{item.summary}</p>}
                          <div className="trp-trend-meta">
                            <span className={`trp-platform-tag is-${item.platform}`}>{item.platformLabel}</span>
                            {item.hotValue && <span className="trp-trend-hot">热度 {item.hotValue}</span>}
                            {item.publishedAt && <span className="trp-trend-hot">{item.publishedAt}</span>}
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          type="button"
                          className="trp-trend-write-btn"
                          disabled={Boolean(creatingId)}
                          onClick={() => void handleCreate(rowId, buildPitchFromHotTrend(item))}
                        >
                          {isCreating
                            ? <Loader2 size={12} className="trp-spin" aria-hidden="true" />
                            : <PenLine size={12} aria-hidden="true" />}
                          {isCreating ? "抓原文中…" : "带素材建稿"}
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          ) : (
            /* ── 视图 B：基于真实新闻线索的关键词选题 ── */
            <div className="trp-pitches-stage">
              {scanNotice && <div className="trp-notice-bar">{scanNotice}</div>}

              {scanning || loadingHot ? (
                <div className="trp-loading-box">
                  <Loader2 size={18} className="trp-spin" aria-hidden="true" />
                  <span>正在搜索关注词、逐篇读原文，再从正文里提炼选题，大约需要 30–60 秒…</span>
                </div>
              ) : visiblePitches.length === 0 ? (
                <div className="trp-empty-stage">
                  <p>
                    {sources.length > 0
                      ? `会搜索「${sources.slice(0, 4).map(s => s.name).join("、")}」的相关报道，逐篇读原文后整理成选题。`
                      : "先在上方添加 2–3 个关注词，再开始抓取。"}
                  </p>
                  <Button variant="brand" type="button" onClick={() => void handleScanPitches()}>
                    <Sparkles size={14} aria-hidden="true" />
                    立即联网抓真料
                  </Button>
                </div>
              ) : (
                <>
                  <div className="trp-used-kw-bar">
                    {usedKeywords.length > 0 && <span>检索词：</span>}
                    {usedKeywords.map(kw => (
                      <span key={kw} className="trp-used-kw-chip">{kw}</span>
                    ))}
                    {funnel && (
                      <span className="trp-funnel">
                        共 {funnel.found} 条 · 读到原文 {funnel.read} 篇 · {agentAnalyzed ? `AI 提炼 ${funnel.pitched} 个` : "未经 AI 提炼"}
                      </span>
                    )}
                  </div>
                  <div className="trp-pitch-list">
                    {visiblePitches.map((pitch, index) => {
                      const isExpanded = Boolean(expandedMaterials[pitch.id])
                      const isCreating = creatingId === pitch.id
                      const sourceHref = safeExternalUrl(pitch.sourceUrl)
                      const publishedDay = pitch.publishedAt && !Number.isNaN(Date.parse(pitch.publishedAt))
                        ? new Date(pitch.publishedAt).toLocaleDateString("zh-CN")
                        : ""
                      const isPitch = Boolean(pitch.agentAnalyzed)

                      return (
                        <article key={pitch.id} className="trp-pitch-card">
                          <div className="trp-pitch-top">
                            <div className="trp-pitch-main">
                              <div className="trp-pitch-meta-row">
                                <span className="trp-pitch-index">{String(index + 1).padStart(2, "0")}</span>
                                {isPitch && typeof pitch.fitScore === "number" && (
                                  <span className={`trp-fit-badge is-fit-${pitch.fitScore}`} title="和你账号的契合度">
                                    {pitch.fitScore >= 4 ? "值得做" : pitch.fitScore === 3 ? "可以做" : "不太对口"} · {pitch.fitScore}/5
                                  </span>
                                )}
                                {isPitch
                                  ? <span className="trp-angle-badge">{pitch.angle}</span>
                                  : <span className="trp-origin-tag">{pitch.bodyRead === false ? "搜索摘要 · 未提炼" : "原文报道 · 未提炼"}</span>}
                                <span className="trp-source-caption">
                                  {pitch.sourceName}{publishedDay ? ` · ${publishedDay}` : " · 原文未标日期"}
                                </span>
                              </div>
                              <h4 className="trp-pitch-title">{pitch.title}</h4>

                              {isPitch ? (
                                <dl className="trp-pitch-facts">
                                  {pitch.event && (
                                    <div className="trp-pitch-fact-row">
                                      <dt>发生了什么</dt>
                                      <dd>{pitch.event}</dd>
                                    </div>
                                  )}
                                  {pitch.fitReason && (
                                    <div className="trp-pitch-fact-row">
                                      <dt>适合你吗</dt>
                                      <dd>{pitch.fitReason}</dd>
                                    </div>
                                  )}
                                  {pitch.readerQuestion && (
                                    <div className="trp-pitch-fact-row">
                                      <dt>文章回答</dt>
                                      <dd>{pitch.readerQuestion}</dd>
                                    </div>
                                  )}
                                  {pitch.keyFacts && pitch.keyFacts.length > 0 && (
                                    <div className="trp-pitch-fact-row">
                                      <dt>原文事实</dt>
                                      <dd>
                                        <ul>
                                          {pitch.keyFacts.map(fact => <li key={fact}>{fact}</li>)}
                                        </ul>
                                      </dd>
                                    </div>
                                  )}
                                </dl>
                              ) : (
                                <p className="trp-pitch-diff">{pitch.event || pitch.differentiation}</p>
                              )}

                              {sourceHref && (
                                <a
                                  href={sourceHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="trp-real-source-link"
                                >
                                  原文：{pitch.sourceTitle}
                                  <ExternalLink size={11} aria-hidden="true" />
                                </a>
                              )}
                            </div>

                            <Button
                              variant="brand"
                              type="button"
                              className="trp-create-btn"
                              disabled={Boolean(creatingId)}
                              onClick={() => void handleCreate(pitch.id, pitch)}
                            >
                              {isCreating
                                ? <Loader2 size={13} className="trp-spin" aria-hidden="true" />
                                : <PenLine size={13} aria-hidden="true" />}
                              {isCreating ? "建稿中…" : "带原文建稿"}
                            </Button>
                          </div>

                          <div className="trp-pitch-foot">
                            <Button
                              variant="plain"
                              type="button"
                              className="trp-materials-toggle"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedMaterials(prev => ({ ...prev, [pitch.id]: !prev[pitch.id] }))}
                            >
                              <FileText size={12} aria-hidden="true" />
                              <span>{isExpanded ? "收起原文素材" : "查看原文素材"}</span>
                              {isExpanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                            </Button>
                          </div>

                          {isExpanded && (
                            <pre className="trp-materials-pre">{pitch.rawMaterials}</pre>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
