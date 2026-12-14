/**
 * 语音口述 → 去口水话直出（零 AI 味）纯文本清洗与结构化引擎（前后端与单测共享）
 */

export type VoiceOutputMode = "materials" | "draft"

export interface VoiceCleanResult {
  cleaned: string
  removedFillerCount: number
  originalLength: number
  cleanedLength: number
}

const SPOKEN_FILLERS: ReadonlyArray<RegExp> = [
  /(?:^|[，。！？、\s])(?:嗯+|呃+|额+|啊+|哎呀|那个啥|那个|就是说|怎么说呢|然后呢|然后的话|怎么讲呢|对不对|是不是啊|对吧|你知道吧|其实说白了就是)(?=[，。！？、\s]|$)/g,
  /(?:^|[，。！？、\s])(?:就是说|怎么说呢|然后呢|那个啥)(?=[一-龥A-Za-z0-9])/g,
  /(?:然后|就是|那个)\s*(?:然后|就是|那个)+/g,
  /([，、])\1+/g,
]

/** 去除中文口语卡顿、重复虚词与无意义语气垫词，保留讲述者本人的真实句式、案例与第一人称态度 */
export function cleanSpokenFillerWords(raw: string): VoiceCleanResult {
  const original = (raw || "").replace(/\r\n/g, "\n").trim()
  if (!original) {
    return { cleaned: "", removedFillerCount: 0, originalLength: 0, cleanedLength: 0 }
  }

  let working = original
  let removedFillerCount = 0

  for (const pattern of SPOKEN_FILLERS) {
    working = working.replace(pattern, match => {
      removedFillerCount += 1
      return /^[，。！？、\s]/.test(match) ? match[0] : ""
    })
  }

  // 清理多余空白与孤立标点，按语义断句自动分段（每 2~3 句成一段，贴合手机阅读）
  const normalized = working
    .replace(/[ \t]+/g, " ")
    .replace(/\s*([，。！？；：])\s*/g, "$1")
    .replace(/^[，、；：]+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  const paragraphs: string[] = []
  for (const rawPara of normalized.split(/\n+/)) {
    const line = rawPara.trim()
    if (!line) continue
    const sentences = line.match(/[^。！？!?]+[。！？!?]?/g) || [line]
    if (sentences.length <= 3) {
      paragraphs.push(line)
      continue
    }
    let buf = ""
    let count = 0
    for (const s of sentences) {
      buf += s
      count += 1
      if (count >= 2 && buf.length >= 65) {
        paragraphs.push(buf.trim())
        buf = ""
        count = 0
      }
    }
    if (buf.trim()) paragraphs.push(buf.trim())
  }

  const cleaned = paragraphs.join("\n\n")
  return {
    cleaned,
    removedFillerCount,
    originalLength: original.replace(/\s+/g, "").length,
    cleanedLength: cleaned.replace(/\s+/g, "").length,
  }
}

/** 无外部 AI Key 时的确定性零 AI 味口述直出兜底（保留原话鲜活度） */
export function buildDeterministicVoiceOutput(input: {
  transcript: string
  mode: VoiceOutputMode
  title?: string
}): {
  result: string
  removedFillerCount: number
  highlights: string[]
  usedAI: boolean
} {
  const { cleaned, removedFillerCount } = cleanSpokenFillerWords(input.transcript)
  const paras = cleaned.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
  const highlights = paras
    .slice(0, 3)
    .map(p => {
      const firstSentence = p.split(/[。！？!?]/)[0]?.trim() || p
      return firstSentence.slice(0, 48)
    })
    .filter(Boolean)

  if (input.mode === "materials") {
    const bulletSummary = highlights.map(h => `- ${h}`).join("\n")
    const result = [
      `## 口述核心观点（去口水话整理）`,
      "",
      bulletSummary || "- 保留讲述者一手真实想法与案例",
      "",
      "## 讲述原话与案例记录（保留真实语感）",
      "",
      ...paras.map((p, idx) => (idx === 0 ? `> ${p}` : p)),
    ].join("\n\n")
    return { result, removedFillerCount, highlights, usedAI: false }
  }

  const heading = (input.title || "").trim() || highlights[0]?.slice(0, 24) || "口述初稿整理"
  const sections: string[] = [`# ${heading}`, ""]
  if (paras[0]) {
    sections.push(paras[0], "")
  }
  const rest = paras.slice(1)
  if (rest.length > 0) {
    const mid = Math.ceil(rest.length / 2)
    sections.push("## 核心观察与真实经历", "", ...rest.slice(0, mid), "")
    if (rest.slice(mid).length > 0) {
      sections.push("## 我的判断与下一步做法", "", ...rest.slice(mid), "")
    }
  }
  return {
    result: sections.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    removedFillerCount,
    highlights,
    usedAI: false,
  }
}
