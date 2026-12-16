import assert from "node:assert/strict"
import { buildBm25Index, searchBm25Index, tokenizeChinese } from "../server/utils/ragBm25.ts"
import { sanitizeWechatCss } from "../server/utils/wechatCssEngine.ts"

// 1. jieba-wasm 中文分词测试
const tokens = tokenizeChinese("广州大学人工智能学院发布了最新的公众号小绿书排版指南")
assert.ok(tokens.includes("广州大学") || (tokens.includes("广州") && tokens.includes("大学")), `应正确切分中文实体: ${tokens.join(",")}`)
assert.ok(tokens.includes("人工智能"), `应切分出「人工智能」: ${tokens.join(",")}`)
assert.ok(!tokens.includes("的"), "停用词应被过滤")

// 2. Okapi BM25 混合排序测试
const chunks = [
  {
    content: "广州大学新学期校园生活指南：饭堂攻略、图书馆预约与社团招新全解析。",
    metadata: { source: "a.md", dir: "20260901-gzhu", type: "article" },
  },
  {
    content: "微信公众号流量主变现与小绿书图文分发策略，如何提升分享率和收藏率。",
    metadata: { source: "b.md", dir: "20260902-wx", type: "article" },
  },
  {
    content: "今天天气不错，记录一次普通散步。",
    metadata: { source: "c.md", dir: "20260903-walk", type: "article" },
  },
]
const bm25 = buildBm25Index(chunks)
const hits = searchBm25Index(bm25, "公众号小绿书怎么提升分享率", 3)
assert.ok(hits.length >= 1, "BM25 应命中相关文档")
assert.equal(hits[0].chunk.metadata.dir, "20260902-wx", "最相关文档应排第一")
assert.ok(hits[0].normalizedScore > 0.2 && hits[0].normalizedScore <= 1, "归一化得分应在 (0.2, 1]")

// 3. Rust lightningcss 微信 CSS 清洗与校验测试
const dirtyCss = `
@import url("https://example.com/font.css");
@font-face { font-family: "Custom"; src: url("a.woff2"); }
#wemd { display: grid; color: #222222; background: linear-gradient(90deg, #fff, #eee); }
#wemd p { color: var(--text-color); margin: 0 0 16px; }
`
const cleaned = sanitizeWechatCss(dirtyCss)
assert.ok(!/@import/i.test(cleaned.css), "@import 应被移除")
assert.ok(!/@font-face/i.test(cleaned.css), "@font-face 应被移除")
assert.ok(!/display\s*:\s*grid/i.test(cleaned.css), "display: grid 应被降级")
assert.ok(/display\s*:\s*block/i.test(cleaned.css), "应包含降级后的 display: block")
assert.ok(cleaned.warnings.length >= 4, `应产生兼容性告警，实际 ${cleaned.warnings.length}`)
assert.ok(cleaned.stats.elapsedMs < 200, `Rust lightningcss 耗时应极低，实际 ${cleaned.stats.elapsedMs}ms`)

console.log(
  `✅ test-rust-engines: jieba-wasm BM25 与 lightningcss 微信 CSS 引擎验证通过 (css=${cleaned.stats.elapsedMs}ms)`,
)
