import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright"
import { distillWinningRules } from "../shared/growthEngine.ts"

const baseUrl = process.env.WORKBENCH_URL || "http://127.0.0.1:5173"
const metadata = JSON.parse(await readFile(new URL("../node_modules/.vite/deps/_metadata.json", import.meta.url), "utf8"))
const routerUrl = `/node_modules/.vite/deps/react-router-dom.js?v=${metadata.browserHash}`
const browser = await chromium.launch({ headless: true })
const snapshot = { version: 1, source: "wechat-browser", accountName: "校园账号", collectedAt: "2026-12-19T10:00:00Z", period: { start: "2026-12-01", end: "2026-12-18" }, scope: "period-article-list", metric: "period-readers", collection: { complete: true, nextOffset: 0 }, trafficSources: [{ name: "推荐", percent: 60 }], dashboard: { daily: [{ date: "2026-12-18", readers: 1000, sharers: 50, collectors: 10, sourceReaders: 600, publishedArticles: 1 }] }, articles: [{ id: "a1", title: "广州大学学生选课实测", publishedAt: "2026-12-15", reads: 1000, shareOfReads: 100 }] }
const insight = { summary: "2026-12-01 至 2026-12-18：1 篇文章，阅读 1,000。", highlights: ["表现最好：《广州大学学生选课实测》1000 阅读。"], opportunities: [], changeBreakdown: ["阅读 1,000，比上期少 500（-33%）。"], changeReasons: [], ragConnections: [], nextTopics: [{ title: "广州大学选课失败后怎么办", reason: "《广州大学学生选课实测》1000 阅读，读者关心选课结果。", sourceTitle: "广州大学发布补退选通知", sourceUrl: "https://example.com/course" }], ragUsedCount: 0, agentModelUsed: false, snapshotCollectedAt: snapshot.collectedAt, generatedAt: "2026-12-19T11:00:00Z", version: 3 }
const sources = [{ id: "s1", kind: "keyword", name: "广州大学", enabled: true, addedAt: "2026-12-19T00:00:00Z" }]
function pitch(title, id) { return { id, title, angle: "学生视角", differentiation: title, sourceName: "学校公告", sourceTitle: title, sourceUrl: `https://example.com/${id}`, rawMaterials: title, suggestedTask: title, tags: [], origin: "web_search", matchedKeyword: title.includes("广州大学") ? "广州大学" : undefined, generatedAt: "2026-12-19T10:00:00Z" } }
const campus = { ...pitch("广州大学选课新通知", "campus"), agentAnalyzed: true, fitScore: 5, fitReason: "和选课实测那篇是同一批读者", bodyRead: true, publishedAt: "2026-12-18", event: "广州大学发布通知，选课改为两轮进行", readerQuestion: "第一轮没抢到课还有机会吗？", keyFacts: ["第二轮选课在开学第一周进行"] }
const unrelated = pitch("日本发生地震", "earthquake")

