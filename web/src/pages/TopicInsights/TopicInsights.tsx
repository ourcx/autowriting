import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  BarChart3,
  ChevronRight,
  Clock3,
  Compass,
  ExternalLink,
  Layers,
  Link2,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import Button from "../../components/Button/Button"
import { Checkbox, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import { useAuth } from "../../store/useAuth"
import {
  hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
  loadWechatAnalyticsRefreshConfig,
  saveWechatAnalyticsRefreshConfig,
  type WechatAnalyticsRefreshConfig,
} from "../../utils/accountBindings"
import {
  collectWechatAnalytics,
  extractErrorMessage,
  fetchArticle,
  fetchArticleList,
  fetchWechatAnalytics,
  fetchWechatSessionStatus,
  generateWechatAgentInsight,
  importWechatAnalytics,
  readRadarSourceUrl,
  saveArticle,
  updateWechatAnalyticsAutoConfig,
  type DashboardAgentInsight,
  type WechatAnalyticsState,
} from "../../utils/apiHelpers"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import TopicRadarPanel from "../../components/TopicRadar/TopicRadarPanel"
import { EvergreenWorkshopPanel, WinningRulesCard } from "../../components/GrowthWorkshop/GrowthWorkshopPanel"
import type { EvergreenCandidate, RadarPitchCard } from "../../../shared/growthEngine"
import { articleEditorUrl } from "../../utils/articleNavigation"
import {
  analyzeTopic,
  topicBrief,
  wechatAnalyticsSchema,
  type WechatAnalyticsSnapshot,
} from "../../../shared/wechatAnalytics"
import "./TopicInsights.css"

const CHART_COLORS = {
  readers: "#065f46",
  sharers: "#a7f3d0",
  sources: "#065f46",
}

const ARTICLE_PAGE_SIZE = 10
const DRAFT_SEARCH_LIMIT = 8

interface DailyChartPoint {
  date: string
  label: string
  readers: number
  sharers: number
  collectors: number
  sourceReaders: number
  publishedArticles: number
}

interface DailyTooltipEntry {
  payload?: DailyChartPoint
}

interface DailyTooltipProps {
  active?: boolean
  payload?: DailyTooltipEntry[]
}

function formatCnDate(isoDate: string): string {
  const parts = isoDate.split("-")
  if (parts.length !== 3) return isoDate
  return `${parseInt(parts[1], 10)} 月 ${parseInt(parts[2], 10)} 日`
}

function formatAxisDate(isoDate: string): string {
  const parts = isoDate.split("-")
  if (parts.length !== 3) return isoDate
  return `${parts[1]}/${parts[2]}`
}

function getWindowDayCount(start: string, end: string): number {
  const startTime = new Date(start).getTime()
  const endTime = new Date(end).getTime()
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) return 7
  return Math.max(1, Math.round((endTime - startTime) / 86400000) + 1)
}

function DailyChartTooltip({ active, payload }: DailyTooltipProps) {
  if (!active || !payload?.length) return null
  const point = payload[0]?.payload
  if (!point) return null
  return (
    <div className="topic-chart-tooltip">
      <div className="topic-tt-date">{point.date}</div>
      <div className="topic-tt-row">
        <span><i className="topic-tt-dot" style={{ background: CHART_COLORS.readers }} />阅读</span>
        <strong>{point.readers.toLocaleString()}</strong>
      </div>
      <div className="topic-tt-row">
        <span><i className="topic-tt-dot" style={{ background: CHART_COLORS.sharers }} />分享</span>
        <strong>{point.sharers.toLocaleString()}</strong>
      </div>
      <div className="topic-tt-row">
        <span>收藏</span>
        <strong>{point.collectors.toLocaleString()}</strong>
      </div>
    </div>
  )
}

