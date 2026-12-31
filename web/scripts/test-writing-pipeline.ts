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
  budgetSourceText,
  buildFactCheckContext,
  compactTextWindow,
  condenseStyleExamples,
  distillWebSupplementsForTarget,
  estimateTokens,
} = await import("../server/writing/contextBudget.ts")
const {
  buildSafetyFallbackWritingContext,
  isHighRiskGovDomain,
  prioritizeSearchResults,
  sanitizeWebContent,
} = await import("../server/writing/contentSanitizer.ts")
const { createDeepSeekClient } = await import("../server/utils/deepseek.ts")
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
    "# 底层长期记忆\n作者长期人设废话" + "记忆。".repeat(500) + "\n# 读者关注记录\n旧文章阅读人数 5000",
    "# 本次提示词\n一堆通用文风规则\n\n## 本篇任务\n写一篇关于社区食堂涨价的深度评论",
    "# 素材分类层：本次按需读取的文件\n一份真实菜单价格记录：两荤一素从 15 元涨到 22 元。",
    "# 作者历史文章（仅参考表达）\n# 另一篇旧文标题\n旧文里的无关数据 999 元",
    "# 汇总层\n## 写作提纲\n- 先写老人点菜时的停顿",
  ].join("\n\n")
  const factContext = buildFactCheckContext(fullContext)
  assert.ok(!factContext.includes("作者长期人设废话"))
  assert.ok(!factContext.includes("旧文里的无关数据 999 元"))
  assert.ok(!factContext.includes("旧文章阅读人数 5000"))
  assert.equal(buildFactCheckContext("# 底层长期记忆\n# 作者画像\n旧文"), "")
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
  const single = createCandidates("u-test", "20261212-test", { ...parsed, count: 1 })
  assert.equal(single[0].explorationPreset, undefined)
  assert.equal(createCandidates("u-test", "20261212-test", { ...parsed, count: 1, explorationPreset: "story-driven" })[0].explorationPreset, "story-driven")

  // 8. 支持关闭 Agent 联网调研（直接写作模式）
  const directInput = parseCandidateInput({
    task: "运维人员的能力模型正在被重新定义",
    materials: "实测数据：液冷机柜 PUE 降到 1.15，但核心瓶颈在故障定位与自动化排障。",
    platform: "wechat",
    count: 1,
    writingAgent: false,
    imageMode: "none",
  })
  assert.equal(directInput.writingAgent, undefined)
  assert.throws(() => parseCandidateInput({
    task: "运维人员的能力模型正在被重新定义",
    materials: "",
    platform: "wechat",
    count: 1,
    writingAgent: false,
  }), /素材/)

  // 9. 网页敏感词脱敏、政务噪声清理与非政策选题排序降权
  assert.equal(isHighRiskGovDomain("https://www.miit.gov.cn/zwgk/index.html"), true)
  assert.equal(isHighRiskGovDomain("https://tech.example.com/liquid-cooling"), false)

  const govPage = [
    "主办单位：某部委信息中心",
    "网站标识码：bm01000001",
    "深入贯彻习近平新时代中国特色社会主义思想，坚持两个维护，落实党中央国务院部署。",
    "行业数据：2026 年液冷机柜单机功率突破 120kW，PUE 降至 1.15，运维团队自动化覆盖率提升至 78%。",
    "联系人手机：13812345678，邮箱 ops@example.com。",
    "京ICP备05000001号",
  ].join("\n")
  const sanitized = sanitizeWebContent(govPage, { url: "https://www.miit.gov.cn/zwgk/index.html" })
  assert.equal(sanitized.changed, true)
  assert.equal(sanitized.isGovDomain, true)
  assert.ok(sanitized.strippedBoilerplateLines >= 3)
  assert.ok(sanitized.redactedCount >= 5)
  assert.ok(!sanitized.text.includes("主办单位"))
  assert.ok(!sanitized.text.includes("习近平"))
  assert.ok(!sanitized.text.includes("两个维护"))
  assert.ok(!sanitized.text.includes("13812345678"))
  assert.ok(!sanitized.text.includes("ops@example.com"))
  assert.ok(sanitized.text.includes("液冷机柜单机功率突破 120kW"))
  assert.ok(sanitized.text.includes("PUE 降至 1.15"))

  const rankedTech = prioritizeSearchResults([
    { url: "https://www.gov.cn/zhengce/1.htm", title: "政策" },
    { url: "https://www.infoq.cn/article/liquid-cooling", title: "行业一线实测" },
  ], "运维人员的能力模型正在被重新定义，但方向不是学更多液冷知识")
  assert.equal(rankedTech[0].url, "https://www.infoq.cn/article/liquid-cooling")

  const rankedPolicy = prioritizeSearchResults([
    { url: "https://www.gov.cn/zhengce/1.htm", title: "政策" },
    { url: "https://www.infoq.cn/article/liquid-cooling", title: "行业一线实测" },
  ], "解读最新工信部数据中心能效政策与国家标准")
  assert.equal(rankedPolicy[0].url, "https://www.gov.cn/zhengce/1.htm")

  const fallbackCtx = buildSafetyFallbackWritingContext([
    "# 本次提示词\n任务：液冷运维能力模型",
    "# 网页搜索层：实际读到的公开网页\nW1 原始政务网页内容：党中央国务院文件……",
    "# 汇总层\n## 写作提纲\n- 聚焦排障能力而非单纯背诵液冷参数",
  ].join("\n\n"))
  assert.ok(!fallbackCtx.includes("原始政务网页内容"))
  assert.ok(fallbackCtx.includes("聚焦排障能力"))

  // 10. 相关度感知证据提炼：长网页保留开头与含关键数据段落
  const multiParaWeb = [
    "开头段：数据中心正在从风冷走向液冷，但运维痛点已经变化。",
    ...Array.from({ length: 8 }, (_, idx) => `背景填充段落 ${idx + 1}：这里是一段与核心指标无关的常规介绍文字，用于模拟长网页里的冗余铺垫。`),
    "关键实测段：2026 年某头部云厂商 120kW 液冷集群运维报告指出，78% 的故障来自链路告警与自动化脚本缺失，而非液冷硬件本身。",
    "结尾段：能力模型的真正分水岭在系统级排障。",
  ].join("\n\n")
  const distilled = budgetSourceText(multiParaWeb, 360, "运维人员 液冷 能力模型 故障 自动化")
  assert.ok(distilled.includes("开头段"))
  assert.ok(distilled.includes("78% 的故障来自链路告警"))
  assert.ok(distilled.length <= 380)

  // 11. DeepSeek 客户端支持按阶段透传合法自定义模型，缺省仍为 deepseek-flash
  let lastModelSent = ""
  const dsModelCheck = createDeepSeekClient(
    { enabled: true, apiKey: "sk-test-model-routing" },
    async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body || "{}")) as { model?: string }
      lastModelSent = parsedBody.model || ""
      return new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: "ok" } }],
        usage: { total_tokens: 10 },
      }), { status: 200, headers: { "content-type": "application/json" } })
    },
  )
  await dsModelCheck.complete({ messages: [{ role: "user", content: "hi" }], model: "deepseek-reasoner" })
  assert.equal(lastModelSent, "deepseek-reasoner")
  await dsModelCheck.complete({ messages: [{ role: "user", content: "hi" }], model: "invalid-model" })
  assert.equal(lastModelSent, "deepseek-flash")

  // 12. 联网搜索结果只能按写作目标提炼为短补充，外地/跑偏长文直接过滤，绝不整页喂给 AI
  const gzhuTask = "# 写作任务要求\n- **文章主题**：寒假怎么找实习\n- **发布平台**：微信公众号"
  const gzhuMaterials = "# 广州大学寒假实习指南｜找岗位、签协议、认学分\n适用对象为广州大学普通本科生。学院分散实习需要提前提交接收函和审批表，区分专业实习、返家乡社会实践与个人日常实习三套材料。"
  const supplementResult = distillWebSupplementsForTarget(
    [
      {
        id: "W1",
        title: "上海学生寒假只有三四周，雅思托福封闭营到底值不值？",
        url: "https://example.com/shanghai-ielts",
        text: "2027年春节在2月6日，上海高校寒假只有三四周，参加雅思托福封闭营需要三个月才能提分。" + "\n\n上海封闭营课程表介绍。".repeat(30),
      },
      {
        id: "W2",
        title: "2027 广东高校寒假返家乡实习与社会实践报名汇总",
        url: "https://example.com/gd-intern",
        text: [
          "这里是无关的网站导航和广告推广文案，与大学生实习毫无关系。",
          "2027 年广东共青团返家乡寒假实习岗位已在广州、佛山等地集中开放，面向广州大学等省内高校本科生提供政务与企业短期实习。",
          "广告位招租，点击关注公众号获取更多商业资讯。",
          "广州人社部门提醒：在校生参加寒假实习应签订书面实习协议而非毕业生三方就业协议，明确实习期限、保险与证明盖章。",
        ].join("\n\n"),
      },
    ],
    gzhuTask,
    gzhuMaterials,
  )
  assert.equal(supplementResult.kept.length, 1, "外地无关长文必须被过滤")
  assert.equal(supplementResult.kept[0].id, "W2")
  assert.equal(supplementResult.dropped.length, 1)
  assert.equal(supplementResult.dropped[0].id, "W1")
  assert.ok(supplementResult.kept[0].excerpt.includes("广州大学"))
  assert.ok(!supplementResult.kept[0].excerpt.includes("广告位招租"), "仅保留命中目标的补充片段，不整页转储")

  console.log("test-writing-pipeline: all assertions passed")
} finally {
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
