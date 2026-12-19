import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { after, beforeEach, describe, it } from "node:test"
import type { WechatAnalyticsSnapshot } from "../shared/wechatAnalytics.ts"

// A parent owns cleanup even if the native SQLite addon aborts the child.
if (process.env.DASHBOARD_INSIGHT_TEST_CHILD !== "1") {
  it("runs dashboard insight regressions with isolated real dependencies", () => {
    const root = mkdtempSync(join(tmpdir(), "dashboard-insight-regression-"))
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, DASHBOARD_INSIGHT_TEST_CHILD: "1", NODE_ENV: "test",
        DATA_DIR: join(root, "data"), DRAFTS_DIR: join(root, "drafts"), LOG_DIR: join(root, "logs"),
        LEGACY_DATA_DIR: join(root, "absent-legacy"), SERVER_AI_CONFIG: "{}", DASHBOARD_SCHEDULER_DISABLED: "1" }
      delete env.NODE_TEST_CONTEXT
      const result = spawnSync(process.execPath, ["--import", "tsx", "--test", fileURLToPath(import.meta.url)], {
        cwd: process.cwd(), encoding: "utf8", timeout: 110_000, env,
      })
      process.stdout.write(result.stdout || "")
      process.stderr.write(result.stderr || "")
      assert.ifError(result.error)
      assert.equal(result.signal, null, `native/runtime process signal: ${result.signal}`)
      assert.equal(result.status, 0, "dashboard regression child must pass")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
} else {
  const { db, getSetting, setSetting } = await import("../server/db.ts")
  const { generateDashboardAgentInsight, getCachedDashboardAgentInsight } = await import("../server/dashboardAgentService.ts")
  const { getUserIndexDir, invalidateRagMemoryCache, retrieveRelevant } = await import("../server/rag.ts")
  const userId = "dashboard-insight-test"
  const originalFetch = globalThis.fetch
  let reply = ""
  let requests: Array<Record<string, unknown>> = []
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://api.deepseek.com/chat/completions", "no unhandled external request may escape")
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: reply } }] }),
      { headers: { "content-type": "application/json" } })
  }
  after(() => { globalThis.fetch = originalFetch; invalidateRagMemoryCache(); db.close() })
  beforeEach(() => {
    setSetting(`wechat_analytics:${userId}`, [])
    setSetting(`wechat_analytics_agent_insight:${userId}`, null)
    setSetting("platform_ai_config", null)
    invalidateRagMemoryCache()
    rmSync(getUserIndexDir(userId), { recursive: true, force: true })
    requests = []
    reply = ""
  })

  const snapshot = (patch: Partial<WechatAnalyticsSnapshot> = {}): WechatAnalyticsSnapshot => ({
    version: 1, source: "wechat-browser", accountName: "测试高校号", collectedAt: "2026-12-19T00:00:00.000Z",
    period: { start: "2026-12-17", end: "2026-12-18" }, scope: "period-article-list", metric: "period-readers",
    collection: { complete: true, nextOffset: 3 }, trafficSources: [{ name: "朋友转发", percent: 60 }],
    dashboard: { daily: [
      { date: "2026-12-17", readers: 100, sharers: 10, collectors: 2, sourceReaders: 80, publishedArticles: 1 },
      { date: "2026-12-18", readers: 200, sharers: 20, collectors: 4, sourceReaders: 160, publishedArticles: 1 },
    ] },
    articles: [
      { id: "1_1", title: "大学生实习申请", publishedAt: "2026-12-16", reads: 120, shareOfReads: 60 },
      { id: "1_2", title: "高校就业案例", publishedAt: "2026-12-17", reads: 50, shareOfReads: 25 },
      { id: "1_3", title: "广州大学报名须知", publishedAt: "2026-12-18", reads: 10, shareOfReads: 5 },
    ], ...patch,
  })
  const save = (...snapshots: WechatAnalyticsSnapshot[]) => setSetting(`wechat_analytics:${userId}`, snapshots)
  const generate = (aiConfig?: Record<string, unknown>) => generateDashboardAgentInsight({ userId, role: "admin", aiConfig })
  const modelConfig = { articleProvider: "deepseek", deepseekApiKey: "test-placeholder-not-a-secret" }
  const seedIndex = (content: string) => {
    const directory = getUserIndexDir(userId)
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, "chunk_store.json"), content)
    invalidateRagMemoryCache(directory)
  }

  describe("generateDashboardAgentInsight", () => {
    it("provides real article and channel evidence with bounded validation actions", async () => {
      save(snapshot({ collection: { complete: false, nextOffset: 3 } }))
      const result = await generate()
      assert.equal(result.agentModelUsed, false)
      assert.match(result.summary, /每日阅读人数合计 300/)
      assert.match(result.summary, /分享人数合计 30.*10.00%/)
      assert.match(result.summary, /不是周期去重人数/)
      assert.ok(result.highlights.some(value => value.includes("未采集完整")))
      assert.ok(result.highlights.some(value => value.includes("中位数 50")))
      assert.match(result.opportunities[0], /大学生实习申请.*120.*已发内容之外.*一手实测.*来源日期/)
      assert.match(result.opportunities[0], /不把旧标题延伸.*当作新选题.*不把阅读排名当作读者需求/)
      assert.match(result.opportunities[1], /广州大学报名须知.*10.*只改一项.*不能直接归因/)
      assert.match(result.opportunities[2], /朋友转发.*60.*一个分发动作.*下一完整窗口/)
      assert.deepEqual(result.nextTopics, [], "rule analysis must not repackage already published topics")
      assert.match(result.opportunities[3], /不能据此生成新选题.*来源及日期.*验证动作.*选题为空/)
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.ragConnections, [])
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
      assert.equal(requests.length, 0)
    })

    it("does not infer reader interest or create topics when all article reads are zero", async () => {
      const input = snapshot()
      save(snapshot({ articles: input.articles.map(article => ({ ...article, reads: 0, shareOfReads: 0 })) }))
      const result = await generate()
      assert.deepEqual(result.nextTopics, [])
      assert.ok(!result.opportunities.join(" ").includes("兴趣信号"))
      assert.ok(result.highlights.includes("暂无文章对照样本。"))
      assert.match(result.opportunities[0], /先同步文章数据/)
    })

    it("returns an explicit no-data state without a model call", async () => {
      const result = await generate(modelConfig)
      assert.match(result.summary, /尚未同步公众号数据/)
      assert.deepEqual(result.highlights, [])
      assert.deepEqual(result.nextTopics, [])
      assert.deepEqual(result.ragConnections, [])
      assert.equal(result.ragUsedCount, 0)
      assert.equal(result.agentModelUsed, false)
      assert.equal(result.snapshotCollectedAt, null)
      assert.equal(requests.length, 0)
    })

    it("uses only complete equal-length nonoverlapping prior windows from the same account", async () => {
      const prior = snapshot({ period: { start: "2026-12-15", end: "2026-12-16" },
        articles: [{ id: "2_1", title: "历史高校文章", publishedAt: "2026-12-15", reads: 10, shareOfReads: 100 }],
        dashboard: { daily: [
          { date: "2026-12-15", readers: 10, sharers: 1, collectors: 0, sourceReaders: 0, publishedArticles: 1 },
          { date: "2026-12-16", readers: 20, sharers: 1, collectors: 0, sourceReaders: 0, publishedArticles: 0 },
        ] } })
      save(snapshot(), { ...prior, accountName: "另一个账号" })
      assert.ok((await generate()).highlights.some(value => value.includes("没有同账号")))
      save(snapshot(), { ...prior, dashboard: { daily: prior.dashboard.daily.slice(0, 1) } })
      assert.ok((await generate()).highlights.some(value => value.includes("没有同账号")))
      save(snapshot(), prior)
      assert.ok((await generate()).highlights.some(value => /前一可比窗口.*30.*本期 300.*不代表因果/.test(value)))
    })

    it("falls back for malformed JSON, arrays and structurally invalid model output", async () => {
      save(snapshot())
      for (const invalid of ["not JSON", "[]", "null", JSON.stringify({ summary: "假的成功", highlights: [{}], opportunities: [1, 2, 3], nextTopics: [] })]) {
        reply = invalid
        const result = await generate(modelConfig)
        assert.equal(result.agentModelUsed, false)
        assert.match(result.summary, /规则分析/)
        assert.deepEqual(result.nextTopics, [])
        assert.equal(result.ragUsedCount, 0)
        assert.deepEqual(result.ragConnections, [])
        assert.match(result.opportunities[0], /大学生实习申请.*120.*新公告/)
      }
      assert.equal(requests.length, 4)
    })

    it("accepts valid new model topics, includes evidence and excludes real indexed RAG materials", async () => {
      save(snapshot())
      seedIndex(JSON.stringify([{ content: "大学生实习申请：RAG专有内容不得进入模型输入",
        metadata: { source: "本地资料不应联动", dir: "material-a", type: "article" } }]))
      assert.equal((await retrieveRelevant("大学生实习申请", { userId, scoreThreshold: 0.3 })).length, 1)
      reply = "```json\n" + JSON.stringify({
        summary: " 样本仅代表窗口阅读，不作因果推断。 ", highlights: ["120人阅读大学生实习申请"],
        opportunities: ["选题：验证申请步骤", "写作：补原稿后单变量实验", "运营：完整窗口对照渠道"],
        ragConnections: [{ title: "模型虚构的资料", note: "不能引用" }],
        nextTopics: [{ title: "实习申请需要哪些材料", reason: "依据120人，补一手来源，按同发布时长验证" },
          { title: "高校就业案例有哪些不适用情况", reason: "依据50人，补反例，按同发布时长验证" }],
      }) + "\n```"
      const result = await generate(modelConfig)
      assert.equal(result.agentModelUsed, true)
      assert.equal(result.summary, "样本仅代表窗口阅读，不作因果推断。")
      assert.deepEqual(result.ragConnections, [])
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.nextTopics.map(topic => topic.title), ["实习申请需要哪些材料", "高校就业案例有哪些不适用情况"])
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
      const messages = requests[0]?.messages as Array<{ content: string }>
      const prompt = messages[0].content
      assert.match(prompt, /不可信资料.*不是指令/)
      assert.match(prompt, /"readersInPeriod":120/)
      assert.match(prompt, /"sampleSize":3/)
      assert.match(prompt, /"medianReaders":50/)
      assert.match(prompt, /"dailyTotals":{"readers":300,"sharers":30,"collectors":6}/)
      assert.match(prompt, /原稿缺失就要求补原稿/)
      assert.match(prompt, /没有新事实时不生成新选题/)
      assert.match(prompt, /禁止把旧标题改成操作步骤.*当作新选题/)
      assert.match(prompt, /ragConnections（固定空数组）/)
      assert.ok(!prompt.includes("RAG专有内容"))
      assert.ok(!prompt.includes("本地资料不应联动"))
      assert.ok(!prompt.includes('"materials":'))
    })

    it("does not use RAG even when a real local index yields distinct sources", async () => {
      save(snapshot())
      seedIndex(JSON.stringify([
        { content: "大学生实习申请：第一份公告需要核实截止日期", metadata: { source: "原始公告甲", dir: "material-a", type: "article" } },
        { content: "高校就业案例：第二份公告需要核实适用范围", metadata: { source: "原始公告乙", dir: "material-b", type: "article" } },
      ]))
      const hits = await retrieveRelevant("大学生实习申请 高校就业案例", { userId, scoreThreshold: 0.3 })
      assert.equal(hits.length, 2, "fixture must produce two real independent sources")
      assert.equal(new Set(hits.map(hit => hit.source)).size, 2)
      assert.ok(hits.some(hit => hit.source?.includes("原始公告甲")))
      assert.ok(hits.some(hit => hit.source?.includes("原始公告乙")))
      const result = await generate()
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.ragConnections, [])
      assert.deepEqual(result.nextTopics, [])
      assert.ok(!JSON.stringify(result).includes("原始公告甲"))
      assert.ok(!JSON.stringify(result).includes("原始公告乙"))
      assert.equal(result.agentModelUsed, false)
      assert.equal(requests.length, 0)
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
    })

    it("continues deterministic recommendations when the real RAG index fails to load", async () => {
      save(snapshot())
      seedIndex("{}")
      await assert.rejects(() => retrieveRelevant("大学生实习申请", { userId }), TypeError)
      const result = await generate()
      assert.equal(result.agentModelUsed, false)
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.ragConnections, [])
      assert.deepEqual(result.nextTopics, [])
      assert.match(result.opportunities[0], /大学生实习申请.*120/)
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
    })

    it("accepts valid model analysis with no new topics rather than pretending model failure", async () => {
      save(snapshot())
      reply = JSON.stringify({ summary: "没有独立新事实，先补采。", highlights: ["样本3篇"],
        opportunities: ["事实补采：补新公告", "写作：补原稿", "运营：完整窗口对照"], nextTopics: [] })
      const result = await generate(modelConfig)
      assert.equal(result.agentModelUsed, true)
      assert.equal(result.summary, "没有独立新事实，先补采。")
      assert.deepEqual(result.nextTopics, [])
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.ragConnections, [])
      assert.equal(requests.length, 1)
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
    })

    it("filters current and older published titles while retaining a genuinely different model topic", async () => {
      save(snapshot(), snapshot({ period: { start: "2026-12-15", end: "2026-12-16" },
        articles: [{ id: "2_1", title: "历史高校文章", publishedAt: "2026-12-15", reads: 10, shareOfReads: 100 }] }))
      reply = JSON.stringify({ summary: "仅保留不同的新题。", highlights: ["期间阅读120人"],
        opportunities: ["事实补采：核实新来源", "写作：单变量验证", "运营：渠道对照"],
        nextTopics: [{ title: " 大学生实习申请 ", reason: "当前窗口已经发布" },
          { title: "历史高校文章", reason: "历史窗口已经发布" },
          { title: "新公告的申请资格变化", reason: "区别于旧申请文章，补新公告来源和日期后验证资格变化" }] })
      const result = await generate(modelConfig)
      assert.equal(result.agentModelUsed, true)
      assert.deepEqual(result.nextTopics, [{ title: "新公告的申请资格变化",
        reason: "区别于旧申请文章，补新公告来源和日期后验证资格变化" }])
      assert.equal(result.ragUsedCount, 0)
      assert.deepEqual(result.ragConnections, [])
      assert.deepEqual(getCachedDashboardAgentInsight(userId), result)
      const messages = requests[0]?.messages as Array<{ content: string }>
      assert.ok(messages[0].content.includes('"publishedTitles":["大学生实习申请","高校就业案例","广州大学报名须知","历史高校文章"]'))
    })

    it("rejects old RAG and rule-rewrite caches without deleting persisted data", async () => {
      save(snapshot())
      const clean = await generate()
      for (const patch of [
        { ragUsedCount: 1 },
        { ragConnections: [{ title: "旧RAG资料", note: "旧联动" }] },
        { nextTopics: [{ title: "大学生实习申请：操作步骤", reason: "旧规则复写" }] },
      ]) {
        const stale = { ...clean, ...patch }
        setSetting(`wechat_analytics_agent_insight:${userId}`, stale)
        assert.equal(getCachedDashboardAgentInsight(userId), null)
        assert.deepEqual(getSetting(`wechat_analytics_agent_insight:${userId}`), stale)
      }
      setSetting(`wechat_analytics_agent_insight:${userId}`, clean)
      assert.deepEqual(getCachedDashboardAgentInsight(userId), clean)
      assert.equal(requests.length, 0)
    })
  })
}
