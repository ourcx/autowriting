import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  articleSlugFromId,
  articleWorkspacePath,
  slugifyArticleTitle,
} from "../shared/articleUrl.ts"

assert.equal(slugifyArticleTitle("Writing Better URLs"), "writing-better-urls")
assert.equal(slugifyArticleTitle("  写作，也有小无相功  "), "写作-也有小无相功")
assert.equal(slugifyArticleTitle("SEO_url__Guide"), "seo-url-guide")
assert.equal(slugifyArticleTitle("Don't Repeat---Separators"), "dont-repeat-separators")
assert.equal(slugifyArticleTitle("___"), "untitled-article")

assert.equal(articleSlugFromId("20260929-Writing_URLs"), "writing-urls")
assert.equal(articleSlugFromId("local:20260929-我的第一篇文章"), "我的第一篇文章")
assert.equal(articleSlugFromId("20260929"), "untitled-article")

assert.equal(
  articleWorkspacePath("editor", "20260929-writing", "Writing Better URLs"),
  "/articles/20260929-writing/writing-better-urls",
)
assert.equal(
  articleWorkspacePath("preview", "local:20260929-中文标题", "中文标题"),
  "/previews/local%3A20260929-%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98/%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98",
)

const testDir = mkdtempSync(join(tmpdir(), "article-page-reading-"))
process.env.LOG_DIR = testDir
const originalFetch = globalThis.fetch
try {
  const { createWritingWebResearch } = await import("../server/writingResearch.ts")
  const { readArticlePage } = await import("../server/utils/search/readArticlePage.ts")
  const { readWechatArticleWithBrowser } = await import("../server/utils/search/wechatArticleBrowser.ts")
  const { searchYuanbao } = await import("../server/utils/yuanbaoSearch.ts")
  const reader = createWritingWebResearch({ searchProvider: "bing" })
  const url = "https://1.1.1.1/article"
  const text = "公告列出了申请日期、参加条件及完整报名流程。".repeat(2200) + "附录最后一项是周五确认。"
  let html = `<main><p>${text}</p></main>`
  globalThis.fetch = async input => {
    assert.equal(String(input), url)
    return new Response(html, { headers: { "Content-Type": "text/html" } })
  }
  const signal = AbortSignal.timeout(8000)
  assert.equal(await reader.read(url, signal), text, "写作读取器应保留长文尾部")
  assert.equal((await readArticlePage(url, { signal })).content, text.slice(0, 8000), "素材采集保留默认预览")
  const wechatUrl = "https://mp.weixin.qq.com/s/long-fixture"
  html = `<section id="js_content"><p>${text}</p></section>`
  const renderedWechat = await readWechatArticleWithBrowser(wechatUrl, signal, () => ({
    async open() { return { waitForFunction: async () => undefined, content: async () => html } },
    async dispose() {},
  }))
  assert.equal(renderedWechat, text, "正常渲染的公众号原文应保留全文")

  html = "<main><p>" + "a".repeat(5 * 1024 * 1024) + "</p></main>"
  await assert.rejects(readArticlePage(url, { signal, fullText: true, sameOrigin: true }), /原站暂时无法读取/)

  const articles = ["padded", "short", "empty"].map(title => ({
    title, url: `https://1.1.1.1/${title}`, snippet: "", source: "", content: "",
  }))
  const shortText = text.slice(0, 220)
  const paddedText = shortText + " ".repeat(9000) + "这份通知的末段有额外要求。"
  let searches = 0
  const search = async () => { searches++; return { answer: "", articles } }
  const reads = new Map<string, number>()
  globalThis.fetch = async input => {
    const page = new URL(String(input)).pathname
    reads.set(page, (reads.get(page) || 0) + 1)
    return new Response(page === "/padded" ? paddedText : page === "/short" ? shortText : "", {
      headers: { "Content-Type": "text/plain" },
    })
  }
  const query = "公开公告缓存测试"
  const preview = await searchYuanbao(query, signal, {}, search)
  assert.equal(preview.articles[0].content, shortText, "8k 预览去尾部空白后可能很短")
  preview.articles[0].title = "调用方修改了结果"
  const full = await searchYuanbao(query, signal, { fullText: true }, search)
  assert.deepEqual(full.articles.map(article => article.content), [paddedText, shortText, ""])
  assert.equal(full.articles[0].title, "padded")
  full.articles[1].content = "不能写回缓存"
  const repeated = await searchYuanbao(query, signal, { fullText: true }, search)
  assert.equal(repeated.articles[1].content, shortText)
  assert.deepEqual(Object.fromEntries(reads), { "/padded": 3, "/short": 2, "/empty": 1 })
  assert.equal(searches, 1, "重新读取原址不应重复搜索")
  assert.equal((await searchYuanbao(query, signal, {}, search)).articles[0].content, shortText)
} finally {
  globalThis.fetch = originalFetch
  rmSync(testDir, { force: true, recursive: true })
}
console.log("Semantic article URLs and full article page reading passed")
process.exit(0)