function harness(view) {
  const component = view === "radar" ? "React.createElement(Radar,{onCreateArticleFromPitch: value => window.createdPitch=value})" : view === "analytics" ? "React.createElement(Insights)" : view === "collector" ? 'React.createElement("div",{style:{height:500,width:"min(450px,100vw)",overflow:"hidden"}},React.createElement(Collector,{articleId:"fixture",searchApiKey:"",searchProvider:"searxng",searchEngine:"google",onSave:async()=>{}}))' : 'React.createElement("div",{className:"editor",style:{height:"100dvh"}},React.createElement("div",{className:"editor-fullpage-shell"},React.createElement("div",{className:"editor-panel editor-panel--studio-full"},React.createElement(Cover,{title:"校园选课指南",content:"正文",articleId:"cover-fixture"}))))'
  return [
    '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module">',
    'import React from "/node_modules/.vite/deps/react.js"; import ReactDOM from "/node_modules/.vite/deps/react-dom_client.js"; import RefreshRuntime from "/@react-refresh";',
    'RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;',
    'await import("/src/index.css");await import("/src/styles/mobile.css");await import("/src/pages/ArticleEditor/ArticleEditor.css");',
    `const {BrowserRouter}=await import(${JSON.stringify(routerUrl)});`,
    'const {default:Toast,toast}=await import("/src/components/Toast/Toast.tsx");window.raiseToast=()=>{for(let i=0;i<5;i++)toast.error("错误提示"+i)};',
    'const {default:Radar}=await import("/src/components/TopicRadar/TopicRadarPanel.tsx");',
    'const {default:Insights}=await import("/src/pages/TopicInsights/TopicInsights.tsx");',
    'const {default:Collector}=await import("/src/components/MaterialsCollector/MaterialsCollector.tsx");',
    'const {default:Cover}=await import("/src/components/CoverGenerator/CoverGenerator.tsx");',
    'const {initAuth}=await import("/src/store/useAuth.ts");await initAuth();',
    `ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(BrowserRouter,null,React.createElement(React.Fragment,null,React.createElement(Toast),${component})));`,
    '</script></body></html>',
  ].join("")
}

async function setup(view, { scanFails = false, staleInsight = false, legacyRagInsight = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = [], unexpected = []
  page.on("pageerror", error => errors.push(error.message))
  await page.routeWebSocket(new URL(baseUrl).origin.replace(/^http/, "ws") + "/**", () => {})
  await page.addInitScript(() => localStorage.setItem("auth_token", "ux-fixture-token"))
  await page.route("**/experience-regression", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: harness(view) }))
  await page.route("**/api/**", route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === "/api/auth/me") return route.fulfill({ json: { user: { id: "fixture", username: "test", role: "user" } } })
    if (path === "/api/config/status") return route.fulfill({ json: { articleReady: true } })
    if (path === "/api/articles") return route.fulfill({ json: [] })
    if (path === "/api/wechat-session") return route.fulfill({ json: { session: { connected: false } } })
    if (path === "/api/wechat-analytics") return route.fulfill({ json: { snapshots: [snapshot], state: { status: "idle" }, autoConfig: { enabled: false, intervalHours: 6 }, agentInsight: legacyRagInsight ? { ...insight, summary: "不应显示的RAG旧总结", ragUsedCount: 4, ragConnections: [{ title: "已发布旧稿", note: "旧联动" }] } : staleInsight ? { ...insight, summary: "不应显示的旧总结", snapshotCollectedAt: "2026-12-01T00:00:00Z" } : insight } })
    if (path === "/api/wechat-analytics/agent-insight") return route.fulfill({ json: insight })
    if (path === "/api/wechat-analytics/distill-rules") return route.fulfill({ json: distillWinningRules([snapshot], []) })
    if (path === "/api/radar/sources" && request.method() === "GET") return route.fulfill({ json: { sources, presets: [], derivedFromAccount: true } })
    if (path === "/api/radar/sources" && request.method() === "POST") return route.fulfill({ json: { ...sources[0], ...request.postDataJSON(), id: "s2" } })
    if (path === "/api/radar/pitches") return route.fulfill({ json: { pitches: [unrelated, campus], scannedAt: "2026-12-19T10:00:00Z", usedKeywords: ["广州大学"], funnel: { found: 9, screenedOut: 3, stale: 1, unreadable: 2, read: 3, skippedByAgent: 2, pitched: 1 }, agentAnalyzed: true, autoConfig: { enabled: false, intervalMinutes: 60, autoAgentAnalyze: true } } })
    if (path === "/api/radar/hot") return route.fulfill({ json: { items: [{ id: "earthquake", platform: "baidu", platformLabel: "百度热搜", rank: 1, title: unrelated.title, summary: "全网热点", url: "https://example.com/earthquake" }], updatedAt: "2026-12-19T10:00:00Z" } })
    if (path === "/api/radar/scan") return route.fulfill(scanFails ? { status: 500, json: { error: "关注词检索暂时失败" } } : { json: { pitches: [campus], usedKeywords: ["广州大学"], scannedAt: "2026-12-19T11:00:00Z", fetchedCount: 1 } })
    if (path === "/api/images/providers") return route.fulfill({ json: { defaultCoverProvider: "local", providers: [{ id: "local", name: "本地SVG", vendor: "本地", ready: true, models: [], desc: "测试" }] } })
    unexpected.push(`${request.method()} ${path}`)
    return route.fulfill({ status: 500, json: { error: "Unexpected fixture request" } })
  })
  await page.goto(`${baseUrl}/experience-regression`)
  return { context, page, errors, unexpected }
}

