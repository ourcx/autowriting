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
import { formatWechatAudienceEvidence } from "./wechatAnalyticsStore.ts"
import { logger } from "./logger.ts"
import { EXPLORATION_PRESETS } from "../shared/writingExploration.ts"
import {
  ARTICLE_HEADLINE_GUIDE,
  parseTitleSuggestionResponse,
  suggestTitlesSchema,
  titleBodyExcerpt,
  type SuggestTitlesInput,
  type TitleSuggestionResult,
} from "../shared/titleSuggestions.ts"

export { suggestTitlesSchema }

const MAX_STYLE_REF_ARTICLES = 15

function formatPastTitleRef(digest: UserArticleDigest, index: number): string {
  return `${index + 1}. 《${digest.title}》`
}

export async function generateTitleSuggestionsFromArticles(params: {
  userId: string
  role: string
  input: SuggestTitlesInput
  requestDeepSeekKey?: string
}): Promise<TitleSuggestionResult> {
  const { userId, role, input, requestDeepSeekKey } = params
  const allDigests = listUserArticleDigests(userId)

  let focusDigest: UserArticleDigest | undefined
  let articleBody = input.articleContent.trim()
  if (input.focusArticleId) {
    focusDigest = allDigests.find(item => item.id === input.focusArticleId)
    if (!articleBody) {
      try {
        const files = resolveArticleFiles(userId, input.focusArticleId)
        const content = readArticleContent(files.article)
        if (content.article.trim()) {
          articleBody = content.article.trim()
        }
      } catch {
        // 忽略读取异常
      }
    }
  }

  if (!articleBody) {
    throw new Error("当前文章正文为空，请先生成或填写正文后再推荐标题")
  }

  const currentTitle = input.currentTitle.trim() || focusDigest?.title || ""
  const pastDigests = allDigests
    .filter(item => item.id !== input.focusArticleId && item.wordCount > 0 && item.title.trim())
    .slice(0, MAX_STYLE_REF_ARTICLES)

  const allExcluded = [
    ...(currentTitle ? [currentTitle] : []),
    ...input.excludeTitles,
  ]

  const cfg = resolveEffectiveAIConfig({
    role,
    userId,
    requestConfig: input.aiConfig,
    requestDeepSeekKey,
  })
  const { model, complete } = createArticleModel(cfg)

  const writingGuide = getWritingGuideContent()
  const writingGuideSection = writingGuide
    ? `\n# 作者风格与写作规范（精简参考）\n${writingGuide.slice(0, 800)}\n`
    : ""

  const pastTitlesSection = pastDigests.length > 0
    ? `\n# 作者以往文章标题参考（仅学习命名气质与句式节奏，不要偏题去写新文章）\n${pastDigests.map((d, i) => formatPastTitleRef(d, i)).join("\n")}\n`
    : ""

  const excludeSection = input.excludeTitles.length > 0
    ? `\n# 已经给过、本次不要重复的备选标题\n${input.excludeTitles.slice(0, 30).map(t => `- ${t}`).join("\n")}\n`
    : ""

  const presetListText = EXPLORATION_PRESETS
    .map(p => `- "${p.id}"（${p.label}）`)
    .join("\n")

  const audience = formatWechatAudienceEvidence(userId, 3)
  const userPrompt = `${writingGuideSection}${pastTitlesSection}
${audience}
# 当前已生成的文章
${currentTitle ? `当前标题：《${currentTitle}》\n` : ""}正文内容：
${titleBodyExcerpt(articleBody)}
${excludeSection}
---

请专门为**上面这篇当前文章**起 ${input.count} 个更好的备选标题，供作者直接挑选替换当前标题。

严格要求：
1. 必须 100% 贴合上面这篇文章已经写出的真实内容、核心观点与细节，**绝不是推荐下一篇新文章的选题**，也不要编造正文里没有的结论。
2. ${ARTICLE_HEADLINE_GUIDE} 给出 ${input.count} 个有不同打开理由的标题。先排本文最有辨识度的一条。备选可以分别写读者要做的决定、已经发生的变化或记得住的细节；同一个结论换成问句不算新角度。
3. 尽量精简，主体、地名和关键限定词优先于字数。不要使用 emoji、虚假悬念或雷同套句，不要与当前标题或已推荐标题重复。
${input.direction ? `作者本次拟题方向：${input.direction}` : ""}
4. 每条建议包含：
   - title：可直接替换使用的备选标题
   - angle：说明正文中哪件事兑现了标题，为什么目标读者会关心（15–45 字）
   - preset：从以下 4 个值中选最契合的一个：
${presetListText}
5. 只输出合法 JSON 对象，格式如下，不要输出任何额外说明：
{
  "suggestions": [
    {
      "title": "...",
      "angle": "...",
      "preset": "sharp-commentary"
    }
  ]
}`

  const llmRes = await complete({
    messages: [
      {
        role: "system",
        content: "你是资深公众号标题编辑。你专门根据当前已经写好的文章正文，结合创作者过往标题气质，为本文起出准确贴题、有打开欲、可直接替换使用的备选标题。绝不跑题推荐别的文章。严格输出合法 JSON，不使用 emoji。",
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
    logger.warn("TITLE_SUGGEST", "模型未返回可解析的备选标题", {
      userId,
      model,
      rawPreview: rawContent.slice(0, 240),
    })
    throw new Error("未能生成有效的备选标题，请重试")
  }

  logger.info("TITLE_SUGGEST", "为当前文章生成备选标题成功", {
    userId,
    model,
    focusArticleId: input.focusArticleId || undefined,
    generatedCount: suggestions.length,
  })

  return {
    suggestions,
    sourceCount: pastDigests.length,
    ...(currentTitle ? { focusTitle: currentTitle } : {}),
    basedOnTitles: pastDigests.slice(0, 5).map(item => item.title),
  }
}
