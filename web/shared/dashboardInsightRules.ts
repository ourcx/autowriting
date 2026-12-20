/**
 * 公众号数据看板分析的确定性部分：
 * - 本期表现：最好/最差文章、主要渠道
 * - 涨跌拆解：和上一个同长周期比，差在篇数、头部文章、其余文章还是渠道
 * - 推荐选题：从选题雷达的新线索里挑适合这个号的，不改写旧文
 * 纯函数，便于测试。
 */

export const DASHBOARD_INSIGHT_VERSION = 3

export interface InsightTopic {
  title: string
  reason: string
  /** 来自选题雷达的原文 */
  sourceTitle?: string
  sourceUrl?: string
}

export interface RuleInsight {
  summary: string
  highlights: string[]
  /** 涨跌拆解（确定性计算） */
  changeBreakdown: string[]
  /** AI 对涨跌原因的解释（规则分析时为空） */
  changeReasons: string[]
  opportunities: string[]
  ragConnections: Array<{ title: string; note: string }>
  nextTopics: InsightTopic[]
  ragUsedCount: number
  agentModelUsed: boolean
  snapshotCollectedAt: string | null
  generatedAt: string
  version: number
}

export interface PeriodData {
  period: { start: string; end: string }
  articles: Array<{ title: string; reads: number; publishedAt?: string }>
  daily: Array<{ date: string; readers: number }>
  trafficSources: Array<{ name: string; percent: number }>
}

export interface RadarTopicCandidate {
  title: string
  sourceTitle: string
  sourceUrl: string
  event?: string
  readerQuestion?: string
  fitScore?: number
  fitReason?: string
  agentAnalyzed?: boolean
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const fmt = (value: number) => Math.round(value).toLocaleString("en-US")
const pct = (value: number) => `${Number(value.toFixed(1))}%`

function signed(diff: number): string {
  return diff >= 0 ? `多 ${fmt(diff)}` : `少 ${fmt(-diff)}`
}

function changeRate(current: number, prior: number): string {
  if (prior <= 0) return ""
  return `（${current >= prior ? "+" : "-"}${Math.abs(Math.round((current - prior) / prior * 100))}%）`
}

/** 和上一个同长周期比，把阅读涨跌拆到篇数、头部文章、其余文章、渠道、单日峰值。 */
export function buildChangeBreakdown(current: PeriodData, prior?: PeriodData): string[] {
  if (!prior) return ["没有上一个同长周期的完整数据，暂时没法拆解涨跌。多同步一个周期后再看。"]
  const lines: string[] = []
  const curTotal = sum(current.daily.map(day => day.readers))
  const priorTotal = sum(prior.daily.map(day => day.readers))
  lines.push(`阅读 ${fmt(curTotal)}，比上期（${prior.period.start} 至 ${prior.period.end}）${signed(curTotal - priorTotal)}${changeRate(curTotal, priorTotal)}。`)

  const curSorted = [...current.articles].sort((a, b) => b.reads - a.reads)
  const priorSorted = [...prior.articles].sort((a, b) => b.reads - a.reads)
  const curArticleTotal = sum(curSorted.map(a => a.reads))
  const priorArticleTotal = sum(priorSorted.map(a => a.reads))
  const curAvg = curSorted.length ? curArticleTotal / curSorted.length : 0
  const priorAvg = priorSorted.length ? priorArticleTotal / priorSorted.length : 0
  lines.push(`篇数：本期 ${curSorted.length} 篇，上期 ${priorSorted.length} 篇；篇均阅读 ${fmt(curAvg)} 对 ${fmt(priorAvg)}。`)

  if (curSorted.length && priorSorted.length) {
    const topN = Math.min(3, curSorted.length, priorSorted.length)
    const curTop = sum(curSorted.slice(0, topN).map(a => a.reads))
    const priorTop = sum(priorSorted.slice(0, topN).map(a => a.reads))
    const articleDiff = curArticleTotal - priorArticleTotal
    const topDiff = curTop - priorTop
    const share = articleDiff !== 0 && Math.sign(topDiff) === Math.sign(articleDiff)
      ? `，占文章阅读变化的 ${Math.min(100, Math.round(topDiff / articleDiff * 100))}%`
      : ""
    lines.push(`头部：本期最高《${curSorted[0].title}》${fmt(curSorted[0].reads)}，上期最高《${priorSorted[0].title}》${fmt(priorSorted[0].reads)}；前 ${topN} 篇合计 ${fmt(curTop)} 对 ${fmt(priorTop)}，${signed(topDiff)}${share}。`)
    const curRest = curArticleTotal - curTop
    const priorRest = priorArticleTotal - priorTop
    lines.push(`其余文章：合计 ${fmt(curRest)} 对 ${fmt(priorRest)}，${signed(curRest - priorRest)}。`)
  }

  const priorShare = new Map(prior.trafficSources.map(source => [source.name, source.percent]))
  const shifts = current.trafficSources
    .filter(source => priorShare.has(source.name))
    .map(source => ({ name: source.name, from: priorShare.get(source.name) || 0, to: source.percent }))
    .filter(shift => Math.abs(shift.to - shift.from) >= 5)
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from))
    .slice(0, 2)
  if (shifts.length) {
    lines.push(`渠道：${shifts.map(shift => `「${shift.name}」占比 ${pct(shift.from)} → ${pct(shift.to)}`).join("，")}。`)
  } else if (current.trafficSources.length && prior.trafficSources.length) {
    lines.push("渠道：各渠道占比变化都在 5 个百分点以内，涨跌不是渠道带来的。")
  }

  const peak = (days: PeriodData["daily"]) => days.reduce<PeriodData["daily"][number] | null>((best, day) => (!best || day.readers > best.readers ? day : best), null)
  const curPeak = peak(current.daily)
  const priorPeak = peak(prior.daily)
  if (curPeak && priorPeak) {
    lines.push(`单日峰值：本期 ${curPeak.date} ${fmt(curPeak.readers)}，上期 ${priorPeak.date} ${fmt(priorPeak.readers)}。`)
  }
  return lines
}

