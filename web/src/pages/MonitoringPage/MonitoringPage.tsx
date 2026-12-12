import Button from "../../components/Button/Button"
import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Activity, CheckCircle2, Zap, TrendingUp, RefreshCw } from 'lucide-react'
import axios, { AxiosError } from 'axios'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import './MonitoringPage.css'

type MonitoringTab = 'logs' | 'metrics' | 'alerts' | 'health'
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
  { id: 'logs', label: '日志', icon: Activity },
  { id: 'alerts', label: '告警', icon: AlertCircle },
  { id: 'health', label: '健康检查', icon: Zap },
]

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
              <p className="ws-page-sub">检查请求耗时、错误率、运行日志与服务健康状态。</p>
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
