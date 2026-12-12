import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-writing-pipeline-test-"))
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")
process.env.LOG_DIR = path.join(tmpDir, "logs")

const {
  assignExplorationPresets,
  buildExplorationPresetPrompt,
} = await import("../shared/writingExploration.ts")
const {
  DEFAULT_WRITING_BUDGET,
  buildFactCheckContext,
  compactTextWindow,
  condenseStyleExamples,
  estimateTokens,
} = await import("../server/writing/contextBudget.ts")
const { detectAiCliches } = await import("../server/writing/humanVoicePolicy.ts")
const { buildCandidateQualityReport } = await import("../server/writing/qualityEvaluator.ts")
const { prepareArticleWriting } = await import("../server/articleWritingAgent.ts")
const { reviseArticleDraft } = await import("../server/writingRevision.ts")
const { createCandidates, parseCandidateInput } = await import("../server/generationCandidates.ts")
const { db } = await import("../server/db.ts")

try {
  // 1. 多视角探索分配：同批次候选视角互不重复
  const autoThree = assignExplorationPresets(3, "auto")
  assert.deepEqual(autoThree, ["sharp-commentary", "contrarian-insight", "story-driven"])
  assert.equal(new Set(autoThree).size, 3)

  const customThree = assignExplorationPresets(3, "practical-talk")
  assert.equal(customThree[0], "practical-talk")
  assert.equal(new Set(customThree).size, 3)

  const presetPrompt = buildExplorationPresetPrompt("contrarian-insight")
  assert.match(presetPrompt, /反常识破局/)
  assert.match(presetPrompt, /避坑约束/)

  // 2. 上下文预算与风格 DNA 提炼
  const giantExamples = [1, 2, 3].map(i => ({
    id: `old-${i}`,
    title: `历史旧文 ${i}`,
    excerpt: [
      `旧文${i}开篇第一句：周五傍晚五点，灯刚亮。`,
      `旧文${i}第二段：大家都盯着屏幕等通知。`,
      "中间过渡段落重复填充内容。".repeat(300),
      `旧文${i}中段金句：规则从来只约束老实人。`,
      "后续展开细节。".repeat(250),
      `旧文${i}结尾收束：散场的时候，没人再提那张表。`,
    ].join("\n\n"),
  }))
  const condensed = condenseStyleExamples(giantExamples)
  const totalCondensed = condensed.reduce((sum, item) => sum + item.excerpt.length, 0)
  assert.ok(totalCondensed <= DEFAULT_WRITING_BUDGET.maxStyleExamplesTotal + 600, `condensed too big: ${totalCondensed}`)
  assert.ok(condensed[0].excerpt.includes("周五傍晚五点"))
  assert.ok(condensed[0].excerpt.includes("散场的时候"))
  assert.ok(estimateTokens("这是一段中文测试文本 with English words") > 10)

  const compacted = compactTextWindow(`开头锚点。${"冗余内容。".repeat(1200)}结尾锚点。`, 1200)
  assert.ok(compacted.includes("开头锚点"))
  assert.ok(compacted.includes("结尾锚点"))
  assert.ok(compacted.length < 1500)

  // 3. 事实核查上下文剥离长期记忆、风格示例与历史旧文
  const fullContext = [
    "# 底层长期记忆\n作者长期人设废话" + "记忆。".repeat(500),
    "# 本次提示词\n一堆通用文风规则\n\n## 本篇任务\n写一篇关于社区食堂涨价的深度评论",
    "# 素材分类层：本次按需读取的文件\n一份真实菜单价格记录：两荤一素从 15 元涨到 22 元。",
    "# 作者历史文章（仅参考表达）\n旧文里的无关数据 999 元",
    "# 汇总层\n## 写作提纲\n- 先写老人点菜时的停顿",
  ].join("\n\n")
  const factContext = buildFactCheckContext(fullContext)
  assert.ok(!factContext.includes("作者长期人设废话"))
  assert.ok(!factContext.includes("旧文里的无关数据 999 元"))
  assert.ok(factContext.includes("社区食堂涨价"))
  assert.ok(factContext.includes("从 15 元涨到 22 元"))

  // 4. AI 套话检测与四维质量报告
  const aiText = "# 观察\n\n值得注意的是，不仅如此，截至目前公开资料显示，这归根结底是一把双刃剑，底层逻辑有待进一步观察。"
  const clicheRes = detectAiCliches(aiText)
  assert.ok(clicheRes.totalHits >= 6, `expected >= 6 cliche hits, got ${clicheRes.totalHits}`)

  const humanText = "# 社区食堂涨到 22 元后\n\n早上十一点半，陈姨在窗口站了半分钟，把红烧肉换成了土豆丝。两荤一素比去年贵了 7 块，收银台贴着红纸，写着原料上涨。"
  assert.equal(detectAiCliches(humanText).totalHits, 0)

  const penalized = buildCandidateQualityReport({
    finalContent: aiText,
    scores: { humanVoice: 92, openingHook: 80, insightSharpness: 80, factGrounding: 80 },
  })
  assert.ok(penalized.humanVoice < 70, "AI 套话过多时应强制拉低说人话分")
  assert.ok(penalized.aiClicheCount >= 6)

  const cleanReport = buildCandidateQualityReport({
    finalContent: humanText,
    scores: { humanVoice: 88, openingHook: 86, insightSharpness: 84, factGrounding: 82 },
    verdict: "画面真实，节奏利落",
    edited: true,
  })
  assert.equal(cleanReport.humanVoice, 92)
  assert.equal(cleanReport.verdict, "画面真实，节奏利落")
  assert.ok(cleanReport.overall >= 85)

  // 5. prepareArticleWriting 启用 contextBudget 后决策轮次瘦身且 quoteSourceRanges 依然精确对齐
  const longWebPage = "首发公告确认 2026 年 3 月起试行新收费标准。" + "详细条款附注说明。".repeat(2500)
  const decisionPayloads: number[] = []
  const budgeted = await prepareArticleWriting({
    task: "写一篇关于新收费标准的深度观察",
    materials: "用户实地调研：窗口贴了公告，涨幅 30%。",
    platform: "wechat",
    sourceArticle: "",
    writingContext: "作者风格：直接说人话。",
    examples: giantExamples,
    explorationPreset: "sharp-commentary",
    contextBudget: DEFAULT_WRITING_BUDGET,
    signal: AbortSignal.timeout(10_000),
    progress: () => {},
    web: {
      search: async () => [{ url: "https://example.com/fee", title: "收费公告", snippet: "预览", source: "官网" }],
      read: async () => longWebPage,
    },
    complete: async (messages, phase) => {
      const len = messages.map(m => m.content).join("\n").length
      if (phase === "decision") {
        decisionPayloads.push(len)
        if (decisionPayloads.length === 1) return '{"action":"search_web","query":"新收费标准 公告"}'
        if (decisionPayloads.length === 2) return '{"action":"read_source","id":"W1"}'
        return '{"action":"finish","plan":{"angle":"看清涨价背后的账本"}}'
      }
      return "提纲：1. 窗口现场 2. 账本明细 3. 谁在买单"
    },
  })
  assert.ok(decisionPayloads.at(-1)! < 14_000, `decision payload should stay budgeted, got ${decisionPayloads.at(-1)}`)
  assert.match(budgeted.prompt, /犀利深评/)
  for (const [start, end] of budgeted.quoteSourceRanges) {
    assert.ok(start >= 0 && end > start && end <= budgeted.prompt.length)
  }

  // 6. reviseArticleDraft 返回四维质量评估报告
  const rev = await reviseArticleDraft({
    draft: humanText,
    signal: AbortSignal.timeout(5000),
    model: "test-polish-model",
    progress: () => {},
    startStep: () => () => {},
    complete: async () => JSON.stringify({
      issues: [],
      scores: { humanVoice: 91, openingHook: 89, insightSharpness: 85, factGrounding: 88 },
      verdict: "开篇抓人，语言克制有画面",
    }),
  })
  assert.equal(rev.approved, true)
  assert.equal(rev.qualityReport.humanVoice, 91)
  assert.equal(rev.qualityReport.verdict, "开篇抓人，语言克制有画面")

  // 7. createCandidates 多视角候选创建与标签生成
  const parsed = parseCandidateInput({
    task: "分析为什么大家越来越不爱发朋友圈",
    materials: "最近身边朋友都把朋友圈改成三天可见",
    platform: "wechat",
    count: 3,
    writingAgent: true,
    explorationPreset: "auto",
  })
  const created = createCandidates("u-test", "20261212-test", parsed)
  assert.equal(created.length, 3)
  assert.deepEqual(
    created.map(c => c.explorationPreset),
    ["sharp-commentary", "contrarian-insight", "story-driven"],
  )
  assert.ok(created[0].label.includes("犀利深评"))
  assert.ok(created[1].label.includes("反常识破局"))
  assert.ok(created[2].label.includes("人物叙事"))

  console.log("test-writing-pipeline: all assertions passed")
} finally {
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
