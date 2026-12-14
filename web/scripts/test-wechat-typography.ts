import assert from "node:assert/strict"
import {
  analyzeWechatReadability,
  applyChinesePunctuation,
  applyPanguSpacing,
  buildRhythmOverrideCss,
  hasManualChapterPrefix,
  insertImageAfterLine,
  isWechatNativeUrl,
} from "../shared/wechatTypography.ts"
import { buildSocialCardDeck } from "../shared/socialCardDeck.ts"

// 1. 盘古之白：中英文与数字自动加细距，不破坏 URL 与中文标点
assert.equal(
  applyPanguSpacing("使用AI在2026年发布32套Dashy模板。"),
  "使用 AI 在 2026 年发布 32 套 Dashy 模板。",
)
assert.equal(
  applyPanguSpacing("访问https://0oq8he.site/test2026查看说明"),
  "访问https://0oq8he.site/test2026查看说明",
)
assert.equal(
  applyPanguSpacing("完读率提升42%以上，读者体验更好！"),
  "完读率提升 42% 以上，读者体验更好！",
)

// 2. 中文标点微调：省略号、破折号、中文引号，跳过 URL
assert.equal(
  applyChinesePunctuation('这是一段"核心观点"--值得反复看...'),
  "这是一段「核心观点」——值得反复看……",
)
assert.equal(
  applyChinesePunctuation("链接https://example.com/a--b...c保持不变"),
  "链接https://example.com/a--b...c保持不变",
)

// 3. 微信站内链接识别
assert.equal(isWechatNativeUrl("https://mp.weixin.qq.com/s/abcdef"), true)
assert.equal(isWechatNativeUrl("https://github.com/ourcx/autowriting"), false)

// 4. 章节手动编号防重复识别
assert.equal(hasManualChapterPrefix("01 为什么需要重新思考排版"), true)
assert.equal(hasManualChapterPrefix("第一部分：手机端阅读节奏"), true)
assert.equal(hasManualChapterPrefix("三、配图与留白"), true)
assert.equal(hasManualChapterPrefix("把周末留给东山口"), false)

// 5. 节奏预设 CSS 生成
const editorialCss = buildRhythmOverrideCss("editorial")
assert.match(editorialCss, /line-height:\s*1\.84/)
assert.match(editorialCss, /letter-spacing:\s*0\.04em/)

// 6. 可读性体检：检测超长段、外链脚注数、多图画廊组、缺失图注
const sampleMd = `# 测试标题

${"这是一段非常长的中文正文用于测试手机端超过一百一十字时的可读性提醒逻辑，读者在三百七十五像素宽的微信窗口里连续阅读这么长的一整段文字会明显感到视觉压迫，因此我们需要在体检报告里把这段文字精准标出来并提示拆分。".repeat(2)}

参考 [GitHub 项目](https://github.com/ourcx/autowriting) 与 [公众号原文](https://mp.weixin.qq.com/s/demo)。

![图一](https://example.com/1.jpg)

![图二](https://example.com/2.jpg)

![](https://example.com/3.jpg)
`

const report = analyzeWechatReadability(sampleMd)
assert.equal(report.longParagraphs.length, 1, "应检出 1 处超长段")
assert.equal(report.externalLinkCount, 1, "仅站外链接计入脚注数")
assert.equal(report.imageCount, 3, "应检出 3 张图片")
assert.equal(report.imageGalleryGroups, 1, "连续 3 张图应识别为 1 组画廊")
assert.equal(report.missingCaptionImages, 1, "1 张空 alt 图应标记缺图注")
assert.ok(report.score < 90 && report.score >= 40, `评分应在合理区间，当前: ${report.score}`)

// 7. 正文「视觉干涸区」检测 + 安全插图与图注
const dryMd = `# 长文节拍测试

## 为什么视觉呼吸感决定完读率

${"第一段阐述手机端阅读长文时如果没有配图或信息图缓冲，读者在三百七十五像素屏幕上很容易产生密密麻麻的视觉压迫，从而在中途直接划走。".repeat(4)}

${"第二段进一步补充编辑部专栏的配图节拍经验，每隔五百字左右给出一张与封面画风一致的静物摄影、手绘插图或数据对比柱状图，完读率就会显著抬升。".repeat(4)}
`
const dryReport = analyzeWechatReadability(dryMd)
assert.equal(dryReport.dryZones.length, 1, "超过 480 字无配图应检出 1 处视觉干涸区")
assert.equal(dryReport.dryZones[0].sectionTitle, "为什么视觉呼吸感决定完读率")
const filledMd = insertImageAfterLine(
  dryMd,
  dryReport.dryZones[0].insertAfterLine,
  "/assets/ui/publish-still-life.webp",
  dryReport.dryZones[0].suggestedCaption,
)
assert.match(filledMd, /!\[为什么视觉呼吸感决定完读率 · 场景配图\]\(\/assets\/ui\/publish-still-life\.webp\)/)
assert.equal(analyzeWechatReadability(filledMd).dryZones.length, 0, "补图后该干涸区应自动消除")

// 8. 小红书 3:4 杂志滑卡 & 朋友圈金句海报解析
const deck = buildSocialCardDeck({
  title: "把周末留给东山口：旧街区的新生",
  markdown: `> [!SUMMARY]
> 半天步行路线，串起新河浦、培正路与东湖。

## 穿过新河浦的红砖街巷

> 城市散步最好的节奏，不是打卡清单，而是允许自己随时拐进一条安静的岔路。

> [!METRICS]
> 3.2 km | 步行总长 | 轻松无坡度
> 3.5 小时 | 建议预留 | 含咖啡与阅读

## 两条实测小建议

- 尽量下午三点半以后出发
- 红砖墙斜阳光线层次最好
`,
  accountName: "Dashy 专栏",
})
assert.ok(deck.xhsSlides.length >= 4, `小红书滑卡至少包含封面+数据+小节，当前 ${deck.xhsSlides.length}`)
assert.equal(deck.xhsSlides[0].kind, "cover")
assert.ok(deck.xhsSlides.some(s => s.kind === "metrics"), "应解析出独立 [!METRICS] 数据滑卡")
assert.ok(deck.momentsQuotes.length >= 1 && deck.momentsQuotes[0].quote.includes("城市散步"), "应提取金句供朋友圈海报使用")

console.log("wechat typography tests passed:", {
  score: report.score,
  readingMinutes: report.readingMinutes,
  tips: report.tips.length,
  dryZonesBefore: dryReport.dryZones.length,
  xhsSlides: deck.xhsSlides.length,
  momentsQuotes: deck.momentsQuotes.length,
})
