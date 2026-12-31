import type { WritingAgentMessage } from "../server/articleWritingAgent.ts"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sharp from "sharp"

const directory = mkdtempSync(join(tmpdir(), "article-writing-agent-"))
process.env.DATA_DIR = join(directory, "data")
process.env.DRAFTS_DIR = join(directory, "drafts")
process.env.LOG_DIR = join(directory, "logs")
const { readArticlePage } = await import("../server/utils/search/readArticlePage.ts")
const { readWechatArticleWithBrowser } = await import("../server/utils/search/wechatArticleBrowser.ts")
const { assessPageText, extractReadablePage } = await import("../server/utils/search/pageContent.ts")
const { extractPublicSourceUrls } = await import("../server/utils/search/sourceUrls.ts")
const { preservesDraftAnchors, protectedDraftQuotes, draftAnchorIssues } = await import("../server/writingAgentPolicy.ts")
const { articleImageSources, prepareArticleImages } = await import("../server/articleImages.ts")
const { WritingToolSession } = await import("../server/writingTools.ts")
const { prepareArticleWriting, taskRestrictsWebResearch, WritingAgentModelError } = await import("../server/articleWritingAgent.ts")
const { checkArticleFacts, reviseArticleDraft } = await import("../server/writingRevision.ts")
const { findWritingExamples } = await import("../server/rag.ts")
const { db, setSetting } = await import("../server/db.ts")
const { buildWritingContext } = await import("../server/writingContext.ts")

function draft(owner: string, id: string, sentence: string) {
  const raw = join(directory, "drafts", owner, id, "raw")
  mkdirSync(raw, { recursive: true })
  writeFileSync(join(raw, "article_raw.md"), `# ${id}\n\n${sentence.repeat(14)}`)
}

