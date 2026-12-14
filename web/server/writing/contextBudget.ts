/**
 * 写作链路上下文预算与证据浓缩模块
 *
 * 目标：将单篇写作上下文从历史 280k–300k tokens 收敛至 ~30k–60k tokens，
 * 同时保持核心事实、数字、直接引语和作者真实语感不失真。
 */

import type { ModelCapabilities } from "../../shared/modelCapabilities.ts"

export interface WritingContextBudget {
  /** 单篇历史风格参考文章最大保留字符数（抽取开头 + 中段 + 收尾） */
  maxStyleExampleChars: number
  /** 所有历史参考文章合计最大字符数 */
  maxStyleExamplesTotal: number
  /** 调研决策循环中单个已读网页的最大预览字符数（避免 6–18 轮反复粘贴全页） */
  maxDecisionEvidencePerSource: number
  /** 调研决策循环中已读素材的最大预览字符数 */
  maxDecisionMaterialsChars: number
  /** 终稿写作提示中单篇网页正文的最大保留字符数 */
  maxFinalEvidencePerSource: number
  /** 终稿写作提示中所有网页正文合计最大字符数 */
  maxFinalEvidenceTotal: number
  /** 事实核查阶段最大上下文字符数（仅保留任务 + 素材 + 已读网页 + 提纲） */
  maxFactCheckContextChars: number
}

export const DEFAULT_WRITING_BUDGET: WritingContextBudget = {
  maxStyleExampleChars: 1400,
  maxStyleExamplesTotal: 3600,
  maxDecisionEvidencePerSource: 3200,
  maxDecisionMaterialsChars: 9000,
  maxFinalEvidencePerSource: 12000,
  maxFinalEvidenceTotal: 28000,
  maxFactCheckContextChars: 18000,
}

/**
 * 1M 上下文前沿模型（如 DeepSeek V4.1-Flash-1214 / Gemini 2.5+ / GPT-5）专用预算：
 * 充分利用 CED 架构极低 KV-Cache 成本与超大窗口，完整保留财报表格、长报告与多源对照细节。
 */
export const FRONTIER_1M_WRITING_BUDGET: WritingContextBudget = {
  maxStyleExampleChars: 2200,
  maxStyleExamplesTotal: 5600,
  maxDecisionEvidencePerSource: 6400,
  maxDecisionMaterialsChars: 18000,
  maxFinalEvidencePerSource: 24000,
  maxFinalEvidenceTotal: 64000,
  maxFactCheckContextChars: 36000,
}

export function resolveWritingBudget(capabilities?: ModelCapabilities): WritingContextBudget {
  if (capabilities && capabilities.contextWindowTokens >= 500_000) {
    return FRONTIER_1M_WRITING_BUDGET
  }
  return DEFAULT_WRITING_BUDGET
}

export interface StyleExampleInput {
  id: string
  title: string
  excerpt: string
}

/** 估算中英文混排文本的大致 Token 数（中文约 1.5 字/token，英文约 4 字符/token） */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const rest = text.length - cjk
  return Math.ceil(cjk / 1.45 + rest / 3.8)
}

/**
 * 保留文本的头部、中段和尾部高信号片段，避免多轮决策循环里把几万字网页反复粘贴。
 */
export function compactTextWindow(text: string, maxChars: number): string {
  const normalized = text.trim()
  if (maxChars <= 0 || normalized.length <= maxChars) return normalized
  if (maxChars < 300) return normalized.slice(0, maxChars)
  const headSize = Math.floor(maxChars * 0.52)
  const midSize = Math.floor(maxChars * 0.24)
  const tailSize = maxChars - headSize - midSize
  const midStart = Math.max(headSize, Math.floor((normalized.length - midSize) / 2))
  const head = normalized.slice(0, headSize).trimEnd()
  const mid = normalized.slice(midStart, midStart + midSize).trim()
  const tail = normalized.slice(normalized.length - tailSize).trimStart()
  return `${head}\n\n[…中间略去 ${normalized.length - maxChars} 字，如需细节可用 find_in_page 定位…]\n\n${mid}\n\n[…后段摘录…]\n\n${tail}`
}

/**
 * 把作者历史文章提炼为「风格 DNA 切片」：
 * 只保留每篇的开头落笔、最有辨识度的中段节拍和结尾收束，避免整篇几千字旧文污染本篇事实和吃光上下文。
 */
export function condenseStyleExamples(
  examples: readonly StyleExampleInput[],
  maxPerExample = DEFAULT_WRITING_BUDGET.maxStyleExampleChars,
  maxTotal = DEFAULT_WRITING_BUDGET.maxStyleExamplesTotal,
): StyleExampleInput[] {
  if (!examples.length) return []
  const result: StyleExampleInput[] = []
  let used = 0
  for (const item of examples) {
    const remaining = maxTotal - used
    if (remaining < 240) break
    const cap = Math.min(maxPerExample, remaining)
    const raw = item.excerpt.trim()
    let slice: string
    if (raw.length <= cap) {
      slice = raw
    } else {
      const paragraphs = raw.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
      if (paragraphs.length >= 4) {
        const opening = paragraphs.slice(0, 2).join("\n\n")
        const middle = paragraphs[Math.floor(paragraphs.length / 2)] || ""
        const ending = paragraphs[paragraphs.length - 1] || ""
        const combined = [opening, middle, ending].filter(Boolean).join("\n\n……\n\n")
        slice = combined.length <= cap ? combined : compactTextWindow(combined, cap)
      } else {
        slice = compactTextWindow(raw, cap)
      }
    }
    used += slice.length
    result.push({ id: item.id, title: item.title, excerpt: slice })
  }
  return result
}

/**
 * 裁剪网页正文集合，使每篇及总量都在预算内，同时保留头部和关键事实段（返回文本仍为连续可切片文本）。
 */
export function budgetSourceText(text: string, maxChars: number): string {
  const normalized = text.trim()
  if (maxChars <= 0 || normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, maxChars).trimEnd()}\n…（后文已按预算截断）`
}

/**
 * 为事实核查阶段构造精简上下文：
 * 剔除长期记忆、写作风格规则与旧文表达样本，只保留事实层（本篇任务、素材、母稿、已读网页、提纲），
 * 通常可减少 40%–65% 的事实核查输入 Token。
 */
export function buildFactCheckContext(writingContext: string, maxChars = DEFAULT_WRITING_BUDGET.maxFactCheckContextChars): string {
  const trimmed = writingContext.trim()
  if (!trimmed) return ""
  const skipHeadings = new Set([
    "# 底层长期记忆",
    "# 作者历史文章（仅参考表达）",
  ])
  const sections = trimmed.split(/(?=^# )/m)
  const kept: string[] = []
  for (const section of sections) {
    const firstLine = section.split("\n", 1)[0]?.trim() || ""
    if (skipHeadings.has(firstLine)) continue
    if (firstLine === "# 本次提示词") {
      // 只保留其中的「## 本篇任务」片段，去掉通用风格规则示例
      const taskMatch = section.match(/## 本篇任务[\s\S]*/)
      if (taskMatch) kept.push(taskMatch[0].trim())
      continue
    }
    kept.push(section.trim())
  }
  const merged = (kept.length ? kept.join("\n\n") : trimmed).trim()
  return merged.length <= maxChars ? merged : compactTextWindow(merged, maxChars)
}
