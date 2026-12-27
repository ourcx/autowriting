import assert from "node:assert/strict"
import {
  buildDeterministicRadarPitches,
  buildSeriesGuideDraft,
  distillWinningRules,
  inferAccountTopicKeywords,
  isLegacyFakeRadarPitch,
  mergeDistilledRulesIntoProfile,
  parseFeedXml,
  rankEvergreenCandidates,
  type RadarSource,
  type UserArticleDigest,
} from "../shared/growthEngine.ts"
import {
  parseBaiduHotPayload,
  parseBilibiliHotPayload,
  parseThePaperHotPayload,
  parseToutiaoHotPayload,
} from "../server/radarHotFeeds.ts"
import { EMPTY_CREATOR_WRITING_PROFILE } from "../shared/contentProduction.ts"
import type { WechatAnalyticsSnapshot } from "../shared/wechatAnalytics.ts"

// 1. RSS 2.0 + Atom XML 解析
const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>测试周刊</title>
  <item>
    <title><![CDATA[AI 编程工作流在 2026 年的 4 个拐点]]></title>
    <link>https://example.com/ai-workflow-2026</link>
    <description><![CDATA[<p>一线团队实测数据与复盘。</p>]]></description>
    <pubDate>Mon, 14 Dec 2026 08:00:00 GMT</pubDate>
  </item>
</channel></rss>`

const rssItems = parseFeedXml(rssXml, "测试周刊")
assert.equal(rssItems.length, 1)
assert.equal(rssItems[0].title, "AI 编程工作流在 2026 年的 4 个拐点")
assert.equal(rssItems[0].link, "https://example.com/ai-workflow-2026")
assert.equal(rssItems[0].summary, "一线团队实测数据与复盘。")

const atomXml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>独立创作者如何建立长期内容复利</title>
    <link rel="alternate" href="https://example.com/atom-post" />
    <summary>从选题雷达到常青翻新的闭环方法。</summary>
    <updated>2026-12-14T09:00:00Z</updated>
  </entry>
</feed>`

const atomItems = parseFeedXml(atomXml, "Atom 源")
assert.equal(atomItems.length, 1)
assert.equal(atomItems[0].link, "https://example.com/atom-post")

// 2. Top 20% 爆文基因提炼 & 安全写回账号写作档案
const mockSnapshot: WechatAnalyticsSnapshot = {
  version: 1,
  source: "wechat-browser",
  accountName: "Dashy 专栏",
  collectedAt: "2026-12-14T10:00:00Z",
  period: { start: "2026-11-15", end: "2026-12-14" },
  scope: "period-article-list",
  metric: "period-readers",
  collection: { complete: true, nextOffset: 0 },
  trafficSources: [{ name: "公众号会话", percent: 58 }],
  dashboard: {
    daily: [
      { date: "2026-12-10", readers: 12000, sharers: 640, collectors: 420, sourceReaders: 7000, publishedArticles: 1 },
    ],
  },
  articles: [
    { id: "1001_1", title: "别再盲目堆字数：2026 公众号完读率翻倍的 3 个排版法则", publishedAt: "2026-05-01", reads: 12400, shareOfReads: 73.2, localArticleId: "20260501-layout" },
    { id: "1002_1", title: "一次常规产品周报记录", publishedAt: "2026-11-20", reads: 1800, shareOfReads: 10.6 },
    { id: "1003_1", title: "周末随笔记录", publishedAt: "2026-11-28", reads: 1200, shareOfReads: 7.1 },
    { id: "1004_1", title: "工具清单小记", publishedAt: "2026-12-01", reads: 950, shareOfReads: 5.6 },
    { id: "1005_1", title: "简短活动通知", publishedAt: "2026-12-05", reads: 600, shareOfReads: 3.5 },
  ],
}

const localDigests: UserArticleDigest[] = [
  {
    id: "20260501-layout",
    title: "别再盲目堆字数：2026 公众号完读率翻倍的 3 个排版法则",
    wordCount: 2400,
    h2Count: 4,
    createdAt: "2026-05-01T08:00:00Z",
    updatedAt: "2026-05-01T08:00:00Z",
    excerpt: "围绕 375px 手机视口拆解行宽、段长与信息图节奏。",
    firstParagraph: "公众号文章写完却没人看完，很多时候不是内容差，而是手机屏第一眼压迫感太强。",
  },
  {
    id: "20261210-recent",
    title: "如何搭建个人知识库与写作飞轮",
    wordCount: 1900,
    h2Count: 3,
    createdAt: "2026-12-10T08:00:00Z",
    updatedAt: "2026-12-10T08:00:00Z",
    excerpt: "把数据看板、选题雷达和历史文章连成飞轮。",
    firstParagraph: "写作最累的不是敲字，而是每次都从空白文档重新开始。",
  },
]

const distilled = distillWinningRules([mockSnapshot], localDigests)
assert.equal(distilled.source, "analytics")
assert.equal(distilled.topCount, 1)
assert.ok(distilled.rules.length >= 4)
assert.ok(distilled.avgShareRate > 4)
assert.equal(distilled.topTitles[0].sharesReported, false)
const withPublications = { ...mockSnapshot, publications: { complete: true, items: [
  { id: "1001_1", title: "微信改过的标题", reads: 20000, shares: 400, albums: [] },
] } }
const measured = distillWinningRules([withPublications], localDigests)
assert.equal(measured.topTitles[0].shares, 400)
assert.equal(measured.topTitles[0].shareRate, 2)
assert.equal(rankEvergreenCandidates(localDigests, [withPublications])[0].shares, 400)