try {
  draft("author", "20261114-current", "这篇是当前母稿。")
  const historyText = "调研校舍建设时，我先找公告，再确认是哪栋楼。" + "要看公告日期。".repeat(10)
  draft("author", "20261112-history", historyText)
  draft("other", "20261113-private", "调研校舍建设，这段是其他账号私有正文。")
  setSetting("creator_writing_profile:author", { persona: { enabled: true, speakingStyle: "先说我实际看到什么，再解释判断" } })
  const signal = AbortSignal.timeout(15000)
  const examples = await findWritingExamples("author", "20261114-current", "校舍建设", {}, signal)
  assert.deepEqual(examples.map(item => item.id), ["20261112-history"])
  assert.ok(examples[0].excerpt.includes(historyText.repeat(14)))
  draft("author", "20261113-new", "校舍建设先看校方发布的施工日期。")
  assert.ok((await findWritingExamples("author", "20261114-current", "校舍建设", {}, signal)).some(item => item.id === "20261113-new"))
  const authorMemory = `作者记忆起点\n${"长期写作约定。".repeat(2200)}\n只有记忆末尾才有的原句。`
  setSetting("global_memory:author", authorMemory)
  const writingContext = await buildWritingContext("author", { includeWritingGuide: false })
  assert.match(writingContext, /先说我实际看到什么/)
  assert.ok(writingContext.includes(authorMemory), "作者保存的长期记忆应完整进入写作上下文")

  const prompts: WritingAgentMessage[][] = []
  const actions: string[] = []
  const trace: { kind: string; status?: string; output?: string }[] = []
  const steps = [
    '{"action":"search_web","query":"校舍建设 官方公告"}',
    '{"action":"read_source","id":"W2"}',
    '{"action":"find_in_page","id":"W2","term":"11 月 10 日"}',
    '{"action":"find_in_materials","term":"作者素材"}',
    '{"action":"finish","plan":{"angle":"现有公告确认了什么","outline":["先讲已经确认的时间"]}}',
    "来自 W2 的事实：11 月 10 日公示了设计招标。施工日期仍未知。",
  ]
  const prepared = await prepareArticleWriting({
    task: "写一篇校舍建设进展", materials: "作者素材见 https://example.com/materials",
    platform: "wechat", sourceArticle: "", writingContext, examples, signal, progress: message => actions.push(message),
    startStep: kind => result => trace.push({ kind, ...result }),
    complete: async messages => { prompts.push(messages); return steps.shift() || "" },
    web: {
      search: async query => {
        assert.equal(query, "校舍建设 官方公告")
        return [
          { url: "javascript:bad", title: "无效结果", snippet: "", source: "" },
          { url: "https://example.com/notice", title: "校方公告", snippet: "预览声称已经开工", source: "学校官网" },
        ]
      },
      read: async url => {
        assert.equal(url, "https://example.com/notice")
        return "11 月 10 日公示了设计招标，公告没有给出开工日期。"
      },
    },
  })
  assert.equal(prompts.length, 6)
  assert.deepEqual(prompts[1].map(message => message.role), ["system", "user", "assistant", "user"])
  assert.deepEqual(JSON.parse(prompts[1][2].content), { action: "search_web", query: "校舍建设 官方公告" })
  assert.match(prompts[1][3].content, /搜索「校舍建设 官方公告」[\s\S]*W2 校方公告[\s\S]*预览声称已经开工/)
  assert.deepEqual(JSON.parse(prompts[2][4].content), { action: "read_source", id: "W2" })
  assert.match(prompts[2].at(-1)!.content, /公告没有给出开工日期/)
  assert.equal(prompts[2][1].content, prompts[3][1].content, "后续轮次保留同一篇原任务")
  assert.equal(prompts[2][3].content, prompts[3][3].content, "工具观察保留，网页快照不在历史中重复")
  const outlineMessages = prompts.at(-1)!
  assert.match(outlineMessages[0].content, /写作准备/)
  assert.match(outlineMessages[1].content, /写一篇校舍建设进展/)
  assert.deepEqual(outlineMessages.filter(message => message.role === "assistant").map(message => JSON.parse(message.content).action),
    ["search_web", "read_source", "find_in_page", "find_in_materials", "finish"])
  assert.match(outlineMessages.at(-1)!.content, /调研阶段的写作方向[\s\S]*现有公告确认了什么/)
  assert.doesNotMatch(outlineMessages.map(message => message.content).join("\n"), /预览声称已经开工/)
  assert.match(prepared.prompt, /先说我实际看到什么/)
  assert.ok(prepared.prompt.includes(authorMemory))
  assert.match(prepared.prompt, /我先找公告/)
  assert.match(prepared.prompt, /短例子（虚构/)
  assert.match(prepared.prompt, /写作提纲/)
  assert.doesNotMatch(prepared.prompt, /预览声称已经开工|其他账号私有正文/)
  assert.deepEqual(prepared.sources, [{ url: "https://example.com/notice", title: "校方公告", publishedAt: undefined, read: true }])
  assert.deepEqual(prepared.referenceArticleIds, ["20261112-history"])
  assert.ok(actions.includes("正在读取原始来源"))
  assert.equal(trace.filter(step => step.kind === "find").length, 2)
  assert.match(trace.find(step => step.kind === "find")?.output || "", /11 月 10 日/)

  const base = {
    task: "写作任务", materials: "已有用户素材", platform: "wechat" as const, sourceArticle: "",
    writingContext: "", examples: [], signal, progress: () => {},
  }
  const layeredActions = [
    '{"action":"read_material","id":"M3"}',
    '{"action":"finish","plan":{"angle":"先写广州大学原话","outline":["引用原话再补背景"]}}',
    "只使用已读取的广州大学原话，背景故事仍不进入正文。",
  ]
  const selectedSection = `广州大学原话：项目仍处于设计招标阶段。\n${"关于招标范围的说明。".repeat(2200)}分类原文到此结束。`
  const materialRequests: WritingAgentMessage[][] = []
  const layered = await prepareArticleWriting({
    ...base,
    task: "根据广州大学原话写一篇文章，选题方向是『广州大学管理学院和广外其他对比』。",
    materials: "# 素材场景目录\n\n- M1 · 是谁的例子.md\n- M2 · 背景故事.md\n- M3 · 相关广州大学原话素材.md",
    materialsOriginalLength: 180_000,
    materialSections: [
      { id: "M1", title: "是谁的例子", filename: "01-是谁的例子.md", characters: 8, preview: "人物例子", content: "未选择的人物例子。" },
      { id: "M2", title: "背景故事", filename: "02-背景故事.md", characters: 8, preview: "背景故事", content: "未选择的背景故事。" },
      { id: "M3", title: "相关广州大学原话素材", filename: "03-相关广州大学原话素材.md", characters: selectedSection.length, preview: "学校原话", content: selectedSection },
    ],
    startStep: () => () => {},
    complete: async messages => { materialRequests.push(messages); return layeredActions.shift() || "" },
  })
  assert.match(layered.prompt, /# 底层长期记忆/)
  assert.match(layered.prompt, /# 本次提示词/)
  assert.match(layered.prompt, /# 素材分类层/)
  assert.match(layered.prompt, /广州大学原话：项目仍处于设计招标阶段/)
  assert.ok(layered.prompt.includes(selectedSection))
  assert.ok(!materialRequests[0].some(message => message.content.includes(selectedSection)))
  for (const request of materialRequests.slice(1)) {
    assert.equal(request.map(message => message.content).join("\n").split(selectedSection).length, 2, "只带一份已选分类全文")
  }
  assert.match(layered.prompt, /# 汇总层/)
  assert.doesNotMatch(layered.prompt, /未选择的人物例子|未选择的背景故事/)
  assert.deepEqual(extractPublicSourceUrls([
    "[校方公告](https://news.gzhu.edu.cn/info/1002/55287.htm)、[广州日报](https://news.dayoo.com/a)",
    "原始链接：https://example.com/report.html），后续说明不属于 URL",
  ].join("\n")), [
    "https://news.gzhu.edu.cn/info/1002/55287.htm",
    "https://news.dayoo.com/a",
    "https://example.com/report.html",
  ])
  assert.equal(assessPageText("首页\n新闻\n通知\n机构设置\n联系我们\n返回顶部").usable, false)
  const extracted = extractReadablePage(`<body><header>${"导航".repeat(100)}</header><div class="dy-article"><h1>大豆测产</h1><div id="text_content"><p>${"广州大学团队完成大豆实收测产，亩产数据经过现场核验。".repeat(4)}</p><p>${"报道同时说明了试验面积、品种名称和测产时间。".repeat(4)}</p></div><div class="related">${"相关推荐".repeat(100)}</div></div></body>`, "https://news.example.com/a")
  assert.equal(extracted.selector, "#text_content")
  assert.match(extracted.text, /广州大学团队完成大豆实收测产/)
  assert.doesNotMatch(extracted.text, /导航|相关推荐/)
  const wikiParagraph = "这段正文记载了车站启用日期与出入口位置。".repeat(1400)
  const wiki = extractReadablePage(`<main role="main"><h1>交通词条</h1><p>工具栏文字</p>
    <div id="mw-content-text"><div class="mw-parser-output"><div class="toc">站内目录</div>
    <p>${wikiParagraph}</p><table><tr><td>出口 A</td><td><a href="/index.php?title=Station">旧站名</a></td></tr></table>
    <a href="/index.php/Line">换乘线路</a><figure><a href="/wiki/File:Station.jpg"><img src="/thumb.png" alt="站厅平面图"></a>
    <figcaption>拍摄于开通当日</figcaption></figure><a href="https://news.example.com/notice">开通公告</a>
    <p>词条的最后一个段落。</p></div></div></main>`, "https://wiki.example.org/index.php?title=Test", true)
  assert.ok(wiki.text.includes(wikiParagraph))
  for (const label of ["旧站名", "换乘线路", "出口 A", "站厅平面图", "拍摄于开通当日", "https://news.example.com/notice", "词条的最后一个段落"]) {
    assert.ok(wiki.text.includes(label), label)
  }
  assert.doesNotMatch(wiki.text, /工具栏文字|站内目录|index\.php|File:Station|thumb\.png/)
  const malformed = await prepareArticleWriting({ ...base, complete: async (_messages, phase) => phase === "decision" ? "无效动作" : "根据现有素材写作" })
  assert.match(malformed.prompt, /根据现有素材写作/)
  const scopedActions = [
    '{"action":"search_web","query":"广州大学 挑战杯"}',
    '{"action":"read_source","id":"W1"}',
    '{"action":"read_source","id":"W2"}',
    '{"action":"finish","plan":{}}',
  ]
  const scoped = await prepareArticleWriting({
    ...base, task: "# 写作任务要求\n- **文章主题**：广州大学比赛介绍", materials: "",
    complete: async (_messages, phase) => phase === "outline" ? "只用广州大学来源写本校事实，别校页面只解释比赛概念。" : scopedActions.shift() || '{"action":"finish","plan":{}}',
    web: {
      search: async () => [
        { url: "https://youth.gzhu.edu.cn/notice", title: "广州大学挑战杯通知", snippet: "预览", source: "校团委" },
        { url: "https://example.edu.cn/notice", title: "广东理工职业学院挑战杯通知", snippet: "预览", source: "其他学校" },
      ],
      read: async url => url.includes("gzhu")
        ? "广州大学发布挑战杯校赛通知，正文列明了参赛范围、作品要求、报名日期和校内负责单位。通知同时说明了评审流程和材料提交方式。"
        : "广东理工职业学院发布本校挑战杯通知，正文列明了该校参赛范围、报名日期、评审流程和负责部门。这些安排只适用于该学院。",
    },
  })
  assert.deepEqual(scoped.sources.map(source => source.scope), [undefined, "background"])
  assert.match(scoped.prompt, /已读背景资料，只能解释通用概念/)
  assert.match(scoped.prompt, /1 篇背景资料，不能用来证明任务主体/)
  const notices = [
    { title: "深圳大学简章", fact: "深圳大学开放线上申请。" },
    { title: "广州大学招生通知", fact: "广州大学接受跨院报考。" },
    { title: "广州大学补充公告", fact: "广州大学面试安排在周五。" },
  ]
  const middleFacts = [
    "招生安排已另行通知。", "调剂名单只在院内公布。", "校际联办只面向二年级学生。",
  ]
  const noticeActions = ["search", "W1", "W2", "W3", "find"]
  const noticePages = notices.map(({ fact }, i) => fact + "以下是报考流程的详细说明。".repeat(1600)
    + middleFacts[i] + "另附往年流程备查。".repeat(1600) + "以上为公告全文。")
  const noticeRequests: WritingAgentMessage[][] = []
  const noticesBrief = await prepareArticleWriting({
    ...base, task: "广州大学招生安排与「校际联办」", materials: "",
    complete: async (messages, phase) => {
      noticeRequests.push(messages)
      if (phase === "outline") return "按两份本校公告整理招生安排。"
      const id = noticeActions.shift()
      if (id === "search") return '{"action":"search_web","query":"广州大学招生安排"}'
      if (id === "find") return '{"action":"find_in_page","id":"W2","term":"调剂名单"}'
      return id ? JSON.stringify({ action: "read_source", id }) : '{"action":"finish","plan":{}}'
    },
    web: {
      search: async () => notices.map(({ title }, i) => ({ title, url: `https://example.com/${i}`, snippet: "", source: "" })),
      read: async url => noticePages[Number(new URL(url).pathname.slice(1))],
    },
  })
  assert.equal(noticesBrief.sources.length, notices.length)
  for (const [index, page] of noticePages.entries()) {
    assert.ok(page.length > 24_000)
    assert.equal(noticesBrief.prompt.split(page).length, 2, "成稿模型应收到一份未经裁剪的原文")
    for (const request of noticeRequests.slice(index + 2)) {
      assert.equal(request.map(message => message.content).join("\n").split(page).length, 2, "已读的整页只在当前快照出现一次")
    }
  }
  assert.ok(noticesBrief.prompt.indexOf(notices[2].fact) < noticesBrief.prompt.indexOf(notices[0].fact))
  const realFetch = globalThis.fetch
  const publicUrl = "https://1.1.1.1/fixture"
  try {
    globalThis.fetch = async input => {
      assert.equal(String(input), publicUrl)
      const page = new Response(
        `<body><nav>导航 ${"甲".repeat(180)}</nav><div id="js_content"><div><p>公众号嵌套容器中的第一段正文，说明项目于十一月启动，并给出了公开的建设范围和负责单位。</p></div><p>第二段也应读取，其中记录了公告时间、实施边界和后续安排，足以确认这不是外层菜单或验证页面。</p></div><footer>页脚</footer></body>`,
        { headers: { "Content-Type": "text/html" } },
      )
      Object.defineProperty(page, "url", { value: "https://mp.weixin.qq.com/s/fixture" })
      return page
    }
    const page = await readArticlePage(publicUrl, { sameOrigin: true })
    assert.equal(page.method, "webfetch")
    assert.match(page.content, /第一段正文[\s\S]*第二段/)
    assert.doesNotMatch(page.content, /导航|页脚/)
    await assert.rejects(readArticlePage("http://127.0.0.1/test"), /无法通过公网访问/)
    globalThis.fetch = async () => new Response(
      "<body><main>环境异常，请先完成验证</main>" + " ".repeat(220) + "</body>",
      { headers: { "Content-Type": "text/html" } },
    )
    const fallback = await readArticlePage(publicUrl, {
      fetchWithDeepSeek: async () => "[校方公告](https://example.com) 仅公示设计招标，公告列明了项目范围、负责单位、申报期限和材料提交方式。页面没有宣布已经开工，也没有给出施工完成时间或现场施工安排，因此当前只能确认招标信息已经公开，不能把设计招标写成项目正式开工。",
    })
    assert.equal(fallback.method, "deepseek")
    assert.match(fallback.content, /^\[校方公告\]/)
  } finally { globalThis.fetch = realFetch }

  // 公众号阅读器只负责解析 DOM，浏览器启动、路由和回收由统一会话负责。
  const wechatUrl = "https://mp.weixin.qq.com/s/browser-fixture"
  let disposed = false
  const browserContent = "这是浏览器执行原站脚本后显示的公众号正文。正文列明了活动时间、承办单位、参赛范围和公开结果，并补充了现场安排、报名期限和结果核验方式。页面内容连续完整，可以排除导航壳、登录提示和人机验证页面，作为本次写作引用的公开原文。"
  const browserPage = await readWechatArticleWithBrowser(wechatUrl, AbortSignal.timeout(12000), () => ({
    async open(url, timeout) {
      assert.equal(url, wechatUrl)
      assert.equal(timeout, 8000)
      return {
        waitForFunction: async () => undefined,
        content: async () => `<body><div id="js_content">${browserContent}</div></body>`,
      }
    },
    async dispose() { disposed = true },
  }))
  assert.match(browserPage, /执行原站脚本后显示/)
  assert.equal(disposed, true)
  const blockedPage = await readWechatArticleWithBrowser(wechatUrl, AbortSignal.timeout(12000), () => ({
    async open() {
      return {
        waitForFunction: async () => undefined,
        content: async () => "<body><main>环境异常，请先完成验证</main></body>",
      }
    },
    async dispose() {},
  }))
  assert.equal(blockedPage, "")
  const privatePage = "https://mp.weixin.qq.com/cgi-bin/home"
  await assert.rejects(readArticlePage(privatePage), /已公开的公众号文章/)

  const originalDraft = "# 招标进展\n\n能确定的只有一件事：公告于 5 月 10 日发布。原文「设计招标」见[公告](https://example.com/a)。"
  const rewrite = "# 招标进展\n\n公告于 5 月 10 日发布，原文「设计招标」见[公告](https://example.com/a)。"
  assert.equal(preservesDraftAnchors(originalDraft, rewrite), true)
  assert.equal(preservesDraftAnchors(originalDraft, rewrite.replace("10 日", "11 日")), false)
  assert.equal(preservesDraftAnchors(originalDraft, rewrite.replace("设计招标", "正式开工")), false)
  assert.equal(preservesDraftAnchors(originalDraft, rewrite.replace("/a)", "/b)")), false)
  assert.equal(preservesDraftAnchors(originalDraft, rewrite + "据说投资 72 万。"), false)
  assert.deepEqual(layered.quoteSourceRanges.map(([start, end]) => layered.prompt.slice(start, end)), [selectedSection])
  assert.ok(layered.prompt.includes("『广州大学管理学院和广外其他对比』"))
  assert.deepEqual(protectedDraftQuotes("题目是『广州大学管理学院和广外其他对比』。", [selectedSection]), [])
  assert.deepEqual(prepared.quoteSourceRanges.map(([start, end]) => prepared.prompt.slice(start, end)), [
    "作者素材见 https://example.com/materials", "11 月 10 日公示了设计招标，公告没有给出开工日期。",
  ])
  const authorLabels = "# 课程选择\n\n讨论“谁更强”之前，先拆开“专业加法”，看看课程设置。"
  const editedLabels = "# 课程选择\n\n比较两所学校的课程，不妨先看学生每周究竟学些什么。"
  const labeledSource = ["学院把跨院系学习称为「课程组合」。培养方案已公开。比较谁更强之前可以先看课程。"]
  const labels = protectedDraftQuotes(authorLabels, labeledSource)
  assert.deepEqual(labels, [])
  assert.deepEqual(protectedDraftQuotes("换句话说，“谁更强”得看课程。", labeledSource), [])
  assert.deepEqual(draftAnchorIssues(authorLabels, editedLabels, labels), [])
  assert.ok(draftAnchorIssues(authorLabels, editedLabels).some(issue => issue.includes("原样引语")), "缺少来源的旧候选仍采用严格检查")
  const genuine = "“课程组合”和“培养方案已公开”各有含义。校方表示：“仍在讨论”。"
  assert.deepEqual(protectedDraftQuotes(genuine, labeledSource), ["“课程组合”", "“培养方案已公开”", "“仍在讨论”"])
  assert.ok(draftAnchorIssues(genuine, genuine.replace("培养方案已公开", "培养方案将公开"), protectedDraftQuotes(genuine, labeledSource)).some(issue => issue.includes("原样引语")))
  assert.ok(draftAnchorIssues("# 课程\n\n作者称它为“方案 12”。", "# 课程\n\n建议按方案 13 比较。", []).some(issue => issue.includes("数字有变化")))
  const unavailable = await prepareArticleWriting({
    ...base, complete: async () => { throw new Error("provider temporarily unavailable") },
  })
  assert.match(unavailable.prompt, /已有用户素材/)
  const fallbackCalls: string[] = []
  const fallback = await prepareArticleWriting({
    ...base, task: "查公开项目的最新进展",
    complete: async (_messages, phase) => phase === "query" ? "公开项目 最新 官方进展"
      : phase === "decision" ? '{"action":"finish","plan":{}}' : "页面没有写开工日期。",
    web: {
      search: async query => {
        fallbackCalls.push(query)
        return [{ url: "https://example.com/official", title: "官方网", snippet: "仅供预览", source: "官方" }]
      },
      read: async url => { fallbackCalls.push(url); return "页面没有写开工日期。" },
    },
  })
  assert.deepEqual(fallbackCalls, ["公开项目 最新 官方进展", "https://example.com/official"])
  assert.equal(fallback.sources.length, 1)
  const weakCalls: string[] = []
  const weakPhases: string[] = []
  const weak = await prepareArticleWriting({
    ...base, task: "- **文章主题**：广州大学招生公告\n核对 https://example.com/reference", materials: "个人笔记里的未公开数据",
    complete: async (messages, phase) => {
      weakPhases.push(phase)
      if (weakPhases.length === 1) {
        assert.match(messages[0].content, /search_web/)
        assert.doesNotMatch(messages[0].content, /terminal_exec|compare_sources|browser_open/)
      }
      if (phase === "query") {
        assert.doesNotMatch(messages.map(message => message.content).join(" "), /个人笔记里的未公开数据/)
        return '{"action":"finish","plan":{}}'
      }
      return phase === "decision" ? "动作格式错误" : "以校方公告的招生范围为准。"
    },
    web: {
      search: async query => {
        weakCalls.push(query)
        return [{ title: "广州大学招生公告", url: "https://example.com/official", snippet: "未经核实的搜索摘要", source: "学校" }]
      },
      read: async url => {
        weakCalls.push(url)
        return url.endsWith("/reference") ? "中山大学公布了本校的招生范围。" : "广州大学本年度招生面向全国。"
      },
    },
  })
  assert.deepEqual(weakPhases, ["decision", "query", "decision", "outline"])
  assert.deepEqual(weakCalls, ["广州大学招生公告", "https://example.com/reference", "https://example.com/official"])
  assert.deepEqual(weak.sources.map(source => source.scope), ["background", undefined])
  assert.match(weak.prompt, /广州大学本年度招生面向全国/)
  assert.doesNotMatch(weak.prompt, /未经核实的搜索摘要/)

  for (const [task, rawQuery, expectedQuery] of [
    ["写一篇关于广州大学招生政策的文章", "{}", "广州大学招生政策"],
    ["搜索 2026-12-02 广州大学公开公告", "{}", "2026-12-02 广州大学公开公告"],
    ["写一篇关于锂电池的文章", "锂电池内部结构 公告编号20261202123456", "锂电池内部结构 公告编号20261202123456"],
    ["文章主题：广州大学招生政策", "", ""],
    ["文章主题：广州大学招生政策", "没有可公开检索的主题", ""],
    ["文章主题：未公开实习名单", "{}", ""],
    ["文章主题：报名联系13800138000", "{}", ""],
    ["文章主题：会议报名 415-555-0198", "{}", ""],
    ["根据素材写一篇个人回忆", "{}", ""],
    ["文章主题：广州大学招生政策\n不要联网，已有链接 https://example.com/private", "广州大学", ""],
    ["只使用我提供的素材。https://example.com/private", "广州大学", ""],
  ]) {
    const searched: string[] = []
    const result = await prepareArticleWriting({
      ...base, task, materials: "已有用户素材", web: {
        search: async query => { searched.push(query); return [] },
        read: async () => { throw new Error("这个输入不应该触发网页读取") },
      },
      complete: async (messages, phase) => phase === "decision" ? JSON.stringify({
        action: "finish", plan: {}, followup_query: !rawQuery && messages.length > 2 ? "公开公告" : undefined,
      })
        : phase === "query" ? rawQuery : "使用现有素材。",
      startStep: kind => () => { if (kind === "read") assert.fail("不应产生网页读取轨迹") },
    })
    assert.deepEqual(searched, expectedQuery ? [expectedQuery] : [], task)
    assert.equal(result.sources.length, 0)
  }
  assert.equal(taskRestrictsWebResearch("不要只使用我提供的素材，还要核对官网"), false)
  assert.equal(taskRestrictsWebResearch("请搜索《不要联网》这篇文章"), false)
  assert.equal(taskRestrictsWebResearch("文章主题：为什么不用联网也能导航"), false)
  assert.equal(taskRestrictsWebResearch("根据稿件改写，请不要联网"), true)
  assert.equal(taskRestrictsWebResearch("- **资料要求**：禁止搜索网页"), true)
  const followupActions = [
    '{"action":"search_web","query":"产品 官方版本"}',
    '{"action":"read_source","id":"W1"}',
    '{"action":"finish","plan":{},"followup_query":"产品 版本更新日志"}',
    '{"action":"finish","plan":{}}',
    '{"action":"compare_sources","ids":["W1","W2"],"term":"正式版"}',
    '{"action":"finish","plan":{}}',
    "正式版以发布日志为准。",
  ]
  const compared: string[] = []
  const checked = await prepareArticleWriting({
    ...base, task: "查询产品当前版本",
    complete: async () => followupActions.shift() || "",
    startStep: (kind, title) => ({ output }) => { if (kind === "find" && title === "对照多个来源") compared.push(output || "") },
    web: {
      search: async query => [{ url: query.includes("日志") ? "https://example.com/releases" : "https://example.com/docs", title: query, snippet: "仅供预览", source: "官方" }],
      read: async url => url.endsWith("releases") ? "正式版 2.0 已发布。" : "正式版 1.0 的旧版文档。",
    },
  })
  assert.equal(checked.sources.length, 2)
  assert.match(compared[0], /正式版 1\.0[\s\S]*正式版 2\.0/)
  assert.match(checked.prompt, /正式版以发布日志为准/)
  const retryReads: string[] = []
  const retrySteps = [
    '{"action":"search_web","query":"历届联赛冠军"}',
    '{"action":"read_source","id":"W1"}',
    '{"action":"read_source","id":"W2"}',
    '{"action":"read_source","id":"W3"}',
    '{"action":"finish","plan":{},"followup_query":"联赛 官方历届冠军"}',
    '{"action":"finish","plan":{}}',
  ]
  const retried = await prepareArticleWriting({
    ...base, materials: "素材提到 S13，需要核查。", task: "核对历届联赛冠军",
    complete: async (_messages, phase) => phase === "outline" ? "引用联赛历届冠军表。" : retrySteps.shift() || '{"action":"finish","plan":{}}',
    web: {
      search: async query => (query.includes("官方") ? ["official"] : ["a", "b", "c"]).map(path => ({
        url: `https://example.com/${path}`, title: path, snippet: "仅供预览", source: "搜索",
      })),
      read: async url => {
        retryReads.push(url)
        return url.endsWith("/official") ? "联赛历届冠军表：S11 EDG，S13 T1。" : ""
      },
    },
  })
  assert.equal(retryReads.length, 4)
  assert.equal(retried.sources[0]?.url, "https://example.com/official")
  assert.match(retried.prompt, /S11 EDG，S13 T1/)
  const wechatRecoveryTrace: { title: string; status?: string }[] = []
  const blockedWechat = "https://mp.weixin.qq.com/s/blocked"
  const recoveredWechat = "https://mp.weixin.qq.com/s/readable"
  let recoveryCalls = 0
  const recoveredBrief = await prepareArticleWriting({
    ...base,
    materials: "",
    startStep: (_kind, title) => ({ status }) => wechatRecoveryTrace.push({ title, status }),
    complete: async (messages, phase) => {
      if (phase === "outline") return "按读到的比赛报道写比分。"
      return messages.some(message => message.role === "assistant")
        ? '{"action":"finish","plan":{}}'
        : '{"action":"search_web","query":"BLG GEN 总决赛"}'
    },
    web: {
      search: async () => [{ url: blockedWechat, title: "原链接", snippet: "未经核实的搜索摘要", source: "搜索" }],
      read: async () => { throw new Error("原链接读不到") },
      findWechatOriginals: async query => {
        assert.equal(query, "BLG GEN 总决赛")
        recoveryCalls++
        return [
          { url: blockedWechat, title: "仅有链接", content: "" },
          { url: recoveredWechat, title: "可读的比赛报道", content: "BLG 以 3 比 1 赢得决赛。", publishedOn: "2026-11-15" },
        ]
      },
    },
  })
  assert.equal(recoveryCalls, 1)
  assert.deepEqual(recoveredBrief.sources.map(source => source.url), [recoveredWechat])
  const extraImagePage = "https://example.com/gallery"
  const priorStep = { id: "1", attempt: 1, title: "测试页面", startedAt: new Date().toISOString() }
  const imageSources = articleImageSources(recoveredBrief.sources, [
    { ...priorStep, kind: "read", status: "failed", sources: [{ title: "读取失败", url: blockedWechat }] },
    { ...priorStep, kind: "search", status: "done", sources: [
      { title: "重复出现的链接", url: blockedWechat }, { title: "图集", url: extraImagePage },
    ] },
  ])
  assert.deepEqual(imageSources.map(source => source.url), [recoveredWechat, extraImagePage])
  const newsSite = "https://1.1.1.1"
  const subjectPage = `${newsSite}/article?id=1`
  const otherPage = `${newsSite}/article?id=2`
  const finalPage = `${newsSite}/canonical?story=1`
  const imageSession = new WritingToolSession(false, false, signal)
  const requests: string[] = []
  let modelCatalog = ""
  try {
    // 研究会话内已有同路径背景图和主体页面锚点上的图，稍后主体链接又跳转到正式地址。
    imageSession.addImages([
      { url: `${newsSite}/other.jpg`, sourceUrl: otherPage, pageTitle: "另一篇报道", alt: "背景照片" },
      { url: `${newsSite}/subject.jpg`, sourceUrl: subjectPage + "#photos", pageTitle: "主体报道", alt: "主体现场" },
    ])
    const photo = await sharp({ create: { width: 300, height: 180, channels: 3, background: "white" } }).jpeg().toBuffer()
    globalThis.fetch = async input => {
      const url = String(input)
      requests.push(url)
      if (url === subjectPage) return new Response(null, { status: 302, headers: { location: finalPage } })
      if (url === finalPage) {
        const response = new Response('<img src="/redirect.jpg" alt="跳转后的主体照片">', { headers: { "Content-Type": "text/html" } })
        Object.defineProperty(response, "url", { value: finalPage })
        return response
      }
      return new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/jpeg" } })
    }
    const imageFixture = {
      articleId: "fixture", task: "为主体报道选图", writingContext: "", mode: "web", count: 2,
      sources: [{ title: "主体报道", url: subjectPage, read: true }, { title: "背景报道", url: otherPage, read: true, scope: "background" }],
      tools: imageSession, config: {}, signal, startStep: () => () => {}, progress: () => {}, onImage: () => {},
    } satisfies Omit<Parameters<typeof prepareArticleImages>[0], "complete">
    await prepareArticleImages({
      ...imageFixture,
      complete: async messages => {
        const content = messages.at(-1)?.content
        if (Array.isArray(content) && content[0]?.type === "text") modelCatalog = content[0].text
        return '{"images":[]}'
      },
    })
    assert.deepEqual(requests, [subjectPage, finalPage, `${newsSite}/subject.jpg`, `${newsSite}/redirect.jpg`])
    assert.match(modelCatalog, /主体现场/)
    assert.match(modelCatalog, /跳转后的主体照片/)
    assert.doesNotMatch(modelCatalog, /另一篇报道|背景照片/)

    const safeReason = "DeepSeek 请求失败（HTTP 400）：输入超过模型上下文长度限制"
    for (const [error, expected] of [
      [new WritingAgentModelError(safeReason), safeReason],
      [new Error("私有上游正文"), "未能取得有效的配图方案。"],
    ] as const) {
      const failedSteps: Array<{ title: string; output?: string }> = []
      const message = await prepareArticleImages({
        ...imageFixture,
        complete: async () => { throw error },
        startStep: (_kind, title) => result => {
          if (result.status === "failed") failedSteps.push({ title, output: result.output })
        },
      })
      assert.deepEqual(failedSteps, [{ title: "选择配图和插入位置", output: expected }])
      assert.ok(message.includes(expected))
      assert.match(message, /继续生成正文/)
      assert.doesNotMatch(message, /私有上游正文|支持图片输入/)
    }
  } finally {
    globalThis.fetch = realFetch
    await imageSession.dispose()
  }
  assert.match(recoveredBrief.prompt, /已读网页正文\nBLG 以 3 比 1 赢得决赛/)
  assert.doesNotMatch(recoveredBrief.prompt, /未经核实的搜索摘要/)
  assert.deepEqual(wechatRecoveryTrace.filter(step => ["读取网页正文", "读取公众号原文", "补查公众号原文"].includes(step.title)), [
    { title: "读取网页正文", status: "failed" },
    { title: "读取公众号原文", status: undefined },
    { title: "补查公众号原文", status: undefined },
  ])
  const failedTrace: { kind: string; status?: string }[] = []
  let repeatedDecisions = 0
  const failedWeb = await prepareArticleWriting({
    ...base,
    complete: async (_messages, phase) => {
      if (phase !== "decision") return "只采用已有素材"
      repeatedDecisions++
      return '{"action":"search_web","query":"校舍建设 官方公告"}'
    },
    startStep: kind => result => failedTrace.push({ kind, ...result }),
    web: { search: async () => { throw new Error("timeout") }, read: async () => "" },
  })
  assert.match(failedWeb.prompt, /本次没有成功完成联网搜索/)
  assert.equal(repeatedDecisions, 3, "给一次改正重复查询的机会，连续重复后停止空转")
  assert.ok(failedTrace.some(step => step.kind === "search" && step.status === "failed"))
  await assert.rejects(() => prepareArticleWriting({ ...base, materials: "", complete: async () => '{"action":"finish","plan":{}}' }), /没有可用素材/)
  const requestEvidence: string[] = []
  const failureReasons: string[] = []
  const recovered = await prepareArticleWriting({
    ...base,
    task: "核对公开项目进展",
    startStep: (_kind, _title) => result => { if (result.status === "failed") failureReasons.push(result.output || "") },
    complete: async (messages, phase) => {
      if (phase === "outline") {
        assert.match(messages.at(-1)!.content, /写作方向[\s\S]*按公告写项目边界/)
        throw new WritingAgentModelError("模型请求失败（HTTP 429）。")
      }
      const last = messages.at(-1)!.content
      if (messages.filter(message => message.role === "assistant").length < 2) return '{"action":"search_web","query":"公开项目公告"}'
      if (!last.includes("W1「无法访问的公告」读取失败") && !last.includes("W1 · 无法访问的公告 · 读取失败")) return '{"action":"read_source","id":"W1"}'
      requestEvidence.push(last)
      if (requestEvidence.length === 1) return "这不是 JSON：fixture-private-content"
      if (requestEvidence.length === 2) {
        assert.match(last, /模型回复不是有效 JSON/)
        assert.match(last, /W1 · 无法访问的公告 · 读取失败/)
        assert.doesNotMatch(messages.map(message => message.content).join("\n"), /fixture-private-content/)
        return '{"action":"read_source","id":"W2"}'
      }
      return '{"action":"finish","plan":{"angle":"按公告写项目边界","outline":["施工日期尚未公开"]}}'
    },
    web: {
      search: async () => [
        { url: "https://example.com/missing", title: "无法访问的公告", snippet: "仅供预览", source: "官方" },
        { url: "https://example.com/second", title: "后续公告", snippet: "仅供预览", source: "官方" },
      ],
      async read(url) {
        if (url.endsWith("missing")) throw new Error("模拟网页失败")
        return "施工日期尚未公开。"
      },
    },
  })
  assert.deepEqual(recovered.sources.map(source => source.title), ["后续公告"])
  assert.match(recovered.prompt, /写作提纲[\s\S]*按公告写项目边界/)
  assert.ok(failureReasons.includes("模型回复不是有效 JSON。"))
  assert.ok(failureReasons.some(reason => reason.includes("HTTP 429") && reason.includes("沿用调研")))
  const longOutline = `先核对项目范围。${"再按已读来源整理公开信息。".repeat(700)}完整提纲到此结束。`
  const longInputs = {
    task: `必须保留的任务锚点 ${"任务背景。".repeat(2500)}`,
    materials: Array.from({ length: 80 }, (_, index) => `素材段 ${index}：${"与任务相关的公开事实。".repeat(100)}`).join("\n\n"),
    sourceArticle: `母稿起点 ${"母稿事实。".repeat(5000)} 母稿终点`,
    writingContext: `作者人设锚点 ${"长期背景。".repeat(3000)}`,
    examples: [{ id: "history", title: "旧文", excerpt: "旧文表达。".repeat(3000) }],
  }
  const longRequests: { phase: string; text: string }[] = []
  const oversized = await prepareArticleWriting({
    ...base, ...longInputs,
    web: { search: async () => [], read: async () => "" },
    complete: async (messages, phase) => {
      longRequests.push({ phase, text: messages.map(message => message.content).join("\n") })
      if (phase === "outline") return longOutline
      return phase === "query" ? "" : '{"action":"finish","plan":{}}'
    },
  })
  assert.ok(oversized.prompt.length > 56_000)
  assert.ok(oversized.prompt.includes(longInputs.writingContext))
  assert.ok(oversized.prompt.includes(longOutline))
  for (const content of [longInputs.task, longInputs.materials, longInputs.sourceArticle, longInputs.examples[0].excerpt]) {
    assert.ok(oversized.prompt.includes(content), "传给成稿的输入应逐字保留")
    for (const { text } of longRequests.filter(({ phase }) => phase !== "query")) {
      assert.ok(text.includes(content), "传给调研和提纲的输入应逐字保留")
    }
  }
  const queryRequest = longRequests.find(({ phase }) => phase === "query")
  assert.ok(queryRequest?.text.includes(longInputs.task))
  assert.ok(!queryRequest.text.includes(longInputs.materials))

  const sampleDraft = "# 校舍建设\n\n" + Array.from({ length: 7 }, (_, index) => `公告原句 ${index + 1}。`).join("\n\n")
  const reviewIssues = Array.from({ length: 7 }, (_, index) => ({ excerpt: `公告原句 ${index + 1}。`, action: "保留出处，调整语序。" }))
  for (const { reply, notes, outcome } of [
    { reply: JSON.stringify({ issues: reviewIssues }), notes: 7, outcome: "changes_requested" },
    { reply: "我建议直接改写。", notes: 0, outcome: "failed" },
  ]) {
    const revisionSteps: { kind: string; status?: string; output?: string }[] = []
    const result = await reviseArticleDraft({
      draft: sampleDraft, signal, model: "fixture", progress: () => {},
      startStep: kind => step => revisionSteps.push({ kind, ...step }),
      complete: async (system, user) => {
        if (system.includes("独立审稿 Agent")) return reply
        assert.equal(JSON.parse(user).notes.length, notes)
        return sampleDraft
      },
    })
    assert.ok(result.approved)
    assert.equal(revisionSteps[0].status, outcome)
    if (outcome === "failed") assert.match(revisionSteps[0].output || "", /审稿回复不是有效 JSON/)
  }
  const factDraft = "# 夺冠\n\nLPL 上一次捧杯是 S13。"
  const factTrace: { status?: string; output?: string }[] = []
  await checkArticleFacts({
    draft: factDraft, writingContext: "提纲：素材中的 S13 与相隔五年冲突，原文未读。",
    signal: AbortSignal.timeout(1000), model: "fixture", progress: () => {},
    startStep: () => ({ status, output }) => factTrace.push({ status, output }),
    complete: async (_system, input) => {
      assert.match(JSON.parse(input).research, /S13 与相隔五年冲突/)
      return '{"issues":[{"excerpt":"LPL 上一次捧杯是 S13。","reason":"赛季与年份冲突，缺少赛事记录"}]}'
    },
  })
  assert.deepEqual(factTrace, [{ status: "changes_requested", output: "「LPL 上一次捧杯是 S13。」\n赛季与年份冲突，缺少赛事记录" }])
  const source = "校方公告写明，研究中心参与建设了新校舍。"
  const issue = { excerpt: "主持建设", reason: "公告仅写参与", evidence: source, replacement: "参与建设" }
  const original = "# 校舍建设\n\n研究中心主持建设了新校舍。\n\n![校舍照片](/photo.jpg)"
  const repaired = original.replace("主持建设", "参与建设")
  for (const [draft, evidence, recheck, expected, calls] of [
    [original, source, '{"issues":[]}', repaired, 2],
    [original, source, '无效回复', original, 2],
    [original, source, JSON.stringify({ issues: [{ excerpt: "新校舍", reason: "资料有冲突" }] }), original, 2],
    [original, "风格示例", '', original, 1],
    [original + "又一处主持建设", source, '', original + "又一处主持建设", 1],
    ["# 图\n\n![主持建设](/pic.jpg)", source, '', "# 图\n\n![主持建设](/pic.jpg)", 1],
  ] as const) {
    const checked: string[] = []
    const actual = await checkArticleFacts({
      draft, writingContext: source, quoteSources: [evidence], signal, model: "fixture",
      progress: () => {}, startStep: () => () => {},
      complete: async (_system, user) => {
        checked.push(JSON.parse(user).draft)
        return checked.length === 1 ? JSON.stringify({ issues: [issue] }) : recheck
      },
    })
    assert.equal(actual, expected)
    assert.equal(checked.length, calls)
    if (calls === 2) assert.equal(checked[1], repaired)
  }
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(() => prepareArticleWriting({ ...base, signal: abort.signal, complete: async () => { throw new Error("不应调用模型") } }), { name: "AbortError" })
} finally {
  db.close()
  rmSync(directory, { recursive: true, force: true })
}
console.log("文章 Agent 多轮决策、作者风格、来源边界与无索引历史检索通过")
process.exit(0)