try {
  {
    const { context, page, errors, unexpected } = await setup("radar", { scanFails: true })
    await page.locator(".trp-pitch-card").waitFor()
    assert.equal(await page.getByRole("tab", { name: "关键词选题" }).getAttribute("aria-selected"), "true")
    assert.equal(await page.locator(".trp-pitch-card").count(), 1)
    const cardText = await page.locator(".trp-pitch-card").innerText()
    assert.match(cardText, /广州大学/)
    assert.match(cardText, /发生了什么[\s\S]*选课改为两轮/)
    assert.match(cardText, /文章回答[\s\S]*第一轮没抢到课/)
    assert.match(cardText, /原文事实[\s\S]*开学第一周/)
    assert.doesNotMatch(cardText, /关联关注词/)
    assert.match(cardText, /值得做 · 5\/5/)
    assert.match(cardText, /适合你吗[\s\S]*选课实测那篇/)
    assert.match(await page.locator(".trp-funnel").innerText(), /共 9 条 · 读到原文 3 篇 · AI 提炼 1 个/)
    assert.equal(await page.getByText(unrelated.title, { exact: true }).count(), 0)
    assert.doesNotMatch(await page.locator(".trp-root").innerText(), /RAG|知识库联动/)
    await page.getByRole("button", { name: "联网抓真料", exact: true }).click()
    await page.locator(".trp-notice-bar").filter({ hasText: "关注词检索暂时失败" }).waitFor()
    await page.getByRole("tab", { name: "全网实时热榜" }).click()
    await page.getByText(unrelated.title, { exact: true }).waitFor()
    await page.getByPlaceholder("输入领域词或热点词，回车添加…").fill("高校")
    await page.getByRole("button", { name: "添加关注词", exact: true }).click()
    await page.getByText("关注词已更新，请点击「联网抓真料」获取新的相关选题", { exact: true }).waitFor()
    assert.equal(await page.locator(".trp-pitch-card").count(), 0)
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
    await context.close(); console.log("PASS: 默认关键词、旧缓存相关过滤、显式全网入口、扫描失败与关注词失效")
  }
  {
    const { context, page, errors, unexpected } = await setup("analytics")
    await page.locator(".topic-agent-topic").waitFor()
    assert.match(await page.locator(".topic-agent-topic").innerText(), /1000 阅读[\s\S]*原文：广州大学发布补退选通知/)
    assert.match(await page.locator(".topic-agent-card").innerText(), /涨跌原因[\s\S]*比上期少 500/)
    await page.getByRole("button", { name: "+ 采纳这个选题", exact: true }).click()
    assert.equal(await page.locator("input, textarea").evaluateAll(elements => elements.some(element => element.value === "广州大学选课失败后怎么办")), true)
    await page.getByRole("button", { name: "重新分析", exact: true }).click()
    await page.getByText("未配置文章模型，已按规则统计生成建议", { exact: true }).waitFor()
    assert.match(await page.locator(".topic-rag-badge").innerText(), /按规则统计/)
    assert.doesNotMatch(await page.locator(".topic-agent-card").innerText(), /不能当作|不代表因果|仅依据后台数据/)
    assert.doesNotMatch(await page.locator(".topic-agent-card").innerText(), /RAG|关联 [0-9]+ 篇素材/)
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
    await context.close(); console.log("PASS: 建议依据直接可见、采纳入口和规则降级提示")
  }
  {
    const { context, page, errors } = await setup("analytics", { staleInsight: true })
    await page.getByText("数据已更新，点击「重新分析」获取最新建议。", { exact: true }).waitFor()
    assert.equal(await page.getByText("不应显示的旧总结", { exact: true }).count(), 0)
    assert.deepEqual(errors, []); await context.close(); console.log("PASS: 旧快照总结不得混入当前窗口")
  }
  {
    const { context, page, errors, unexpected } = await setup("analytics", { legacyRagInsight: true })
    await page.getByText("数据已更新，点击「重新分析」获取最新建议。", { exact: true }).waitFor()
    assert.equal(await page.getByText("不应显示的RAG旧总结", { exact: true }).count(), 0)
    assert.equal(await page.getByText("已发布旧稿", { exact: true }).count(), 0)
    await page.getByRole("button", { name: "重新分析", exact: true }).click()
    await page.locator(".topic-agent-summary").waitFor()
    assert.match(await page.locator(".topic-rag-badge").innerText(), /按规则统计/)
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
    await context.close(); console.log("PASS: 旧RAG缓存不得复用，重新分析只展示当前数据结果")
  }
  {
    const { context, page, errors } = await setup("collector")
    await page.getByRole("button", { name: "手动粘贴", exact: true }).click()
    await page.getByPlaceholder("粘贴素材内容：小红书笔记文字、微信文章摘录、数据报告内容……").fill("长素材正文。".repeat(2000))
    await page.getByRole("button", { name: "添加到列表", exact: true }).click()
    await page.getByTitle("展开内容", { exact: true }).click()
    const measurement = await page.evaluate(() => { const root = document.querySelector(".mc-root"), item = document.querySelector(".mc-item-content"); return { rootScrolls: root.scrollHeight > root.clientHeight, itemOverflow: getComputedStyle(item).overflowY, itemFits: item.scrollHeight <= item.clientHeight + 1 } })
    assert.equal(measurement.rootScrolls, true); assert.equal(measurement.itemOverflow, "visible"); assert.equal(measurement.itemFits, true)
    assert.deepEqual(errors, []); await context.close(); console.log("PASS: 长素材只有外层面板滚动")
  }
  {
    const { context, page, errors } = await setup("cover")
    await page.locator(".cg-root").waitFor()
    const desktop = await page.evaluate(() => { const root = document.querySelector(".cg-root"), panel = document.querySelector(".editor-panel--studio-full"); return { display: getComputedStyle(root).display, columns: getComputedStyle(root).gridTemplateColumns, panelRight: panel.getBoundingClientRect().right, width: innerWidth } })
    assert.equal(desktop.display, "grid"); assert.equal(desktop.columns.split(" ").length, 2); assert.ok(Math.abs(desktop.panelRight - desktop.width) <= 2)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.equal(await page.locator(".cg-root").evaluate(element => getComputedStyle(element).display), "flex")
    await page.evaluate(() => window.raiseToast())
    await page.waitForFunction(() => document.querySelectorAll(".toast-item").length === 3)
    await page.locator(".toast-item").first().evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
    const toast = await page.locator(".toast-item").first().evaluate(element => ({ pointer: getComputedStyle(element).pointerEvents, top: element.getBoundingClientRect().top, width: element.getBoundingClientRect().width }))
    assert.equal(toast.pointer, "none"); assert.ok(toast.top >= 72); assert.ok(toast.width <= 380)
    await page.locator(".toast-close").first().click()
    assert.equal(await page.locator(".toast-item").count(), 2)
    assert.deepEqual(errors, []); await context.close(); console.log("PASS: 封面桌面双栏、手机单栏、主滚动靠边；提示条顶部有界且可关闭")
  }
} finally { await browser.close() }
