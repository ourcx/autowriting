/**
 * 四维文章质量评估器
 *
 * 将独立审稿阶段返回的四维分数与确定性 AI 套话检测融合，
 * 输出稳定、可对比的 CandidateQualityReport（零额外 LLM 请求）。
 */

import type { CandidateQualityReport } from "../../shared/writingExploration.ts"
import { detectAiCliches } from "./humanVoicePolicy.ts"

export interface RawReviewScores {
  humanVoice?: number
  openingHook?: number
  insightSharpness?: number
  factGrounding?: number
}

function clampScore(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(100, Math.round(value)))
}

/** 根据文本表层特征做确定性兜底评估（仅当模型未返回结构化 scores 时使用） */
function heuristicBaselineScores(content: string, clicheHits: number): Required<RawReviewScores> {
  const clean = content.trim()
  const paragraphs = clean.split(/\n{2,}/).map(p => p.trim()).filter(p => p && !p.startsWith("#"))
  const firstParagraph = paragraphs[0] || ""
  const badOpening = /^(?:近年来|随着|在当今|如今|众所周知|在这个)/.test(firstParagraph)
  const hasSpecificDetails = /\d/.test(clean) && (clean.includes("“") || clean.includes("「") || clean.length >= 600)
  const humanVoice = Math.max(45, Math.min(92, 86 - clicheHits * 6))
  const openingHook = badOpening ? 64 : firstParagraph.length > 0 && firstParagraph.length <= 160 ? 82 : 76
  const insightSharpness = clean.length >= 500 ? 78 : 70
  const factGrounding = hasSpecificDetails ? 82 : 72
  return { humanVoice, openingHook, insightSharpness, factGrounding }
}

/**
 * 汇总生成四维质量报告：
 * - 若独立审稿返回了四维分数，优先采用模型评分，并结合终稿确定性 AI 套话检测校准 humanVoice；
 * - 若未返回（如模型异常或旧格式），自动回落到确定性启发式基线，保证前端始终有清晰可读的质量卡片。
 */
export function buildCandidateQualityReport(options: {
  finalContent: string
  scores?: RawReviewScores
  verdict?: string
  edited?: boolean
  reviewIssueCount?: number
}): CandidateQualityReport {
  const clicheReport = detectAiCliches(options.finalContent)
  const fallback = heuristicBaselineScores(options.finalContent, clicheReport.totalHits)

  let humanVoice = clampScore(options.scores?.humanVoice, fallback.humanVoice)
  const openingHook = clampScore(options.scores?.openingHook, fallback.openingHook)
  const insightSharpness = clampScore(options.scores?.insightSharpness, fallback.insightSharpness)
  const factGrounding = clampScore(options.scores?.factGrounding, fallback.factGrounding)

  // 若精修稿已成功清除 AI 套话，温和回补说人话得分；若仍残留较多套话，强制扣分防止高估
  if (options.edited && clicheReport.totalHits === 0 && options.scores?.humanVoice !== undefined) {
    humanVoice = Math.min(96, humanVoice + 4)
  } else if (clicheReport.totalHits >= 3) {
    humanVoice = Math.min(humanVoice, Math.max(45, 82 - clicheReport.totalHits * 5))
  }

  const overall = Math.round(
    humanVoice * 0.35 +
    openingHook * 0.25 +
    insightSharpness * 0.25 +
    factGrounding * 0.15,
  )

  const defaultVerdict = clicheReport.totalHits >= 3
    ? `检测到 ${clicheReport.totalHits} 处 AI 套话或防御腔，建议微调语感`
    : overall >= 85
      ? "人味自然、节奏利落，可直接选用微调"
      : overall >= 75
        ? "整体成稿顺畅，可重点打磨开头与金句"
        : "结构基本成型，建议结合素材再拉高锋芒"

  return {
    overall,
    humanVoice,
    openingHook,
    insightSharpness,
    factGrounding,
    verdict: (options.verdict || "").trim().slice(0, 60) || defaultVerdict,
    aiClicheCount: clicheReport.totalHits,
    clichesFound: clicheReport.hits.slice(0, 6).map(h => h.phrase),
  }
}
