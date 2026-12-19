import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildRuleInsight, channelAction } from "../shared/dashboardInsightRules.ts"

const base = {
  period: { start: "2026-12-17", end: "2026-12-18" },
  articleCount: 3,
  collectionComplete: true,
  totalReads: 300,
  totalShares: 30,
  totalCollects: 6,
  medianReads: 50,
  leading: { title: "大学生实习申请", reads: 120 },
  weakest: { title: "广州大学报名须知", reads: 10 },
  topSource: { name: "朋友转发", percent: 60 },
  snapshotCollectedAt: "2026-12-19T00:00:00.000Z",
  generatedAt: "2026-12-19T00:00:00.000Z",
}

describe("dashboard rule insight", () => {
  it("states plain conclusions with article titles and numbers", () => {
    const result = buildRuleInsight(base)
    assert.equal(result.agentModelUsed, false)
    assert.equal(result.version, 2)
    assert.match(result.summary, /3 篇文章，阅读 300、分享 30、收藏 6/)
    assert.ok(result.highlights.some(value => /表现最好：《大学生实习申请》120 阅读，是本期中位数 50 的 2\.4 倍/.test(value)))
    assert.ok(result.highlights.some(value => /表现最差：《广州大学报名须知》10 阅读/.test(value)))
    assert.ok(result.highlights.some(value => /朋友转发.*60%/.test(value)))
    assert.match(result.opportunities[0], /大学生实习申请.*明显跑赢/)
    assert.match(result.opportunities[1], /大学生实习申请.*广州大学报名须知.*标题、第一段/)
    assert.match(result.opportunities[2], /转发理由/)
    assert.deepEqual(result.nextTopics, [])
  })

  it("does not pad the output with statistical disclaimers", () => {
    const text = JSON.stringify(buildRuleInsight({ ...base, collectionComplete: false, priorReads: 150 }))
    for (const hedge of ["不代表因果", "不能直接归因", "不证明", "不是周期去重", "不把"]) {
      assert.ok(!text.includes(hedge), `出现免责话：${hedge}`)
    }
  })

  it("mentions incomplete collection and period-over-period change only when known", () => {
    const partial = buildRuleInsight({ ...base, collectionComplete: false, priorReads: 150 })
    assert.ok(partial.highlights.some(value => value.includes("只采集到 3 篇")))
    assert.match(partial.summary, /比上一个同长周期多 100%/)
    const down = buildRuleInsight({ ...base, priorReads: 600 })
    assert.match(down.summary, /少 50%/)
    assert.ok(!buildRuleInsight(base).summary.includes("上一个同长周期"))
  })

  it("does not call a winner when reads are close or missing", () => {
    const flat = buildRuleInsight({ ...base, leading: { title: "A", reads: 55 }, medianReads: 50 })
    assert.match(flat.opportunities[0], /差距不大/)
    const empty = buildRuleInsight({ ...base, leading: undefined, weakest: undefined, topSource: undefined })
    assert.deepEqual(empty.highlights, ["本期文章还没有阅读数据。"])
    assert.equal(empty.opportunities.length, 1)
    assert.match(empty.opportunities[0], /同步/)
  })

  it("gives a channel-specific action", () => {
    assert.match(channelAction({ name: "公众号消息", percent: 40 }), /标题/)
    assert.match(channelAction({ name: "推荐", percent: 40 }), /开头三句/)
    assert.match(channelAction({ name: "搜一搜", percent: 40 }), /会搜的词/)
    assert.match(channelAction({ name: "其他", percent: 12.345 }), /12\.3%/)
  })
})
