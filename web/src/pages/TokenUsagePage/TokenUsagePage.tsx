/**
 * Token 用量统计面板 /token-usage
 * Penpot 1:1 布局：统一 3 列 KPI 条 + 每日用量双柱图/统计范围 + 用途明细 5 列表
 */
import { useEffect, useMemo, useState } from "react"
import { BarChart3, RefreshCw } from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Select, SelectField } from "../../components/FormControls/FormControls"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import { fetchJson } from "../../utils/apiHelpers"
import "./TokenUsagePage.css"

interface ByOperation {
  operation: string
  model: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  call_count: number
}

interface ByDay {
  day: string
  total_tokens: number
  call_count: number
  input_tokens?: number
  output_tokens?: number
}

interface Totals {
  input_tokens: number
  output_tokens: number
  total_tokens: number
  call_count: number
  active_days: number
}

interface UsageData {
  days: number
  byOperation: ByOperation[]
  byDay: ByDay[]
  totals: Totals | null
}

interface DailyBarRow {
  day: string
  label: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  call_count: number
  estimatedSplit: boolean
}

interface DailyTooltipEntry {
  payload?: DailyBarRow
}

interface DailyTooltipProps {
  active?: boolean
  payload?: DailyTooltipEntry[]
}

const RANGE_OPTIONS = [
  { value: "7", label: "最近 7 天" },
  { value: "30", label: "最近 30 天" },
  { value: "365", label: "全部" },
] as const

const OP_META: Record<string, { label: string; category: string }> = {
  generate: { label: "候选稿生成", category: "写作" },
  stream: { label: "流式写作", category: "写作" },
  outline: { label: "生成大纲", category: "写作" },
  analyze: { label: "审稿分析", category: "写作" },
  review: { label: "审稿", category: "写作" },
  refine: { label: "素材整理", category: "素材" },
  materials: { label: "素材生成", category: "素材" },
  style: { label: "风格分析", category: "排版" },
  cover: { label: "生成封面", category: "配图" },
}

const CHART_COLORS = {
  input: "#065f46",
  output: "#a7f3d0",
}

const PRICE_IN = 5   // $5 / 1M input
const PRICE_OUT = 15 // $15 / 1M output

function getOpMeta(op: string): { label: string; category: string } {
  return OP_META[op] ?? { label: op, category: "模型调用" }
}

function fmtNum(n: number): string {
  if (!n) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)} K`
  return n.toLocaleString()
}

function fmtAxisNum(n: number): string {
  if (!n) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} M`
  if (n >= 1_000) return `${Math.round(n / 1_000)} K`
  return String(n)
}

function fmtAxisDay(day: string): string {
  const parts = day.split("-")
  if (parts.length !== 3) return day
  return `${parts[1]}/${parts[2]}`
}

function fmtCnDate(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function fmtIsoCnDate(iso: string): string {
  const parts = iso.split("-")
  if (parts.length !== 3) return iso
  return `${parseInt(parts[1], 10)} 月 ${parseInt(parts[2], 10)} 日`
}

function pctDecimal(part: number, total: number): string {
  if (!total) return "0.0"
  return ((part / total) * 100).toFixed(1)
}

function DailyUsageTooltip({ active, payload }: DailyTooltipProps) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null
  return (
    <div className="tu-tooltip">
      <div className="tu-tt-date">{row.day}</div>
      <div className="tu-tt-row">
        <span>
          <i className="tu-tt-dot" style={{ background: CHART_COLORS.input }} />
          输入{row.estimatedSplit ? " (估算)" : ""}
        </span>
        <strong>{fmtNum(row.input_tokens)}</strong>
      </div>
      <div className="tu-tt-row">
        <span>
          <i className="tu-tt-dot" style={{ background: CHART_COLORS.output }} />
          输出{row.estimatedSplit ? " (估算)" : ""}
        </span>
        <strong>{fmtNum(row.output_tokens)}</strong>
      </div>
      <div className="tu-tt-row tu-tt-row--divider">
        <span>总计</span>
        <strong>{fmtNum(row.total_tokens)}</strong>
      </div>
      <div className="tu-tt-row">
        <span>调用</span>
        <strong>{row.call_count} 次</strong>
      </div>
    </div>
  )
}

