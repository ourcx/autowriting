import assert from "node:assert/strict"
import {
  parseTitleSuggestionResponse,
  replaceLeadingMarkdownTitle,
  suggestTitlesSchema,
  titleBodyExcerpt,
} from "../shared/titleSuggestions.ts"

// 1. Zod schema bounds & defaults
const defaultParsed = suggestTitlesSchema.parse({})
assert.equal(defaultParsed.count, 5)
assert.equal(defaultParsed.direction, "")
assert.equal(defaultParsed.focusArticleId, "")
assert.deepEqual(defaultParsed.excludeTitles, [])
const longBody = "正文开头" + "正文展开。".repeat(4000) + "最后一个校区的重考安排"
const excerpt = titleBodyExcerpt(longBody)
assert.ok(suggestTitlesSchema.safeParse({ articleContent: excerpt }).success)
assert.ok(excerpt.startsWith("正文开头") && excerpt.endsWith("最后一个校区的重考安排"))
assert.equal(titleBodyExcerpt(longBody.slice(0, 9500)), longBody.slice(0, 9500))

assert.equal(suggestTitlesSchema.safeParse({ count: 2 }).success, false)
assert.equal(suggestTitlesSchema.safeParse({ count: 13 }).success, false)
assert.equal(suggestTitlesSchema.safeParse({ count: 5, direction: "职场复盘" }).success, true)

// 2. Parse fenced JSON, strip emoji, deduplicate existing/excluded titles, normalize invalid preset
const sampleRaw = [
  "```json",
  JSON.stringify({
    suggestions: [
      {
        title: "普通人用 AI 提效最容易踩的 3 个坑",
        angle: "和历史文章完全重名，应该被过滤",
        task: "这是一段足够长的写作任务说明，用来测试重复标题是否会被去重逻辑正确过滤掉。",
        preset: "practical-talk",
      },
      {
        title: "🔥 为什么越认真做复盘的人，越容易陷入假努力",
        angle: "反常识拆解复盘流于形式的原因",
        task: "围绕团队与个人复盘流于形式的问题，拆解把复盘写成流水账的常见陷阱，给出真正能落地的动作闭环。",
        preset: "contrarian-insight",
        basedOn: "普通人用 AI 提效最容易踩的 3 个坑",
      },
      {
        title: "下班后不回消息的年轻人，正在重建职场边界",
        angle: "从具体职场切面切入",
        task: "短任务",
        preset: "unknown-preset",
      },
    ],
  }),
  "```",
].join("\n")

const parsed = parseTitleSuggestionResponse(
  sampleRaw,
  ["普通人用AI提效最容易踩的3个坑"],
  6,
)

assert.equal(parsed.length, 2, "duplicate title should be filtered out")
assert.equal(parsed[0].title, "为什么越认真做复盘的人，越容易陷入假努力")
assert.equal(parsed[0].preset, "contrarian-insight")
assert.equal(parsed[0].basedOn, "普通人用 AI 提效最容易踩的 3 个坑")
assert.equal(parsed[1].title, "下班后不回消息的年轻人，正在重建职场边界")
assert.equal(parsed[1].preset, "story-driven", "invalid preset should fall back to preset cycle")
assert.ok(parsed[1].task.includes("文章主题：下班后不回消息的年轻人，正在重建职场边界"), "short task should fall back to default task")

// 3. Invalid JSON returns empty array safely
assert.deepEqual(parseTitleSuggestionResponse("not valid json", [], 6), [])

// 4. Replace leading H1 markdown heading cleanly
assert.equal(
  replaceLeadingMarkdownTitle("# 旧标题\n\n正文第一段\n## 小节", "新标题"),
  "# 新标题\n\n正文第一段\n## 小节",
)
assert.equal(
  replaceLeadingMarkdownTitle("没有一级标题的正文\n\n## 小节", "新标题"),
  "没有一级标题的正文\n\n## 小节",
)

console.log("test-title-suggestions: ALL PASSED")
