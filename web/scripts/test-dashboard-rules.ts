import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildChangeBreakdown, buildRuleInsight, pickRadarTopics, type PeriodData } from "../shared/dashboardInsightRules.ts"

const current: PeriodData = {
  period: { start: "2026-12-05", end: "2026-12-18" },
  articles: [
    { title: "商中回归", reads: 16281 }, { title: "第三轮双一流", reads: 14097 }, { title: "梅四凌晨", reads: 12037 },
    { title: "新超市", reads: 685 }, { title: "生存手册", reads: 701 },
  ],
  daily: [{ date: "2026-12-10", readers: 40000 }, { date: "2026-12-11", readers: 27162 }],
  trafficSources: [{ name: "推荐", percent: 45 }, { name: "朋友转发", percent: 40 }],
}
const prior: PeriodData = {
  period: { start: "2026-11-21", end: "2026-12-04" },
  articles: [
    { title: "宿舍断电", reads: 30000 }, { title: "食堂涨价", reads: 15000 }, { title: "图书馆", reads: 9000 },
    { title: "选课", reads: 3000 }, { title: "社团", reads: 2000 }, { title: "考研", reads: 1500 },
  ],
  daily: [{ date: "2026-11-25", readers: 50000 }, { date: "2026-11-26", readers: 34775 }],
  trafficSources: [{ name: "推荐", percent: 62 }, { name: "朋友转发", percent: 30 }],
}

const base = {
  period: current.period,
  articleCount: 5,
  collectionComplete: true,
  totalReads: 67162,
  totalShares: 300,
  totalCollects: 60,
  medianReads: 12037,
  leading: { title: "商中回归", reads: 16281 },
  weakest: { title: "新超市", reads: 685 },
  topSource: { name: "推荐", percent: 45 },
  changeBreakdown: ["x"],
  nextTopics: [],
  snapshotCollectedAt: "2026-12-19T00:00:00.000Z",
  generatedAt: "2026-12-19T00:00:00.000Z",
}

describe("dashboard change breakdown", () => {
  it("breaks the change down by total, article count, head articles, the rest, channels and peak day", () => {
    const lines = buildChangeBreakdown(current, prior)
    assert.match(lines[0], /阅读 67,162，比上期（2026-11-21 至 2026-12-04）少 17,613（-21%）/)
    assert.match(lines[1], /本期 5 篇，上期 6 篇/)
    assert.match(lines[2], /本期最高《商中回归》16,281，上期最高《宿舍断电》30,000；前 3 篇合计 42,415 对 54,000，少 11,585/)
    assert.match(lines[3], /其余文章：合计 1,386 对 6,500，少 5,114/)
    assert.match(lines[4], /「推荐」占比 62% → 45%，「朋友转发」占比 30% → 40%/)
    assert.match(lines[5], /单日峰值：本期 2026-12-10 40,000，上期 2026-11-25 50,000/)
  })

  it("says plainly when there is no comparable period", () => {
    assert.deepEqual(buildChangeBreakdown(current), ["没有上一个同长周期的完整数据，暂时没法拆解涨跌。多同步一个周期后再看。"])
  })

  it("notes when channels did not move", () => {
    const lines = buildChangeBreakdown(current, { ...prior, trafficSources: [{ name: "推荐", percent: 47 }] })
    assert.ok(lines.some(line => line.includes("涨跌不是渠道带来的")))
  })
})

describe("dashboard radar topic picks", () => {
  it("only recommends analysed radar clues that fit the account and are not already published", () => {
    const picks = pickRadarTopics([
      { title: "已发标题", sourceTitle: "a", sourceUrl: "https://a.example/1", agentAnalyzed: true, fitScore: 5, fitReason: "对口" },
      { title: "高契合", sourceTitle: "b", sourceUrl: "https://a.example/2", agentAnalyzed: true, fitScore: 5, fitReason: "和商中那篇同一类读者" },
      { title: "一般", sourceTitle: "c", sourceUrl: "https://a.example/3", agentAnalyzed: true, fitScore: 3 , readerQuestion: "值不值？" },
      { title: "不对口", sourceTitle: "d", sourceUrl: "https://a.example/4", agentAnalyzed: true, fitScore: 2 },
      { title: "未分析", sourceTitle: "e", sourceUrl: "https://a.example/5", agentAnalyzed: false },
    ], new Set(["已发标题"]))
    assert.deepEqual(picks.map(pick => pick.title), ["高契合", "一般"])
    assert.equal(picks[0].reason, "和商中那篇同一类读者")
    assert.equal(picks[0].sourceUrl, "https://a.example/2")
    assert.equal(picks[1].reason, "值不值？")
  })
})

describe("dashboard rule insight", () => {
  it("states plain conclusions and carries the breakdown and radar picks", () => {
    const result = buildRuleInsight({ ...base, priorReads: 84775, nextTopics: [{ title: "t", reason: "r", sourceUrl: "https://a.example" }] })
    assert.equal(result.version, 3)
    assert.match(result.summary, /5 篇文章，阅读 67,162.*少 21%/)
    assert.ok(result.highlights.some(value => /表现最好：《商中回归》16281 阅读/.test(value)))
    assert.deepEqual(result.changeBreakdown, ["x"])
    assert.deepEqual(result.opportunities, [])
    assert.equal(result.nextTopics.length, 1)
  })

  it("does not pad the output with disclaimers or title-writing tips", () => {
    const text = JSON.stringify(buildRuleInsight({ ...base, collectionComplete: false }))
    for (const word of ["不代表因果", "不能直接归因", "不证明", "标题写", "开头三句"]) assert.ok(!text.includes(word), word)
  })
})
