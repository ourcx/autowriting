import type { RadarPitchCard, RadarSource } from "./growthEngine"

export function radarFocusKeywords(sources: RadarSource[]): string[] {
  const active = sources.filter(source => source.enabled && source.kind !== "rss")
  const keywords = [...active.map(source => source.name), ...active.flatMap(source => (source.keywords || "").split(/[,，、]+/))]
    .map(keyword => keyword.trim()).filter(keyword => keyword.length >= 2)
  return [...new Map(keywords.map(keyword => [keyword.toLowerCase(), keyword])).values()]
}

function normalizeFocus(text: string): string {
  return Array.from(text.normalize("NFKC").toLowerCase()).filter(character => character.trim()).join("")
    .replace(/大学学生|高校学生/g, "大学生")
}

export function matchRadarFocus(text: string, keywords: string[]): string | null {
  const normalized = normalizeFocus(text)
  return [...keywords].sort((left, right) => right.length - left.length)
    .find(keyword => normalized.includes(normalizeFocus(keyword))) || null
}

/** 旧缓存也必须服从当前关注词，相关性相同时优先较新的真实线索。 */
export function focusedRadarPitches(pitches: RadarPitchCard[], sources: RadarSource[]): RadarPitchCard[] {
  const keywords = radarFocusKeywords(sources)
  const rssNames = new Set(sources.filter(source => source.enabled && source.kind === "rss").map(source => source.name))
  if (!keywords.length && !rssNames.size) return pitches
  const score = (pitch: RadarPitchCard) => {
    if (pitch.origin === "rss" && rssNames.has(pitch.sourceName)) return 3
    const sourceMatch = matchRadarFocus(pitch.sourceTitle, keywords)
    const explanationMatch = matchRadarFocus(`${pitch.title} ${pitch.differentiation} ${pitch.event || ""}`, keywords)
    // 新版卡片（带 bodyRead 字段）在服务端已按标题和摘要匹配过关注词，只需确认这个词仍在关注列表里。
    const bodyMatch = pitch.bodyRead !== undefined && pitch.matchedKeyword
      && keywords.some(keyword => keyword.toLowerCase() === pitch.matchedKeyword?.toLowerCase())
    return sourceMatch ? 4 : bodyMatch ? 2 : explanationMatch ? 1 : 0
  }
  // 新版扫描已平衡来源、账号契合度和时效，两个端只过滤已取消的关注，保留服务端顺序。
  if (pitches.every(pitch => pitch.bodyRead !== undefined)) return pitches.filter(pitch => score(pitch) > 0)
  return pitches.map((pitch, index) => ({ pitch, index, score: score(pitch) }))
    .filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score
      || (Date.parse(right.pitch.publishedAt || "") || 0) - (Date.parse(left.pitch.publishedAt || "") || 0)
      || left.index - right.index)
    .map(item => item.pitch)
}
