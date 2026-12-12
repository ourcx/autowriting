import { Collapse, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { ArrowRight, BarChart3, BookOpen, ChevronDown, Clock3, ExternalLink, Info, Link2, RefreshCw, Search, Sparkles, Upload, X } from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  collectWechatAnalytics,
  fetchArticleList,
  fetchWechatAnalytics,
  importWechatAnalytics,
  extractErrorMessage,
  saveArticle,
  type WechatAnalyticsState,
} from "../../utils/apiHelpers"
import {
  hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
  loadWechatAnalyticsRefreshConfig,
  saveWechatAnalyticsRefreshConfig,
  type WechatAnalyticsRefreshConfig,
} from "../../utils/accountBindings"
import { useAuth } from "../../store/useAuth"
import { analyzeTopic, rankWechatArticles, topicBrief, wechatAnalyticsSchema, type WechatAnalyticsSnapshot } from "../../../shared/wechatAnalytics"
import Button from "../../components/Button/Button"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import { toast } from "../../components/Toast/Toast"
import { articleEditorUrl } from "../../utils/articleNavigation"
import "./TopicInsights.css"

const CHART_COLORS = {
  readers: "#065f46",
  sharers: "#d97706",
  collectors: "#4f46e5",
  sources: "#059669",
}

const ARTICLE_PAGE_SIZE = 10
const DRAFT_SEARCH_LIMIT = 8

function formatCompactNumber(value: number) {
  return new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(value)
}

