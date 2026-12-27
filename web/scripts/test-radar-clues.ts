import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  bodyLooksLikeArticle,
  buildRadarAgentPrompt,
  buildReadCluePitch,
  extractPublishedDate,
  isStaleDate,
  lowValueClueReason,
  numbersGroundedInBody,
  parseRadarAgentReply,
  quoteAppearsInBody,
  rankPitchesByFit,
  type ReadRadarClue,
} from "../shared/radarClues.ts"
import { extractReadablePage } from "../server/utils/search/pageContent.ts"

const NOW = Date.parse("2026-12-19T12:00:00+08:00")

const body = [
  "广州日报讯 2026年12月18日，广州大学发布通知，明年起本科生转专业申请窗口从每年一次增加到两次。",
  "通知显示，第一次申请在春季学期第3周进行，第二次在秋季学期第2周进行，每次名额不超过专业招生计划的20%。",
  "教务处负责人表示，调整是为了让大一新生在完成一个学期后有更充分的时间判断自己是否适合所在专业。".repeat(2),
  "此前不少学生反映，一年一次的申请时间太早，很多人还没有上过专业课就要做决定。".repeat(2),
].join("\n")

const clue = (patch: Partial<ReadRadarClue> = {}): ReadRadarClue => ({
  sourceName: "广州日报", title: "广州大学转专业改为一年两次", link: "https://news.example.com/2026/12/18/a.html",
  summary: "", publishedAt: "2026-12-18", origin: "web_search", matchedKeyword: "广州大学", body, ...patch,
})

describe("radar clue screening", () => {
  it("drops aggregation pages, Q&A pages, homepages and search pages", () => {
    assert.ok(lowValueClueReason({ title: "广州大学广州大学最新消息,新闻,图片,视频", link: "https://a.com/news/1.html" }))
    assert.ok(lowValueClueReason({ title: "广州大学为什么上了热搜", link: "https://www.toutiao.com/article/1/" }))
    assert.ok(lowValueClueReason({ title: "广州大学怎么样？", link: "https://a.com/q/1" }))
    assert.ok(lowValueClueReason({ title: "广州大学招生信息网", link: "https://zs.gzhu.edu.cn/" }))
    assert.ok(lowValueClueReason({ title: "广州大学 - 百度百科", link: "https://baike.baidu.com/item/x" }))
    assert.ok(lowValueClueReason({ title: "广州大学相关新闻列表", link: "https://a.com/tag/gzhu" }))
    assert.ok(lowValueClueReason({ title: "广州大学热搜词条", link: "https://www.baidu.com/s?wd=x" }))
    assert.equal(lowValueClueReason({ title: "广州大学转专业改为一年两次", link: "https://news.example.com/2026/12/18/a.html" }), null)
  })

  it("extracts a past dated publication date and ignores future deadlines", () => {
    assert.equal(extractPublishedDate("报名截止 2027年3月1日。发布时间：2026-12-17 09:00", NOW), "2026-12-17")
    assert.equal(extractPublishedDate("没有日期的正文", NOW), null)
    assert.equal(extractPublishedDate("2026/02/30 非法日期，2026.12.01 有效", NOW), "2026-12-01")
  })

  it("treats news older than the freshness window as stale but keeps unknown dates", () => {
    assert.equal(isStaleDate("2026-11-01", NOW), true)
    assert.equal(isStaleDate("2026-12-15", NOW), false)
    assert.equal(isStaleDate("", NOW), false)
  })

  it("requires a real article body that mentions the keyword", () => {
    assert.equal(bodyLooksLikeArticle(body, "广州大学"), true)
    assert.equal(bodyLooksLikeArticle(body, "清华大学"), false)
    assert.equal(bodyLooksLikeArticle("太短的页面 广州大学", "广州大学"), false)
  })

  it("grounds quotes and numbers in the body", () => {
    assert.equal(quoteAppearsInBody("每次名额不超过专业招生计划的20%", body), true)
    assert.equal(quoteAppearsInBody("每次名额不超过 专业招生计划的 20% 。", body), true)
    assert.equal(quoteAppearsInBody("名额扩大到专业计划的一半", body), false)
    assert.equal(numbersGroundedInBody("名额上限20%", body), true)
    assert.equal(numbersGroundedInBody("落实率85.78%", body), false)
  })
})

