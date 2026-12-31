import { z } from "zod"
import { stripEmoji } from "./contentProduction.ts"
import {
  EXPLORATION_PRESETS,
  isExplorationPresetId,
  type ExplorationPresetId,
} from "./writingExploration.ts"

export interface TitleSuggestionItem {
  title: string
  angle: string
  task: string
  preset: ExplorationPresetId
  basedOn?: string
}

export interface TitleSuggestionResult {
  suggestions: TitleSuggestionItem[]
  sourceCount: number
  focusTitle?: string
  basedOnTitles: string[]
}

export const ARTICLE_HEADLINE_GUIDE = "保留作者指定的系列名前缀。拟题时，先找出本文对目标读者最有价值的具体事实、变化或疑问，让只看到标题的人也知道谁遇到了什么、为什么值得点开。优先用正文能兑现的细节；数字要保留单位和适用范围，别把个案放大成趋势。读者关注记录只用来判断读者可能关心什么，不能拿历史标题里的事实写进本文。"

const TITLE_BODY_LIMIT = 12000
export function titleBodyExcerpt(body: string): string {
  if (body.length <= TITLE_BODY_LIMIT) return body
  const marker = "\n\n〔长文中段省略〕\n\n"
  const head = Math.floor(TITLE_BODY_LIMIT / 2)
  return body.slice(0, head).replace(/[\uD800-\uDBFF]$/, "") + marker
    + body.slice(-(TITLE_BODY_LIMIT - head - marker.length)).replace(/^[\uDC00-\uDFFF]/, "")
}

export const suggestTitlesSchema = z.object({
  count: z.number().int().min(3).max(12).optional().default(5),
  direction: z.string().trim().max(200).optional().default(""),
  focusArticleId: z.string().trim().max(200).optional().default(""),
  currentTitle: z.string().trim().max(200).optional().default(""),
  articleContent: z.string().max(TITLE_BODY_LIMIT).optional().default(""),
  excludeTitles: z.array(z.string().trim().max(200)).max(60).optional().default([]),
  aiConfig: z.record(z.string(), z.unknown()).optional(),
})

export function replaceLeadingMarkdownTitle(markdown: string, nextTitle: string): string {
  const cleanTitle = nextTitle.trim()
  if (!cleanTitle || !markdown) return markdown
  return markdown.replace(/^(\s*)#\s+[^\n]+/, `$1# ${cleanTitle}`)
}

export type SuggestTitlesInput = z.infer<typeof suggestTitlesSchema>

const DEFAULT_PRESET_CYCLE: readonly ExplorationPresetId[] = EXPLORATION_PRESETS.map(p => p.id)

function normalizeTitleKey(value: string): string {
  return value.replace(/[\s《》""''「」『』【】[\]()（）：:，,。.！？!?·—-]/g, "").toLowerCase()
}

function extractJsonArrayText(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : trimmed).trim()
  const startObj = candidate.indexOf("{")
  const startArr = candidate.indexOf("[")

  if (startArr !== -1 && (startObj === -1 || startArr < startObj)) {
    const endArr = candidate.lastIndexOf("]")
    if (endArr > startArr) return candidate.slice(startArr, endArr + 1)
  }
  if (startObj !== -1) {
    const endObj = candidate.lastIndexOf("}")
    if (endObj > startObj) return candidate.slice(startObj, endObj + 1)
  }
  return candidate
}

function defaultTaskForSuggestion(title: string, angle: string, basedOn?: string): string {
  const lines = [
    `文章主题：${title}`,
    angle ? `核心切入角度：${angle}` : "",
    basedOn ? `参考延展自历史文章：《${basedOn}》（保持一贯表达风格，但提供全新视角与增量内容，不重复旧文）` : "",
    "写作目标：写一篇说人话、有现场感、有清晰判断的公众号深度文章；开篇直接切入真实痛点或具体案例，不端水、不写公文腔和 AI 套话。",
  ].filter(Boolean)
  return lines.join("\n")
}

export function parseTitleSuggestionResponse(
  rawText: string,
  excludedTitles: string[],
  limit: number,
): TitleSuggestionItem[] {
  const seen = new Set(excludedTitles.map(normalizeTitleKey).filter(Boolean))
  const jsonText = extractJsonArrayText(rawText)

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return []
  }

  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === "object" && Array.isArray((parsed as { suggestions?: unknown }).suggestions))
      ? (parsed as { suggestions: unknown[] }).suggestions
      : []

  const results: TitleSuggestionItem[] = []
  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i]
    if (!entry || typeof entry !== "object") continue
    const rec = entry as Record<string, unknown>
    const rawTitle = typeof rec.title === "string" ? stripEmoji(rec.title).replace(/^#+\s*/, "").trim() : ""
    if (!rawTitle || rawTitle.length < 4) continue
    const key = normalizeTitleKey(rawTitle)
    if (!key || seen.has(key)) continue
    seen.add(key)

    const angle = typeof rec.angle === "string" ? stripEmoji(rec.angle).trim().slice(0, 140) : ""
    const basedOn = typeof rec.basedOn === "string" ? stripEmoji(rec.basedOn).trim().slice(0, 80) : ""
    const rawTask = typeof rec.task === "string" ? stripEmoji(rec.task).trim() : ""
    const preset: ExplorationPresetId = isExplorationPresetId(rec.preset)
      ? rec.preset
      : DEFAULT_PRESET_CYCLE[results.length % DEFAULT_PRESET_CYCLE.length]

    results.push({
      title: rawTitle.slice(0, 64),
      angle: angle || "结合历史内容脉络延展出的新切入点",
      task: rawTask.length >= 20 ? rawTask : defaultTaskForSuggestion(rawTitle, angle, basedOn || undefined),
      preset,
      ...(basedOn ? { basedOn } : {}),
    })
    if (results.length >= limit) break
  }

  return results
}