export default function TokenUsagePage() {
  const [data, setData] = useState<UsageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [days, setDays] = useState(30)
  const [selectedModel, setSelectedModel] = useState("all")

  useEffect(() => {
    let active = true
    setLoading(true)
    fetchJson<UsageData>(`/api/settings/token-usage?days=${days}`)
      .then(json => {
        if (!active) return
        setData(json)
        setSelectedModel("all")
      })
      .catch(() => {
        if (!active) return
        setData(null)
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [days])

  const totals = data?.totals ?? null
  const hasUsage = Boolean(totals?.call_count)

  // 可选模型列表
  const modelList = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of data?.byOperation ?? []) {
      map.set(row.model, (map.get(row.model) ?? 0) + row.total_tokens)
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([model]) => model)
  }, [data?.byOperation])

  // 按用途聚合（支持模型筛选）
  const opList = useMemo(() => {
    const filtered = (data?.byOperation ?? []).filter(
      row => selectedModel === "all" || row.model === selectedModel,
    )
    const merged: Record<string, ByOperation> = {}
    for (const row of filtered) {
      if (!merged[row.operation]) {
        merged[row.operation] = { ...row }
      } else {
        merged[row.operation].input_tokens += row.input_tokens
        merged[row.operation].output_tokens += row.output_tokens
        merged[row.operation].total_tokens += row.total_tokens
        merged[row.operation].call_count += row.call_count
      }
    }
    return Object.values(merged).sort((a, b) => b.total_tokens - a.total_tokens)
  }, [data?.byOperation, selectedModel])

  const totalTokens = totals?.total_tokens ?? 0
  const tableTotalTokens = useMemo(
    () => opList.reduce((sum, item) => sum + item.total_tokens, 0),
    [opList],
  )
  const topOp = opList[0] ?? null

  // 每日双柱图数据（若后端未按天拆分输入/输出，则按同期真实输入/输出占比拆分并在 Tooltip 标注）
  const chartData = useMemo<DailyBarRow[]>(() => {
    const inputRatio =
      totals && totals.total_tokens > 0
        ? totals.input_tokens / totals.total_tokens
        : 0.67
    return (data?.byDay ?? []).map(d => {
      const hasExactSplit =
        typeof d.input_tokens === "number" && typeof d.output_tokens === "number"
      const inputTokens = hasExactSplit
        ? (d.input_tokens ?? 0)
        : Math.round(d.total_tokens * inputRatio)
      const outputTokens = hasExactSplit
        ? (d.output_tokens ?? 0)
        : Math.max(0, d.total_tokens - inputTokens)
      return {
        day: d.day,
        label: fmtAxisDay(d.day),
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: d.total_tokens,
        call_count: d.call_count,
        estimatedSplit: !hasExactSplit,
      }
    })
  }, [data?.byDay, totals])

  // 统计起止日期
  const { startDateLabel, endDateLabel } = useMemo(() => {
    const dayRows = data?.byDay ?? []
    if (dayRows.length > 0) {
      return {
        startDateLabel: fmtIsoCnDate(dayRows[0].day),
        endDateLabel: fmtIsoCnDate(dayRows[dayRows.length - 1].day),
      }
    }
    const end = new Date()
    const start = new Date(end.getTime() - (days - 1) * 86400000)
    return {
      startDateLabel: fmtCnDate(start),
      endDateLabel: fmtCnDate(end),
    }
  }, [data?.byDay, days])

  const costTotal =
    ((totals?.input_tokens ?? 0) / 1e6) * PRICE_IN +
    ((totals?.output_tokens ?? 0) / 1e6) * PRICE_OUT
  const costDisplay = costTotal < 0.01 ? "< $0.01" : `$${costTotal.toFixed(2)}`

  return (
    <WorkspaceLayout activePath="/token-usage" breadcrumb="Token 用量">
      <div className="tu-root">
        <div className="ws-page tu-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">Token 用量</h1>
              <p className="ws-page-sub">按时间和用途核对模型消耗。</p>
            </div>
            <div className="ws-page-actions">
              <div className="tu-range-picker">
                <Select
                  label="选择统计周期"
                  value={String(days)}
                  onValueChange={value => setDays(Number(value))}
                  options={RANGE_OPTIONS}
                />
              </div>
            </div>
          </header>

          {loading && (
            <div className="tu-loading">
              <RefreshCw size={17} className="tu-spin" />
              正在加载用量数据…
            </div>
          )}

          {!loading && data && !hasUsage && (
            <section className="tu-empty">
              <div className="tu-empty-icon">
                <BarChart3 size={22} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <h2 className="tu-empty-title">该时段暂无用量</h2>
              <p className="tu-empty-sub">生成文章、整理素材或审稿后，这里会按天和用途汇总模型消耗。</p>
            </section>
          )}

          {!loading && !data && (
            <section className="tu-empty" role="status">
              <div className="tu-empty-icon">
                <BarChart3 size={22} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <h2 className="tu-empty-title">暂时无法读取用量</h2>
              <p className="tu-empty-sub">请稍后刷新页面重试。</p>
            </section>
          )}

          {!loading && data && hasUsage && (
            <main className="tu-body">
              {/* ── Top Row: Unified Single White 3-Column KPI Bar ── */}
              <section className="tu-kpi-bar" aria-label="核心用量指标">
                <div className="tu-kpi-cell">
                  <span className="tu-kpi-label">总用量</span>
                  <strong className="tu-kpi-value">{fmtNum(totalTokens)}</strong>
                  <span className="tu-kpi-sub">
                    输入 {fmtNum(totals?.input_tokens ?? 0)} · 输出 {fmtNum(totals?.output_tokens ?? 0)}
                  </span>
                </div>

                <div className="tu-kpi-cell">
                  <span className="tu-kpi-label">调用次数</span>
                  <strong className="tu-kpi-value">{(totals?.call_count ?? 0).toLocaleString()}</strong>
                  <span className="tu-kpi-sub">
                    活跃 {totals?.active_days ?? 0} 天 · 按天统计
                  </span>
                </div>

                <div className="tu-kpi-cell">
                  <span className="tu-kpi-label">主要用途</span>
                  <strong className="tu-kpi-value tu-kpi-value--text">
                    {topOp ? getOpMeta(topOp.operation).label : "—"}
                  </strong>
                  <span className="tu-kpi-sub">
                    {topOp ? `占总用量 ${pctDecimal(topOp.total_tokens, totalTokens)}%` : "暂无用途分布"}
                  </span>
                </div>
              </section>

              {/* ── Middle Row: 2:1 Split (Daily Usage + Scope Info) ── */}
              <div className="tu-mid-grid">
                <section className="tu-card tu-chart-card" aria-label="每日用量">
                  <div className="tu-card-head">
                    <h2 className="tu-card-title">每日用量</h2>
                    <div className="tu-legend" aria-label="图例">
                      <span className="tu-legend-item">
                        <span className="tu-legend-dot tu-legend-dot--in" />
                        输入
                      </span>
                      <span className="tu-legend-item">
                        <span className="tu-legend-dot tu-legend-dot--out" />
                        输出
                      </span>
                    </div>
                  </div>

                  {chartData.length > 0 ? (
                    <div className="tu-chart-frame">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={chartData}
                          barGap={4}
                          barCategoryGap="26%"
                          margin={{ top: 10, right: 8, left: -4, bottom: 0 }}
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
                            tickFormatter={value => fmtAxisNum(Number(value))}
                            tick={{ fontSize: 11, fill: "#9d9d94" }}
                          />
                          <Tooltip
                            content={<DailyUsageTooltip />}
                            cursor={{ fill: "rgba(6, 95, 70, 0.04)" }}
                          />
                          <Bar
                            dataKey="input_tokens"
                            name="输入"
                            fill={CHART_COLORS.input}
                            radius={[3, 3, 0, 0]}
                            maxBarSize={20}
                          />
                          <Bar
                            dataKey="output_tokens"
                            name="输出"
                            fill={CHART_COLORS.output}
                            radius={[3, 3, 0, 0]}
                            maxBarSize={20}
                            minPointSize={3}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="tu-chart-empty">暂无按天统计数据</div>
                  )}
                </section>

                <aside className="tu-card tu-scope-card" aria-label="统计范围">
                  <div className="tu-card-head tu-scope-head">
                    <h2 className="tu-card-title">统计范围</h2>
                  </div>

                  <dl className="tu-scope-list">
                    <div className="tu-scope-row">
                      <dt>开始日期</dt>
                      <dd>{startDateLabel}</dd>
                    </div>
                    <div className="tu-scope-row">
                      <dt>结束日期</dt>
                      <dd>{endDateLabel}</dd>
                    </div>
                    <div className="tu-scope-row">
                      <dt>统计对象</dt>
                      <dd>我发起的模型调用</dd>
                    </div>
                    {modelList.length > 1 && (
                      <div className="tu-scope-row tu-scope-row--filter">
                        <dt>明细模型筛选</dt>
                        <dd>
                          <SelectField
                            aria-label="按模型筛选用途明细"
                            value={selectedModel}
                            onChange={e => setSelectedModel(e.target.value)}
                          >
                            <option value="all">全部模型 ({modelList.length})</option>
                            {modelList.map(model => (
                              <option key={model} value={model}>
                                {model}
                              </option>
                            ))}
                          </SelectField>
                        </dd>
                      </div>
                    )}
                    {modelList.length === 1 && (
                      <div className="tu-scope-row">
                        <dt>使用模型</dt>
                        <dd className="tu-scope-mono" title={modelList[0]}>
                          {modelList[0]}
                        </dd>
                      </div>
                    )}
                  </dl>
                </aside>
              </div>

              {/* ── Bottom Card: Clean 5-Column Purpose Breakdown Table ── */}
              <section className="tu-card tu-table-card" aria-label="用途明细">
                <div className="tu-table-head">
                  <h2 className="tu-card-title">用途明细</h2>
                </div>

                <div className="tu-table-wrap">
                  <table className="tu-table">
                    <thead>
                      <tr>
                        <th>用途</th>
                        <th>类别</th>
                        <th className="tu-col-num">次数</th>
                        <th className="tu-col-num">Token</th>
                        <th className="tu-col-num">占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {opList.map(row => {
                        const meta = getOpMeta(row.operation)
                        return (
                          <tr key={row.operation}>
                            <td className="tu-td-name">{meta.label}</td>
                            <td className="tu-td-cat">{meta.category}</td>
                            <td className="tu-col-num">{row.call_count.toLocaleString()} 次</td>
                            <td className="tu-col-num">{fmtNum(row.total_tokens)}</td>
                            <td className="tu-col-num">
                              {pctDecimal(row.total_tokens, tableTotalTokens)}%
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="tu-table-foot">
                  统计范围近 {days} 天 · 参考估算费用 {costDisplay}（按公开模型价格估算，实际以账单为准）
                </div>
              </section>
            </main>
          )}
        </div>
      </div>
    </WorkspaceLayout>
  )
}
