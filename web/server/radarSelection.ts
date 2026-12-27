import type { RadarFeedItem, RadarPitchCard } from '../shared/growthEngine.ts'
import { isStaleDate, lowValueClueReason, parseClueDate } from '../shared/radarClues.ts'
import { matchRadarFocus } from '../shared/radarFocus.ts'

type Reference = Pick<RadarPitchCard, 'sourceTitle' | 'sourceUrl' | 'title'>

// 最近三批只存标题和来源，避免缓存多份正文。旧缓存直接用上次的卡片启动避重。
export function radarHistory(raw: unknown) {
  const cache = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const batches = Array.isArray(cache.recentBatches) ? cache.recentBatches : [cache.pitches]
  const recent = batches.slice(0, 3).flatMap((batch): Reference[][] => {
    if (!Array.isArray(batch)) return []
    const refs = batch.slice(0, 10).flatMap(item => {
      if (typeof item?.sourceTitle !== 'string' || typeof item.sourceUrl !== 'string' || typeof item.title !== 'string') return []
      return [{ sourceTitle: item.sourceTitle, sourceUrl: item.sourceUrl, title: item.title }]
    })
    return refs.length ? [refs] : []
  })
  const round = typeof cache.round === 'number' && Number.isSafeInteger(cache.round) && cache.round >= 0 ? cache.round : recent.length
  return { recent, round }
}

export function radarQueries(focus: string[], interests: string[], round: number, now: Date) {
  const queries = new Set(focus)
  // 原词始终检索。额外最多两次，轮换账号方向和时间范围，结果仍须命中关注词。
  const angles = [...interests, `${now.getFullYear()}年${now.getMonth() + 1}月`, '调查报告']
  const archives = ['成果转化', '地方志', '应用案例', '品种审定', '旧址', '验收报告', '标准起草', '馆藏', '实地调查', '技术许可']
  if (!focus.length) return []
  for (let i = 0; i < 2; i++) {
    const keyword = focus[(round + i) % focus.length]
    const options = (i ? archives : angles).filter(angle => !matchRadarFocus(keyword, [angle]) && !matchRadarFocus(angle, [keyword]))
    const offset = Math.floor(round / focus.length)
    if (options.length) queries.add(`${keyword} ${options[offset % options.length]}`)
  }
  return [...queries]
}

export function linkKey(link: string) {
  try {
    const url = new URL(link)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.*|spm|from|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key)
    }
    url.searchParams.sort()
    return url.href
  } catch {
    return link.trim()
  }
}

export function titleKey(title: string) {
  return title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

export function similar(a: string, b: string) {
  if (a === b) return true
  // 保留不同年份、批次或数值的进展，避免把同一系列的不同公告合并。
  if (Math.min(a.length, b.length) < 10 || a.match(/\d+/g)?.join() !== b.match(/\d+/g)?.join()) return false
  if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.7
  const grams = (s: string) => new Set(Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)))
  const left = grams(a)
  const right = grams(b)
  return 2 * [...left].filter(pair => right.has(pair)).length >= 0.8 * (left.size + right.size)
}

export function selectRadarClues(items: RadarFeedItem[], existing: string[], recent: Reference[][],
  interests: string[], now: number, limit: number, exploratory = new Set<string>()) {
  const published = new Set(existing.map(titleKey))
  const history = recent.map(batch => batch.map(ref => ({
    link: linkKey(ref.sourceUrl), title: titleKey(ref.sourceTitle), pitch: titleKey(ref.title),
  })))
  const pool = items.flatMap(item => {
    const title = titleKey(item.title)
    if (!title || published.has(title)) return []
    const link = linkKey(item.link)
    const last = history.findIndex(batch => batch.some(ref =>
      (link && ref.link === link) || similar(title, ref.title) || similar(title, ref.pitch)))
    const topic = item.matchedKeyword || item.sourceName
    const score = Number(Boolean(matchRadarFocus(item.title, [topic]))) * 2
      + Number(Boolean(matchRadarFocus(item.title + ' ' + item.summary, interests))) * 2
      - Number(isStaleDate(item.publishedAt, now)) * 5 - Number(Boolean(lowValueClueReason(item))) * 5
    return [{ item, title, link, last, topic, score, date: parseClueDate(item.publishedAt) || 0 }]
  })
  const selected: typeof pool = []
  const counts = new Map<string, number>()
  // 为档案类检索预留两次阅读机会，避免较早的原始记录总被今天的新闻挤掉。
  const priority = (row: typeof pool[number]) => row.score
    + Number(selected.length < 2 && exploratory.has(row.link)) * 10 - 2 * (counts.get(row.topic) || 0)
    - (counts.get('source:' + row.item.sourceName) || 0)
  // 有新线索就不拿旧卡补满十条。全是旧线索时优先展示最久没出现的。
  const repeated = pool.length > 0 && pool.every(row => row.last >= 0)
  const candidates = pool.filter(row => repeated || row.last < 0)
  while (candidates.length && selected.length < limit) {
    candidates.sort((a, b) => b.last - a.last || priority(b) - priority(a) || b.date - a.date)
    const row = candidates.shift()!
    if (selected.some(other => (row.link && row.link === other.link) || similar(row.title, other.title))) continue
    selected.push(row)
    for (const key of [row.topic, 'source:' + row.item.sourceName]) counts.set(key, (counts.get(key) || 0) + 1)
  }
  return { found: selected.map(row => row.item), repeated }
}
