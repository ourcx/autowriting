import { randomUUID } from 'node:crypto'
import { db, getSetting } from './db.ts'
import type { RadarPitchCard, RadarSource } from '../shared/growthEngine.ts'
import type { RadarAction, RadarPage, RadarProfile, RadarStudy, RadarView } from '../shared/radarLibrary.ts'
import { focusedRadarPitches } from '../shared/radarFocus.ts'
import { isStaleDate, lowValueClueReason } from '../shared/radarClues.ts'
import { linkKey, similar, titleKey } from './radarSelection.ts'

interface Row {
  id: string
  pitch: string
  state: RadarView
  research: string | null
  changed_at: number
  created_at: number
}

const PAGE_SIZE = 6
// 列表排序只加载概要，避免把累计的正文与深挖摘录全部读入内存。
const recent = db.prepare(`SELECT id, state, created_at, changed_at, research IS NOT NULL AS research,
  json_remove(pitch, '$.rawMaterials', '$.suggestedTask') AS pitch
  FROM radar_library WHERE user_id = ? ORDER BY created_at DESC, rowid DESC`)
const lookup = db.prepare('SELECT * FROM radar_library WHERE user_id = ? AND id = ?')
const insert = db.prepare('INSERT INTO radar_library(user_id,id,pitch,created_at,changed_at) VALUES (?,?,?,?,?)')
const change = db.prepare('UPDATE radar_library SET state=?, changed_at=? WHERE user_id=? AND id=? AND state=?')

function unpack(row: Row) {
  return {
    id: row.id, pitch: JSON.parse(row.pitch) as RadarPitchCard,
    study: row.research ? JSON.parse(row.research) as RadarStudy : null,
  }
}

export function findRadarEntry(userId: string, id: string) {
  const row = lookup.get(userId, id) as Row | undefined
  return row ? unpack(row) : null
}

export function saveStudy(userId: string, id: string, study: RadarStudy) {
  return db.prepare('UPDATE radar_library SET research=? WHERE user_id=? AND id=?')
    .run(JSON.stringify(study), userId, id).changes > 0
}

export function mergeStudies(original: RadarStudy, update: RadarStudy): RadarStudy {
  const sources = new Map(original.sources.map(s => [linkKey(s.url), s]))
  for (const source of update.sources) if (!sources.has(linkKey(source.url))) sources.set(linkKey(source.url), source)
  return { ...update, sources: [...sources.values()].slice(0, 10), pending: [...new Set([...update.pending, ...original.pending])].slice(0, 5) }
}

export function knownRadarAnchors(userId: string): string[] {
  // 已忽略和已看过的对象同样排除，换一家媒体也不再消耗追查次数。
  return db.prepare(`SELECT json_extract(pitch, '$.discoveryAnchor') AS anchor
    FROM radar_library WHERE user_id=? AND json_type(pitch, '$.discoveryAnchor')='text'
    ORDER BY created_at DESC LIMIT 200`).pluck().all(userId) as string[]
}

function fingerprint(p: RadarPitchCard) {
  return { link: linkKey(p.sourceUrl), title: titleKey(p.sourceTitle), headline: titleKey(p.title) }
}

