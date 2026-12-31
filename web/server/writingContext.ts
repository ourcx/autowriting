import { getWritingGuideContent } from "./config.ts"
import { getSetting } from "./db.ts"
import { formatCreatorExperiences } from "./productionJournal.ts"
import { formatExampleContext } from "./rag.ts"
import { ARTICLE_HEADLINE_GUIDE } from "../shared/titleSuggestions.ts"
import {
  ARTICLE_WRITING_BASELINE,
  formatCreatorPersonaForPrompt,
  formatCreatorProfileForPrompt,
  normalizeCreatorWritingProfile,
} from "../shared/contentProduction.ts"

interface WritingContextOptions {
  includeWritingGuide?: boolean
  includePerformanceEvidence?: boolean
  referenceContext?: string
}

export async function buildWritingContext(
  userId: string,
  {
    includeWritingGuide = true,
    includePerformanceEvidence = true,
    referenceContext = "",
  }: WritingContextOptions = {},
): Promise<string> {
  const writingProfile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
  const persona = formatCreatorPersonaForPrompt(writingProfile.persona)
  const profile = formatCreatorProfileForPrompt(writingProfile)
  const savedMemory = getSetting(`global_memory:${userId}`)
  const memory = typeof savedMemory === "string" ? savedMemory.trim() : ""
  const performance = includePerformanceEvidence ? await formatExampleContext(userId) : ""
  const writingGuide = includeWritingGuide ? getWritingGuideContent().trim() : ""
  const confirmedExpressions = formatCreatorExperiences(userId)
  const sections = [
    persona,
    ARTICLE_WRITING_BASELINE,
    `作者指定标题时直接使用。自由拟题时：${ARTICLE_HEADLINE_GUIDE}`,
    `# 上下文优先级
1. 以本篇任务和素材为核心，围绕当前主题展开事实与观点。
2. 作者人设、写作 DNA 和历史取舍用于把握语气与视角，结合本篇情境自然运用。
3. 长期背景与往期文章作补充参考，不照搬旧事实。`,
    writingGuide ? `# 通用写作规范\n${writingGuide}` : "",
    profile,
    confirmedExpressions,
    memory ? `# 长期背景记忆\n${memory}` : "",
    performance,
    referenceContext.trim(),
  ].map(section => section.trim()).filter(Boolean)
  return `${sections.join("\n\n")}\n\n`
}