const mergedProfile = mergeDistilledRulesIntoProfile(
  { ...EMPTY_CREATOR_WRITING_PROFILE, preferredStructure: "原有结构要求" },
  distilled,
)
assert.match(mergedProfile.preferredStructure, /原有结构要求/)
assert.match(mergedProfile.preferredStructure, /【数据验证】/)
// 幂等合并：二次写入不产生重复【数据验证】段
const mergedTwice = mergeDistilledRulesIntoProfile(mergedProfile, distilled)
assert.equal((mergedTwice.preferredStructure.match(/【数据验证】/g) || []).length, 1)

// 3. 常青爆文扫描 & 系列专题合集导读
const evergreen = rankEvergreenCandidates(localDigests, [mockSnapshot], Date.parse("2026-12-14T12:00:00Z"))
assert.equal(evergreen.length, 2)
assert.equal(evergreen[0].id, "20260501-layout")
assert.equal(evergreen[0].tier, "evergreen-star")
assert.ok(evergreen[0].ageDays >= 200)

const series = buildSeriesGuideDraft(localDigests, "内容增长与深度排版必读专题")
assert.equal(series.title, "内容增长与深度排版必读专题")
assert.match(series.article, /\[!SUMMARY\]/)
assert.match(series.article, /\[!METRICS\]/)
assert.match(series.article, /01 《别再盲目堆字数/)
assert.match(series.article, /02 《如何搭建个人知识库/)

// 4. 选题雷达仅基于真实外部线索输出，绝不编造假模板
const sources: RadarSource[] = [
  { id: "s1", kind: "keyword", name: "AI 工作流", keywords: "AI工作流", enabled: true, addedAt: "2026-12-14T00:00:00Z" },
]
const pitches = buildDeterministicRadarPitches({
  feedItems: [...rssItems, ...atomItems],
  sources,
  profile: mergedProfile,
  existingTitles: localDigests.map(a => a.title),
})
assert.equal(pitches.length, 2, "有 2 条真实外部线索时只产出 2 张真实卡片，不补假模板")
assert.equal(pitches[0].title, "AI 编程工作流在 2026 年的 4 个拐点")
assert.ok(pitches[0].rawMaterials.includes("https://example.com/ai-workflow-2026"))
assert.equal(isLegacyFakeRadarPitch(pitches[0]), false)

const emptyPitches = buildDeterministicRadarPitches({
  feedItems: [],
  sources,
  profile: mergedProfile,
  existingTitles: [],
})
assert.equal(emptyPitches.length, 0, "无外部真实线索时返回空数组，绝不编造假标题")

assert.equal(
  isLegacyFakeRadarPitch({
    id: "old-1",
    title: "2026 复盘：关于「内容增长与工作流」，这 3 个共识其实已经过时了",
    angle: "反常识破局",
    differentiation: "",
    sourceName: "账号对标雷达",
    sourceTitle: "对标关键词：内容增长与工作流",
    sourceUrl: "",
    rawMaterials: "",
    suggestedTask: "",
    tags: [],
    generatedAt: "2026-12-14T00:00:00Z",
  }),
  true,
)

// 5. 根据创作者真实历史文章自动提炼赛道关注词
const inferred = inferAccountTopicKeywords(EMPTY_CREATOR_WRITING_PROFILE, [
  { title: "广州大学学生生存手册：试用期" },
  { title: "广州大学图书馆通宵自习室实测" },
  { title: "考研前十天，课表还是满的" },
  { title: "大学课堂正在发生一件尴尬的事：老师用 AI 出题，学生用 AI 写作业" },
  { title: "孩子上大学后突然不爱回微信了" },
])
assert.ok(inferred.some(k => k.includes("广州大学")), `应提炼出广州大学，实际 ${JSON.stringify(inferred)}`)
assert.ok(inferred.some(k => k.includes("考研")), `应提炼出考研，实际 ${JSON.stringify(inferred)}`)
assert.ok(inferred.some(k => k === "AI"), `应提炼出 AI，实际 ${JSON.stringify(inferred)}`)

// 6. 4 平台实时热榜解析器
const baiduParsed = parseBaiduHotPayload({
  data: { cards: [{ content: [{ word: "今冬初雪来袭", desc: "多地迎来降雪", hotScore: "5120000", rawUrl: "https://www.baidu.com/s?wd=1", hotTag: "3" }] }] },
})
assert.equal(baiduParsed.length, 1)
assert.equal(baiduParsed[0].hotValue, "512万")
assert.equal(baiduParsed[0].tag, "热")

const toutiaoParsed = parseToutiaoHotPayload({
  data: [{ ClusterId: "99", Title: "高校期末安排发布", HotValue: "1230000", Url: "https://www.toutiao.com/trending/99/?log_pb=xxx", Label: "new" }],
})
assert.equal(toutiaoParsed.length, 1)
assert.equal(toutiaoParsed[0].url, "https://www.toutiao.com/trending/99/")
assert.equal(toutiaoParsed[0].tag, "新")

const biliParsed = parseBilibiliHotPayload({
  data: { list: [{ keyword: "DeepSeek最新测试", show_name: "DeepSeek最新测试", position: 1 }] },
})
assert.equal(biliParsed.length, 1)
assert.match(biliParsed[0].url, /search\.bilibili\.com/)

const paperParsed = parseThePaperHotPayload({
  data: { hotNews: [{ name: "教育部门回应校园 AI 使用规范", contId: "34698553", pubTime: "2小时前", nodeInfo: { name: "教育家" } }] },
})
assert.equal(paperParsed.length, 1)
assert.equal(paperParsed[0].url, "https://www.thepaper.cn/newsDetail_forward_34698553")

console.log("growth engine tests passed:", {
  distilledRules: distilled.rules.length,
  evergreenTop: evergreen[0].tier,
  radarPitches: pitches.length,
  inferredKeywords: inferred,
})
