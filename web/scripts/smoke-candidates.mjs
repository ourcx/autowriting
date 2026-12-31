import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'

export async function smokeCandidates(base, token) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const articleId = `20260913-candidates-${Date.now()}`
  const root = `${base}/api/articles/${articleId}`
  let active = 0
  let maxActive = 0
  let mode = 'normal'
  const prompts = []
  const model = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      prompts.push(JSON.parse(body))
      active++
      maxActive = Math.max(maxActive, active)
      response.on('close', () => { active-- })
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '# 候选正文 🎉\n\n保留内容。' } }] })}\n\n`)
      setTimeout(() => response.end(`data: ${JSON.stringify({
        choices: [{ delta: { content: '完整结尾✅。' }, finish_reason: mode === 'length' ? 'length' : 'stop' }],
      })}`), 300)
    })
  })
  const json = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    assert.ok(response.ok, `${method} ${url}: ${response.status}`)
    return response.json()
  }
  try {
    await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
    const aiConfig = { articleProvider: 'openai', articleBaseUrl: `http://127.0.0.1:${model.address().port}/v1`, articleApiKey: 'smoke-only', articleModel: 'fixture' }
    const input = { task: '候选稿验收任务', materials: '只使用给定事实', platform: 'wechat', count: 3, selectedRagContext: '', sourceArticle: '' }
    const unauthorized = await fetch(`${root}/candidates`)
    assert.equal(unauthorized.status, 401)
    const invalid = await fetch(`${root}/candidates`, { method: 'POST', headers, body: JSON.stringify({ ...input, count: 4 }) })
    assert.equal(invalid.status, 400)
    const materialParagraphs = ['甲', '乙', '丙', '丁', '戊'].map(label => `第${label}份素材。`.repeat(900))
    const longInput = {
      ...input, platform: 'toutiao', count: 1,
      task: '长任务要求。'.repeat(6500), sourceArticle: '母稿中的已确认事实。'.repeat(11000),
      selectedRagContext: '选中的参考段落。'.repeat(7000), materials: materialParagraphs.join('\n\n'),
    }
    const [longCandidate] = await json(`${root}-long/candidates`, 'POST', longInput)
    assert.equal(longCandidate.status, 'queued')
    const longResponse = await fetch(`${root}-long/candidates/${longCandidate.id}/stream`, {
      method: 'POST', headers, body: JSON.stringify({ aiConfig }),
    })
    assert.match(await longResponse.text(), /event: done/)
    const longPrompt = prompts.at(-1).messages.map(message => message.content).join('\n')
    for (const key of ['task', 'sourceArticle', 'selectedRagContext']) {
      assert.ok(longPrompt.includes(longInput[key]), `旧版候选稿应完整传入 ${key}`)
    }
    assert.ok(materialParagraphs.every(paragraph => longPrompt.includes(paragraph)), '分类后的长素材应保留每一段')
    await json(root, 'POST', { article: '# 原稿\n\n原稿不能被候选覆盖。', task: input.task, materials: input.materials })
    const rows = await json(`${root}/candidates`, 'POST', input)
    assert.equal(rows.length, 3)
    assert.equal(new Set(rows.map(row => row.id)).size, 3)
    const stream = row => fetch(`${root}/candidates/${row.id}/stream`, { method: 'POST', headers, body: JSON.stringify({ aiConfig }) })
    const first = await stream(rows[0])
    const second = await stream(rows[1])
    const third = await stream(rows[2])
    const duplicate = await stream(rows[0])
    assert.equal(duplicate.status, 409)
    for (const response of [first, second, third]) assert.match(await response.text(), /event: done/)
    assert.equal(maxActive, 3)
    maxActive = 0
    const pairedRows = await json(`${root}/candidates`, 'POST', { ...input, platform: 'both', count: 3 })
    assert.equal(pairedRows.length, 6)
    const pairedResponses = await Promise.all(pairedRows.map(stream))
    const [overflowCandidate] = await json(`${root}/candidates`, 'POST', { ...input, count: 1 })
    const overflow = await stream(overflowCandidate)
    assert.equal(overflow.status, 429)
    for (const response of pairedResponses) assert.match(await response.text(), /event: done/)
    assert.equal(maxActive, 6, '三组公众号与头条候选稿应全部并行生成')
    assert.equal((await json(root)).article, '# 原稿\n\n原稿不能被候选覆盖。')
    const [fourth] = await json(`${root}/candidates`, 'POST', { ...input, count: 1 })
    mode = 'length'
    assert.match(await (await stream(fourth)).text(), /event: error/)
    let stored = await json(`${root}/candidates`)
    const partial = stored.find(row => row.id === fourth.id)
    assert.equal(partial.status, 'interrupted')
    assert.ok(partial.content.includes('保留内容'))
    assert.doesNotMatch(partial.content, /\p{Extended_Pictographic}/u)
    mode = 'normal'
    assert.match(await (await stream(fourth)).text(), /event: done/)
    assert.equal(prompts.at(-1).messages.at(-2).content, partial.content)
    stored = await json(`${root}/candidates`)
    assert.equal(stored.find(row => row.id === overflowCandidate.id)?.status, 'queued')
    assert.ok(stored.filter(row => row.id !== overflowCandidate.id).every(row => row.status === 'complete'))
    assert.ok(stored.every(row => !/\p{Extended_Pictographic}/u.test(row.content)), '候选稿不得保存 emoji')
    assert.ok(prompts.some(prompt => /全文禁止使用 emoji/.test(JSON.stringify(prompt))), '生成提示词应包含统一中文成文底线')
    assert.equal((await stream(rows[0])).status, 409, 'completed candidates must not rerun')
    assert.ok(!JSON.stringify(stored).includes('smoke-only'))
    const otherUser = { username: `candidate_other_${Date.now()}`, password: 'candidate-test-only' }
    await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser) })
    const otherToken = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(otherUser) })).json()).token
    const other = { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` }
    assert.deepEqual(await (await fetch(`${root}/candidates`, { headers: other })).json(), [])
    assert.equal((await fetch(`${root}/candidates/${rows[0].id}/stream`, { method: 'POST', headers: other, body: JSON.stringify({ aiConfig }) })).status, 404)
    assert.equal((await fetch(`${root}/candidates/%2e%2e%2fescape/stream`, { method: 'POST', headers, body: JSON.stringify({ aiConfig }) })).status, 404)
    const selected = stored[0]
    await json(root, 'POST', { article: selected.content })
    assert.equal((await json(root)).article, selected.content)
    assert.equal((await json(`${root}/candidates`)).length, 11)
    const [cancelled] = await json(`${root}/candidates`, 'POST', { ...input, count: 1 })
    const controller = new AbortController()
    const response = await fetch(`${root}/candidates/${cancelled.id}/stream`, {
      method: 'POST', headers, body: JSON.stringify({ aiConfig }), signal: controller.signal,
    })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let received = ''
    while (!received.includes('event: chunk')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      received += decoder.decode(value, { stream: true })
    }
    controller.abort()
    await reader.cancel().catch(() => {})
    await new Promise(resolve => setTimeout(resolve, 150))
    const recovered = (await json(`${root}/candidates`)).find(row => row.id === cancelled.id)
    assert.equal(recovered.status, 'interrupted')
    assert.ok(recovered.content.includes('保留内容'))
    assert.equal((await json(root)).article, selected.content, 'cancellation must preserve the selected article')
    mode = 'length'
    const legacy = await fetch(`${root}/generate/stream`, {
      method: 'POST', headers, body: JSON.stringify({ ...input, platforms: 'wechat', aiConfig }),
    })
    const legacyEvents = await legacy.text()
    assert.match(legacyEvents, /event: error/)
    assert.doesNotMatch(legacyEvents, /event: done/)
    assert.equal((await json(root)).article, selected.content, 'legacy truncation must not overwrite the original')
  } finally {
    model.closeAllConnections()
    await new Promise(resolve => model.close(resolve))
  }
}


export async function smokeWritingAgent(base, token, dataDir, userId) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const id = `20261114-writing-agent-${Date.now()}`
  const history = `20261113-history-${Date.now()}`
  const root = `${base}/api/articles/${id}`
  const modelBodies = []
  let stopReason = 'length'
  let continuation = false
  let rejectDraft = false
  let hasFactConflict = false
  const draft = '# 校舍建设进展\n\n目前能确定的只有一件事：5 月 10 日已公示设计招标。至于“谁更快”，开工时间仍未知。'
  const rewritten = '# 校舍建设进展\n\n学校于 5 月 10 日公示设计招标，开工日期尚未公布。'
  const rewrites = []
  const model = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const input = JSON.parse(raw)
    modelBodies.push(input)
    if (input.stream) {
      if (rejectDraft) {
        response.writeHead(400)
        response.end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const content = continuation ? '开工时间仍未知。' : stopReason === 'stop' ? draft : draft.replace('开工时间仍未知。', '')
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: stopReason }] })}\n\n`)
      return
    }
    const [system, user] = input.messages.map(message => message.content)
    let content
    if (system.includes('Markdown 场景目录')) {
      const chunkIds = [...user.matchAll(/^(C\d+) ·/gm)].map(match => match[1])
      content = JSON.stringify({ groups: [{ name: '设计招标现状', description: '现有公告中可确认的内容', chunk_ids: chunkIds }] })
    } else if (system.includes('事实核查编辑')) {
      assert.match(JSON.parse(user).draft, /学校于 5 月 10 日公示设计招标/)
      content = JSON.stringify({ issues: hasFactConflict ? [{ excerpt: '5 月 10 日', reason: '两个公告日期互相冲突' }] : [] })
    } else if (system.includes('独立审稿 Agent')) {
      assert.deepEqual(JSON.parse(user), { task: '校舍建设', draft })
      content = JSON.stringify({ issues: [{ excerpt: '目前能确定的只有一件事', action: '直接写公告发布日期' }] })
    } else if (system.includes('独立优化 Agent')) {
      const revision = JSON.parse(user)
      rewrites.push(revision)
      assert.equal(revision.draft, draft)
      assert.deepEqual(revision.protectedQuotes, [], '恢复后的改稿应允许删去作者自写的标签')
      assert.match(revision.notes[0], /直接写公告发布日期/)
      content = rewrites.length === 1 ? rewritten.replace('10 日', '11 日') : rewritten
    } else if (system.includes('调研 Agent')) {
      assert.match(user, /校舍建设/)
      content = input.messages.some(message => message.role === 'assistant')
        ? '{"action":"finish","plan":{"angle":"公开招标进展"}}'
        : '{"action":"read_material","id":"M1"}'
    } else {
      assert.match(system, /写作准备/)
      assert.deepEqual(input.messages.map(({ role }) => role), ['system', 'user', 'assistant', 'user', 'assistant', 'user'])
      assert.deepEqual(input.messages.filter(message => message.role === 'assistant').map(message => JSON.parse(message.content).action), ['read_material', 'finish'])
      assert.match(input.messages.at(-1).content, /公开招标进展/)
      content = '先讲已经公示的招标，再说明开工时间未知。'
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }))
  })
  async function json(url, body) {
    const res = await fetch(url, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
    assert.ok(res.ok, `${res.status} ${url}`)
    return res.json()
  }
  try {
    await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
    const original = '# 已有正文\n\n用于确认生成不会覆盖原稿。'
    await json(root, { task: '校舍建设', materials: '现有公告只写了设计招标', article: original })
    await json(`${base}/api/articles/${history}`, {
      title: '往期校舍建设', article: `# 往期校舍建设\n\n${'校舍建设先看公告，再去找执行单位和施工日期。'.repeat(13)}`,
    })
    const [candidate] = await json(`${root}/candidates`, {
      task: '校舍建设', materials: '现有公告只写了设计招标', platform: 'wechat', count: 1, writingAgent: true,
    })
    const aiConfig = {
      articleProvider: 'openai', articleBaseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      articleApiKey: 'smoke-article-agent', articleModel: 'fixture', searchProvider: 'deepseek',
    }
    const run = async (id = candidate.id) => (await fetch(`${root}/candidates/${id}/stream`, {
      method: 'POST', headers, body: JSON.stringify({ aiConfig }),
    })).text()
    const interrupted = await run()
    assert.match(interrupted, /正在检索作者的历史文章/)
    assert.match(interrupted, /正在整理可引用证据和写作提纲/)
    assert.match(interrupted, /正在按作者语气写正文/)
    assert.match(interrupted, /event: error/)
    assert.match(interrupted, /event: trace/)
    const writingBodies = () => modelBodies.filter(body => !body.messages[0].content.includes('Markdown 场景目录'))
    assert.deepEqual(writingBodies().map(body => Boolean(body.stream)), [false, false, false, true])
    const context = writingBodies().at(-1).messages.at(-1).content
    assert.match(context, /先看公告，再去找执行单位/)
    assert.match(context, /说明开工时间未知/)
    assert.match(context, /短例子（虚构/)
    const [partial] = await json(`${root}/candidates`)
    assert.equal(partial.status, 'interrupted')
    assert.equal(partial.trace.find(step => step.kind === 'search')?.status, 'skipped')
    assert.equal(partial.trace.at(-1).status, 'failed')
    assert.match(partial.trace.at(-1).output, /上游模型返回了长度截断/)
    continuation = true
    stopReason = 'stop'
    assert.match(await run(), /event: done/)
    assert.deepEqual(writingBodies().map(body => Boolean(body.stream)), [false, false, false, true, true, false, false, false, false])
    assert.ok(modelBodies.every(body => !Object.hasOwn(body, 'max_tokens')))
    assert.equal(writingBodies().at(-5).messages.at(-2).content, partial.content)
    assert.deepEqual(writingBodies().at(-1).messages.map(({ role }) => role), ['system', 'user'])
    assert.equal(rewrites.length, 2)
    assert.match(rewrites[1].corrections[0], /须保留：10；去除新增：11/)
    const [stored] = await json(`${root}/candidates`)
    assert.equal(stored.content, rewritten)
    assert.equal(stored.trace.find(step => step.kind === 'review')?.status, 'changes_requested')
    assert.deepEqual(stored.trace.filter(step => step.kind === 'verify').map(step => step.status), ['changes_requested', 'done', 'done'])
    assert.ok(!Object.hasOwn(stored, 'draftComplete'))
    assert.ok(stored.referenceArticleIds.includes(history))
    assert.deepEqual(stored.trace.filter(step => step.kind === 'write').map(step => [step.attempt, step.status]), [[1, 'failed'], [2, 'done']])
    assert.equal(stored.trace.filter(step => step.kind === 'history').length, 1)
    assert.equal(stored.trace.find(step => step.kind === 'history').sources[0].articleId, history)
    assert.ok(!Object.hasOwn(stored, 'writingBrief'))
    assert.ok(!Object.hasOwn(stored, 'quoteSourceRanges'))
    assert.equal((await json(root)).article, original)
    const saved = await json(root, { article: stored.content, selectedCandidateId: stored.id })
    assert.ok(saved.workflow.generationContext.referenceArticleIds.includes(history))

    continuation = false
    hasFactConflict = true
    const [pending] = await json(`${root}/candidates`, {
      task: '校舍建设', materials: '现有公告只写了设计招标', platform: 'wechat', count: 1, writingAgent: true,
    })
    assert.match(await run(pending.id), /event: done/)
    const withFactNotes = (await json(`${root}/candidates`)).find(row => row.id === pending.id)
    assert.equal(withFactNotes.status, 'complete')
    assert.match(withFactNotes.message, /待核实/)
    assert.equal(withFactNotes.qualityReport, undefined)
    assert.equal(withFactNotes.content, rewritten)
    assert.match(withFactNotes.trace.at(-1).output, /两个公告日期互相冲突/)
    assert.ok((await json(root, { article: withFactNotes.content, selectedCandidateId: withFactNotes.id })).workflow)

    // 用本次 smoke 的隔离数据模拟上线前已落盘的候选稿。
    const sha256 = value => createHash('sha256').update(value).digest('hex')
    const file = join(dataDir, 'generation-candidates', sha256(userId), sha256(id), `${pending.id}.json`)
    const legacy = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(legacy.draftComplete, true)
    legacy.status = 'interrupted'
    legacy.message = '成稿仍有待核实的事实，已保留草稿。请查看核查记录，补充来源后重新生成。'
    await writeFile(file, JSON.stringify(legacy))
    const restored = (await json(`${root}/candidates`)).find(row => row.id === pending.id)
    assert.equal(restored.status, 'complete')
    assert.match(restored.message, /待核实/)
    assert.equal(restored.content, rewritten)
    assert.ok((await json(root, { article: restored.content, selectedCandidateId: restored.id })).workflow)

    const outline = legacy.trace.find(step => step.kind === 'outline')
    const failedOutline = { ...outline, status: 'failed' }
    const reuseSteps = Array.from({ length: 39 }, (_, i) => ({
      ...outline, kind: 'context', title: '复用本篇调研和提纲', attempt: 2, id: `2-${i + 1}`,
    }))
    const savedImage = { id: 'saved', url: '/api/images/uploads/saved.jpg', source: 'web', alt: '已保存的照片', placement: '开头' }
    const oldBrief = '旧版缓存的备用提纲'
    const retryFixture = {
      ...legacy, input: { ...legacy.input, task: '校舍建设。请不要联网。', imageMode: 'none' },
      message: '模型请求失败', status: 'interrupted', draftComplete: false, content: '',
      writingBrief: oldBrief, trace: [failedOutline, ...reuseSteps], images: [savedImage],
    }
    rejectDraft = true
    await writeFile(file, JSON.stringify(retryFixture))
    const retry = await run(pending.id)
    assert.match(retry, /event: error/)
    const retried = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(retried.content, '')
    assert.deepEqual(retried.images, [savedImage])
    assert.match(retried.writingBrief, /先讲已经公示的招标/)
    assert.ok(retried.trace.some(step => step.attempt === 3 && step.kind === 'outline' && step.status === 'done'))
    assert.ok(retried.trace.some(step => step.attempt === 3 && step.kind === 'search' && step.status === 'skipped' && step.output.includes('只用现有资料')))
    assert.doesNotMatch(modelBodies.at(-1).messages[1].content, /旧版缓存的备用提纲/)

    // 正文依然未产出，但刚刚已成功生成提纲，此时恢复只需再次请求正文。
    let calls = modelBodies.length
    assert.match(await run(pending.id), /event: error/)
    assert.equal(modelBodies.length - calls, 1)
    assert.ok(modelBodies.at(-1).messages[1].content.includes(retried.writingBrief))

    // 有部分正文的旧稿即使使用过备用提纲，也须保留原上下文续写。
    await writeFile(file, JSON.stringify({ ...retryFixture, content: '中断前已写出的正文。' }))
    calls = modelBodies.length
    assert.match(await run(pending.id), /event: error/)
    assert.equal(modelBodies.length - calls, 1)
    assert.ok(modelBodies.at(-1).messages[1].content.includes(oldBrief))
    assert.equal(modelBodies.at(-1).messages.at(-2).content, '中断前已写出的正文。')
  } finally {
    model.closeAllConnections()
    await new Promise(resolve => model.close(resolve))
  }
}