export default function TopicInsights() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const userId = user?.id || ""
  const [snapshots, setSnapshots] = useState<WechatAnalyticsSnapshot[]>([])
  const [index, setIndex] = useState(0)
  const [keyword, setKeyword] = useState("")
  const [question, setQuestion] = useState("")
  const [materials, setMaterials] = useState("")
  const [raw, setRaw] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [drafts, setDrafts] = useState<Array<{ id: string; title: string }>>([])
  const [articlePage, setArticlePage] = useState(1)
  const [activeLinkArticleId, setActiveLinkArticleId] = useState<string | null>(null)
  const [draftQuery, setDraftQuery] = useState("")
  const [config, setConfig] = useState<WechatAnalyticsRefreshConfig>({ enabled: false, intervalHours: 24 })
  const [state, setState] = useState<WechatAnalyticsState>({ status: "idle" })
  const [cookieBound, setCookieBound] = useState(false)
  const snapshot = snapshots[index]
  const analysis = useMemo(() => snapshot ? analyzeTopic(snapshot, keyword) : null, [snapshot, keyword])
  const ranked = useMemo(() => snapshot ? rankWechatArticles(snapshot) : [], [snapshot])
  const articlePageCount = Math.max(1, Math.ceil((analysis?.articles.length ?? 0) / ARTICLE_PAGE_SIZE))
  const pagedAnalysisArticles = useMemo(() => analysis?.articles.slice(
    (articlePage - 1) * ARTICLE_PAGE_SIZE,
    articlePage * ARTICLE_PAGE_SIZE,
  ) ?? [], [analysis?.articles, articlePage])
  const matchingDrafts = useMemo(() => {
    const normalized = draftQuery.trim().toLowerCase()
    return drafts
      .filter(draft => !normalized || `${draft.title} ${draft.id}`.toLowerCase().includes(normalized))
      .slice(0, DRAFT_SEARCH_LIMIT)
  }, [draftQuery, drafts])
  const dailyMetrics = useMemo(() => snapshot?.dashboard.daily ?? [], [snapshot])
  const dailyChartData = useMemo(() => dailyMetrics.map(item => ({
    ...item,
    label: item.date.slice(5),
  })), [dailyMetrics])
  const dailyTotals = useMemo(() => dailyMetrics.reduce((totals, item) => ({
    sharers: totals.sharers + item.sharers,
    collectors: totals.collectors + item.collectors,
    sourceReaders: totals.sourceReaders + item.sourceReaders,
    publishedArticles: totals.publishedArticles + item.publishedArticles,
  }), { sharers: 0, collectors: 0, sourceReaders: 0, publishedArticles: 0 }), [dailyMetrics])
  const sourceChartData = useMemo(() => snapshot
    ? snapshot.trafficSources.slice().sort((left, right) => right.percent - left.percent)
    : [], [snapshot])
  const latestDaily = dailyMetrics[dailyMetrics.length - 1]
  const load = useCallback(async () => {
    try {
      const response = await fetchWechatAnalytics()
      setSnapshots(response.snapshots)
      setState(response.state)
      setDrafts(await fetchArticleList())
      if (userId) {
        setConfig(loadWechatAnalyticsRefreshConfig(userId))
        setCookieBound(hasWechatAnalyticsCookies(userId))
      }
      setError("")
    } catch { setError("数据未能加载，请刷新重试。") }
  }, [userId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    setArticlePage(1)
    setActiveLinkArticleId(null)
  }, [index, keyword])

  const collect = useCallback(async () => {
    const cookies = userId ? loadWechatAnalyticsCookies(userId) : ""
    if (!cookies) {
      setCookieBound(false)
      setError("请先到用户页绑定微信公众号后台 Cookie JSON。")
      return
    }
    setBusy(true)
    setState(previous => ({ ...previous, status: "collecting", message: "正在读取微信后台" }))
    try {
      const response = await collectWechatAnalytics(cookies)
      setSnapshots(previous => [response.snapshot, ...previous.filter(item =>
        item.accountName !== response.snapshot.accountName
        || item.period.start !== response.snapshot.period.start
        || item.period.end !== response.snapshot.period.end
      )])
      setState(response.state)
      setIndex(0)
      setError("")
      toast.success(`已同步 ${response.snapshot.articles.length} 篇文章和 ${response.snapshot.dashboard.daily.length} 天看板数据`)
    } catch (caught) {
      const message = extractErrorMessage(caught, "自动采集失败，请检查微信 Cookie JSON。")
      await load()
      setError(message)
    } finally { setBusy(false) }
  }, [load, userId])
  const updateConfig = (next: WechatAnalyticsRefreshConfig) => {
    if (!userId) return
    saveWechatAnalyticsRefreshConfig(userId, next)
    setConfig(next)
    toast.success(next.enabled ? "已开启页面内定时刷新" : "已暂停定时刷新")
  }
  useEffect(() => {
    if (!config.enabled || !cookieBound || busy) return
    const elapsed = state.lastAttemptAt ? Date.now() - new Date(state.lastAttemptAt).getTime() : Number.POSITIVE_INFINITY
    const delay = Math.max(1000, config.intervalHours * 3600000 - elapsed)
    const timer = window.setTimeout(() => { void collect() }, delay)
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
      toast.success("已保存快照，同一账号和统计窗口不会重复计数")
    } catch { setError("导入失败，请使用浏览器采集的 JSON 快照，并检查日期、人数和文章标识。") }
    finally { setBusy(false) }
  }
  const linkArticle = async (id: string, localArticleId: string) => {
    if (!snapshot) return
    setBusy(true)
    try {
      const saved = await importWechatAnalytics({
        ...snapshot,
        articles: snapshot.articles.map(item => item.id === id
          ? { ...item, localArticleId: localArticleId || null }
          : item),
      })
      setSnapshots(previous => previous.map((item, position) => position === index ? saved : item))
    } catch { toast.error("关联失败，请重试") }
    finally { setBusy(false) }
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
    } catch { setError("任务保存失败，选题和素材仍保留在此页，可以重试。") }
    finally { setBusy(false) }
  }

  return <WorkspaceLayout activePath="/insights" breadcrumb="数据看板">
    <main className="topic-page">
      <div className="ws-page topic-content">
        <header className="ws-page-head">
          <div className="ws-page-head-copy">
            <h1 className="ws-page-title">数据看板</h1>
            <p className="ws-page-sub">同步微信阅读、分享与流量来源表现，按主题筛选高关注文章并生成下一篇选题任务。</p>
          </div>
          <div className="ws-page-actions">
            <a className="topic-header-action" href="https://mp.weixin.qq.com" target="_blank" rel="noreferrer">微信后台<ExternalLink size={14}/></a>
          </div>
        </header>
    <section className="topic-sync" aria-label="微信数据同步">
      <div className={`topic-sync-state topic-sync-state--${state.status}`}><span />
        <strong>{state.status === "collecting" ? "正在同步" : state.status === "failed" ? "同步中断" : state.lastSuccessAt ? `上次同步 ${new Date(state.lastSuccessAt).toLocaleString()}` : "尚未同步"}</strong>
        <small>{state.message || (cookieBound ? "Cookie JSON 已保存在当前浏览器" : "尚未绑定数据 Cookie")}</small>
      </div>
      <div className="topic-sync-controls">
        {cookieBound ? <>
          <label className="topic-switch"><Input type="checkbox" checked={config.enabled} onChange={event => updateConfig({ ...config, enabled: event.target.checked })}/><span />页面内定时刷新</label>
          <label className="topic-interval"><Clock3 size={14}/><SelectField aria-label="自动刷新间隔" value={config.intervalHours} disabled={!config.enabled} onChange={event => updateConfig({ ...config, intervalHours: Number(event.target.value) })}>
            <option value={6}>每 6 小时</option><option value={12}>每 12 小时</option><option value={24}>每天</option><option value={72}>每 3 天</option>
          </SelectField></label>
          <Button variant="primary" disabled={busy} onClick={() => void collect()}><RefreshCw size={16} className={busy ? "topic-spin" : ""}/>{busy ? "同步中" : "立即同步"}</Button>
        </> : <Button variant="primary" onClick={() => navigate("/account")}>绑定数据 Cookie</Button>}
      </div>
    </section>
    {error && <div role="alert" className="topic-error"><span>{error}</span><Button onClick={() => void load()}>重新加载</Button></div>}
    <Collapse className="topic-import" label={<><Upload size={16} />导入离线快照</>}>
      <p>仅在本机浏览器无法连接时使用。快照不应包含 Cookie、登录链接或 Token。</p>
      <div className="topic-import-fields">
        <Input type="file" accept=".json,application/json" aria-label="选择数据快照" onChange={event => {
          const file = event.target.files?.[0]
          if (file && file.size <= 1000000) void file.text().then(setRaw).catch(() => setError("文件读取失败"))
          else if (file) setError("快照文件不能超过 1 MB")
        }}/>
        <Textarea aria-label="数据快照 JSON" value={raw} onChange={event => setRaw(event.target.value)} placeholder="粘贴浏览器采集的 JSON 数据" maxLength={1000000}/>
        <div className="topic-import-actions">
          <Button variant="primary" disabled={busy || !raw.trim()} onClick={() => void importSnapshot()}>保存数据快照</Button>
        </div>
      </div>
    </Collapse>
    {snapshot && analysis ? <>
      <div className="topic-period">
        <div className="topic-period-account"><span>当前账号</span><strong>{snapshot.accountName}</strong></div>
        <label className="topic-period-picker"><span>统计窗口</span><SelectField aria-label="统计窗口" value={index} onChange={event => setIndex(Number(event.target.value))}>{snapshots.map((item, position) => <option key={`${item.accountName}-${item.period.start}-${item.period.end}`} value={position}>{item.accountName} · {item.period.start} — {item.period.end}</option>)}</SelectField></label>
        <span className="topic-collected">采集于 {new Date(snapshot.collectedAt).toLocaleString()}</span>
      </div>
      <section className="topic-dashboard" aria-labelledby="topic-dashboard-title">
        <div className="topic-section-heading">
          <div><h2 id="topic-dashboard-title">账号每日表现</h2><p>数据来自微信内容分析“数据概览”，和文章列表在同一次同步中更新。</p></div>
          <span className="topic-data-window">{dailyMetrics.length ? `${dailyMetrics.length} 天` : "待同步"}</span>
        </div>
        {latestDaily ? <>
          <div className="topic-dashboard-kpis">
            <div className="topic-dashboard-kpi"><strong>{latestDaily.readers.toLocaleString()}</strong><span>最近一天阅读人数</span><small>{latestDaily.date}</small></div>
            <div className="topic-dashboard-kpi"><strong>{dailyTotals.sharers.toLocaleString()}</strong><span>每日分享人数合计</span><small>{dailyMetrics.length} 天日数据相加</small></div>
            <div className="topic-dashboard-kpi"><strong>{dailyTotals.collectors.toLocaleString()}</strong><span>每日收藏人数合计</span><small>{dailyMetrics.length} 天日数据相加</small></div>
            <div className="topic-dashboard-kpi"><strong>{dailyTotals.publishedArticles.toLocaleString()}</strong><span>期间发表篇数</span><small>{snapshot.period.start} 至 {snapshot.period.end}</small></div>
          </div>
          <div className="topic-chart-grid">
            <section className="topic-chart-panel" aria-label="账号每日趋势图">
              <div className="topic-chart-heading"><div><strong>每日趋势</strong><span>阅读人数使用左轴，分享和收藏人数使用右轴</span></div></div>
              <div className="topic-chart-frame">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={dailyChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#eaeae5" strokeDasharray="3 3"/>
                    <XAxis dataKey="label" axisLine={false} tickLine={false} interval="preserveStartEnd" tick={{ fontSize: 11, fill: "#6f6f67" }}/>
                    <YAxis yAxisId="readers" axisLine={false} tickLine={false} width={44} tickFormatter={value => formatCompactNumber(Number(value))} tick={{ fontSize: 11, fill: "#6f6f67" }}/>
                    <YAxis yAxisId="engagement" orientation="right" axisLine={false} tickLine={false} width={36} tickFormatter={value => formatCompactNumber(Number(value))} tick={{ fontSize: 11, fill: "#6f6f67" }}/>
                    <Tooltip cursor={{ fill: "rgba(6, 95, 70, 0.05)" }} contentStyle={{ border: "1px solid #e2e2dc", borderRadius: 10, background: "#ffffff", boxShadow: "0 4px 12px rgba(22,22,20,0.08)", fontSize: 12 }} labelFormatter={label => `日期 ${String(label)}`}/>
                    <Legend wrapperStyle={{ fontSize: 12 }}/>
                    <Bar yAxisId="readers" dataKey="readers" name="阅读人数" fill={CHART_COLORS.readers} radius={[4, 4, 0, 0]} maxBarSize={24}/>
                    <Line yAxisId="engagement" type="monotone" dataKey="sharers" name="分享人数" stroke={CHART_COLORS.sharers} strokeWidth={2} dot={false} activeDot={{ r: 4 }}/>
                    <Line yAxisId="engagement" type="monotone" dataKey="collectors" name="收藏人数" stroke={CHART_COLORS.collectors} strokeWidth={2} dot={false} activeDot={{ r: 4 }}/>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <p className="topic-chart-note">跳转阅读原文人数的每日合计为 {dailyTotals.sourceReaders.toLocaleString()}。跨日读者可能重复，不能把日数据合计当作期间去重人数。</p>
            </section>
            <section className="topic-chart-panel" aria-label="阅读来源分布图">
              <div className="topic-chart-heading"><div><strong>阅读来源</strong><span>各渠道阅读人数在统计窗口内的占比</span></div></div>
              <div className="topic-chart-frame">
                {sourceChartData.length ? <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sourceChartData} layout="vertical" margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                    <CartesianGrid horizontal={false} stroke="#eaeae5" strokeDasharray="3 3"/>
                    <XAxis type="number" domain={[0, 100]} axisLine={false} tickLine={false} tickFormatter={value => `${value}%`} tick={{ fontSize: 11, fill: "#6f6f67" }}/>
                    <YAxis type="category" dataKey="name" width={72} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#363632" }}/>
                    <Tooltip cursor={{ fill: "rgba(6, 95, 70, 0.05)" }} contentStyle={{ border: "1px solid #e2e2dc", borderRadius: 10, background: "#ffffff", boxShadow: "0 4px 12px rgba(22,22,20,0.08)", fontSize: 12 }}/>
                    <Bar dataKey="percent" name="阅读人数占比" fill={CHART_COLORS.sources} radius={[0, 4, 4, 0]} maxBarSize={20}/>
                  </BarChart>
                </ResponsiveContainer> : <div className="topic-chart-empty">本次同步没有返回阅读来源。</div>}
              </div>
            </section>
          </div>
        </> : <div className="topic-dashboard-empty"><BarChart3 size={28}/><div><strong>重新同步后显示账号趋势</strong><span>旧快照没有每日看板数据，文章记录仍可继续使用。</span></div><Button variant="primary" disabled={busy} onClick={() => cookieBound ? void collect() : navigate("/account")}>{cookieBound ? "同步看板数据" : "绑定数据 Cookie"}</Button></div>}
      </section>
      <section className="topic-article-overview" aria-labelledby="topic-articles-title">
        <div className="topic-section-heading">
          <div><h2 id="topic-articles-title">文章表现</h2></div>
        </div>
        <div className="topic-article-facts">
          <div><BookOpen size={18}/><strong>{snapshot.articles.length}</strong><span>{snapshot.collection.complete ? "篇完整列表" : "篇已采集"}</span></div>
          <div><BarChart3 size={18}/><strong>{snapshot.trafficSources.find(item => item.name === "推荐")?.percent.toFixed(1) ?? "—"}<small>%</small></strong><span>推荐流量占比</span></div>
          <div><Sparkles size={18}/><strong>{ranked.filter(item => item.band === "high").length}<small> / </small>{ranked.filter(item => item.band === "low").length}</strong><span>高关注 / 低关注</span></div>
          <div className="topic-metric-note"><Info size={18}/><p>文章阅读人数包含旧文继续获得的阅读。高低关注只表示同一窗口内的相对位置，不同文章的读者可能重叠，也不能据此认定某种句式有效。</p></div>
        </div>
      </section>
      <section className="topic-workspace">
        <div className="topic-evidence">
          <div className="topic-evidence-heading"><h2>历史文章</h2></div>
          <label className="topic-search"><Search size={18}/><Input value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="按主题筛选，例如：保研、校园跑" aria-label="主题关键词"/></label>
          <p className="topic-note">{analysis.articles.length} 篇匹配 · 期间阅读人数中位数 {analysis.medianReaders?.toLocaleString() ?? "—"} · {analysis.olderArticles} 篇在统计窗口前发布</p>
          <div className="topic-table-wrap"><table><thead><tr><th>文章 / 关联工作台稿件</th><th>相对位置</th><th>发布日期</th><th>期间阅读人数</th></tr></thead><tbody>
            {pagedAnalysisArticles.map(item => <tr key={item.id}><td><strong>{item.title}</strong>
              <div
                className="topic-article-linker"
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    setActiveLinkArticleId(null)
                    setDraftQuery("")
                  }
                }}
              >
                <Button variant="plain"
                  type="button"
                  className="topic-article-link-trigger"
                  disabled={busy}
                  aria-haspopup="listbox"
                  aria-expanded={activeLinkArticleId === item.id}
                  onClick={() => {
                    setActiveLinkArticleId(current => current === item.id ? null : item.id)
                    setDraftQuery("")
                  }}
                >
                  <Link2 size={13}/>
                  <span>{item.localArticleId
                    ? drafts.find(draft => draft.id === item.localArticleId)?.title || "已关联稿件"
                    : "关联工作台稿件"}</span>
                  <ChevronDown size={13}/>
                </Button>
                {activeLinkArticleId === item.id && <div className="topic-article-link-popover">
                  <label><Search size={14}/><Input
                    autoFocus
                    value={draftQuery}
                    onChange={event => setDraftQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === "Escape") {
                        setActiveLinkArticleId(null)
                        setDraftQuery("")
                      }
                    }}
                    placeholder="搜索标题或文章编号"
                    aria-label={`搜索要关联的稿件：${item.title}`}
                  />{draftQuery && <Button variant="plain" type="button" aria-label="清除稿件搜索" onClick={() => setDraftQuery("")}><X size={13}/></Button>}</label>
                  <div role="listbox" aria-label="可关联的工作台稿件">
                    {item.localArticleId && <Button variant="plain" type="button" role="option" aria-selected="false" onClick={() => void chooseLinkedArticle(item.id, "")}>取消关联</Button>}
                    {matchingDrafts.map(draft => <Button variant="plain"
                      type="button"
                      role="option"
                      aria-selected={draft.id === item.localArticleId}
                      key={draft.id}
                      onClick={() => void chooseLinkedArticle(item.id, draft.id)}
                    ><span>{draft.title}</span><small>{draft.id}</small></Button>)}
                    {!matchingDrafts.length && <p>没有匹配的稿件</p>}
                  </div>
                  {drafts.length > DRAFT_SEARCH_LIMIT && !draftQuery && <small>输入标题可以继续查找其余 {drafts.length - DRAFT_SEARCH_LIMIT} 篇</small>}
                </div>}
              </div>
              {item.localArticleId && <a href={`${articleEditorUrl(item.localArticleId, {
                title: drafts.find(draft => draft.id === item.localArticleId)?.title,
              })}?tab=analysis`}>查看写作取舍 ↗</a>}
            </td><td><span className={`topic-band topic-band--${item.band}`}>{item.band === "high" ? "高关注" : item.band === "low" ? "低关注" : "中段"}</span><small>第 {item.rank}/{snapshot.articles.length}</small></td><td>{item.publishedAt}</td><td>{item.reads.toLocaleString()}<small>后台占比 {item.shareOfReads}%</small></td></tr>)}
          </tbody></table></div>
          {analysis.articles.length > ARTICLE_PAGE_SIZE && <nav className="topic-pagination" aria-label="历史文章分页">
            <Button disabled={articlePage === 1} onClick={() => setArticlePage(current => Math.max(1, current - 1))}>上一页</Button>
            <span>第 {articlePage} / {articlePageCount} 页 · 共 {analysis.articles.length} 篇</span>
            <Button disabled={articlePage === articlePageCount} onClick={() => setArticlePage(current => Math.min(articlePageCount, current + 1))}>下一页</Button>
          </nav>}
          {!analysis.articles.length && <p className="topic-filter-empty">没有匹配的标题，换一个关键词试试。</p>}
          <p className="topic-note">{analysis.observation} 下一次对比应固定发布后的观察时长，并记录账号体量和流量来源。</p>
        </div>
        <aside className="topic-brief"><h2>选题任务</h2>
          <label>我想回答的问题<Input value={question} maxLength={200} onChange={event => setQuestion(event.target.value)} placeholder="写下一个读者真的关心的问题"/></label>
          <label>已有线索与待补资料<Textarea value={materials} maxLength={10000} onChange={event => setMaterials(event.target.value)} placeholder="原始公告链接、亲身经历、可采访的人、需要核对的数据…"/></label>
          <Button variant="primary" disabled={busy || !question.trim() || !analysis.articles.length} onClick={() => void createBrief()}>保存为选题任务 <ArrowRight size={16}/></Button>
          <small>会保存本次筛选的观察依据和素材缺口，下一步继续收集素材。</small>
        </aside>
      </section>
    </> : <div className="topic-empty">
      <img className="topic-empty-img" src="/assets/ui/empty-desk.webp" alt="" aria-hidden="true" />
      <h2>暂无文章数据</h2>
      <p>同步微信数据或导入离线快照，即可按主题筛选文章并整理选题。</p>
    </div>}
      </div>
    </main>
  </WorkspaceLayout>
}
