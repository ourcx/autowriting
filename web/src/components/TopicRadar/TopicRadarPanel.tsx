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
  const [showAddForm, setShowAddForm] = useState(false)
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
      setShowAddForm(false)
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

  return (
    <section className="trp-root" aria-label="选题雷达">
      {/* ── 2-Column Balanced Workspace ── */}
      <div className="trp-layout">
        {/* Left Column: 监控源 */}
        <aside className="trp-panel trp-sources-panel" aria-label="监控源">
          <div className="trp-panel-head">
            <div className="trp-panel-title-wrap">
              <h3 className="trp-panel-title">监控源</h3>
              <span className="trp-count-pill">
                {sources.length}/{MAX_RADAR_SOURCES}
              </span>
            </div>
            <div className="trp-panel-head-actions">
              <Button
                variant="secondary"
                className="trp-toggle-add-btn"
                onClick={() => setShowAddForm(v => !v)}
                disabled={sources.length >= MAX_RADAR_SOURCES && !showAddForm}
              >
                <Plus size={13} aria-hidden="true" />
                {showAddForm ? "收起" : "添加"}
              </Button>
              <Button
                variant="ghost"
                className="trp-refresh-btn"
                onClick={() => void loadInitialData()}
                disabled={loadingInitial || scanning}
                aria-label="刷新监控源与选题"
                title="刷新"
              >
                <RefreshCw size={13} className={loadingInitial ? "trp-spin" : ""} aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Collapsible Add-Source Form */}
          {showAddForm && (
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
                  RSS 订阅
                </Button>
                <Button
                  variant="plain"
                  role="radio"
                  aria-checked={sourceKind === "benchmark"}
                  className={`trp-kind-option ${sourceKind === "benchmark" ? "is-active" : ""}`}
                  onClick={() => setSourceKind("benchmark")}
                >
                  <Compass size={13} aria-hidden="true" />
                  对标方向
                </Button>
              </div>

              <div className="trp-field">
                <label className="trp-field-label" htmlFor={`${formIdPrefix}-name`}>
                  <span>{sourceKind === "rss" ? "订阅源名称" : "对标 / 主题名称"}</span>
                </label>
                <Input
                  id={`${formIdPrefix}-name`}
                  className="trp-input"
                  value={sourceName}
                  onChange={event => setSourceName(event.target.value)}
                  maxLength={80}
                  placeholder={sourceKind === "rss" ? "如：少数派、阮一峰" : "如：AI 产品一线观察"}
                  disabled={addingSource}
                />
              </div>

              <div className="trp-field">
                <label className="trp-field-label" htmlFor={`${formIdPrefix}-url`}>
                  <span>{sourceKind === "rss" ? "RSS 地址" : "主页链接（选填）"}</span>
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
                  placeholder={sourceKind === "rss" ? "https://sspai.com/feed" : "https://..."}
                  disabled={addingSource}
                />
              </div>

              <div className="trp-field">
                <label className="trp-field-label" htmlFor={`${formIdPrefix}-keywords`}>
                  <span>关键词（选填）</span>
                </label>
                <Input
                  id={`${formIdPrefix}-keywords`}
                  className="trp-input"
                  value={sourceKeywords}
                  onChange={event => setSourceKeywords(event.target.value)}
                  maxLength={160}
                  placeholder="逗号分隔"
                  disabled={addingSource}
                />
              </div>

              <Button
                type="submit"
                variant="brand"
                className="trp-add-submit"
                disabled={addingSource || sources.length >= MAX_RADAR_SOURCES}
              >
                {addingSource ? (
                  <>
                    <Loader2 size={14} className="trp-spin" aria-hidden="true" />
                    添加中…
                  </>
                ) : (
                  "保存监控源"
                )}
              </Button>
            </form>
          )}

          {/* Active Sources List */}
          <div className="trp-active-block">
            {loadingInitial ? (
              <div className="trp-source-skeletons" aria-hidden="true">
                <div className="trp-skeleton-line" />
                <div className="trp-skeleton-line" />
              </div>
            ) : sources.length === 0 ? (
              <div className="trp-sources-empty">
                <p>暂无监控源，点下方推荐源快速加入或点右上「添加」。</p>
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
                          title="移除"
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

          {/* Recommended Presets */}
          {presets.length > 0 && (
            <div className="trp-presets-block">
              <div className="trp-section-caption">
                <span>推荐源</span>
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
                    </Button>
                  )
                })}
              </div>
            </div>
          )}
        </aside>

        {/* Right Column: 今日选题 */}
        <section className="trp-panel trp-pitches-panel" aria-label="今日选题">
          <div className="trp-pitches-panel-head">
            <div className="trp-panel-title-wrap">
              <h3 className="trp-panel-title">今日选题</h3>
              {formattedScanTime && (
                <span className="trp-meta-chip">
                  <Clock size={12} aria-hidden="true" />
                  {formattedScanTime}
                  {fetchedCount > 0 ? ` · 抓取 ${fetchedCount} 条` : ""}
                </span>
              )}
            </div>
            <Button
              variant="brand"
              className="trp-scan-btn"
              onClick={() => void handleScan()}
              disabled={scanning || loadingInitial}
            >
              {scanning ? (
                <>
                  <RefreshCw size={14} className="trp-spin" aria-hidden="true" />
                  巡航中…
                </>
              ) : (
                <>
                  <Sparkles size={14} aria-hidden="true" />
                  立即巡航选题
                </>
              )}
            </Button>
          </div>

          {loadingInitial ? (
            <div className="trp-pitch-list" aria-hidden="true">
              {[0, 1, 2].map(item => (
                <div key={item} className="trp-pitch-skeleton">
                  <div className="trp-skeleton-bar trp-skeleton-bar--sm" />
                  <div className="trp-skeleton-bar trp-skeleton-bar--lg" />
                </div>
              ))}
            </div>
          ) : pitches.length === 0 ? (
            <div className="trp-empty-guide">
              <div className="trp-empty-icon" aria-hidden="true">
                {scanning ? <Loader2 size={22} className="trp-spin" /> : <Radar size={22} />}
              </div>
              <h4 className="trp-empty-title">
                {scanning ? "正在巡航并提炼今日选题…" : "尚未生成今日选题"}
              </h4>
              <p className="trp-empty-desc">
                基于左侧监控源与账号定位，一键生成 3 个带切入角度和素材摘录的候选选题。
              </p>
              <Button
                variant="brand"
                onClick={() => void handleScan()}
                disabled={scanning}
              >
                <Sparkles size={14} aria-hidden="true" />
                立即巡航选题
              </Button>
            </div>
          ) : (
            <div className={`trp-pitch-list ${scanning ? "is-refreshing" : ""}`}>
              {pitches.map((pitch, index) => {
                const cardNo = String(index + 1).padStart(2, "0")
                const safeSourceUrl = safeExternalUrl(pitch.sourceUrl)
                const isExpanded = Boolean(expandedMaterials[pitch.id])
                const isCreating = creatingPitchId === pitch.id
                const rawMaterials = pitch.rawMaterials || ""

                return (
                  <article key={pitch.id} className="trp-pitch-item">
                    <div className="trp-pitch-top">
                      <div className="trp-pitch-badges">
                        <span className="trp-pitch-index">{cardNo}</span>
                        <span className="trp-angle-badge">{pitch.angle}</span>
                        {pitch.sourceName && (
                          <span className="trp-pitch-source">
                            {pitch.sourceName}
                            {safeSourceUrl && (
                              <a
                                href={safeSourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="trp-source-ref-link"
                                aria-label="打开原文链接"
                              >
                                <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            )}
                          </span>
                        )}
                      </div>

                      <Button
                        variant="brand"
                        className="trp-create-btn"
                        disabled={creatingPitchId !== null}
                        onClick={() => void handleCreateArticle(pitch)}
                      >
                        {isCreating ? (
                          <>
                            <Loader2 size={13} className="trp-spin" aria-hidden="true" />
                            建稿中…
                          </>
                        ) : (
                          <>
                            <PenLine size={13} aria-hidden="true" />
                            一键建稿
                          </>
                        )}
                      </Button>
                    </div>

                    <h4 className="trp-pitch-title">{pitch.title}</h4>
                    <p className="trp-pitch-diff">{pitch.differentiation}</p>

                    {rawMaterials && (
                      <div className="trp-materials-inline">
                        <Button
                          variant="plain"
                          className="trp-materials-disclosure"
                          aria-expanded={isExpanded}
                          onClick={() => handleToggleMaterials(pitch.id)}
                        >
                          <FileText size={12} aria-hidden="true" />
                          <span>{isExpanded ? "收起原始素材" : `查看原始素材（${rawMaterials.length} 字）`}</span>
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </Button>
                        {isExpanded && (
                          <pre className="trp-materials-full">{rawMaterials}</pre>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </section>
  )
}
