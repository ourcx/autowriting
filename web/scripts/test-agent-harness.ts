import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import sharp from "sharp"
import { z } from "zod"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-agent-harness-test-"))
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")
process.env.LOG_DIR = path.join(tmpDir, "logs")

const { resolveModelCapabilities } = await import("../shared/modelCapabilities.ts")
const { DEFAULT_WRITING_BUDGET, FRONTIER_1M_WRITING_BUDGET, resolveWritingBudget } = await import("../server/writing/contextBudget.ts")
const { createDeepSeekClient } = await import("../server/utils/deepseek.ts")
const { HarnessToolRegistry } = await import("../server/agentHarness/toolRegistry.ts")
const { HarnessSessionLog } = await import("../server/agentHarness/sessionLog.ts")
const { prepareArticleWriting } = await import("../server/articleWritingAgent.ts")
const { craftVisualArtifact, sanitizeVisualHtml } = await import("../server/visualCraft.ts")
const { db } = await import("../server/db.ts")

try {
  // 1. 模型能力矩阵与 1M 动态上下文预算
  const dsFlash = resolveModelCapabilities("deepseek", "deepseek-flash", "https://api.deepseek.com")
  assert.equal(dsFlash.profileId, "deepseek-v4.1-flash")
  assert.equal(dsFlash.contextWindowTokens, 1_048_576)
  assert.equal(dsFlash.nativeToolCalling, true)
  assert.equal(dsFlash.parallelToolCalls, true)
  assert.equal(dsFlash.vision, true)
  assert.equal(dsFlash.thinkingProtocol, "deepseek")
  assert.equal(dsFlash.requiresReasoningPassback, true)
  assert.deepEqual(resolveWritingBudget(dsFlash), FRONTIER_1M_WRITING_BUDGET)

  const generic = resolveModelCapabilities("openai-compat", "fixture", "http://127.0.0.1/v1")
  assert.equal(generic.nativeToolCalling, false)
  assert.deepEqual(resolveWritingBudget(generic), DEFAULT_WRITING_BUDGET)

  const gpt5 = resolveModelCapabilities("openai", "gpt-5", "https://api.openai.com/v1")
  assert.equal(gpt5.vision, true)
  assert.equal(gpt5.parallelToolCalls, true)

  // 2. DeepSeek 客户端：原生并行 tool_calls、reasoning_content 保留、多模态 image_url 校验
  let capturedBody: Record<string, unknown> = {}
  const dsClient = createDeepSeekClient(
    { enabled: true, apiKey: "sk-test-harness-placeholder" },
    async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>
      return new Response(
        JSON.stringify({
          choices: [{
            finish_reason: "tool_calls",
            message: {
              content: "",
              reasoning_content: "先并行搜索两个来源，缩短耗时。",
              tool_calls: [
                { id: "call_1", type: "function", function: { name: "search_web", arguments: '{"query":"DeepSeek V4.1"}' } },
                { id: "call_2", type: "function", function: { name: "read_material", arguments: '{"id":"M1"}' } },
              ],
            },
          }],
          usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    },
  )
  const dsToolRes = await dsClient.complete({
    messages: [{ role: "user", content: "测试并行工具调用" }],
    tools: [{ type: "function", function: { name: "search_web", description: "s", parameters: {} } }],
    thinking: true,
  })
  assert.equal(dsToolRes.finishReason, "tool_calls")
  assert.equal(dsToolRes.toolCalls.length, 2)
  assert.equal(dsToolRes.reasoningContent, "先并行搜索两个来源，缩短耗时。")
  assert.equal(capturedBody.parallel_tool_calls, true)
  assert.deepEqual(capturedBody.thinking, { type: "enabled" })
  assert.deepEqual(capturedBody.safety_check, { level: "high" })

  // chat() 多模态 image_url 合法与非法拦截
  const visionClient = createDeepSeekClient(
    { enabled: true, apiKey: "sk-test-vision" },
    async () => new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: "图中柱状图显示耗时降低 58%" } }],
      usage: { total_tokens: 50 },
    }), { status: 200, headers: { "content-type": "application/json" } }),
  )
  const visionChat = await visionClient.chat({
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "读取图片数字" },
        { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=", detail: "high" } },
      ],
    }],
  })
  assert.match(visionChat.content, /58%/)
  await assert.rejects(
    () => visionClient.chat({
      messages: [{
        role: "user",
        content: [{ type: "image_url", image_url: { url: "javascript:alert(1)" } }],
      }],
    }),
    /图片引用不合法/,
  )

  // 3. HarnessToolRegistry：延迟分组加载 + 真实并发波次调度
  const registry = new HarnessToolRegistry()
  let inFlight = 0
  let maxConcurrent = 0
  const serialOrder: string[] = []

  registry.register({
    name: "fast_read",
    group: "research",
    concurrencySafe: true,
    description: "只读并发工具",
    parameters: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
    schema: z.object({ key: z.string() }),
    async execute({ key }) {
      inFlight += 1
      maxConcurrent = Math.max(maxConcurrent, inFlight)
      await new Promise(resolve => setTimeout(resolve, 40))
      inFlight -= 1
      return { text: `read:${key}` }
    },
  })
  registry.register({
    name: "stateful_click",
    group: "browser",
    concurrencySafe: false,
    description: "有状态串行工具",
    parameters: { type: "object", properties: { step: { type: "string" } }, required: ["step"] },
    schema: z.object({ step: z.string() }),
    async execute({ step }) {
      assert.equal(inFlight, 0, "有状态工具执行时不得与只读并发波次重叠")
      serialOrder.push(step)
      return { text: `click:${step}` }
    },
  })
  registry.register({
    name: "deferred_term",
    group: "terminal",
    deferred: true,
    concurrencySafe: false,
    description: "延迟加载终端",
    parameters: { type: "object", properties: {} },
    schema: z.object({}),
    async execute() {
      return { text: "term-ok" }
    },
  })

  // 未激活前不应出现在 OpenAI tools 列表中，但应出现 activate_tool_group
  const initialTools = registry.getOpenAiTools().map(t => t.function.name)
  assert.ok(!initialTools.includes("deferred_term"))
  assert.ok(initialTools.includes("activate_tool_group"))
  assert.match(registry.getDeferredCatalogSummary(), /terminal/)

  const batchOut = await registry.executeBatch(
    [
      { id: "c1", type: "function", function: { name: "fast_read", arguments: '{"key":"A"}' } },
      { id: "c2", type: "function", function: { name: "fast_read", arguments: '{"key":"B"}' } },
      { id: "c3", type: "function", function: { name: "stateful_click", arguments: '{"step":"1"}' } },
      { id: "c4", type: "function", function: { name: "activate_tool_group", arguments: '{"group":"terminal"}' } },
    ],
    0,
    AbortSignal.timeout(5000),
  )
  assert.equal(maxConcurrent, 2, "相邻的两个只读工具应真实并行执行")
  assert.equal(batchOut.parallelBatches, 1)
  assert.equal(batchOut.maxWaveSize, 2)
  assert.deepEqual(batchOut.executed.map(e => e.toolCallId), ["c1", "c2", "c3", "c4"])
  assert.deepEqual(serialOrder, ["1"])
  assert.ok(registry.getOpenAiTools().some(t => t.function.name === "deferred_term"), "激活后延迟工具应立即进入 Schema")

  // 4. HarnessSessionLog：严格保留 reasoning_content + 多模态视觉帧注入 + 超阈压缩
  const log = new HarnessSessionLog("sys", "init")
  log.appendAssistantTurn({
    content: "",
    reasoningContent: "需要同时查看截图和网页正文",
    toolCalls: [{ id: "tc1", type: "function", function: { name: "browser_view", arguments: "{}" } }],
  })
  const addedImages = log.appendToolResults(
    [{
      toolCallId: "tc1",
      name: "browser_view",
      argsRaw: "{}",
      durationMs: 12,
      parallelWave: false,
      result: {
        text: "A".repeat(2500),
        images: [{ label: "视口截屏", dataUrl: "data:image/jpeg;base64,/9j/4AAQ", detail: "high" }],
      },
    }],
    { allowVision: true },
  )
  assert.equal(addedImages, 1)
  assert.equal(log.getVisualObservations(), 1)
  const msgs = log.getMessages()
  assert.equal(msgs[2].reasoning_content, "需要同时查看截图和网页正文", "必须原样保留 reasoning_content 防止 DeepSeek 400")
  assert.equal(msgs[3].role, "tool")
  assert.equal(msgs[4].role, "user")
  assert.ok(Array.isArray(msgs[4].content) && msgs[4].content.some(p => p.type === "image_url"))

  // 填充后续消息并触发压缩，确认旧长输出和旧图片帧被折叠，但末尾 6 条受保护
  for (let i = 0; i < 6; i++) log.appendUserText(`tail-${i}`)
  assert.equal(log.compactIfNeeded(1000), true)
  assert.equal(log.getCompactionCount(), 1)
  assert.ok(typeof log.getMessages()[3].content === "string" && log.getMessages()[3].content.includes("已按上下文预算折叠"))
  assert.ok(typeof log.getMessages()[4].content === "string" && log.getMessages()[4].content.includes("早期视觉帧已从上下文释放"))

  // 5. prepareArticleWriting 端到端原生并行工具波次 + reasoning_content 回传校验
  let parallelTurn = 0
  let sawReasoningPassedBack = false
  let readInFlight = 0
  let maxReadConcurrent = 0
  const nativePrepared = await prepareArticleWriting({
    task: "分析 DeepSeek V4.1-Flash-1214 的并行工具调用与多模态能力",
    materials: "目录：M1 核心更新摘要",
    materialSections: [{ id: "M1", filename: "01-summary.md", title: "核心更新摘要", summary: "V4.1 发布要点", content: "V4.1-Flash-1214 引入原生并行工具调用与 CUA 能力。", characters: 29 }],
    platform: "wechat",
    sourceArticle: "",
    writingContext: "说人话、讲透本质。",
    examples: [],
    capabilities: dsFlash,
    harnessMode: "auto",
    enableThinking: true,
    contextBudget: FRONTIER_1M_WRITING_BUDGET,
    signal: AbortSignal.timeout(10_000),
    progress: () => {},
    web: {
      search: async (q) => [
        { url: `https://example.com/a?q=${encodeURIComponent(q)}`, title: "官方发布公告", snippet: "V4.1 公告", source: "官网" },
        { url: "https://example.com/b", title: "工程基准评测", snippet: "DeepSWE 与 Terminal-Bench 数据", source: "评测" },
      ],
      read: async (url) => {
        readInFlight += 1
        maxReadConcurrent = Math.max(maxReadConcurrent, readInFlight)
        await new Promise(resolve => setTimeout(resolve, 35))
        readInFlight -= 1
        return url.includes("/a")
          ? "DeepSeek V4.1-Flash-1214 通过并行工具调用显著压缩端到端等待耗时。"
          : "在 DeepSWE v1.1 与 Terminal-Bench 4.1 上取得性能-耗时帕累托改进。"
      },
    },
    completeWithTools: async (req) => {
      parallelTurn += 1
      assert.equal(req.thinking, true)
      assert.equal(req.parallelToolCalls, true)
      if (parallelTurn === 1) {
        return {
          content: "",
          reasoningContent: "第一轮并行读取素材 M1 并搜索公开资料",
          toolCalls: [
            { id: "t1", type: "function", function: { name: "read_material", arguments: '{"id":"M1"}' } },
            { id: "t2", type: "function", function: { name: "search_web", arguments: '{"query":"DeepSeek V4.1 Flash 1214"}' } },
          ],
          finishReason: "tool_calls",
        }
      }
      if (parallelTurn === 2) {
        if (req.messages.some(m => m.role === "assistant" && m.reasoning_content === "第一轮并行读取素材 M1 并搜索公开资料")) {
          sawReasoningPassedBack = true
        }
        return {
          content: "",
          reasoningContent: "第二轮并行读取 W1 和 W2 原文",
          toolCalls: [
            { id: "t3", type: "function", function: { name: "read_source", arguments: '{"id":"W1"}' } },
            { id: "t4", type: "function", function: { name: "read_source", arguments: '{"id":"W2"}' } },
          ],
          finishReason: "tool_calls",
        }
      }
      return {
        content: "",
        reasoningContent: "证据已齐备，收束调研",
        toolCalls: [
          {
            id: "t5",
            type: "function",
            function: {
              name: "finish_research",
              arguments: JSON.stringify({ angle: "从单步慢轮询到并行多模态 Agent", outline: ["并行提速", "多模态闭环"], cautions: [] }),
            },
          },
        ],
        finishReason: "tool_calls",
      }
    },
    complete: async () => "提纲：\n1. 并行工具波次压缩墙钟耗时\n2. 视觉反馈闭环重塑写作与排版",
  })

  assert.equal(sawReasoningPassedBack, true, "多轮并行工具调用必须原样回传上一轮 reasoning_content")
  assert.equal(maxReadConcurrent, 2, "read_source(W1) 与 read_source(W2) 必须真实并行读取")
  assert.equal(nativePrepared.harnessMetrics?.engine, "native-parallel")
  assert.ok((nativePrepared.harnessMetrics?.parallelBatches || 0) >= 2)
  assert.equal(nativePrepared.harnessMetrics?.thinkingTurns, 3)
  assert.equal(nativePrepared.sources.filter(s => s.read).length, 2)
  assert.ok(nativePrepared.prompt.includes("Terminal-Bench 4.1"))

  // 5b. 上游不支持 tools 时首轮优雅回退到经典 JSON 动作模式
  let fallbackJsonCalls = 0
  const fallbackPrepared = await prepareArticleWriting({
    task: "测试旧中转站降级",
    materials: "已有素材：降级也能完整生成。",
    platform: "wechat",
    sourceArticle: "",
    writingContext: "说人话。",
    examples: [],
    capabilities: dsFlash,
    harnessMode: "auto",
    signal: AbortSignal.timeout(5000),
    progress: () => {},
    web: {
      search: async () => [{ url: "https://example.com/fallback", title: "降级来源", snippet: "ok", source: "s" }],
      read: async () => "降级来源完整正文内容，用于确认降级后证据正常落盘。",
    },
    completeWithTools: async () => {
      throw new Error("模型请求失败（HTTP 400）：tools not supported")
    },
    complete: async (_msgs, phase) => {
      if (phase === "decision") {
        fallbackJsonCalls += 1
        if (fallbackJsonCalls === 1) return '{"action":"search_web","query":"测试 降级"}'
        if (fallbackJsonCalls === 2) return '{"action":"read_source","id":"W1"}'
        return '{"action":"finish","plan":{"angle":"平滑降级"}}'
      }
      return "降级提纲：1. 平滑兼容"
    },
  })
  assert.equal(fallbackPrepared.harnessMetrics?.engine, "json-fallback")
  assert.equal(fallbackPrepared.sources.filter(s => s.read).length, 1)

  // 6. Visual Craft HTML 安全净化 + 视觉自检缺陷触发自动返修闭环
  const dirtyHtml = `<div onclick="evil()"><script>alert(1)</script><iframe src="https://x"></iframe><img src="https://evil.com/a.png"/><p style="background:url(https://evil.com/bg.png)">干净正文</p></div>`
  const cleanHtml = sanitizeVisualHtml(dirtyHtml)
  assert.ok(!cleanHtml.includes("<script"))
  assert.ok(!cleanHtml.includes("<iframe"))
  assert.ok(!cleanHtml.includes("onclick"))
  assert.ok(!cleanHtml.includes("https://evil.com"))
  assert.ok(cleanHtml.includes("干净正文"))

  const samplePng = await sharp({
    create: { width: 960, height: 480, channels: 4, background: { r: 250, g: 250, b: 247, alpha: 1 } },
  }).png().toBuffer()

  let craftModelCall = 0
  let renderCount = 0
  const crafted = await craftVisualArtifact(
    {
      userId: "u-visual-test",
      articleId: "20261214-visual-test",
      title: "DeepSeek V4.1 架构对比",
      brief: "对比旧单步 Agent 与并行多模态 Harness",
      kind: "comparison",
      accentColor: "#135D3E",
      config: { articleProvider: "deepseek", articleModel: "deepseek-flash", deepseekApiKey: "sk-test" },
    },
    {
      renderHtml: async () => {
        renderCount += 1
        return { png: samplePng, width: 1920, height: 960 }
      },
      persistImage: async () => ({ id: "img-test-1", url: "/api/images/uploads/img-test-1.png" }),
      completeModel: async () => {
        craftModelCall += 1
        if (craftModelCall === 1) {
          return { data: { choices: [{ message: { content: "```html\n<section><h2>初版对比卡</h2><p>存在溢出</p></section>\n```" }, finish_reason: "stop" }] } }
        }
        if (craftModelCall === 2) {
          return {
            data: {
              choices: [{
                message: { content: JSON.stringify({ passed: false, score: 66, summary: "右侧标题轻度截断", defects: ["右侧栏标题过长导致截断"] }) },
                finish_reason: "stop",
              }],
            },
          }
        }
        if (craftModelCall === 3) {
          return { data: { choices: [{ message: { content: "<section><h2>修复版对比卡</h2><p>排版均衡清晰</p></section>" }, finish_reason: "stop" }] } }
        }
        return {
          data: {
            choices: [{
              message: { content: JSON.stringify({ passed: true, score: 94, summary: "修复后层级清晰、无溢出", defects: [] }) },
              finish_reason: "stop",
            }],
          },
        }
      },
    },
  )
  assert.equal(crafted.repaired, true)
  assert.equal(crafted.rounds, 2)
  assert.equal(renderCount, 2)
  assert.equal(crafted.critique.passed, true)
  assert.equal(crafted.critique.score, 94)
  assert.equal(crafted.critique.visionChecked, true)

  console.log("✅ test-agent-harness: 全部 DeepSeek V4.1 并行 Harness、视觉回传与自检返修断言通过")
} finally {
  try { db.close() } catch { /* ignore */ }
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
