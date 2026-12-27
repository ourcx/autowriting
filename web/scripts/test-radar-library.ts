import assert from 'node:assert/strict'
import { after, it } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReadCluePitch } from '../shared/radarClues.ts'
import { withResearch } from '../shared/radarLibrary.ts'

const dir = mkdtempSync(join(tmpdir(), 'radar-library-'))
Object.assign(process.env, { DATA_DIR: dir, DRAFTS_DIR: join(dir, 'drafts'), LOG_DIR: join(dir, 'logs'), LEGACY_DATA_DIR: '' })
const { db, createUser } = await import('../server/db.ts')
const { collectRadar, applyRadarAction, findRadarEntry, readRadarPage, saveStudy, seedRadar } = await import('../server/radarLibrary.ts')
const { investigate } = await import('../server/radarStudy.ts')
after(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
it('keeps WAL, foreign keys and secure deletion enabled for the library', () => {
  assert.deepEqual(db.prepare('PRAGMA journal_mode').get(), { journal_mode: 'wal' })
  assert.deepEqual(db.prepare('PRAGMA foreign_keys').get(), { foreign_keys: 1 })
  assert.deepEqual(db.prepare('PRAGMA secure_delete').get(), { secure_delete: 1 })
})
const pitch = (i: number) => buildReadCluePitch({
  sourceName: '校园报', title: `广州大学第${i}批实习计划公布`, matchedKeyword: '广州大学',
  link: 'https://example.org/article/' + i, body: '实习计划', bodyRead: true, summary: '', publishedAt: '',
}, i)
const cards = Array.from({ length: 10 }, (_, i) => pitch(i))
for (const user of ['reader1', 'reader2']) createUser(user, user, 'disabled-for-test')

it('imports previous cards once and persists nonoverlapping batches without changing other users', () => {
  seedRadar('reader1', () => cards)
  seedRadar('reader1', () => { throw new Error('不应再次导入') })
  const first = readRadarPage('reader1', 'ready', 0, [])
  assert.equal(first.total, 10)
  assert.equal(first.entries.length, 6)
  const ids = first.entries.map(e => e.id)
  assert.equal(findRadarEntry('reader2', ids[0]), null)
  assert.equal(applyRadarAction('reader2', ids, 'ready', 'next'), false)
  assert.equal(applyRadarAction('reader1', ids, 'ready', 'next'), true)
  assert.equal(readRadarPage('reader1', 'seen', 0, []).total, 6)
  const second = readRadarPage('reader1', 'ready', 0, [])
  assert.equal(second.entries.length, 4)
  assert.ok(second.entries.every(e => !ids.includes(e.id)))
  assert.equal(applyRadarAction('reader1', [second.entries[0].id, ids[0]], 'ready', 'next'), false)
  assert.equal(readRadarPage('reader1', 'ready', 0, []).total, 4)
  assert.equal(applyRadarAction('reader1', [ids[0]], 'seen', 'save'), true)
  assert.equal(applyRadarAction('reader1', [ids[1]], 'seen', 'ignore'), true)
  assert.equal(collectRadar('reader1', cards.map(c => ({ ...c, sourceUrl: c.sourceUrl + '?utm_source=other' }))), 0)
  assert.equal(readRadarPage('reader1', 'saved', 0, []).entries[0].id, ids[0])
  assert.equal(readRadarPage('reader1', 'ignored', 0, []).entries[0].id, ids[1])
  assert.equal(applyRadarAction('reader1', [ids[1]], 'ignored', 'restore'), true)
  assert.equal(readRadarPage('reader1', 'ready', 0, []).total, 5)
  assert.equal(collectRadar('reader2', cards), 10)
})

it('checks quotations against retrieved content, preserves previous evidence and passes it to drafting', async () => {
  const entry = readRadarPage('reader2', 'ready', 0, []).entries[0]
  const quote = '实习计划面向在校学生开放申请'
  const reads: string[] = []
  const study = await investigate(entry.pitch, {
    async search() {
      return ['https://192.0.2.1/a', 'https://192.0.2.2/b', 'http://localhost/private'].map((url, i) =>
        ({ title: '广州大学实习计划公示' + i, url, snippet: '广州大学实习计划摘要', source: '校园报' }))
    },
    async read(url) { reads.push(url); return quote.repeat(12) },
  }, async () => JSON.stringify({ quotes: [{ index: 1, quote }, { index: 2, quote: '这是完全虚构的另一段引用' }], questions: ['是否限制年级？'] }))
  assert.ok(study)
  assert.equal(reads.length, 2)
  assert.equal(study.sources.length, 1)
  assert.equal(study.sources[0].quote, quote)
  assert.equal(saveStudy('reader1', entry.id, study), false)
  assert.equal(saveStudy('reader2', entry.id, study), true)
  assert.equal(await investigate(entry.pitch, { search: async () => [], read: async () => '' }), null)
  const draft = withResearch(findRadarEntry('reader2', entry.id)!)
  assert.ok(draft.rawMaterials.includes(quote))
  assert.ok(draft.rawMaterials.includes('是否限制年级'))
  assert.ok(draft.rawMaterials.includes(study.sources[0].url))
  assert.ok(!draft.rawMaterials.includes('完全虚构'))
})

it('clearly labels snippets when source reading and model analysis are unavailable', async () => {
  const result = await investigate(cards[0], {
    search: async () => [{ title: '广州大学实习计划通知', snippet: '仅见摘要', source: '校报', url: 'https://192.0.2.3/news' }],
    read: async () => { throw new Error('unavailable') },
  })
  assert.equal(result?.sources[0].bodyRead, false)
  assert.equal(result?.sources[0].quote, '仅见摘要')
})

it('anchors follow-up questions to original paragraphs and reuses the same analysis across scans', async () => {
  const { buildAccountProfile, parseRadarThreads, sampleRadarArticle } = await import('../server/radarProfile.ts')
  const article = { id: 'x', title: '广州大学实习情况', excerpt: '学生第一次实习最难跨过的门槛是缺少项目经验。', firstParagraph: '', h2Count: 0, wordCount: 100, createdAt: '', updatedAt: '' }
  const sample = sampleRadarArticle(article.title, article.excerpt)
  const raw = JSON.stringify([{ index: 1, keyword: '课程改革', evidence: '学生第一次实习最难跨过的门槛', question: '实习门槛变了吗？' }])
  assert.equal(parseRadarThreads(raw.replace('学生', '毕业生'), [sample]).length, 0)
  let calls = 0
  const run = () => buildAccountProfile('reader1', [article], { leaders: [], medianReads: 0, audience: '在校生' }, async () => {
    calls++
    return raw
  })
  const result = await run()
  assert.equal(result.interests[0], '实习')
  assert.ok(result.coverage[0].includes('实习门槛变了吗'))
  await run()
  assert.equal(calls, 1)
  assert.ok(!result.interests.includes('课程改革'))
  const published = await buildAccountProfile('reader1', [article], {
    leaders: [{ title: '课程改革何时落地', reads: 200 }], medianReads: 100, audience: '在校生',
  }, async () => raw)
  assert.equal(published.interests[0], '课程改革')
})
