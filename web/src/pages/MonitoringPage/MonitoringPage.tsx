import Button from "../../components/Button/Button"
import { Input } from "../../components/FormControls/FormControls"
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Activity, CheckCircle2, Zap, TrendingUp, RefreshCw, Video, ExternalLink } from 'lucide-react'
import axios, { AxiosError } from 'axios'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import { getAnalyticsStatus } from '../../utils/analytics'
import './MonitoringPage.css'

type MonitoringTab = 'logs' | 'metrics' | 'alerts' | 'health' | 'replay'
type LogLevelFilter = 'ALL' | 'ERROR' | 'WARN' | 'INFO'

interface LogEntry {
  timestamp: string
  level: string
  module: string
  message: string
  data?: unknown
}

interface EndpointMetric {
  count: number
  totalDuration?: number
  avgDuration: number
  minDuration: number
  maxDuration: number
  errors: number
}

interface SlowQuery {
  endpoint: string
  duration: number
  timestamp?: string
  statusCode?: number
}

interface MonitoringMetrics {
  summary: {
    totalRequests: number
    recentRequests: number
    recentErrors?: number
    avgDuration: string
    errorRate: string
    timestamp?: string
  }
  byEndpoint: Record<string, EndpointMetric>
  slowQueries: SlowQuery[]
}

interface HealthStatus {
  status: string
  uptime: string
  memory: Record<string, string | number>
  timestamp?: string
}

interface Alert {
  level: string
  type: string
  message: string
  timestamp: string
}

const MONITORING_TABS: ReadonlyArray<{ id: MonitoringTab; label: string; icon: typeof TrendingUp }> = [
  { id: 'metrics', label: '性能指标', icon: TrendingUp },
  { id: 'replay', label: '会话回放', icon: Video },
  { id: 'logs', label: '日志', icon: Activity },
  { id: 'alerts', label: '告警', icon: AlertCircle },
  { id: 'health', label: '健康检查', icon: Zap },
]

const EMBED_STORAGE_KEY = 'dashy_posthog_embed_url'
const PROJECT_ID_STORAGE_KEY = 'dashy_posthog_project_id'

const FUNNEL_EVENTS: ReadonlyArray<{ name: string; desc: string }> = [
  { name: 'auth_login_succeeded / auth_register_succeeded', desc: '用户登录与注册转化' },
  { name: 'radar_searched / radar_topic_adopted', desc: '选题雷达搜索与一键采纳建稿' },
  { name: 'article_generate_started', desc: '发起生文（含 Agent/直接写作、视角、配图模式、素材字数分桶）' },
  { name: 'article_generate_completed / article_generate_failed', desc: '生文完成耗时/质量分，或失败错误分类（含安全检查拦截）' },
  { name: 'article_candidate_applied / article_saved', desc: '采纳候选稿与编辑器保存' },
  { name: 'article_published', desc: '发布至微信草稿箱 / 今日头条 / 小红书（含成功与失败）' },
  { name: 'client_error_captured', desc: '前端未捕获异常与 Promise 报错自动上报' },
]

function normalizePosthogEmbedUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return ''
    if (!/(?:^|\.)posthog\.com$/i.test(parsed.hostname)) return ''
    if (parsed.pathname.startsWith('/shared/')) {
      parsed.pathname = parsed.pathname.replace(/^\/shared\//, '/embedded/')
    }
    if (!parsed.pathname.startsWith('/embedded/')) return ''
    return parsed.href
  } catch {
    return ''
  }
}

const LOG_LEVEL_FILTERS: ReadonlyArray<LogLevelFilter> = ['ALL', 'ERROR', 'WARN', 'INFO']