/** 规则分析下的推荐选题：直接取选题雷达里 AI 判断最适合这个号的新线索。 */
export function pickRadarTopics(candidates: RadarTopicCandidate[], publishedTitles: Set<string>, limit = 3): InsightTopic[] {
  return candidates
    .filter(candidate => candidate.agentAnalyzed && (candidate.fitScore ?? 0) >= 3 && candidate.sourceUrl && !publishedTitles.has(candidate.title.trim()))
    .sort((a, b) => (b.fitScore ?? 0) - (a.fitScore ?? 0))
    .slice(0, limit)
    .map(candidate => ({
      title: candidate.title,
      reason: candidate.fitReason || candidate.readerQuestion || candidate.event || "选题雷达判断适合这个号。",
      sourceTitle: candidate.sourceTitle,
      sourceUrl: candidate.sourceUrl,
    }))
}

interface RankedArticleLike { title: string; reads: number }

export function buildRuleInsight(input: {
  period: { start: string; end: string }
  articleCount: number
  collectionComplete: boolean
  totalReads: number
  totalShares: number
  totalCollects: number
  medianReads: number
  priorReads?: number
  leading?: RankedArticleLike
  weakest?: RankedArticleLike
  topSource?: { name: string; percent: number }
  changeBreakdown: string[]
  nextTopics: InsightTopic[]
  snapshotCollectedAt: string
  generatedAt: string
}): RuleInsight {
  const { leading, weakest, topSource, medianReads } = input
  const trend = input.priorReads !== undefined && input.priorReads > 0
    ? `比上一个同长周期${input.totalReads >= input.priorReads ? "多" : "少"} ${Math.abs(Math.round((input.totalReads - input.priorReads) / input.priorReads * 100))}%。`
    : ""
  const summary = `${input.period.start} 至 ${input.period.end}：${input.articleCount} 篇文章，阅读 ${input.totalReads.toLocaleString()}、分享 ${input.totalShares.toLocaleString()}、收藏 ${input.totalCollects.toLocaleString()}（按天累加）。${trend}`
  const ratio = leading && medianReads > 0 ? leading.reads / medianReads : 0
  const highlights = [
    leading
      ? `表现最好：《${leading.title}》${leading.reads} 阅读${ratio >= 1.2 ? `，是本期中位数 ${medianReads} 的 ${ratio.toFixed(1)} 倍` : ""}。`
      : "本期文章还没有阅读数据。",
    weakest && leading ? `表现最差：《${weakest.title}》${weakest.reads} 阅读。` : "",
    topSource ? `「${topSource.name}」带来 ${pct(topSource.percent)} 的阅读。` : "",
    input.collectionComplete ? "" : `文章列表只采集到 ${input.articleCount} 篇，以上排名只在这些文章里比较。`,
  ].filter(Boolean)
  return {
    summary, highlights,
    changeBreakdown: input.changeBreakdown,
    changeReasons: [],
    opportunities: [],
    ragConnections: [],
    nextTopics: input.nextTopics,
    ragUsedCount: 0, agentModelUsed: false,
    snapshotCollectedAt: input.snapshotCollectedAt, generatedAt: input.generatedAt,
    version: DASHBOARD_INSIGHT_VERSION,
  }
}
