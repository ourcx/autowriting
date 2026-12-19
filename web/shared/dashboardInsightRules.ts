/**
 * 公众号数据看板的规则分析（不调用模型时使用）：用具体文章和数字说结论，给出下一篇能直接照做的动作。
 * 纯函数，便于测试。
 */

export const DASHBOARD_INSIGHT_VERSION = 2

export interface RuleInsight {
  summary: string
  highlights: string[]
  opportunities: string[]
  ragConnections: Array<{ title: string; note: string }>
  nextTopics: Array<{ title: string; reason: string }>
  ragUsedCount: number
  agentModelUsed: boolean
  snapshotCollectedAt: string | null
  generatedAt: string
  version: number
}

interface RankedArticleLike { title: string; reads: number }

export function channelAction(source: { name: string; percent: number }): string {
  const pct = `${Number(source.percent.toFixed(1))}%`
  if (/转发|分享|好友|聊天|会话/.test(source.name)) {
    return `阅读主要来自「${source.name}」（${pct}）。文末给读者一个具体的转发理由，比如“转给正在准备 XX 的朋友”，比单纯求转发更有效。`
  }
  if (/消息|推送|公众号主页|订阅/.test(source.name)) {
    return `阅读主要来自「${source.name}」（${pct}），打开靠标题。推送前多写两个标题，挑最能让读者看出“和我有关”的那个。`
  }
  if (/推荐|看一看|朋友圈|发现/.test(source.name)) {
    return `阅读主要来自「${source.name}」（${pct}）。推荐看重读完和互动，开头三句就进入正题，别铺垫。`
  }
  if (/搜/.test(source.name)) {
    return `阅读主要来自「${source.name}」（${pct}）。标题和第一段写进读者会搜的词。`
  }
  return `主要流量来源是「${source.name}」（${pct}）。下一篇针对这个渠道改一处，下个周期看占比有没有变化。`
}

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
    topSource ? `「${topSource.name}」带来 ${Number(topSource.percent.toFixed(1))}% 的阅读。` : "",
    input.collectionComplete ? "" : `文章列表只采集到 ${input.articleCount} 篇，以上排名只在这些文章里比较。`,
  ].filter(Boolean)
  const opportunities = [
    leading && ratio >= 1.5
      ? `《${leading.title}》明显跑赢其他文章。想清楚它回答了读者什么问题，下一篇继续服务这批读者，换一个新的具体事件或案例。`
      : leading ? "本期文章之间阅读差距不大，还没有明显更受欢迎的方向，下一篇可以试一个新话题做对比。" : "",
    leading && weakest
      ? `把《${leading.title}》和《${weakest.title}》的标题、第一段放在一起看，哪篇更快让读者看出“跟我有关”，下一篇按那篇的写法来。`
      : "",
    topSource ? channelAction(topSource) : "",
  ].filter(Boolean)
  return {
    summary, highlights,
    opportunities: opportunities.length ? opportunities : ["先在「账号与资产」同步一次完整的公众号数据，再来看分析。"],
    ragConnections: [], nextTopics: [],
    ragUsedCount: 0, agentModelUsed: false,
    snapshotCollectedAt: input.snapshotCollectedAt, generatedAt: input.generatedAt,
    version: DASHBOARD_INSIGHT_VERSION,
  }
}