describe("radar pitch building", () => {
  it("reads article text from news pages without a known content container", () => {
    const paragraphs = body.split("\n").map(line => `<p>${line}</p>`).join("")
    const html = `<html><head><title>t</title></head><body><div class="nav"><a href="/">首页</a></div><div class="zw_box">${paragraphs}</div><div class="foot"><p>版权所有</p></div></body></html>`
    const page = extractReadablePage(html, "https://news.example.com/a.html", true)
    assert.equal(page.selector, "paragraph-density")
    assert.match(page.text, /教务处负责人表示/)
    assert.ok(!page.text.includes("版权所有"))
  })
  it("builds an unanalysed clue card that carries the article body", () => {
    const linked = buildReadCluePitch(clue({ body: `[中新网](https://www.chinanews.com.cn/)${body}` }), 0)
    assert.ok(!linked.differentiation.includes("]("), "摘要里不能带 Markdown 链接")
    const card = buildReadCluePitch(clue(), 0, "2026-12-19T00:00:00.000Z")
    assert.equal(card.bodyRead, true)
    assert.equal(card.agentAnalyzed, false)
    assert.match(card.differentiation, /转专业申请窗口/)
    assert.match(card.rawMaterials, /### 原文正文/)
    assert.match(card.rawMaterials, /教务处负责人表示/)
    assert.match(card.rawMaterials, /发布日期：2026-12-18/)
  })

  it("puts the article body, not just a snippet, in the model prompt", () => {
    const prompt = buildRadarAgentPrompt({ clues: [clue()], audience: "在校大学生", keywords: ["广州大学"], existingTitles: ["旧文章"] })
    assert.match(prompt, /教务处负责人表示/)
    assert.match(prompt, /目标读者：在校大学生/)
    assert.match(prompt, /逐字复制/)
    assert.match(prompt, /旧文章/)
  })

  it("keeps only pitches whose facts and numbers can be found in the article", () => {
    const clues = [clue(), clue({ title: "第二篇", link: "https://news.example.com/b.html" }), clue({ title: "第三篇", link: "https://news.example.com/c.html" })]
    const rawText = JSON.stringify([
      { sourceIndex: 1, skip: false, event: "广州大学转专业申请从一年一次改为一年两次", title: "广大转专业一年两次，大一下还能换",
        angle: "学生视角", readerQuestion: "错过第一次还能不能转？",
        facts: [
          { text: "第二次申请在秋季学期第2周", quote: "第二次在秋季学期第2周进行" },
          { text: "编造的事实", quote: "学校将取消所有转专业限制" },
        ] },
      { sourceIndex: 2, skip: false, event: "广大落实率85.78%", title: "85.78%落实率怎么算", angle: "数据", readerQuestion: "怎么算？",
        facts: [{ text: "名额20%", quote: "每次名额不超过专业招生计划的20%" }] },
      { sourceIndex: 3, skip: true, skipReason: "招生宣传" },
      { sourceIndex: 1, skip: false, event: "重复序号", title: "重复", angle: "x", readerQuestion: "x", facts: [] },
    ])
    const result = parseRadarAgentReply({ rawText, clues, existingTitles: new Set(), now: "2026-12-19T00:00:00.000Z" })
    assert.equal(result.pitches.length, 1)
    assert.equal(result.rejected, 1, "数字不在原文里的选题必须丢弃")
    assert.deepEqual(result.skipped, [{ title: "第三篇", reason: "招生宣传" }])
    const [pitch] = result.pitches
    assert.deepEqual(pitch.keyFacts, ["第二次申请在秋季学期第2周"])
    assert.equal(pitch.readerQuestion, "错过第一次还能不能转？")
    assert.equal(pitch.bodyRead, true)
    assert.match(pitch.rawMaterials, /原文：第二次在秋季学期第2周进行/)
    assert.match(pitch.rawMaterials, /### 原文正文/)
    assert.ok(!pitch.rawMaterials.includes("编造的事实"))
    assert.deepEqual([...result.byIndex.keys()], [0])
  })

  it("keeps summary-only clues and lets the model work from the snippet", () => {
    const snippetClue = clue({ title: "广州大学新增两个本科专业", body: "广州大学今年新增人工智能和数据科学两个本科专业，各招60人。", bodyRead: false })
    const raw = buildReadCluePitch(snippetClue, 0)
    assert.equal(raw.bodyRead, false)
    assert.match(raw.differentiation, /新增人工智能/)
    assert.match(raw.rawMaterials, /搜索摘要（未读到原文/)
    const prompt = buildRadarAgentPrompt({ clues: [snippetClue], keywords: [], existingTitles: [] })
    assert.match(prompt, /没读到原文，下面只是搜索摘要/)
    assert.doesNotMatch(prompt, /skip/)
    const rawText = JSON.stringify([{ sourceIndex: 1, event: "广州大学新增两个本科专业", title: "广大新增两个专业各招60人", angle: "报考参考",
      readerQuestion: "新专业值不值得报？", facts: [{ text: "各招60人", quote: "新增人工智能和数据科学两个本科专业，各招60人" }] }])
    const result = parseRadarAgentReply({ rawText, clues: [snippetClue], existingTitles: new Set() })
    assert.equal(result.pitches.length, 1)
    assert.equal(result.pitches[0].bodyRead, false)
    assert.deepEqual(result.pitches[0].keyFacts, ["各招60人"])
  })

  it("gives the model the account's top articles and ranks pitches by fit", () => {
    const prompt = buildRadarAgentPrompt({ clues: [clue()], keywords: ["广州大学"], existingTitles: [], persona: "广大校园号",
      topArticles: [{ title: "广州大学商中回归", reads: 16281 }], medianReads: 1299 })
    assert.match(prompt, /账号定位：广大校园号/)
    assert.match(prompt, /《广州大学商中回归》16281 阅读/)
    assert.match(prompt, /中位数 1299/)
    assert.match(prompt, /fitScore/)
    const clues = [clue(), clue({ title: "二", link: "https://news.example.com/2" }), clue({ title: "三", link: "https://news.example.com/3" })]
    const rawText = JSON.stringify([
      { sourceIndex: 1, event: "广州大学转专业改为一年两次", title: "低分", angle: "a", readerQuestion: "q", fitScore: 2, fitReason: "太泛",
        facts: [{ text: "一年两次", quote: "转专业申请窗口从每年一次增加到两次" }] },
      { sourceIndex: 2, event: "广州大学转专业改为一年两次", title: "高分", angle: "a", readerQuestion: "q", fitScore: 9, fitReason: "和商中同一批读者",
        facts: [] },
    ])
    const parsed = parseRadarAgentReply({ rawText, clues, existingTitles: new Set() })
    assert.equal(parsed.byIndex.get(1)?.fitScore, 5, "超出范围的分数要截到 5")
    const cards = clues.map((item, index) => parsed.byIndex.get(index) || buildReadCluePitch(item, index))
    assert.deepEqual(rankPitchesByFit(cards).map(card => card.title), ["高分", "低分", "三"])
  })

  it("keeps a model pitch whose quotes all fail, just without facts", () => {
    const rawText = JSON.stringify([{ sourceIndex: 1, event: "广州大学调整转专业安排", title: "广大转专业改了", angle: "学生视角",
      readerQuestion: "怎么申请？", facts: [{ text: "编造", quote: "完全不存在于原文的句子内容" }] }])
    const result = parseRadarAgentReply({ rawText, clues: [clue()], existingTitles: new Set() })
    assert.equal(result.pitches.length, 1)
    assert.deepEqual(result.pitches[0].keyFacts, [])
  })

  it("rejects already published titles and malformed replies", () => {
    const rawText = JSON.stringify([{ sourceIndex: 1, event: "广州大学转专业改为一年两次", title: "已发过的标题", angle: "a", readerQuestion: "q",
      facts: [{ text: "一年两次", quote: "转专业申请窗口从每年一次增加到两次" }] }])
    assert.equal(parseRadarAgentReply({ rawText, clues: [clue()], existingTitles: new Set(["已发过的标题"]) }).pitches.length, 0)
    assert.throws(() => parseRadarAgentReply({ rawText: "抱歉", clues: [clue()], existingTitles: new Set() }))
  })
})

it("uses recent titles only for avoidance and rejects duplicate model titles in one batch", () => {
  const clues = [clue(), clue({ title: "另一篇报道" })]
  const prompt = buildRadarAgentPrompt({ clues, keywords: [], existingTitles: [], recentTitles: ["上轮推荐"], interests: ["实习"] })
  assert.match(prompt, /仅供避重.*上轮推荐/)
  assert.match(prompt, /历史文章常涉及：实习/)
  const rawText = JSON.stringify(["转专业申请变了", "转专业申请变了！"].map((title, i) => ({
    sourceIndex: i + 1, title, event: "转专业申请窗口调整", angle: "学生", readerQuestion: "如何申请？",
  })))
  assert.equal(parseRadarAgentReply({ rawText, clues, existingTitles: new Set() }).pitches.length, 1)
})
