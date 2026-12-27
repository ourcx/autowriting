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

it('follows a buried name outside the account, verifies both sources and keeps evidence through adoption', async () => {
  const { discoverStories } = await import('../server/radarDiscovery.ts')
  const { mergeStudies, knownRadarAnchors } = await import('../server/radarLibrary.ts')
  const { setSetting } = await import('../server/db.ts')
  const anchor = '潮声七号'
  const quote = '海湾学院声学实验室研发了潮声七号水下传感器。'
  const second = '潮声七号被安装在巡护船上，已记录到海豚活动7700次。'
  const clue = { title: '海湾学院举行年度工作会议', sourceName: '校报', link: 'https://192.0.2.1/news',
    matchedKeyword: '海湾学院', bodyRead: true, body: '会议纪要'.repeat(25) + quote, summary: '', publishedAt: '' }
  const url = 'https://192.0.2.2/archive'
  const lead = { seed: 1, anchor, quote }
  const decision = { pair: 1, title: '潮声七号怎么从实验室到了海豚巡护船上？', quote: second,
    increment: '巡护船记录到了7700次海豚活动', readerQuestion: '船怎样辨认海豚？', fitReason: '校友可以看到研究成果的去向', gap: '记录是否去重？' }
  const queries: string[] = []
  async function run(body = second, verdict = decision, history: string[] = [], candidate = lead) {
    const replies = [[candidate], [verdict]]
    return discoverStories([clue], {
      search: async q => {
        queries.push(q)
        return [{ title: '保护区年度监测记录', snippet: second, source: '保护区', url }]
      },
      read: async () => body && '监测日志'.repeat(35) + body,
    }, async () => JSON.stringify(replies.shift()), '私人稿件', history)
  }
  const result = await run()
  assert.deepEqual(queries, [anchor])
  assert.deepEqual(result.pitches[0]?.keyFacts, [quote, second])
  assert.equal((await run(second, decision, ['我写过潮声七号'])).pitches.length, 0)
  assert.equal((await run(second, decision, [], { ...lead, anchor: '不存在的项目' })).pitches.length, 0)
  assert.equal(queries.length, 1)
  assert.equal((await run('')).pitches.length, 0)
  assert.equal((await run(quote + second)).pitches.length, 0)
  assert.equal((await run(second, { ...decision, quote: second + '捏造' })).pitches.length, 0)
  assert.equal((await run(second, { ...decision, increment: '记录了770次' })).pitches.length, 0)
  assert.equal((await run(second, { ...decision, increment: '投入7700万元' })).pitches.length, 0)
  const user = 'researcher'
  createUser(user, user, 'disabled-for-test')
  collectRadar(user, [cards[0], { ...buildReadCluePitch(clue, 0), agentAnalyzed: true }])
  const { loadSavedPitches, RADAR_PIPELINE_VERSION } = await import('../server/radarService.ts')
  const scannedAt = new Date().toISOString()
  setSetting('topic_radar_pitches:' + user, { discovery: true, pipelineVersion: RADAR_PIPELINE_VERSION,
    pitches: [], scannedAt, fetchedCount: 10 })
  assert.equal(loadSavedPitches(user).scannedAt, scannedAt)
  assert.equal(loadSavedPitches(user).fetchedCount, 10)
  assert.equal(readRadarPage(user, 'ready', 0, []).total, 0)
  collectRadar(user, result.pitches, result.studies)
  const page = readRadarPage(user, 'ready', 0, [])
  assert.equal(page.total, 1)
  const entry = page.entries[0]
  assert.equal(entry.study?.sources[0].url, url)
  assert.ok(withResearch(entry).rawMaterials.includes(second))
  assert.equal(mergeStudies(entry.study!, entry.study!).sources.length, 1)
  assert.equal(findRadarEntry('reader1', entry.id), null)
  assert.ok(applyRadarAction(user, [entry.id], 'ready', 'ignore'))
  assert.deepEqual(knownRadarAnchors(user), [anchor])
  assert.equal(collectRadar(user, [{ ...entry.pitch, sourceTitle: '另一家媒体', sourceUrl: url, title: '换个标题' }]), 0)
  assert.equal(readRadarPage(user, 'ready', 0, []).total, 0)
})