export default function MonitoringPage() {
  const [activeTab, setActiveTab] = useState<MonitoringTab>('metrics')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [metrics, setMetrics] = useState<MonitoringMetrics | null>(null)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [logFilter, setLogFilter] = useState<LogLevelFilter>('ALL')
  // 401 后停掉自动刷新，避免每 10s 一次的噪声请求
  const [authFailed, setAuthFailed] = useState(false)
  const analyticsStatus = useMemo(() => getAnalyticsStatus(), [])
  const [projectIdInput, setProjectIdInput] = useState(() => (
    analyticsStatus.posthogProjectId || localStorage.getItem(PROJECT_ID_STORAGE_KEY) || ''
  ))
  const [embedUrlInput, setEmbedUrlInput] = useState(() => localStorage.getItem(EMBED_STORAGE_KEY) || '')
  const [embedError, setEmbedError] = useState('')
  const activeEmbedUrl = useMemo(() => normalizePosthogEmbedUrl(embedUrlInput), [embedUrlInput])
  const effectiveProjectId = projectIdInput.trim() || analyticsStatus.posthogProjectId
  const posthogProjectBase = effectiveProjectId
    ? `${analyticsStatus.posthogAppOrigin}/project/${encodeURIComponent(effectiveProjectId)}`
    : analyticsStatus.posthogAppOrigin

  const saveEmbedUrl = () => {
    const trimmed = embedUrlInput.trim()
    if (!trimmed) {
      localStorage.removeItem(EMBED_STORAGE_KEY)
      setEmbedError('')
      return
    }
    const normalized = normalizePosthogEmbedUrl(trimmed)
    if (!normalized) {
      setEmbedError('请输入 PostHog 的共享链接（以 https://us.posthog.com/shared/ 或 /embedded/ 开头）')
      return
    }
    setEmbedError('')
    setEmbedUrlInput(normalized)
    localStorage.setItem(EMBED_STORAGE_KEY, normalized)
  }

  const handleProjectIdChange = (value: string) => {
    const clean = value.replace(/[^\d]/g, '').slice(0, 12)
    setProjectIdInput(clean)
    if (clean) localStorage.setItem(PROJECT_ID_STORAGE_KEY, clean)
    else localStorage.removeItem(PROJECT_ID_STORAGE_KEY)
  }

  // 401 检测：未登录或 token 失效时不再继续轮询
  const handleError = useCallback((error: unknown, label: string) => {
    if (error instanceof AxiosError && error.response?.status === 401) {
      setAuthFailed(true)
    }
    console.error(`${label}失败:`, error)
  }, [])

  // 获取日志（依赖全局 axios 拦截器自动注入 Authorization）
  const fetchLogs = useCallback(async () => {
    setLoading(true)
    try {
      const response = await axios.get<{ data: { logs: LogEntry[] } }>('/api/monitoring/logs?lines=100')
      setLogs(response.data.data.logs)
    } catch (error) {
      handleError(error, '获取日志')
    }
    setLoading(false)
  }, [handleError])

  // 获取性能指标
  const fetchMetrics = useCallback(async () => {
    setLoading(true)
    try {
      const response = await axios.get<{ data: MonitoringMetrics }>('/api/monitoring/metrics')
      setMetrics(response.data.data)
    } catch (error) {
      handleError(error, '获取性能指标')
    }
    setLoading(false)
  }, [handleError])

  // 获取告警
  const fetchAlerts = useCallback(async () => {
    setLoading(true)
    try {
      const response = await axios.get<{ data: { alerts: Alert[] } }>('/api/monitoring/alerts')
      setAlerts(response.data.data.alerts)
    } catch (error) {
      handleError(error, '获取告警')
    }
    setLoading(false)
  }, [handleError])

  // 获取健康状态
  const fetchHealth = useCallback(async () => {
    setLoading(true)
    try {
      const response = await axios.get<{ data: HealthStatus }>('/api/monitoring/health')
      setHealth(response.data.data)
    } catch (error) {
      handleError(error, '获取健康状态')
    }
    setLoading(false)
  }, [handleError])

  // 重置指标
  const resetMetrics = async () => {
    if (!window.confirm('确定要重置性能指标吗？')) return
    try {
      await axios.post('/api/monitoring/metrics/reset', {})
      void fetchMetrics()
    } catch (error) {
      handleError(error, '重置指标')
    }
  }

  // 初始加载和定时刷新（401 后不再轮询）
  useEffect(() => {
    if (authFailed) return

    const tick = () => {
      if (activeTab === 'logs') void fetchLogs()
      else if (activeTab === 'metrics') void fetchMetrics()
      else if (activeTab === 'alerts') void fetchAlerts()
      else if (activeTab === 'health') void fetchHealth()
    }

    tick()
    const interval = setInterval(tick, 10000)
    return () => clearInterval(interval)
  }, [activeTab, authFailed, fetchAlerts, fetchHealth, fetchLogs, fetchMetrics])

  const filteredLogs = logs.filter(log => {
    if (logFilter === 'ALL') return true
    return log.level === logFilter
  })

  const endpointEntries = Object.entries(metrics?.byEndpoint ?? {})
  const slowQueries = metrics?.slowQueries ?? []
  const memoryEntries = Object.entries(health?.memory ?? {})

  return (
    <WorkspaceLayout activePath="/monitoring" breadcrumb="系统监控">
      <div className="monitoring-page">
        <div className="ws-page monitoring-container">
          {/* 页面标题 */}
          <header className="ws-page-head monitoring-header">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">系统监控</h1>
            </div>
          </header>

          {authFailed && (
            <div className="monitoring-auth-alert" role="alert">
              <AlertCircle size={16} />
              <span>未登录或登录已失效，已停止自动刷新。请重新登录后再访问监控面板。</span>
            </div>
          )}

          {/* 标签页导航 */}
          <div className="monitoring-tabs" role="tablist" aria-label="监控视图">
            {MONITORING_TABS.map(tab => (
              <Button
                variant="plain"
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`monitoring-tab ${activeTab === tab.id ? 'active' : ''}`}
              >
                <tab.icon size={16} />
                {tab.label}
              </Button>
            ))}
          </div>

          {/* 加载状态 */}
          {loading && (
            <div className="monitoring-loading" role="status">
              <RefreshCw size={22} />
              <span>加载监控数据...</span>
            </div>
          )}

          {/* 性能指标标签页 */}
          {activeTab === 'metrics' && metrics && !loading && (
            <div className="monitoring-section">
              {/* 摘要卡片 */}
              <div className="monitoring-summary-grid">
                <div className="monitoring-summary-card">
                  <div className="monitoring-summary-label">总请求数</div>
                  <p className="monitoring-summary-value">{metrics.summary.totalRequests}</p>
                </div>
                <div className="monitoring-summary-card">
                  <div className="monitoring-summary-label">最近 1 小时</div>
                  <p className="monitoring-summary-value">{metrics.summary.recentRequests}</p>
                </div>
                <div className="monitoring-summary-card">
                  <div className="monitoring-summary-label">平均响应时间</div>
                  <p className="monitoring-summary-value">{metrics.summary.avgDuration}</p>
                </div>
                <div className="monitoring-summary-card">
                  <div className="monitoring-summary-label">错误率</div>
                  <p className={`monitoring-summary-value ${
                    parseFloat(metrics.summary.errorRate) > 5 ? 'error' : 'success'
                  }`}>
                    {metrics.summary.errorRate}
                  </p>
                </div>
              </div>

              {/* 端点统计 */}
              <div className="monitoring-card">
                <div className="monitoring-card-header">
                  <h2 className="monitoring-card-title">端点统计</h2>
                  <span className="monitoring-card-badge">{endpointEntries.length} 个端点</span>
                </div>
                {endpointEntries.length > 0 ? (
                  <div className="monitoring-endpoints-grid">
                    {endpointEntries.map(([endpoint, data]) => (
                      <div key={endpoint} className="monitoring-endpoint-item">
                        <div className="monitoring-endpoint-header">
                          <span className="monitoring-endpoint-name">{endpoint}</span>
                          {data.errors > 0 && (
                            <span className="monitoring-endpoint-error-badge">{data.errors} 错误</span>
                          )}
                        </div>
                        <div className="monitoring-endpoint-stats">
                          <div className="monitoring-endpoint-stat">
                            <span className="monitoring-stat-label">请求数</span>
                            <span className="monitoring-stat-value">{data.count}</span>
                          </div>
                          <div className="monitoring-endpoint-stat">
                            <span className="monitoring-stat-label">平均时间</span>
                            <span className="monitoring-stat-value">{data.avgDuration}ms</span>
                          </div>
                          <div className="monitoring-endpoint-stat">
                            <span className="monitoring-stat-label">最小/最大</span>
                            <span className="monitoring-stat-value">{data.minDuration}ms / {data.maxDuration}ms</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="monitoring-empty-inline">暂无端点调用记录</div>
                )}
              </div>

              {/* 慢查询 */}
              {slowQueries.length > 0 && (
                <div className="monitoring-card">
                  <div className="monitoring-card-header">
                    <h2 className="monitoring-card-title">慢查询（&gt;1s）</h2>
                    <span className="monitoring-card-badge monitoring-card-badge--warn">{slowQueries.length} 条</span>
                  </div>
                  <div className="monitoring-slow-list">
                    {slowQueries.map((query, idx) => (
                      <div key={idx} className="monitoring-slow-item">
                        <span className="monitoring-slow-endpoint">{query.endpoint}</span>
                        <span className="monitoring-slow-duration">{query.duration}ms</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 右对齐操作栏 */}
              <div className="monitoring-section-footer">
                <Button variant="danger" onClick={() => void resetMetrics()} className="monitoring-reset-btn">
                  <RefreshCw size={15} />
                  重置指标
                </Button>
              </div>
            </div>
          )}

          {/* 日志标签页 */}
          {activeTab === 'logs' && !loading && (
            <div className="monitoring-section">
              {/* 日志过滤 */}
              <div className="monitoring-filters">
                {LOG_LEVEL_FILTERS.map(level => (
                  <Button
                    variant="plain"
                    key={level}
                    aria-pressed={logFilter === level}
                    onClick={() => setLogFilter(level)}
                    className={`monitoring-filter-btn ${logFilter === level ? 'active' : ''}`}
                  >
                    {level}
                  </Button>
                ))}
              </div>

              {/* 日志列表 */}
              <div className="monitoring-card">
                <div className="monitoring-logs-container">
                  {filteredLogs.length === 0 ? (
                    <div className="monitoring-empty-inline">当前筛选条件下暂无日志记录</div>
                  ) : (
                    filteredLogs.map((log, idx) => {
                      const levelClass = log.level.toLowerCase()
                      return (
                        <div
                          key={idx}
                          className={`monitoring-log-item monitoring-log-row ${levelClass}`}
                        >
                          <div className="monitoring-log-header">
                            <span className="monitoring-log-timestamp">{log.timestamp}</span>
                            <span className={`monitoring-log-level ${levelClass}`}>
                              {log.level}
                            </span>
                          </div>
                          <div className="monitoring-log-message">
                            <span className="monitoring-log-module">[{log.module}]</span> {log.message}
                          </div>
                          {Boolean(log.data) && (
                            <pre className="monitoring-log-data">
                              {JSON.stringify(log.data, null, 2)}
                            </pre>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 告警标签页 */}
          {activeTab === 'alerts' && !loading && (
            <div className="monitoring-section">
              {alerts.length === 0 ? (
                <div className="monitoring-alert-empty">
                  <span className="monitoring-alert-empty-pill">
                    <CheckCircle2 size={16} />
                    系统运行正常，无告警
                  </span>
                  <p>错误率、慢查询与堆内存使用均在安全阈值内。</p>
                </div>
              ) : (
                <div className="monitoring-alerts-container">
                  {alerts.map((alert, idx) => (
                    <div
                      key={idx}
                      className={`monitoring-alert-item ${alert.level}`}
                    >
                      <div className="monitoring-alert-icon">
                        <AlertCircle size={18} />
                      </div>
                      <div className="monitoring-alert-content">
                        <div className="monitoring-alert-top">
                          <span className="monitoring-alert-message">{alert.message}</span>
                          <span className={`monitoring-alert-pill ${alert.level}`}>
                            {alert.level.toUpperCase()}
                          </span>
                        </div>
                        <div className="monitoring-alert-timestamp">{alert.timestamp}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 会话回放与埋点标签页 */}
          {activeTab === 'replay' && (
            <div className="monitoring-section">
              <div className="monitoring-card">
                <div className="monitoring-replay-head">
                  <div>
                    <h2 className="monitoring-card-title">用户会话回放与行为埋点</h2>
                    <p className="monitoring-replay-sub">
                      已集成 PostHog（事件漏斗 + 遮罩会话回放）与 Microsoft Clarity（热力图 + 录像）。所有 API Key、Cookie 与密码输入框默认全局遮罩。
                    </p>
                  </div>
                  <div className="monitoring-replay-badges">
                    <span className={`monitoring-replay-badge ${analyticsStatus.posthogEnabled ? 'is-on' : ''}`}>
                      PostHog：{analyticsStatus.posthogEnabled ? '已启用' : '待配置 VITE_POSTHOG_KEY'}
                    </span>
                    <span className={`monitoring-replay-badge ${analyticsStatus.clarityEnabled ? 'is-on' : ''}`}>
                      Clarity：{analyticsStatus.clarityEnabled ? '运行中' : '已挂载'}
                    </span>
                  </div>
                </div>

                <div className="monitoring-replay-project-row">
                  <label htmlFor="posthog-project-id">PostHog 项目 ID</label>
                  <Input
                    id="posthog-project-id"
                    value={projectIdInput}
                    onChange={e => handleProjectIdChange(e.target.value)}
                    placeholder="例如 831565（用于一键直达项目回放页）"
                  />
                </div>

                <div className="monitoring-replay-links">
                  <a className="monitoring-replay-link" href={`${posthogProjectBase}/replay/home`} target="_blank" rel="noreferrer">
                    <div>
                      <strong>PostHog 会话回放</strong>
                      <span>查看用户完整操作录像、控制台日志与报错现场</span>
                    </div>
                    <ExternalLink size={16} />
                  </a>
                  <a className="monitoring-replay-link" href={`${posthogProjectBase}/activity/explore`} target="_blank" rel="noreferrer">
                    <div>
                      <strong>PostHog 实时埋点活动</strong>
                      <span>按事件与用户筛选生成、采纳、发布全链路</span>
                    </div>
                    <ExternalLink size={16} />
                  </a>
                  <a className="monitoring-replay-link" href={`${posthogProjectBase}/error_tracking`} target="_blank" rel="noreferrer">
                    <div>
                      <strong>PostHog 前端错误追踪</strong>
                      <span>排查线上 JS 异常与接口报错</span>
                    </div>
                    <ExternalLink size={16} />
                  </a>
                  <a className="monitoring-replay-link" href={`https://clarity.microsoft.com/projects/view/${analyticsStatus.clarityProjectId}/impressions`} target="_blank" rel="noreferrer">
                    <div>
                      <strong>Microsoft Clarity 回放与热力图</strong>
                      <span>免费点击热力图、滚动深度与国内直连回放</span>
                    </div>
                    <ExternalLink size={16} />
                  </a>
                </div>
              </div>

              <div className="monitoring-card">
                <h2 className="monitoring-card-title">在 Dashy 内直接查看（PostHog 共享看板 / 单条回放嵌入）</h2>
                <p className="monitoring-replay-sub">
                  在 PostHog 的任意仪表盘或单条会话回放右上角点击 <b>Share → Enable public sharing</b>，把生成的 <code>https://us.posthog.com/shared/...</code> 链接粘贴到下方，即可直接在 Dashy 页面内实时查看：
                </p>
                <div className="monitoring-replay-embed-form">
                  <Input
                    value={embedUrlInput}
                    onChange={e => setEmbedUrlInput(e.target.value)}
                    placeholder="粘贴 https://us.posthog.com/shared/... 或 /embedded/... 链接"
                  />
                  <Button variant="primary" onClick={saveEmbedUrl}>保存并加载</Button>
                </div>
                {embedError && <p className="monitoring-replay-error">{embedError}</p>}
                {activeEmbedUrl && (
                  <div className="monitoring-replay-frame-wrap">
                    <iframe
                      title="PostHog 嵌入视图"
                      src={activeEmbedUrl}
                      className="monitoring-replay-frame"
                      allowFullScreen
                    />
                  </div>
                )}
              </div>

              <div className="monitoring-card">
                <h2 className="monitoring-card-title">已接入核心业务埋点事件</h2>
                <div className="monitoring-replay-events">
                  {FUNNEL_EVENTS.map(item => (
                    <div key={item.name} className="monitoring-replay-event-row">
                      <code>{item.name}</code>
                      <span>{item.desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 健康检查标签页 */}
          {activeTab === 'health' && health && !loading && (
            <div className="monitoring-section">
              <div className="monitoring-card">
                <h2 className="monitoring-card-title">系统状态</h2>
                <div className="monitoring-health-grid">
                  <div className="monitoring-health-item">
                    <span className="monitoring-health-label">运行时间</span>
                    <span className="monitoring-health-value">{health.uptime}</span>
                  </div>
                  <div className="monitoring-health-item">
                    <span className="monitoring-health-label">状态</span>
                    <span className="monitoring-health-status">
                      <CheckCircle2 size={14} />
                      {health.status}
                    </span>
                  </div>
                </div>
              </div>

              <div className="monitoring-card">
                <h2 className="monitoring-card-title">内存使用</h2>
                <div className="monitoring-health-grid">
                  {memoryEntries.map(([key, value]) => (
                    <div key={key} className="monitoring-health-item">
                      <span className="monitoring-health-label">{key}</span>
                      <span className="monitoring-health-value">{value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </WorkspaceLayout>
  )
}
