import { getWritingGuideContent } from "./config.ts"
import { resolveEffectiveAIConfig } from "./aiPlatformConfig.ts"
import {
  listUserArticleDigests,
  readArticleContent,
  resolveArticleFiles,
  type UserArticleDigest,
} from "./articleStorage.ts"
import { createArticleModel } from "./utils/index.ts"
import { recordTokenUsage } from "./db.ts"
import { logger } from "./logger.ts"
import { EXPLORATION_PRESETS } from "../shared/writingExploration.ts"
import {
  parseTitleSuggestionResponse,
  suggestTitlesSchema,
  type SuggestTitlesInput,
  type TitleSuggestionResult,
} from "../shared/titleSuggestions.ts"

export { suggestTitlesSchema }

const MAX_CONTEXT_ARTICLES = 20

function formatDigestEntry(digest: UserArticleDigest, index: number): string {
  const snippet = (digest.excerpt || digest.firstParagraph || "").trim()
  const parts = [`${index + 1}. 《${digest.title}》`]
  if (digest.wordCount > 0) parts.push(`（约 ${digest.wordCount} 字）`)
  if (snippet) parts.push(`\n   摘要：${snippet.slice(0, 160)}`)
  return parts.join("")
}

export async function generateTitleSuggestionsFromArticles(params: {
  userId: string
  role: string
  input: SuggestTitlesInput
  requestDeepSeekKey?: string
}): Promise<TitleSuggestionResult> {
  const { userId, role, input, requestDeepSeekKey } = params
  const allDigests = listUserArticleDigests(userId)

  if (allDigests.length === 0) {
    throw new Error("当前还没有历史文章，先创建或导入至少 1 篇文章后再生成推荐标题")
  }

  let focusDigest: UserArticleDigest | undefined
  let focusBodySnippet = ""
  if (input.focusArticleId) {
    focusDigest = allDigests.find(item => item.id === input.focusArticleId)
    try {
      const files = resolveArticleFiles(userId, input.focusArticleId)
      const content = readArticleContent(files.article)
      if (content.article.trim()) {
        focusBodySnippet = content.article.trim().slice(0, 1800)
      }
    } catch {
      // 忽略单个文件读取异常，回退到摘要信息
    }
  }

  const orderedDigests = focusDigest
    ? [focusDigest, ...allDigests.filter(item => item.id !== focusDigest.id)]
    : allDigests
  const contextDigests = orderedDigests.slice(0, MAX_CONTEXT_ARTICLES)
  const existingTitles = allDigests.map(item => item.title).filter(Boolean)
  const allExcluded = [...existingTitles, ...input.excludeTitles]

  const cfg = resolveEffectiveAIConfig({
    role,
    userId,
    requestConfig: input.aiConfig,
    requestDeepSeekKey,
  })
  const { model, complete } = createArticleModel(cfg)

  const writingGuide = getWritingGuideContent()
  const writingGuideSection = writingGuide
    ? `\n# 作者风格与写作规范（精简参考）\n${writingGuide.slice(0, 1000)}\n`
    : ""

  const presetListText = EXPLORATION_PRESETS
    .map(p => `- "${p.id}"（${p.label}）：${p.tagline}`)
    .join("\n")

  const focusSection = focusDigest
    ? `\n# 重点锚定文章\n标题：《${focusDigest.title}》\n${focusBodySnippet ? `正文节选：\n${focusBodySnippet}\n` : (focusDigest.excerpt ? `摘要：${focusDigest.excerpt}\n` : "")}`
    : ""

  const articlesListSection = contextDigests
    .map((digest, idx) => formatDigestEntry(digest, idx))
    .join("\n")

  const directionSection = input.direction
    ? `\n# 用户指定的偏重方向\n${input.direction}\n`
    : ""

  const excludeSection = input.excludeTitles.length > 0
    ? `\n# 已经推荐过、本次必须避开的标题\n${input.excludeTitles.slice(0, 30).map(t => `- ${t}`).join("\n")}\n`
    : ""

  const userPrompt = `${writingGuideSection}${focusSection}
# 用户当前已有的历史文章（共 ${allDigests.length} 篇，展示最近 ${contextDigests.length} 篇）
${articlesListSection}
${directionSection}${excludeSection}
---

请基于以上以往文章的主题脉络、读者关注点与表达风格，为用户生成 ${input.count} 个**全新的、可直接拿去写的公众号候选标题**。

要求：
1. 延续作者以往文章的领域和调性，但角度必须有新意（可以是深度续篇、反面追问、实操拆解、案例复盘或常见误区），绝对不要与已有文章或已推荐标题撞题或换汤不换药。
2. 标题自然克制、有信息量、有点击欲，长度建议 12–28 字；不要标题党震惊体，不要使用任何 emoji。
3. 每条建议包含：
   - title：候选标题
   - angle：一句话说明为什么值得写 / 从什么切入点展开（20–60 字）
   - task：可直接喂给 AI 写正文的完整写作任务说明（60–140 字，包含核心观点、建议展开层次、避免套话的要求）
   - preset：从以下 4 个值中选最契合的一个：
${presetListText}
   - basedOn：如果该题明显延展自某篇已有文章，填那篇文章的原标题（不带书名号）；否则留空字符串 ""
4. ${input.count} 个标题之间尽量分散不同视角和 preset，方便用户挑选。
5. 只输出合法 JSON 对象，格式如下，不要输出任何额外解释或 markdown 代码块之外的文字：
{
  "suggestions": [
    {
      "title": "...",
      "angle": "...",
      "task": "...",
      "preset": "sharp-commentary",
      "basedOn": ""
    }
  ]
}`

  const llmRes = await complete({
    messages: [
      {
        role: "system",
        content: "你是资深公众号内容策划主编。你擅长分析创作者过往文章的选题脉络、读者痛点与表达气质，给出高转化、不重复、能直接开写的候选标题与写作任务。严格输出合法 JSON，不使用 emoji。",
      },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.85,
  })

  const usage = llmRes.data.usage
  if (usage) {
    recordTokenUsage({
      articleId: input.focusArticleId || "title-suggestions",
      userId,
      operation: "title-suggestions",
      model,
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      totalTokens: usage.total_tokens,
    })
  }

  const rawContent = llmRes.data.choices?.[0]?.message?.content || ""
  const suggestions = parseTitleSuggestionResponse(rawContent, allExcluded, input.count)

  if (suggestions.length === 0) {
    logger.warn("TITLE_SUGGEST", "模型未返回可解析的候选标题", {
      userId,
      model,
      rawPreview: rawContent.slice(0, 240),
    })
    throw new Error("未能生成有效的候选标题，请重试")
  }

  logger.info("TITLE_SUGGEST", "基于历史文章生成候选标题成功", {
    userId,
    model,
    sourceCount: allDigests.length,
    focusArticleId: input.focusArticleId || undefined,
    generatedCount: suggestions.length,
  })

  return {
    suggestions,
    sourceCount: allDigests.length,
    ...(focusDigest ? { focusTitle: focusDigest.title } : {}),
    basedOnTitles: contextDigests.slice(0, 5).map(item => item.title),
  }
}
