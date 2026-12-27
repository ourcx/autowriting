import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react"
import {
  Check,
  Clock,
  ExternalLink,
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
import RadarLibrary from "./RadarLibrary"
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
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { Collapse, Checkbox, Input, SelectField } from "../FormControls/FormControls"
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
  const [scannedAt, setScannedAt] = useState<string | null>(null)
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [autoConfig, setAutoConfig] = useState<RadarAutoConfig>({
    enabled: false,
    intervalMinutes: 60,
    autoAgentAnalyze: true,
  })
  const [scanning, setScanning] = useState(false)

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
      setScannedAt(res.scannedAt || new Date().toISOString())
      setScanNotice(res.notice || null)
      if (!options.silent) {
        if (nextPitches.length > 0) {
          toast.success(`选题库新增 ${res.added ?? nextPitches.length} 条`)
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
        const [sourcesResult, pitchesResult] = await Promise.allSettled([
          fetchRadarSources(), fetchRadarPitches(),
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
        const nextScannedAt = cleanPitches.length > 0 ? (pitchesRes.scannedAt ?? null) : null
        setScannedAt(nextScannedAt)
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
              setScannedAt(res.scannedAt || new Date().toISOString())
              setScanNotice(res.notice || null)
            }).catch(error => {
              if (active && version === sourceVersion.current) setScanNotice(extractErrorMessage(error, "自动检索失败，请点击寻找新选题重试"))
            }).finally(() => {
              scanInFlight.current = false
              if (active) setScanning(false)
            })
          }
        }

      } catch (error: unknown) {
        if (!active) return
        setScanNotice(extractErrorMessage(error, "加载选题雷达失败"))
        toast.error(extractErrorMessage(error, "加载选题雷达失败"))
      }
    }
    void init()
    void loadHotTrends()
    return () => {
      active = false
    }
  }, [loadHotTrends])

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
    setScannedAt(null)
    setRightView("pitches")
    setScanNotice("关注词已更新，请点击「寻找新选题」获取新的相关选题")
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

  return (
    <section className="trp-root" aria-label="实时热点与选题雷达">
      <div className="trp-layout">
        {/* ── 顶部横向栏：关注词与自动 Agent 抓取配置（单栏流式布局） ── */}
        <Collapse className="trp-config" label={`关注词与订阅 · ${sources.length} · ${autoConfig.enabled ? "已开启定时检索" : "手动检索"}`}>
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
                  定时寻找新选题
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
        </Collapse>

        {/* ── 下方全宽主面板：实时热榜 / 联网实搜 / Dashy Agent 选题库 ── */}
        <div className="trp-panel trp-work-panel">
          <div className="trp-work-head">
            <div className="trp-view-switch" role="tablist" aria-label="热点视图切换">
              <Button
                variant="plain"
                type="button"
                role="tab"
                aria-selected={rightView === "pitches"}
                className={`trp-view-tab ${rightView === "pitches" ? "is-active" : ""}`}
                onClick={() => setRightView("pitches")}
              >
                <Sparkles size={14} aria-hidden="true" />
                选题库
              </Button>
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
                    </span>
                  )}
                  <Button
                    variant="brand"
                    type="button"
                    className="trp-head-btn"
                    disabled={scanning}
                    onClick={() => void handleScanPitches()}
                  >
                    {scanning
                      ? <Loader2 size={13} className="trp-spin" aria-hidden="true" />
                      : <Sparkles size={13} aria-hidden="true" />}
                    {scanning ? "寻找中…" : "寻找新选题"}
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
            <RadarLibrary revision={JSON.stringify([scannedAt, sources])} notice={scanNotice}
              scanning={scanning} creatingId={creatingId} onCreate={handleCreate} />
          )}
        </div>
      </div>
    </section>
  )
}