export async function smokeBrowserModel(base, token) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const root = `${base}/api/articles/20261117-browser-model-${Date.now()}/candidates`
  const endpoint = `${base}/api/browser-model`
  const input = { task: '通过浏览器生成', materials: '回归测试素材', platform: 'wechat', count: 2 }
  const aiConfig = { articleProvider: 'openai-compat', articleBaseUrl: 'https://api.openai.com/v1', articleApiKey: 'fixture-key', articleModel: 'gpt-6.1-sol' }
  assert.equal((await fetch(`${endpoint}/open`, { method: 'POST' })).status, 401)
  const created = await fetch(root, { method: 'POST', headers, body: JSON.stringify(input) })
  assert.equal(created.status, 201)
  const rows = await created.json()

  for (const [i, row] of rows.entries()) {
    const controller = new AbortController()
    const pipe = await fetch(`${endpoint}/open`, { method: 'POST', headers, signal: controller.signal })
    assert.equal(pipe.status, 200)
    const lines = pipe.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    async function jobEvent() {
      for (;;) {
        const end = buffer.indexOf('\n\n')
        if (end >= 0) {
          const event = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (event.startsWith('data: ')) return JSON.parse(event.slice(6))
          continue
        }
        const { done, value } = await lines.read()
        assert.equal(done, false, 'browser job channel closed early')
        buffer += value
      }
    }
    try {
      const { sessionId } = await jobEvent()
      const generation = await fetch(`${root}/${row.id}/stream`, {
        method: 'POST', headers: { ...headers, 'X-Dashy-Browser-Model': sessionId }, body: JSON.stringify({ aiConfig }),
      })
      assert.equal(generation.status, 200)
      let job = await jobEvent()
      const sendFrame = async (target, frame) => {
        const res = await fetch(`${endpoint}/${sessionId}/${target.id}`, { method: 'POST', headers, body: JSON.stringify(frame) })
        assert.equal(res.status, 204)
      }
      if (job.body.stream !== true) {
        const catalog = job.body.messages.at(-1).content
        const chunkIds = [...catalog.matchAll(/^(C\d+) ·/gm)].map(match => match[1])
        const content = JSON.stringify({ groups: [{ name: '浏览器回归素材', description: '本次浏览器模型验收素材', chunk_ids: chunkIds }] })
        await sendFrame(job, { type: 'status', status: 200 })
        await sendFrame(job, { type: 'chunk', chunk: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) })
        await sendFrame(job, { type: 'end' })
        job = await jobEvent()
      }
      assert.equal(job.url, 'https://api.openai.com/v1/chat/completions')
      assert.equal(job.body.model, 'gpt-6.1-sol')
      assert.ok(!Object.hasOwn(job.body, 'temperature'))
      assert.equal(job.body.stream, true)
      assert.ok(!JSON.stringify(job).includes('fixture-key'))
      const frameUrl = `${endpoint}/${sessionId}/${job.id}`
      const send = async frame => {
        const res = await fetch(frameUrl, { method: 'POST', headers, body: JSON.stringify(frame) })
        assert.equal(res.status, 204)
      }
      assert.equal((await fetch(frameUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
      await send({ type: 'status', status: 200 })
      await send({ type: 'chunk', chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: '# 浏览器写稿\n\n已保存的正文。' }, ...(i ? {} : { finish_reason: 'stop' }) }] })}\n\n` })
      if (i === 0) {
        await send({ type: 'end' })
        assert.match(await generation.text(), /event: done/)
      } else {
        controller.abort()
        assert.match(await generation.text(), /event: error/)
      }
      const stored = (await (await fetch(root, { headers })).json()).find(candidate => candidate.id === row.id)
      assert.equal(stored.status, i === 0 ? 'complete' : 'interrupted')
      assert.match(stored.content, /已保存的正文/)
    } finally {
      controller.abort()
      await lines.cancel().catch(() => {})
    }
  }
}