export default function TopicInsights() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const userId = user?.id || ""

  const initialTab = searchParams.get("tab")
  const [workspaceTab, setWorkspaceTab] = useState<"analytics" | "radar" | "evergreen">(
    initialTab === "radar" || initialTab === "evergreen" ? initialTab : "analytics",
  )

  const switchWorkspaceTab = (next: "analytics" | "radar" | "evergreen") => {
    setWorkspaceTab(next)
    setSearchParams(next === "analytics" ? {} : { tab: next }, { replace: true })
  }

  const [snapshots, setSnapshots] = useState<WechatAnalyticsSnapshot[]>([])
  const [index, setIndex] = useState(0)
  const [keyword, setKeyword] = useState("")
  const [question, setQuestion] = useState("")
  const [materials, setMaterials] = useState("")
  const [raw, setRaw] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [chartTab, setChartTab] = useState<"daily" | "fans" | "sources">("daily")

  const [drafts, setDrafts] = useState<Array<{ id: string; title: string }>>([])
  const [articlePage, setArticlePage] = useState(1)
  const [activeLinkArticleId, setActiveLinkArticleId] = useState<string | null>(null)
  const [draftQuery, setDraftQuery] = useState("")
  const [config, setConfig] = useState<WechatAnalyticsRefreshConfig>({ enabled: true, intervalHours: 6 })
  const [state, setState] = useState<WechatAnalyticsState>({ status: "idle" })
  const [agentInsight, setAgentInsight] = useState<DashboardAgentInsight | null>(null)
  const [analyzingInsight, setAnalyzingInsight] = useState(false)
  const [cookieBound, setCookieBound] = useState(false)
  const [serverSessionConnected, setServerSessionConnected] = useState(false)
  const [keepAliveHint, setKeepAliveHint] = useState<string>("")

  const snapshot = snapshots[index]
  const visibleAgentInsight = agentInsight?.snapshotCollectedAt === snapshot?.collectedAt
    && !agentInsight?.ragUsedCount && !agentInsight?.ragConnections.length ? agentInsight : null
  const analysis = useMemo(() => (snapshot ? analyzeTopic(snapshot, keyword) : null), [snapshot, keyword])

  const articlePageCount = Math.max(1, Math.ceil((analysis?.articles.length ?? 0) / ARTICLE_PAGE_SIZE))
  const pagedAnalysisArticles = useMemo(
    () =>
      analysis?.articles.slice(
        (articlePage - 1) * ARTICLE_PAGE_SIZE,
        articlePage * ARTICLE_PAGE_SIZE,
      ) ?? [],
    [analysis?.articles, articlePage],
  )

  const matchingDrafts = useMemo(() => {
    const normalized = draftQuery.trim().toLowerCase()
    return drafts
      .filter(draft => !normalized || `${draft.title} ${draft.id}`.toLowerCase().includes(normalized))
      .slice(0, DRAFT_SEARCH_LIMIT)
  }, [draftQuery, drafts])

  const dailyMetrics = useMemo(() => snapshot?.dashboard.daily ?? [], [snapshot])
  const dailyChartData = useMemo<DailyChartPoint[]>(
    () =>
      dailyMetrics.map(item => ({
        ...item,
        label: formatAxisDate(item.date),
      })),
    [dailyMetrics],
  )

  const dailyTotals = useMemo(
    () =>
      dailyMetrics.reduce(
        (totals, item) => ({
          readers: totals.readers + item.readers,
          sharers: totals.sharers + item.sharers,
          collectors: totals.collectors + item.collectors,
          sourceReaders: totals.sourceReaders + item.sourceReaders,
          publishedArticles: totals.publishedArticles + item.publishedArticles,
        }),
        { readers: 0, sharers: 0, collectors: 0, sourceReaders: 0, publishedArticles: 0 },
      ),
    [dailyMetrics],
  )

  const sourceChartData = useMemo(
    () =>
      snapshot
        ? snapshot.trafficSources.slice().sort((left, right) => right.percent - left.percent)
        : [],
    [snapshot],
  )

  const fansChartData = useMemo(
    () =>
      (snapshot?.fans?.daily ?? []).map(item => ({
        ...item,
        label: formatAxisDate(item.date),
      })),
    [snapshot],
  )

  const recommendPct = useMemo(() => {
    const found = snapshot?.trafficSources.find(item => item.name === "推荐")
    return found ? `${found.percent.toFixed(1)}%` : "—"
  }, [snapshot])

  const load = useCallback(async () => {
    try {
      const [response, draftList, hostedStatus] = await Promise.all([
        fetchWechatAnalytics(),
        fetchArticleList(),
        fetchWechatSessionStatus().catch(() => null),
      ])
      setSnapshots(response.snapshots)
      setState(response.state)
      if (response.agentInsight) setAgentInsight(response.agentInsight)
      setDrafts(draftList)
      const hasHosted = Boolean(hostedStatus?.connected)
      setServerSessionConnected(hasHosted)
      setKeepAliveHint(
        hostedStatus?.connected
          ? hostedStatus.keepAliveEnabled
            ? `微信保活每 ${hostedStatus.keepAliveIntervalHours}h`
            : "微信已连接"
          : "",
      )
      if (response.autoConfig) {
        setConfig({
          enabled: response.autoConfig.enabled,
          intervalHours: response.autoConfig.intervalHours,
        })
      } else if (userId) {
        setConfig(loadWechatAnalyticsRefreshConfig(userId))
      }
      if (userId) {
        setCookieBound(hasHosted || hasWechatAnalyticsCookies(userId))
      } else {
        setCookieBound(hasHosted)
      }
      setError("")
    } catch {
      setError("数据未能加载，请刷新重试。")
    }
  }, [userId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setArticlePage(1)
    setActiveLinkArticleId(null)
  }, [index, keyword])

  const collect = useCallback(async () => {
    const localCookies = userId ? loadWechatAnalyticsCookies(userId) : ""
    if (!serverSessionConnected && !localCookies) {
      setCookieBound(false)
      toast.warn("请先在账号与资产页微信扫码连接后台会话")
      navigate("/account")
      return
    }
    setBusy(true)
    setState(previous => ({ ...previous, status: "collecting", message: "正在读取微信后台" }))
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const response = await collectWechatAnalytics(
        serverSessionConnected ? undefined : localCookies,
        aiPayload,
      )
      setSnapshots(previous => [
        response.snapshot,
        ...previous.filter(
          item =>
            item.accountName !== response.snapshot.accountName ||
            item.period.start !== response.snapshot.period.start ||
            item.period.end !== response.snapshot.period.end,
        ),
      ])
      setState(response.state)
      if (response.agentInsight) setAgentInsight(response.agentInsight)
      setIndex(0)
      setError("")
      toast.success(
        `已同步 ${response.snapshot.articles.length} 篇文章和 ${response.snapshot.dashboard.daily.length} 天看板数据`,
      )
    } catch (caught) {
      const message = extractErrorMessage(caught, "自动采集失败，请前往账号页重新微信扫码。")
      await load()
      setError(message)
    } finally {
      setBusy(false)
    }
  }, [load, navigate, serverSessionConnected, userId])

  const updateConfig = (next: WechatAnalyticsRefreshConfig) => {
    if (userId) saveWechatAnalyticsRefreshConfig(userId, next)
    setConfig(next)
    void updateWechatAnalyticsAutoConfig({
      enabled: next.enabled,
      intervalHours: next.intervalHours,
      autoAgentInsight: true,
    }).catch(() => {})
    toast.success(next.enabled ? `已开启看板定时自动刷新（每 ${next.intervalHours} 小时）` : "已暂停定时刷新")
  }

  const runAgentInsight = async () => {
    if (analyzingInsight) return
    setAnalyzingInsight(true)
    setAgentInsight(null)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const result = await generateWechatAgentInsight(aiPayload)
      setAgentInsight(result)
      if (result.agentModelUsed) toast.success("分析完成")
      else toast.info("未配置文章模型，已按规则统计生成建议")
    } catch (caught) {
      toast.error(extractErrorMessage(caught, "Agent 数据分析失败"))
    } finally {
      setAnalyzingInsight(false)
    }
  }

  useEffect(() => {
    if (!config.enabled || !cookieBound || busy) return
    const elapsed = state.lastAttemptAt
      ? Date.now() - new Date(state.lastAttemptAt).getTime()
      : Number.POSITIVE_INFINITY
    const delay = Math.max(1000, config.intervalHours * 3600000 - elapsed)
    const timer = window.setTimeout(() => {
      void collect()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [busy, collect, config.enabled, config.intervalHours, cookieBound, state.lastAttemptAt])

  const importSnapshot = async () => {
    setBusy(true)
    try {
      const parsed = wechatAnalyticsSchema.parse(JSON.parse(raw))
      await importWechatAnalytics(parsed)
      await load()
      setIndex(0)
      setRaw("")
      setImportOpen(false)
      toast.success("已保存快照，同一账号和统计窗口不会重复计数")
    } catch {
      setError("导入失败，请使用浏览器采集的 JSON 快照，并检查日期、人数和文章标识。")
    } finally {
      setBusy(false)
    }
  }

  const linkArticle = async (id: string, localArticleId: string) => {
    if (!snapshot) return
    setBusy(true)
    try {
      const saved = await importWechatAnalytics({
        ...snapshot,
        articles: snapshot.articles.map(item =>
          item.id === id ? { ...item, localArticleId: localArticleId || null } : item,
        ),
      })
      setSnapshots(previous => previous.map((item, position) => (position === index ? saved : item)))
    } catch {
      toast.error("关联失败，请重试")
    } finally {
      setBusy(false)
    }
  }

  const chooseLinkedArticle = async (analyticsArticleId: string, localArticleId: string) => {
    setActiveLinkArticleId(null)
    setDraftQuery("")
    await linkArticle(analyticsArticleId, localArticleId)
  }

  const createBrief = async () => {
    if (!snapshot || !question.trim() || busy) return
    setBusy(true)
    try {
      const id = `${new Date().toLocaleDateString("sv-SE").replace(/-/g, "")}-选题-${crypto.randomUUID().slice(0, 8)}`
      const brief = topicBrief(snapshot, keyword, question, materials)
      await saveArticle(id, brief)
      navigate(`${articleEditorUrl(id, { title: brief.title })}?tab=materials`)
    } catch {
      setError("任务保存失败，选题和素材仍保留在此页，可以重试。")
    } finally {
      setBusy(false)
    }
  }

  const handleCreateArticleFromPitch = async (pitch: RadarPitchCard) => {
    let enrichedMaterials = pitch.rawMaterials
    let fetchedFullText = Boolean(pitch.bodyRead)
    // 新版选题卡的素材里已经带了原文正文，不再重复抓取。
    if (!pitch.bodyRead && pitch.sourceUrl && /^https?:\/\//i.test(pitch.sourceUrl)) {
      try {
        const fetched = await readRadarSourceUrl(pitch.sourceUrl)
        if (fetched.fetched && fetched.content.trim()) {
          enrichedMaterials = `${pitch.rawMaterials}\n\n### 原文抓取正文\n\n${fetched.content.trim()}`
          fetchedFullText = true
        }
      } catch {
        // 原文抓不到时保留已抓到的摘要与原文链接
      }
    }
    const today = new Date().toLocaleDateString("sv-SE").replace(/-/g, "")
    const id = `${today}-热点-${crypto.randomUUID().slice(0, 8)}`
    await saveArticle(id, {
      title: pitch.title,
      task: pitch.suggestedTask,
      materials: enrichedMaterials,
      article: "",
    })
    toast.success(fetchedFullText ? "已抓取原文正文并建稿" : "已载入热点线索并建稿")
    navigate(`${articleEditorUrl(id, { title: pitch.title })}?tab=materials`)
  }

  const handleRefreshEvergreen = async (candidate: EvergreenCandidate) => {
    let originalBody = candidate.excerpt
    try {
      const fetched = await fetchArticle(candidate.id)
      if (fetched.article?.trim()) originalBody = fetched.article.trim()
    } catch {
      // 若读取原文失败则使用摘要兜底
    }
    const today = new Date().toLocaleDateString("sv-SE").replace(/-/g, "")
    const id = `${today}-翻新-${crypto.randomUUID().slice(0, 8)}`
    const nextTitle = `${candidate.title.replace(/（\d{4}.*?版）$/, "")}（2026 升级版）`
    const task = [
      `对高潜常青旧文《${candidate.title}》发起 2026 新版翻新重写：`,
      `- 翻新理由：${candidate.refreshReason}`,
      "- 保留原稿经验证的核心论点与高完读小节骨架，剔除过时年份与旧案例。",
      "- 补充 2026 年最新变化、数据指标卡（[!METRICS]）与 1 个对比图或流程图，打造更耐读的深度升级版。",
    ].join("\n")
    const materials = `## 原始常青稿件：《${candidate.title}》（原约 ${candidate.wordCount} 字）\n\n${originalBody.slice(0, 12000)}`
    await saveArticle(id, { title: nextTitle, task, materials, article: "" })
    toast.success("已创建常青翻新草稿并载入原稿素材")
    navigate(`${articleEditorUrl(id, { title: nextTitle })}?tab=materials`)
  }

  const handleCreateSeriesArticle = async (draft: {
    title: string
    task: string
    materials: string
    article: string
  }) => {
    const today = new Date().toLocaleDateString("sv-SE").replace(/-/g, "")
    const id = `${today}-合集-${crypto.randomUUID().slice(0, 8)}`
    await saveArticle(id, draft)
    toast.success("已生成系列专题导读草稿，可立即微调并排版发布")
    navigate(articleEditorUrl(id, { title: draft.title }))
  }

  const syncCaption =
    state.status === "collecting"
      ? "正在同步微信数据…"
      : state.lastSuccessAt
        ? `上次同步 ${new Date(state.lastSuccessAt).toLocaleString()}`
        : snapshot
          ? `采集于 ${new Date(snapshot.collectedAt).toLocaleString()}`
          : "尚未同步"

  return (
    <WorkspaceLayout activePath="/insights" breadcrumb="数据看板">
      <main className="topic-page">
        <div className="ws-page topic-content">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">数据看板</h1>
            </div>
            {workspaceTab === "analytics" && (
              <div className="ws-page-actions">
                <Button variant="secondary" onClick={() => setImportOpen(open => !open)}>
                  导入快照
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void collect()}>
                  <RefreshCw size={14} className={busy ? "topic-spin" : ""} />
                  {busy ? "同步中…" : "同步微信数据"}
                </Button>
              </div>
            )}
          </header>

          <nav className="topic-growth-tabs" role="tablist" aria-label="数据看板分区">
            <div className="topic-growth-tabs-list">
              <Button
                variant="plain"
                role="tab"
                aria-selected={workspaceTab === "analytics"}
                className={`topic-growth-tab${workspaceTab === "analytics" ? " is-active" : ""}`}
                onClick={() => switchWorkspaceTab("analytics")}
              >
                <BarChart3 size={14} />
                <span>数据表现</span>
              </Button>
              <Button
                variant="plain"
                role="tab"
                aria-selected={workspaceTab === "radar"}
                className={`topic-growth-tab${workspaceTab === "radar" ? " is-active" : ""}`}
                onClick={() => switchWorkspaceTab("radar")}
              >
                <Compass size={14} />
                <span>选题雷达</span>
              </Button>
              <Button
                variant="plain"
                role="tab"
                aria-selected={workspaceTab === "evergreen"}
                className={`topic-growth-tab${workspaceTab === "evergreen" ? " is-active" : ""}`}
                onClick={() => switchWorkspaceTab("evergreen")}
              >
                <Layers size={14} />
                <span>常青翻新</span>
              </Button>
            </div>
            {workspaceTab === "analytics" && (
              <div className="topic-tabs-right">
                {cookieBound && (
                  <div className="topic-auto-bar">
                    <Checkbox
                      checked={config.enabled}
                      onCheckedChange={checked => updateConfig({ ...config, enabled: checked })}
                    >
                      定时刷新
                    </Checkbox>
                    <SelectField
                      aria-label="看板定时刷新间隔"
                      value={config.intervalHours}
                      disabled={!config.enabled}
                      onChange={event => updateConfig({ ...config, intervalHours: Number(event.target.value) })}
                    >
                      <option value={1}>每 1 小时</option>
                      <option value={2}>每 2 小时</option>
                      <option value={3}>每 3 小时</option>
                      <option value={6}>每 6 小时</option>
                      <option value={12}>每 12 小时</option>
                      <option value={24}>每天</option>
                    </SelectField>
                  </div>
                )}
                {keepAliveHint && <span className="topic-keepalive-pill">{keepAliveHint}</span>}
                <span className="topic-tabs-status">{syncCaption}</span>
              </div>
            )}
          </nav>

          {error && (
            <div role="alert" className="topic-error">
              <span>{error}</span>
              <Button variant="secondary" onClick={() => void load()}>
                重新加载
              </Button>
            </div>
          )}

          {importOpen && workspaceTab === "analytics" && (
            <section className="topic-import-card" aria-label="导入离线快照与同步设置">
              <div className="topic-import-head">
                <h2 className="topic-card-title">导入离线快照</h2>
                <Button
                  variant="plain"
                  className="topic-icon-close"
                  aria-label="关闭导入面板"
                  onClick={() => setImportOpen(false)}
                >
                  <X size={16} />
                </Button>
              </div>

              <div className="topic-import-fields">
                <Input
                  type="file"
                  accept=".json,application/json"
                  aria-label="选择数据快照"
                  onChange={event => {
                    const file = event.target.files?.[0]
                    if (file && file.size <= 1000000) {
                      void file.text().then(setRaw).catch(() => setError("文件读取失败"))
                    } else if (file) {
                      setError("快照文件不能超过 1 MB")
                    }
                  }}
                />
                <Textarea
                  aria-label="数据快照 JSON"
                  value={raw}
                  onChange={event => setRaw(event.target.value)}
                  placeholder="粘贴浏览器采集的 JSON 数据"
                  maxLength={1000000}
                  rows={4}
                />
              </div>

              <div className="topic-import-foot">
                <div className="topic-sync-settings">
                  {cookieBound ? (
                    <>
                      <Checkbox
                        checked={config.enabled}
                        onCheckedChange={checked => updateConfig({ ...config, enabled: checked })}
                      >
                        页面内定时刷新
                      </Checkbox>
                      <label className="topic-interval-inline">
                        <Clock3 size={13} />
                        <SelectField
                          aria-label="自动刷新间隔"
                          value={config.intervalHours}
                          disabled={!config.enabled}
                          onChange={event =>
                            updateConfig({ ...config, intervalHours: Number(event.target.value) })
                          }
                        >
                          <option value={6}>每 6 小时</option>
                          <option value={12}>每 12 小时</option>
                          <option value={24}>每天</option>
                          <option value={72}>每 3 天</option>
                        </SelectField>
                      </label>
                    </>
                  ) : (
                    <Button variant="ghost" onClick={() => navigate("/account")}>
                      前往绑定微信数据 Cookie
                    </Button>
                  )}
                  <a
                    className="topic-ext-link"
                    href="https://mp.weixin.qq.com"
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开微信后台
                    <ExternalLink size={12} />
                  </a>
                </div>
                <div className="topic-import-actions">
                  <Button variant="secondary" onClick={() => setImportOpen(false)}>
                    取消
                  </Button>
                  <Button
                    variant="primary"
                    disabled={busy || !raw.trim()}
                    onClick={() => void importSnapshot()}
                  >
                    <Upload size={14} />
                    保存数据快照
                  </Button>
                </div>
              </div>
            </section>
          )}

          {workspaceTab === "radar" ? (
            <TopicRadarPanel onCreateArticleFromPitch={handleCreateArticleFromPitch} />
          ) : workspaceTab === "evergreen" ? (
            <EvergreenWorkshopPanel
              onRefreshArticle={handleRefreshEvergreen}
              onCreateSeriesArticle={handleCreateSeriesArticle}
            />
          ) : snapshot && analysis ? (
            <div className="topic-stack">
              {/* ── Top Row: Unified Single White KPI Bar ── */}
              <section className={`topic-kpi-bar${snapshot.fans || snapshot.interaction ? " is-extended" : ""}`} aria-label="核心表现指标">
                <div className="topic-kpi-cell">
                  <span className="topic-kpi-label">
                    {dailyMetrics.length ? "累计阅读" : "阅读中位数"}
                  </span>
                  <strong className="topic-kpi-value">
                    {dailyMetrics.length
                      ? dailyTotals.readers.toLocaleString()
                      : (analysis.medianReaders?.toLocaleString() ?? "—")}
                  </strong>
                  <span className="topic-kpi-sub">
                    {formatCnDate(snapshot.period.start)} 至 {formatCnDate(snapshot.period.end)}
                  </span>
                </div>

                <div className="topic-kpi-cell">
                  <span className="topic-kpi-label">
                    {dailyMetrics.length ? "分享次数" : "已采集文章"}
                  </span>
                  <strong className="topic-kpi-value">
                    {dailyMetrics.length
                      ? dailyTotals.sharers.toLocaleString()
                      : snapshot.articles.length.toLocaleString()}
                  </strong>
                  <span className="topic-kpi-sub">同期共 {snapshot.articles.length} 篇文章</span>
                </div>

                <div className="topic-kpi-cell">
                  <span className="topic-kpi-label">
                    {dailyMetrics.length ? "收藏次数" : "推荐流量占比"}
                  </span>
                  <strong className="topic-kpi-value">
                    {dailyMetrics.length ? dailyTotals.collectors.toLocaleString() : recommendPct}
                  </strong>
                  <span className="topic-kpi-sub">范围：{snapshot.accountName}</span>
                </div>

                {snapshot.fans && (
                  <div className="topic-kpi-cell">
                    <span className="topic-kpi-label">总粉丝 / 期间净增</span>
                    <strong className="topic-kpi-value">
                      {snapshot.fans.totalFans.toLocaleString()}
                    </strong>
                    <span className="topic-kpi-sub">
                      新关 +{snapshot.fans.newFans} · 取关 -{snapshot.fans.unfollowFans} · 净增 {snapshot.fans.netFans >= 0 ? `+${snapshot.fans.netFans}` : snapshot.fans.netFans}
                    </span>
                  </div>
                )}

                {snapshot.interaction && (
                  <div className="topic-kpi-cell">
                    <span className="topic-kpi-label">赞 / 在看 / 留言</span>
                    <strong className="topic-kpi-value">
                      {(snapshot.interaction.likes + snapshot.interaction.wows + snapshot.interaction.comments).toLocaleString()}
                    </strong>
                    <span className="topic-kpi-sub">
                      赞 {snapshot.interaction.likes} · 在看 {snapshot.interaction.wows} · 留言 {snapshot.interaction.comments}
                      {snapshot.accountMeta?.massSendLeft !== undefined ? ` · 今日剩 ${snapshot.accountMeta.massSendLeft} 次群发` : ""}
                    </span>
                  </div>
                )}
              </section>

              {/* ── Middle Section: Single-Column Full-Width Stack ── */}
              <div className="topic-mid-grid">
                <section className="topic-card topic-chart-card" aria-label="每日表现">
                  <div className="topic-card-head">
                    <h2 className="topic-card-title">
                      {chartTab === "daily" ? "每日表现" : chartTab === "fans" ? "粉丝增长趋势" : "阅读来源分布"}
                    </h2>
                    <div className="topic-chart-head-right">
                      {chartTab === "daily" ? (
                        <div className="topic-legend" aria-label="图例">
                          <span className="topic-legend-item">
                            <span className="topic-legend-dot topic-legend-dot--readers" />
                            阅读
                          </span>
                          <span className="topic-legend-item">
                            <span className="topic-legend-dot topic-legend-dot--sharers" />
                            分享
                          </span>
                        </div>
                      ) : chartTab === "fans" ? (
                        <span className="topic-chart-sub">每日新关注与净增粉丝</span>
                      ) : (
                        <span className="topic-chart-sub">各渠道阅读人数占比</span>
                      )}
                      {(fansChartData.length > 0 || sourceChartData.length > 0) && (
                        <div className="topic-chart-switcher" role="group" aria-label="图表视图切换">
                          <Button
                            variant={chartTab === "daily" ? "brand" : "secondary"}
                            onClick={() => setChartTab("daily")}
                          >
                            阅读趋势
                          </Button>
                          {fansChartData.length > 0 && (
                            <Button
                              variant={chartTab === "fans" ? "brand" : "secondary"}
                              onClick={() => setChartTab("fans")}
                            >
                              粉丝增长
                            </Button>
                          )}
                          {sourceChartData.length > 0 && (
                            <Button
                              variant={chartTab === "sources" ? "brand" : "secondary"}
                              onClick={() => setChartTab("sources")}
                            >
                              阅读来源
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {chartTab === "daily" ? (
                    dailyChartData.length > 0 ? (
                      <div className="topic-chart-frame">
                        <ResponsiveContainer width="100%" height={280}>
                          <BarChart
                            data={dailyChartData}
                            barGap={4}
                            barCategoryGap="26%"
                            margin={{ top: 10, right: 8, left: -6, bottom: 0 }}
                          >
                            <CartesianGrid horizontal={false} stroke="#f2f2ef" />
                            <XAxis
                              dataKey="label"
                              axisLine={{ stroke: "#eaeae5" }}
                              tickLine={false}
                              interval="preserveStartEnd"
                              tick={{ fontSize: 11, fill: "#6f6f67" }}
                              dy={6}
                            />
                            <YAxis
                              axisLine={false}
                              tickLine={false}
                              width={48}
                              tickFormatter={value => Number(value).toLocaleString()}
                              tick={{ fontSize: 11, fill: "#9d9d94" }}
                            />
                            <Tooltip
                              content={<DailyChartTooltip />}
                              cursor={{ fill: "rgba(6, 95, 70, 0.04)" }}
                            />
                            <Bar
                              dataKey="readers"
                              name="阅读"
                              fill={CHART_COLORS.readers}
                              radius={[3, 3, 0, 0]}
                              maxBarSize={22}
                            />
                            <Bar
                              dataKey="sharers"
                              name="分享"
                              fill={CHART_COLORS.sharers}
                              radius={[3, 3, 0, 0]}
                              maxBarSize={22}
                              minPointSize={3}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <div className="topic-chart-empty">
                        <BarChart3 size={24} />
                        <div>
                          <strong>重新同步后显示每日趋势</strong>
                          <span>旧快照没有每日看板数据，历史文章与选题功能仍可正常使用。</span>
                        </div>
                        <Button variant="secondary" disabled={busy} onClick={() => void collect()}>
                          {cookieBound ? "同步数据" : "绑定 Cookie"}
                        </Button>
                      </div>
                    )
                  ) : chartTab === "fans" && fansChartData.length > 0 ? (
                    <div className="topic-chart-frame">
                      <ResponsiveContainer width="100%" height={280}>
                        <BarChart
                          data={fansChartData}
                          barGap={4}
                          barCategoryGap="26%"
                          margin={{ top: 10, right: 8, left: -6, bottom: 0 }}
                        >
                          <CartesianGrid horizontal={false} stroke="#f2f2ef" />
                          <XAxis
                            dataKey="label"
                            axisLine={{ stroke: "#eaeae5" }}
                            tickLine={false}
                            interval="preserveStartEnd"
                            tick={{ fontSize: 11, fill: "#6f6f67" }}
                            dy={6}
                          />
                          <YAxis
                            axisLine={false}
                            tickLine={false}
                            width={48}
                            tick={{ fontSize: 11, fill: "#9d9d94" }}
                          />
                          <Tooltip />
                          <Bar dataKey="newFans" name="新增关注" fill={CHART_COLORS.readers} radius={[3, 3, 0, 0]} maxBarSize={22} />
                          <Bar dataKey="netFans" name="净增粉丝" fill={CHART_COLORS.sharers} radius={[3, 3, 0, 0]} maxBarSize={22} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="topic-chart-frame">
                      <ResponsiveContainer width="100%" height={280}>
                        <BarChart
                          data={sourceChartData}
                          layout="vertical"
                          margin={{ top: 8, right: 20, left: 4, bottom: 0 }}
                        >
                          <CartesianGrid horizontal={false} stroke="#f2f2ef" />
                          <XAxis
                            type="number"
                            domain={[0, 100]}
                            axisLine={{ stroke: "#eaeae5" }}
                            tickLine={false}
                            tickFormatter={value => `${value}%`}
                            tick={{ fontSize: 11, fill: "#9d9d94" }}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={74}
                            axisLine={false}
                            tickLine={false}
                            tick={{ fontSize: 12, fill: "#363632" }}
                          />
                          <Tooltip
                            cursor={{ fill: "rgba(6, 95, 70, 0.04)" }}
                            formatter={value => [`${value}%`, "阅读占比"]}
                            contentStyle={{
                              border: "1px solid #e2e2dc",
                              borderRadius: 10,
                              background: "#ffffff",
                              boxShadow: "0 4px 12px rgba(22, 22, 20, 0.08)",
                              fontSize: 12,
                            }}
                          />
                          <Bar
                            dataKey="percent"
                            name="阅读占比"
                            fill={CHART_COLORS.sources}
                            radius={[0, 4, 4, 0]}
                            maxBarSize={18}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </section>

                {/* ── 仅根据后台数据分析表现与下一步行动 ── */}
                <section className="topic-card topic-agent-card" aria-label="数据表现与行动建议">
                  <div className="topic-card-head">
                    <div className="topic-agent-head-left">
                      <h2 className="topic-card-title">数据分析</h2>
                      {visibleAgentInsight && (
                        <span className="topic-rag-badge">
                          {visibleAgentInsight.agentModelUsed ? "AI 分析" : "按规则统计"}
                        </span>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      disabled={analyzingInsight || index !== 0}
                      onClick={() => void runAgentInsight()}
                    >
                      <Sparkles size={13} />
                      {analyzingInsight ? "Agent 分析中…" : "重新分析"}
                    </Button>
                  </div>

                  {visibleAgentInsight ? (
                    <div className="topic-agent-body">
                      <p className="topic-agent-empty">数据采集：{new Date(visibleAgentInsight.snapshotCollectedAt || "").toLocaleString("zh-CN")} · 分析生成：{new Date(visibleAgentInsight.generatedAt).toLocaleString("zh-CN")}</p>
                      <p className="topic-agent-summary">{visibleAgentInsight.summary}</p>
                      <div className="topic-agent-cols">
                        {visibleAgentInsight.highlights.length > 0 && (
                          <div className="topic-agent-col">
                            <h3>本期表现</h3>
                            <ul>
                              {visibleAgentInsight.highlights.map((item, idx) => <li key={idx}>{item}</li>)}
                            </ul>
                          </div>
                        )}
                        {((visibleAgentInsight.changeReasons?.length ?? 0) > 0 || (visibleAgentInsight.changeBreakdown?.length ?? 0) > 0) && (
                          <div className="topic-agent-col">
                            <h3>涨跌原因</h3>
                            <ul>
                              {(visibleAgentInsight.changeReasons?.length ? visibleAgentInsight.changeReasons : visibleAgentInsight.changeBreakdown || [])
                                .map((item, idx) => <li key={idx}>{item}</li>)}
                            </ul>
                            {(visibleAgentInsight.changeReasons?.length ?? 0) > 0 && (visibleAgentInsight.changeBreakdown?.length ?? 0) > 0 && (
                              <div className="topic-agent-breakdown">
                                <p>拆解数据</p>
                                <ul>
                                  {(visibleAgentInsight.changeBreakdown || []).map((item, idx) => <li key={idx}>{item}</li>)}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="topic-agent-topics-head">
                        <h3>推荐选题（来自选题雷达）</h3>
                        {visibleAgentInsight.nextTopics.length === 0 && (
                          <span>暂无合适的新线索。先到「选题雷达」抓取一次，再回来重新分析。</span>
                        )}
                      </div>
                      {visibleAgentInsight.nextTopics.length > 0 && (
                        <div className="topic-agent-topics">
                          {visibleAgentInsight.nextTopics.map((topic, idx) => (
                            <div key={idx} className="topic-agent-topic">
                              <h3>{topic.title}</h3>
                              <p>{topic.reason}</p>
                              {topic.sourceUrl && /^https?:\/\//i.test(topic.sourceUrl) && (
                                <a className="topic-agent-topic-source" href={topic.sourceUrl} target="_blank" rel="noopener noreferrer">
                                  原文：{topic.sourceTitle || topic.sourceUrl}
                                </a>
                              )}
                              <Button
                                variant="secondary"
                                className="topic-agent-topic-chip"
                                onClick={() => {
                                  const clue = [topic.reason, topic.sourceUrl ? `原文：${topic.sourceTitle || ""} ${topic.sourceUrl}` : ""].filter(Boolean).join("\n")
                                  setQuestion(topic.title)
                                  setMaterials(prev => (prev ? `${prev}\n${clue}` : clue))
                                  toast.info("已填入下方选题任务，可直接创建写作任务")
                                }}
                                title={topic.reason}
                              >
                                + 采纳这个选题
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="topic-agent-empty">
                      {analyzingInsight ? "正在分析当前数据，完成后展示本次结果，不沿用旧总结…" : index !== 0 ? "当前为历史数据窗口。分析服务使用最新快照，请先切换到最新窗口再生成建议。" : agentInsight ? "数据已更新，点击「重新分析」获取最新建议。" : "点击「重新分析」，看看阅读为什么涨跌，以及选题雷达里哪些新线索值得写。"}
                      {index !== 0 && <Button variant="secondary" onClick={() => setIndex(0)}>切换到最新数据</Button>}
                    </p>
                  )}
                </section>

                <aside className="topic-card topic-brief-card" aria-label="选题任务">
                  <div className="topic-card-head">
                    <h2 className="topic-card-title">选题任务</h2>
                  </div>

                  <div className="topic-brief-fields">
                    <label className="topic-field">
                      <span>想回答的问题</span>
                      <Input
                        value={question}
                        maxLength={200}
                        onChange={event => setQuestion(event.target.value)}
                        placeholder="写下一个读者真的关心的问题"
                      />
                    </label>

                    <label className="topic-field">
                      <span>已有线索</span>
                      <Textarea
                        value={materials}
                        maxLength={10000}
                        rows={4}
                        onChange={event => setMaterials(event.target.value)}
                        placeholder="原始公告链接、亲身经历、可采访的人、需要核对的数据…"
                      />
                    </label>
                  </div>

                  <Button
                    variant="primary"
                    className="topic-brief-submit"
                    disabled={busy || !question.trim() || !analysis.articles.length}
                    onClick={() => void createBrief()}
                  >
                    <ChevronRight size={15} />
                    创建写作任务
                  </Button>
                </aside>
              </div>

              {/* ── Bottom Card: Historical Articles 4-Column Table ── */}
              <section className="topic-card topic-history-card" aria-label="历史文章">
                <div className="topic-history-head">
                  <h2 className="topic-card-title">历史文章</h2>
                </div>

                <div className="topic-history-toolbar">
                  <label className="topic-search">
                    <Search size={15} />
                    <Input
                      value={keyword}
                      onChange={event => setKeyword(event.target.value)}
                      placeholder="搜索文章或主题…"
                      aria-label="搜索文章或主题"
                    />
                  </label>

                  <div className="topic-window-select">
                    <SelectField
                      aria-label="统计时间范围"
                      value={index}
                      onChange={event => setIndex(Number(event.target.value))}
                    >
                      {snapshots.map((item, position) => {
                        const span = getWindowDayCount(item.period.start, item.period.end)
                        return (
                          <option
                            key={`${item.accountName}-${item.period.start}-${item.period.end}`}
                            value={position}
                          >
                            {snapshots.length === 1
                              ? `近 ${span} 天`
                              : `${item.accountName} · 近 ${span} 天 (${formatAxisDate(item.period.start)}–${formatAxisDate(item.period.end)})`}
                          </option>
                        )
                      })}
                    </SelectField>
                  </div>
                </div>

                <div className="topic-table-wrap">
                  <table className="topic-table">
                    <thead>
                      <tr>
                        <th>文章</th>
                        <th className="topic-col-num">阅读</th>
                        <th className="topic-col-num">阅读占比</th>
                        <th className="topic-col-action">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedAnalysisArticles.map(item => {
                        const linkedDraft = item.localArticleId
                          ? drafts.find(d => d.id === item.localArticleId)
                          : undefined
                        const articleHref = item.localArticleId
                          ? `${articleEditorUrl(item.localArticleId, { title: linkedDraft?.title })}?tab=analysis`
                          : ""
                        return (
                          <tr key={item.id}>
                            <td className="topic-td-title">
                              <strong className="topic-article-title">{item.title}</strong>
                              <span className="topic-article-meta">
                                {item.publishedAt}
                                {item.band === "high" && (
                                  <span className="topic-band-dot topic-band-dot--high">高关注</span>
                                )}
                                {item.band === "low" && (
                                  <span className="topic-band-dot topic-band-dot--low">低关注</span>
                                )}
                              </span>
                            </td>
                            <td className="topic-col-num">{item.reads.toLocaleString()}</td>
                            <td className="topic-col-num">{item.shareOfReads}%</td>
                            <td className="topic-col-action">
                              <div
                                className="topic-row-actions"
                                onBlur={event => {
                                  if (!event.currentTarget.contains(event.relatedTarget)) {
                                    setActiveLinkArticleId(null)
                                    setDraftQuery("")
                                  }
                                }}
                              >
                                {item.localArticleId ? (
                                  <>
                                    <a className="topic-action-link" href={articleHref}>
                                      打开文章
                                    </a>
                                    <Button
                                      variant="plain"
                                      className="topic-action-sub"
                                      disabled={busy}
                                      aria-haspopup="listbox"
                                      aria-expanded={activeLinkArticleId === item.id}
                                      onClick={() => {
                                        setActiveLinkArticleId(current =>
                                          current === item.id ? null : item.id,
                                        )
                                        setDraftQuery("")
                                      }}
                                      title="更改关联的工作台稿件"
                                    >
                                      <Link2 size={13} />
                                    </Button>
                                  </>
                                ) : (
                                  <Button
                                    variant="plain"
                                    className="topic-action-link"
                                    disabled={busy}
                                    aria-haspopup="listbox"
                                    aria-expanded={activeLinkArticleId === item.id}
                                    onClick={() => {
                                      setActiveLinkArticleId(current =>
                                        current === item.id ? null : item.id,
                                      )
                                      setDraftQuery("")
                                    }}
                                  >
                                    关联文章
                                  </Button>
                                )}

                                {activeLinkArticleId === item.id && (
                                  <div className="topic-link-popover">
                                    <label className="topic-link-search">
                                      <Search size={13} />
                                      <Input
                                        autoFocus
                                        value={draftQuery}
                                        onChange={event => setDraftQuery(event.target.value)}
                                        onKeyDown={event => {
                                          if (event.key === "Escape") {
                                            setActiveLinkArticleId(null)
                                            setDraftQuery("")
                                          }
                                        }}
                                        placeholder="搜索工作台稿件标题…"
                                        aria-label={`搜索要关联的稿件：${item.title}`}
                                      />
                                      {draftQuery && (
                                        <Button
                                          variant="plain"
                                          aria-label="清除搜索"
                                          onClick={() => setDraftQuery("")}
                                        >
                                          <X size={13} />
                                        </Button>
                                      )}
                                    </label>
                                    <div role="listbox" aria-label="可关联的工作台稿件">
                                      {item.localArticleId && (
                                        <Button
                                          variant="plain"
                                          role="option"
                                          aria-selected="false"
                                          onClick={() => void chooseLinkedArticle(item.id, "")}
                                        >
                                          取消关联
                                        </Button>
                                      )}
                                      {matchingDrafts.map(draft => (
                                        <Button
                                          variant="plain"
                                          role="option"
                                          aria-selected={draft.id === item.localArticleId}
                                          key={draft.id}
                                          onClick={() => void chooseLinkedArticle(item.id, draft.id)}
                                        >
                                          <span>{draft.title}</span>
                                          <small>{draft.id}</small>
                                        </Button>
                                      ))}
                                      {!matchingDrafts.length && <p>没有匹配的稿件</p>}
                                    </div>
                                    {drafts.length > DRAFT_SEARCH_LIMIT && !draftQuery && (
                                      <small>
                                        输入标题继续查找其余 {drafts.length - DRAFT_SEARCH_LIMIT} 篇
                                      </small>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {!analysis.articles.length && (
                  <p className="topic-filter-empty">没有匹配的文章标题，换一个关键词试试。</p>
                )}

                <div className="topic-history-foot">
                  <span className="topic-foot-note">
                    共匹配 {analysis.articles.length} 篇
                  </span>
                  {analysis.articles.length > ARTICLE_PAGE_SIZE && (
                    <nav className="topic-pagination" aria-label="历史文章分页">
                      <Button
                        variant="secondary"
                        disabled={articlePage === 1}
                        onClick={() => setArticlePage(current => Math.max(1, current - 1))}
                      >
                        上一页
                      </Button>
                      <span>
                        {articlePage} / {articlePageCount}
                      </span>
                      <Button
                        variant="secondary"
                        disabled={articlePage === articlePageCount}
                        onClick={() =>
                          setArticlePage(current => Math.min(articlePageCount, current + 1))
                        }
                      >
                        下一页
                      </Button>
                    </nav>
                  )}
                </div>
              </section>

              <WinningRulesCard onNavigateToProfile={() => navigate("/account")} />
            </div>
          ) : (
            <div className="topic-stack">
              <section className="topic-empty-strip" aria-label="同步微信公众号数据">
                <div className="topic-empty-strip-copy">
                  <div className="topic-empty-strip-icon" aria-hidden="true">
                    <BarChart3 size={18} />
                  </div>
                  <div>
                    <h2>尚未同步公众号数据</h2>
                    <p>连接微信后台或导入 JSON 快照，即可查看阅读趋势、来源分布与单篇表现。</p>
                  </div>
                </div>
                <div className="topic-empty-strip-actions">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => (cookieBound ? void collect() : navigate("/account"))}
                  >
                    {cookieBound ? "立即同步" : "微信扫码连接"}
                  </Button>
                </div>
              </section>
              <WinningRulesCard onNavigateToProfile={() => navigate("/account")} />
            </div>
          )}
        </div>
      </main>
    </WorkspaceLayout>
  )
}
