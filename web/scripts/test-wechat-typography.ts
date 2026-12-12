import assert from "node:assert/strict"
import {
  analyzeWechatReadability,
  applyChinesePunctuation,
  applyPanguSpacing,
  buildRhythmOverrideCss,
  hasManualChapterPrefix,
  isWechatNativeUrl,
} from "../shared/wechatTypography.ts"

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

console.log("wechat typography tests passed:", {
  score: report.score,
  readingMinutes: report.readingMinutes,
  tips: report.tips.length,
})