// 状态跟随报道，不跟随模型每次生成的临时卡片 id。重扫不会覆盖收藏、忽略和调研资料。
export const collectRadar = db.transaction((userId: string, pitches: RadarPitchCard[], studies = new Map<string, RadarStudy>()) => {
  if (!pitches.length) return 0
  const known = (recent.all(userId) as Row[]).map(row => {
    const card = JSON.parse(row.pitch) as RadarPitchCard
    return { ...fingerprint(card), anchor: card.discoveryAnchor, state: row.state, id: row.id, analyzed: card.agentAnalyzed, read: card.bodyRead }
  })
  let added = 0
  for (const pitch of pitches) {
    if (!pitch.sourceTitle || !pitch.title || !/^https?:\/\//i.test(pitch.sourceUrl)) continue
    const next = fingerprint(pitch)
    const study = studies.get(pitch.sourceUrl)
    const match = known.find(old => (pitch.discoveryAnchor && old.anchor && titleKey(old.anchor) === titleKey(pitch.discoveryAnchor)) || old.link === next.link || similar(old.title, next.title) || old.headline === next.headline)
    if (match) {
      // 同一篇报道后来读到了正文或完成了模型分析，可以补全卡片，但不重置用户操作。
      if (match.link === next.link && study && !match.anchor && match.state === 'ready') {
        const previous = findRadarEntry(userId, match.id)?.study
        db.prepare('UPDATE radar_library SET pitch=? WHERE user_id=? AND id=?').run(JSON.stringify(pitch), userId, match.id)
        saveStudy(userId, match.id, previous ? mergeStudies(study, previous) : study)
        match.anchor = pitch.discoveryAnchor
      } else if (!study && match.link === next.link && ((!match.analyzed && pitch.agentAnalyzed && (!match.read || pitch.bodyRead))
        || (!match.read && pitch.bodyRead && (!match.analyzed || pitch.agentAnalyzed)))) {
        db.prepare('UPDATE radar_library SET pitch=? WHERE user_id=? AND id=?').run(JSON.stringify(pitch), userId, match.id)
      }
      continue
    }
    const now = Date.now()
    const id = randomUUID()
    insert.run(userId, id, JSON.stringify(pitch), now, now)
    if (study) saveStudy(userId, id, study)
    known.push({ ...next, anchor: pitch.discoveryAnchor, state: 'ready', id, analyzed: pitch.agentAnalyzed, read: pitch.bodyRead })
    added++
  }
  return added
})

export function seedRadar(userId: string, load: () => RadarPitchCard[]) {
  if (!db.prepare('SELECT 1 FROM radar_library WHERE user_id=? LIMIT 1').get(userId)) collectRadar(userId, load())
}

export const applyRadarAction = db.transaction((userId: string, ids: string[], view: RadarView, action: RadarAction) => {
  const state = { save: 'saved', ignore: 'ignored', restore: 'ready', next: 'seen' }[action]
  if (!ids.every(id => (lookup.get(userId, id) as Row | undefined)?.state === view)) return false
  for (const id of ids) change.run(state, Date.now(), userId, id, view)
  return true
})

export function readRadarPage(userId: string, view: RadarView, page: number, sources: RadarSource[]): RadarPage {
  const raw = getSetting('topic_radar_profile:' + userId) as RadarProfile | null
  const profile = raw && { samples: raw.samples, directions: raw.directions, audience: raw.audience,
    leaders: raw.leaders, medianReads: raw.medianReads, threads: raw.threads }
  if (view !== 'ready') {
    const total = (db.prepare('SELECT count(*) AS n FROM radar_library WHERE user_id=? AND state=?').get(userId, view) as { n: number }).n
    const rows = db.prepare('SELECT * FROM radar_library WHERE user_id=? AND state=? ORDER BY changed_at DESC, id LIMIT ? OFFSET ?')
      .all(userId, view, PAGE_SIZE, page * PAGE_SIZE) as Row[]
    return { entries: rows.map(unpack), total, profile }
  }

  // 仅限制本轮推荐，历史收藏、已看和忽略仍可查看。手动恢复的旧卡也应可见。
  const discovery = (getSetting('topic_radar_pitches:' + userId) as { discovery?: boolean } | null)?.discovery
  const feedback = new Map<string, number>()
  const rows = (recent.all(userId) as Row[]).flatMap(row => {
    const pitch = JSON.parse(row.pitch) as RadarPitchCard
    const topic = pitch.matchedKeyword || pitch.sourceName
    if (row.state === 'saved' || row.state === 'ignored') {
      feedback.set(topic, (feedback.get(topic) || 0) + (row.state === 'saved' ? 1 : -1))
    }
    if (row.state !== 'ready' || !focusedRadarPitches([pitch], sources).length) return []
    if (discovery && !pitch.discoveryAnchor && row.changed_at === row.created_at) return []
    const score = (pitch.agentAnalyzed ? (pitch.fitScore ?? 2) * 2 : 2)
      + Number(pitch.bodyRead === true) * 2 + Number(Boolean(pitch.keyFacts?.length)) * 2
      + Number(Boolean(pitch.relatedTitle)) + Number(Boolean(pitch.increment))
      + Number(Boolean(row.research)) * 2 - Number(isStaleDate(pitch.publishedAt || pitch.generatedAt)) * 5
      - Number(Boolean(lowValueClueReason({ title: pitch.sourceTitle, link: pitch.sourceUrl }))) * 5
    return [{ row, topic, score, source: pitch.sourceName }]
  })
  const total = rows.length
  const entries: RadarPage['entries'] = []
  const counts = new Map<string, number>()
  const score = (r: typeof rows[number]) => r.score + Math.max(-2, Math.min(2, feedback.get(r.topic) || 0))
    - 3 * (counts.get(r.topic) || 0) - (counts.get('source:' + r.source) || 0)
  while (rows.length && entries.length < PAGE_SIZE) {
    rows.sort((a, b) => score(b) - score(a) || b.row.created_at - a.row.created_at)
    const best = rows.shift()!
    entries.push(findRadarEntry(userId, best.row.id)!)
    for (const key of [best.topic, 'source:' + best.source]) counts.set(key, (counts.get(key) || 0) + 1)
  }
  return { entries, total, profile }
}
