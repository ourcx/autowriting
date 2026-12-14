import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  PenLine,
  Plus,
  Radar,
  RefreshCw,
  Rss,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react"
import type { RadarPitchCard, RadarSource } from "../../../shared/growthEngine"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import {
  addRadarSource,
  deleteRadarSource,
  extractErrorMessage,
  fetchRadarPitches,
  fetchRadarSources,
  scanRadarTopics,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { Input } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import "./TopicRadarPanel.css"

export interface TopicRadarPanelProps {
  onCreateArticleFromPitch: (pitch: RadarPitchCard) => Promise<void> | void
}

type RadarPreset = Omit<RadarSource, "id" | "addedAt" | "enabled">

const MAX_RADAR_SOURCES = 20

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

function formatSourceHost(raw: string): string {
  try {
    const parsed = new URL(raw)
    const path = parsed.pathname === "/" ? "" : parsed.pathname
    return `${parsed.host}${path}`
  } catch {
    return raw
  }
}

function formatScanTime(iso: string | null): string {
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

function summarizeRawMaterials(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map(line => line.replace(/^#{1,6}\s*/, "").replace(/^[-*]\s*/, "").trim())
    .filter(Boolean)
  return lines.join(" · ")
}

function presetKey(preset: RadarPreset): string {
  return `${preset.kind}:${normalizeUrl(preset.url) || preset.name.trim().toLowerCase()}`
}

function isPresetAlreadyAdded(preset: RadarPreset, sources: RadarSource[]): boolean {
  const targetUrl = normalizeUrl(preset.url)
  const targetName = preset.name.trim().toLowerCase()
  return sources.some(src => {
    if (targetUrl && src.url && normalizeUrl(src.url) === targetUrl) return true
    return src.kind === preset.kind && src.name.trim().toLowerCase() === targetName
  })
}

export default function TopicRadarPanel({ onCreateArticleFromPitch }: TopicRadarPanelProps) {
  const formIdPrefix = useId()
  const [sources, setSources] = useState<RadarSource[]>([])
  const [presets, setPresets] = useState<RadarPreset[]>([])
  const [pitches, setPitches] = useState<RadarPitchCard[]>([])
  const [scannedAt, setScannedAt] = useState<string | null>(null)
  const [fetchedCount, setFetchedCount] = useState(0)

  const [loadingInitial, setLoadingInitial] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [addingSource, setAddingSource] = useState(false)
  const [addingPresetId, setAddingPresetId] = useState<string | null>(null)
  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null)
  const [creatingPitchId, setCreatingPitchId] = useState<string | null>(null)
  const [expandedMaterials, setExpandedMaterials] = useState<Record<string, boolean>>({})

  const [sourceKind, setSourceKind] = useState<"rss" | "benchmark">("rss")
  const [sourceName, setSourceName] = useState("")
  const [sourceUrl, setSourceUrl] = useState("")
  const [sourceKeywords, setSourceKeywords] = useState("")

  const loadInitialData = useCallback(async () => {
    setLoadingInitial(true)
    try {
      const [sourcesRes, pitchesRes] = await Promise.all([
        fetchRadarSources(),
        fetchRadarPitches(),
      ])
      setSources(Array.isArray(sourcesRes.sources) ? sourcesRes.sources : [])
      setPresets(Array.isArray(sourcesRes.presets) ? sourcesRes.presets : [])
      setPitches(Array.isArray(pitchesRes.pitches) ? pitchesRes.pitches : [])
      setScannedAt(pitchesRes.scannedAt ?? null)
      setFetchedCount(typeof pitchesRes.fetchedCount === "number" ? pitchesRes.fetchedCount : 0)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "加载选题雷达数据失败"))
    } finally {
      setLoadingInitial(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    const run = async () => {
      try {
        const [sourcesRes, pitchesRes] = await Promise.all([
          fetchRadarSources(),
          fetchRadarPitches(),
        ])
        if (!active) return
        setSources(Array.isArray(sourcesRes.sources) ? sourcesRes.sources : [])
        setPresets(Array.isArray(sourcesRes.presets) ? sourcesRes.presets : [])
        setPitches(Array.isArray(pitchesRes.pitches) ? pitchesRes.pitches : [])
        setScannedAt(pitchesRes.scannedAt ?? null)
        setFetchedCount(typeof pitchesRes.fetchedCount === "number" ? pitchesRes.fetchedCount : 0)
      } catch (error: unknown) {
        if (!active) return
        toast.error(extractErrorMessage(error, "加载选题雷达数据失败"))
      } finally {
        if (active) setLoadingInitial(false)
      }
    }
    void run()
    return () => {
      active = false
    }
  }, [])

  const handleScan = async () => {
    if (scanning) return
    setScanning(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const result = await scanRadarTopics(aiPayload)
      setPitches(Array.isArray(result.pitches) ? result.pitches : [])
      setScannedAt(result.scannedAt || new Date().toISOString())
      setFetchedCount(typeof result.fetchedCount === "number" ? result.fetchedCount : 0)
      setExpandedMaterials({})
      if (result.fetchedCount > 0) {
        toast.success(`巡航完成：抓取 ${result.fetchedCount} 条外部动态，产出 ${result.pitches.length} 张选题卡`)
      } else {
        toast.success(`巡航完成：已结合账号定位与监控方向产出 ${result.pitches.length} 张选题卡`)
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "选题巡航失败，请稍后重试"))
    } finally {
      setScanning(false)
    }
  }

  const handleAddSource = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (addingSource) return

    const name = sourceName.trim()
    const url = sourceUrl.trim()
    const keywords = sourceKeywords.trim()

    if (!name) {
      toast.warn("请先填写来源名称")
      return
    }
    if (sourceKind === "rss" && !url) {
      toast.warn("RSS 订阅源需要填写有效的 http/https 地址")
      return
    }
    if (url && !/^https?:\/\//i.test(url)) {
      toast.warn("链接地址需以 http:// 或 https:// 开头")
      return
    }
    if (sources.length >= MAX_RADAR_SOURCES) {
      toast.warn(`最多添加 ${MAX_RADAR_SOURCES} 个监控来源`)
      return
    }

    setAddingSource(true)
    try {
      const created = await addRadarSource({
        kind: sourceKind,
        name,
        ...(url ? { url } : {}),
        ...(keywords ? { keywords } : {}),
      })
      setSources(prev => [created, ...prev])
      setSourceName("")
      setSourceUrl("")
      setSourceKeywords("")
      toast.success(`已添加监控源「${created.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "添加监控源失败"))
    } finally {
      setAddingSource(false)
    }
  }

  const handleAddPreset = async (preset: RadarPreset) => {
    const key = presetKey(preset)
    if (addingPresetId || isPresetAlreadyAdded(preset, sources)) return
    if (sources.length >= MAX_RADAR_SOURCES) {
      toast.warn(`最多添加 ${MAX_RADAR_SOURCES} 个监控来源`)
      return
    }
    setAddingPresetId(key)
    try {
      const created = await addRadarSource({
        kind: preset.kind,
        name: preset.name,
        ...(preset.url ? { url: preset.url } : {}),
        ...(preset.keywords ? { keywords: preset.keywords } : {}),
      })
      setSources(prev => [created, ...prev])
      toast.success(`已加入推荐源「${created.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "添加推荐源失败"))
    } finally {
      setAddingPresetId(null)
    }
  }

  const handleDeleteSource = async (source: RadarSource) => {
    if (deletingSourceId) return
    setDeletingSourceId(source.id)
    try {
      await deleteRadarSource(source.id)
      setSources(prev => prev.filter(item => item.id !== source.id))
      toast.info(`已移除「${source.name}」`)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "移除监控源失败"))
    } finally {
      setDeletingSourceId(null)
    }
  }

  const handleToggleMaterials = (pitchId: string) => {
    setExpandedMaterials(prev => ({
      ...prev,
      [pitchId]: !prev[pitchId],
    }))
  }

  const handleCreateArticle = async (pitch: RadarPitchCard) => {
    if (creatingPitchId) return
    setCreatingPitchId(pitch.id)
    try {
      await onCreateArticleFromPitch(pitch)
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, "一键建稿失败，请稍后重试"))
    } finally {
      setCreatingPitchId(null)
    }
  }

  const formattedScanTime = formatScanTime(scannedAt)
  const rssCount = sources.filter(item => item.kind === "rss").length
  const benchmarkCount = sources.length - rssCount

  return (
    <section className="trp-root" aria-label="每日选题雷达">
      {/* ── Top Action Header ── */}
      <header className="trp-header-card">
        <div className="trp-header-copy">
          <div className="trp-header-badge" aria-hidden="true">
            <Radar size={20} />
          </div>
          <div className="trp-header-text">
            <h2 className="trp-title">对标号与行业 RSS 每日选题雷达</h2>
            <p className="trp-subtitle">
              巡航你关注的行业订阅源与对标方向，结合历史成稿与账号定位，自动产出 3 张「差异化切入点 + 已抓原始素材」选题卡
            </p>
          </div>
        </div>

        <div className="trp-header-actions">
          <Button
            variant="brand"
            className="trp-scan-btn"
            onClick={() => void handleScan()}
            disabled={scanning || loadingInitial}
          >
            {scanning ? (
              <>
                <RefreshCw size={15} className="trp-spin" aria-hidden="true" />
                正在巡航生成中...
              </>
            ) : (
              <>
                <Sparkles size={15} aria-hidden="true" />
                立即巡航生成 3 张选题卡
              </>
            )}
          </Button>

          <div className="trp-scan-meta">
            {formattedScanTime ? (
              <>
                <span className="trp-meta-chip">
                  <Clock size={12} aria-hidden="true" />
                  上次巡航：{formattedScanTime}
                </span>
                <span className="trp-meta-sep" aria-hidden="true">·</span>
                <span className="trp-meta-chip trp-meta-chip--accent">
                  {fetchedCount > 0 ? `已抓 ${fetchedCount} 条动态` : "已按对标方向提炼"}
                </span>
              </>
            ) : (
              <span className="trp-meta-chip">
                已配置 {sources.length} 个监控源（{rssCount} RSS / {benchmarkCount} 对标）
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ── 2-Column Main Layout ── */}
      <div className="trp-layout">
        {/* Left Column: 监控源清单 */}
        <aside className="trp-panel trp-sources-panel" aria-label="监控源清单">
          <div className="trp-panel-head">
            <div className="trp-panel-title-wrap">
              <h3 className="trp-panel-title">监控源清单</h3>
              <span className="trp-count-pill">
                {sources.length}/{MAX_RADAR_SOURCES}
              </span>
            </div>
            <Button
              variant="ghost"
              className="trp-refresh-btn"
              onClick={() => void loadInitialData()}
              disabled={loadingInitial || scanning}
              aria-label="刷新监控源与选题卡"
              title="刷新列表"
            >
              <RefreshCw size={13} className={loadingInitial ? "trp-spin" : ""} aria-hidden="true" />
            </Button>
          </div>

          {/* Compact Add-Source Form */}
          <form className="trp-add-form" onSubmit={event => void handleAddSource(event)}>
            <div className="trp-kind-toggle" role="radiogroup" aria-label="来源类型">
              <Button
                variant="plain"
                role="radio"
                aria-checked={sourceKind === "rss"}
                className={`trp-kind-option ${sourceKind === "rss" ? "is-active" : ""}`}
                onClick={() => setSourceKind("rss")}
              >
                <Rss size={13} aria-hidden="true" />
                RSS 订阅源
              </Button>
              <Button
                variant="plain"
                role="radio"
                aria-checked={sourceKind === "benchmark"}
                className={`trp-kind-option ${sourceKind === "benchmark" ? "is-active" : ""}`}
                onClick={() => setSourceKind("benchmark")}
              >
                <Compass size={13} aria-hidden="true" />
                对标号 / 主题方向
              </Button>
            </div>

            <div className="trp-field">
              <label className="trp-field-label" htmlFor={`${formIdPrefix}-name`}>
                <span>{sourceKind === "rss" ? "订阅源名称" : "对标号 / 主题名称"}</span>
                <span className="trp-field-tag">必填</span>
              </label>
              <Input
                id={`${formIdPrefix}-name`}
                className="trp-input"
                value={sourceName}
                onChange={event => setSourceName(event.target.value)}
                maxLength={80}
                placeholder={
                  sourceKind === "rss"
                    ? "例如：少数派、阮一峰日志、36氪"
                    : "例如：晚点深度复盘、AI 产品一线观察"
                }
                disabled={addingSource}
              />
            </div>

            <div className="trp-field">
              <label className="trp-field-label" htmlFor={`${formIdPrefix}-url`}>
                <span>{sourceKind === "rss" ? "RSS / Atom 地址" : "对标主页链接"}</span>
                <span className="trp-field-tag">
                  {sourceKind === "rss" ? "必填" : "选填"}
                </span>
              </label>
              <Input
                id={`${formIdPrefix}-url`}
                className="trp-input"
                type="text"
                inputMode="url"
                autoComplete="off"
                value={sourceUrl}
                onChange={event => setSourceUrl(event.target.value)}
                maxLength={400}
                placeholder={
                  sourceKind === "rss"
                    ? "https://sspai.com/feed"
                    : "选填，如专栏或博客主页地址"
                }
                disabled={addingSource}
              />
            </div>

            <div className="trp-field">
              <label className="trp-field-label" htmlFor={`${formIdPrefix}-keywords`}>
                <span>关注关键词</span>
                <span className="trp-field-tag">
                  {sourceKind === "rss" ? "选填 · 逗号分隔" : "建议填写"}
                </span>
              </label>
              <Input
                id={`${formIdPrefix}-keywords`}
                className="trp-input"
                value={sourceKeywords}
                onChange={event => setSourceKeywords(event.target.value)}
                maxLength={160}
                placeholder="例如：效率工作流, 反常识数据, 产品增长"
                disabled={addingSource}
              />
            </div>

            <Button
              type="submit"
              variant="secondary"
              className="trp-add-submit"
              disabled={addingSource || sources.length >= MAX_RADAR_SOURCES}
            >
              {addingSource ? (
                <>
                  <Loader2 size={14} className="trp-spin" aria-hidden="true" />
                  添加中...
                </>
              ) : (
                "+ 添加来源"
              )}
            </Button>
          </form>

          {/* Recommended Presets Chips */}
          {presets.length > 0 && (
            <div className="trp-presets-block">
              <div className="trp-section-caption">
                <span>推荐精选源</span>
                <span className="trp-section-hint">点击一键加入</span>
              </div>
              <div className="trp-preset-chips">
                {presets.map(preset => {
                  const key = presetKey(preset)
                  const added = isPresetAlreadyAdded(preset, sources)
                  const isAdding = addingPresetId === key
                  return (
                    <Button
                      key={key}
                      variant="plain"
                      className={`trp-preset-chip ${added ? "is-added" : ""}`}
                      disabled={added || isAdding || addingPresetId !== null || sources.length >= MAX_RADAR_SOURCES}
                      onClick={() => void handleAddPreset(preset)}
                      title={preset.url || preset.keywords || preset.name}
                    >
                      {isAdding ? (
                        <Loader2 size={12} className="trp-spin" aria-hidden="true" />
                      ) : added ? (
                        <Check size={12} aria-hidden="true" />
                      ) : (
                        <Plus size={12} aria-hidden="true" />
                      )}
                      <span className="trp-preset-name">{preset.name}</span>
                      <span className="trp-preset-kind">
                        {preset.kind === "rss" ? "RSS" : "对标"}
                      </span>
                    </Button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Active Sources List */}
          <div className="trp-active-block">
            <div className="trp-section-caption">
              <span>已启用来源</span>
              <span className="trp-section-hint">
                {sources.length > 0 ? `共 ${sources.length} 个` : "待配置"}
              </span>
            </div>

            {loadingInitial ? (
              <div className="trp-source-skeletons" aria-hidden="true">
                <div className="trp-skeleton-line" />
                <div className="trp-skeleton-line" />
              </div>
            ) : sources.length === 0 ? (
              <div className="trp-sources-empty">
                <p>还没有监控源，点上方推荐精选源一键加入，或手动填写 RSS / 对标方向。</p>
              </div>
            ) : (
              <ul className="trp-source-list">
                {sources.map(source => {
                  const safeUrl = safeExternalUrl(source.url)
                  const isDeleting = deletingSourceId === source.id
                  return (
                    <li key={source.id} className="trp-source-item">
                      <div className="trp-source-top">
                        <span
                          className={`trp-source-badge ${
                            source.kind === "rss"
                              ? "trp-source-badge--rss"
                              : "trp-source-badge--benchmark"
                          }`}
                        >
                          {source.kind === "rss" ? "RSS" : "对标"}
                        </span>
                        <span className="trp-source-name" title={source.name}>
                          {source.name}
                        </span>
                        <Button
                          variant="plain"
                          className="trp-source-delete"
                          onClick={() => void handleDeleteSource(source)}
                          disabled={deletingSourceId !== null}
                          aria-label={`移除监控源 ${source.name}`}
                          title="移除来源"
                        >
                          {isDeleting ? (
                            <Loader2 size={13} className="trp-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 size={13} aria-hidden="true" />
                          )}
                        </Button>
                      </div>

                      {(source.url || source.keywords) && (
                        <div className="trp-source-meta">
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="trp-source-url"
                              title={safeUrl}
                            >
                              <Globe size={11} aria-hidden="true" />
                              <span>{formatSourceHost(safeUrl)}</span>
                            </a>
                          ) : source.url ? (
                            <span className="trp-source-url-text" title={source.url}>
                              <Globe size={11} aria-hidden="true" />
                              <span>{source.url}</span>
                            </span>
                          ) : null}

                          {source.keywords && (
                            <span className="trp-source-keywords" title={source.keywords}>
                              <Tag size={11} aria-hidden="true" />
                              <span>{source.keywords}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Right Column: 今日 3 张差异化选题卡 */}
        <div className="trp-pitches-col" aria-label="今日 3 张差异化选题卡">
          <div className="trp-pitches-head">
            <div className="trp-panel-title-wrap">
              <h3 className="trp-panel-title">今日 3 张差异化选题卡</h3>
              {pitches.length > 0 && (
                <span className="trp-count-pill trp-count-pill--emerald">
                  {pitches.length} 张可开写
                </span>
              )}
            </div>
            <span className="trp-pitches-note">
              结合账号定位与近期已写文章自动避重
            </span>
          </div>

          {scanning && pitches.length > 0 && (
            <div className="trp-scanning-banner" role="status" aria-live="polite">
              <Loader2 size={14} className="trp-spin" aria-hidden="true" />
              <span>正在重新巡航订阅源与对标方向，提炼新一轮差异化切入点...</span>
            </div>
          )}

          {loadingInitial ? (
            <div className="trp-pitch-list" aria-hidden="true">
              {[0, 1, 2].map(item => (
                <div key={item} className="trp-pitch-skeleton">
                  <div className="trp-skeleton-bar trp-skeleton-bar--sm" />
                  <div className="trp-skeleton-bar trp-skeleton-bar--lg" />
                  <div className="trp-skeleton-bar trp-skeleton-bar--md" />
                </div>
              ))}
            </div>
          ) : pitches.length === 0 ? (
            <div className="trp-empty-guide">
              <div className="trp-empty-icon" aria-hidden="true">
                {scanning ? <Loader2 size={24} className="trp-spin" /> : <Radar size={24} />}
              </div>
              <h4 className="trp-empty-title">
                {scanning
                  ? "正在巡航行业动态并生成今日 3 张选题卡..."
                  : "点击「立即巡航生成 3 张选题卡」，发现今日差异化选题"}
              </h4>
              <p className="trp-empty-desc">
                无论你配置了行业 RSS 订阅源，还是只填写了对标号与主题关键词，雷达都会结合你的账号读者画像与历史已写标题，输出 3 张带「差异化切入判断 + 原始素材」的选题卡。
              </p>

              <div className="trp-empty-steps">
                <div className="trp-empty-step">
                  <span className="trp-empty-step-num">01</span>
                  <span>左侧添加 RSS 或对标关键词</span>
                </div>
                <div className="trp-empty-step">
                  <span className="trp-empty-step-num">02</span>
                  <span>一键巡航抓取并生成切入角度</span>
                </div>
                <div className="trp-empty-step">
                  <span className="trp-empty-step-num">03</span>
                  <span>挑中选题卡直接带素材建稿开写</span>
                </div>
              </div>

              <Button
                variant="brand"
                className="trp-empty-cta"
                onClick={() => void handleScan()}
                disabled={scanning}
              >
                {scanning ? (
                  <>
                    <RefreshCw size={15} className="trp-spin" aria-hidden="true" />
                    巡航生成中...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} aria-hidden="true" />
                    立即巡航生成 3 张选题卡
                  </>
                )}
              </Button>
            </div>
          ) : (
            <div className={`trp-pitch-list ${scanning ? "is-refreshing" : ""}`}>
              {pitches.map((pitch, index) => {
                const cardNo = String(index + 1).padStart(2, "0")
                const safeSourceUrl = safeExternalUrl(pitch.sourceUrl)
                const isExpanded = Boolean(expandedMaterials[pitch.id])
                const isCreating = creatingPitchId === pitch.id
                const uniqueTags = (Array.isArray(pitch.tags) ? pitch.tags : [])
                  .map(t => t.trim())
                  .filter(t => t.length > 0 && t !== (pitch.angle || "").trim())
                const rawMaterials = pitch.rawMaterials || ""
                const materialSnippet = summarizeRawMaterials(rawMaterials) || "（暂无已抓摘录，建稿后可继续补充素材）"

                return (
                  <article key={pitch.id} className="trp-pitch-card">
                    {/* Card Top Row: Index + Angle + Tags */}
                    <div className="trp-pitch-top">
                      <div className="trp-pitch-badges">
                        <span className="trp-pitch-index">{cardNo}</span>
                        <span className="trp-angle-badge">{pitch.angle}</span>
                        {uniqueTags.map(tag => (
                          <span key={tag} className="trp-tag-pill">
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Headline */}
                    <h4 className="trp-pitch-title">{pitch.title}</h4>

                    {/* 差异化切入 Callout Strip */}
                    <div className="trp-diff-callout">
                      <div className="trp-diff-label">
                        <Sparkles size={12} aria-hidden="true" />
                        <span>差异化切入</span>
                      </div>
                      <p className="trp-diff-text">{pitch.differentiation}</p>
                    </div>

                    {/* Original Source Link / Reference */}
                    {(pitch.sourceName || pitch.sourceTitle) && (
                      <div className="trp-source-ref">
                        <span className="trp-source-ref-origin">{pitch.sourceName}</span>
                        {pitch.sourceTitle && (
                          <span className="trp-source-ref-title" title={pitch.sourceTitle}>
                            {pitch.sourceTitle}
                          </span>
                        )}
                        {safeSourceUrl && (
                          <a
                            href={safeSourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="trp-source-ref-link"
                          >
                            <span>原文链接</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    )}

                    {/* Expandable / Compact 已抓原始素材 Preview */}
                    <div className="trp-materials-box">
                      <Button
                        variant="plain"
                        className="trp-materials-toggle"
                        aria-expanded={isExpanded}
                        onClick={() => handleToggleMaterials(pitch.id)}
                      >
                        <span className="trp-materials-toggle-left">
                          <FileText size={13} aria-hidden="true" />
                          <span className="trp-materials-label">已抓原始素材</span>
                          <span className="trp-materials-chars">
                            {rawMaterials.length} 字
                          </span>
                        </span>
                        <span className="trp-materials-toggle-right">
                          <span>{isExpanded ? "收起" : "展开完整素材"}</span>
                          {isExpanded ? (
                            <ChevronUp size={14} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={14} aria-hidden="true" />
                          )}
                        </span>
                      </Button>

                      {isExpanded ? (
                        <pre className="trp-materials-full">
                          {rawMaterials || "（暂无已抓摘录，建稿后可继续补充素材）"}
                        </pre>
                      ) : (
                        <p className="trp-materials-snippet">{materialSnippet}</p>
                      )}
                    </div>

                    {/* Footer CTA */}
                    <div className="trp-pitch-footer">
                      <span className="trp-pitch-footer-hint">
                        建稿自动带入拟定标题、写作任务与已抓素材
                      </span>
                      <Button
                        variant="brand"
                        className="trp-create-btn"
                        disabled={creatingPitchId !== null}
                        onClick={() => void handleCreateArticle(pitch)}
                      >
                        {isCreating ? (
                          <>
                            <Loader2 size={14} className="trp-spin" aria-hidden="true" />
                            正在建稿...
                          </>
                        ) : (
                          <>
                            <PenLine size={14} aria-hidden="true" />
                            一键建稿开写
                          </>
                        )}
                      </Button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
