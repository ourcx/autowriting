import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { consumeOpenAiContentStream } from '../server/utils/openAiStream.ts'
import { createDeepSeekClient, DeepSeekError, DeepSeekOutputLengthError } from '../server/utils/deepseek.ts'

const requests: Array<{ url: string; init: RequestInit }> = []
let responseBody: unknown = {}
let responseStatus = 200
const transport: typeof fetch = async (input, init = {}) => {
  requests.push({ url: String(input), init })
  return new Response(JSON.stringify(responseBody), { status: responseStatus, headers: { 'content-type': 'application/json' } })
}
const client = createDeepSeekClient({ enabled: true, apiKey: 'test-placeholder-not-a-secret' }, transport)
const disabled = createDeepSeekClient({ enabled: false, apiKey: '' }, transport)
await assert.rejects(() => disabled.search('test'), /尚未启用/)
assert.equal(requests.length, 0)
await assert.rejects(() => client.search('x'.repeat(129)), /搜索词/)
await assert.rejects(() => client.search('test', 51), /结果数/)
await assert.rejects(() => client.fetchUrl('http://127.0.0.1/private'), /内网/)
assert.equal(requests.length, 0)
responseBody = { results: [{ title: 'Example', url: 'https://example.com', snippet: 'Example result' }, { url: 'javascript:alert(1)' }] }
assert.equal((await client.search('新闻', 3)).length, 1)
assert.equal(requests.at(-1)?.url, 'https://api.deepseek.com/v1/tools/search')
assert.deepEqual(JSON.parse(String(requests.at(-1)?.init.body)), { query: '新闻', count: 3, need_content: false })
assert.equal(requests.at(-1)?.init.redirect, 'error')

const signedTool = { id: 'tool-1', signature: 'opaque-test-signature' }
const citation = { type: 'url_citation', url_citation: { url: 'https://example.com', title: 'Example', start_index: 0, end_index: 2 } }
responseBody = { choices: [{ finish_reason: 'stop', message: { content: '正文', annotations: [citation], server_tool_calls: [signedTool] } }], usage: { server_tool_use: { tool_search: 2 } } }
const chat = await client.chat({ messages: [{ role: 'user', content: '查资料' }], thinking: true, webSearch: true, readUrl: true })
assert.deepEqual(chat.annotations, [citation])
assert.deepEqual(chat.serverToolCalls, [signedTool])
assert.deepEqual(chat.usage, { server_tool_use: { tool_search: 2 } })
const body = JSON.parse(String(requests.at(-1)?.init.body))
assert.equal(body.model, 'deepseek-flash')
assert.deepEqual(body.thinking, { type: 'enabled' })
assert.deepEqual(body.safety_check, { level: 'high' })
assert.deepEqual(body.tools, [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }])
assert.equal(body.stream, false)
assert.equal(body.response_format, undefined)
assert.ok(!Object.hasOwn(body, 'max_tokens'))
responseBody = { choices: [{ finish_reason: 'content_filter', message: { content: 'must never be returned' } }] }
await assert.rejects(() => client.chat({ messages: [{ role: 'user', content: 'test' }] }), /安全检查/)
responseBody = { choices: [{ finish_reason: 'length', message: { content: 'incomplete' } }] }
await assert.rejects(() => client.chat({ messages: [{ role: 'user', content: 'test' }] }), DeepSeekOutputLengthError)
responseBody = { error: { message: 'secret upstream details' } }
await assert.rejects(() => client.search('test'), error => error instanceof Error && !error.message.includes('secret'))
responseStatus = 429
const before = requests.length
await assert.rejects(() => client.search('test'), /429/)
assert.equal(requests.length, before + 1, 'Paid calls must never retry automatically')
responseStatus = 200

const refusal = 'DeepSeek 请求失败（HTTP 400）'
const privateText = 'private text from the original request'
const errorCases = [
  { body: JSON.stringify({ error: { code: 'context_length_exceeded', message: privateText } }), reason: '输入超过模型上下文长度限制' },
  { body: JSON.stringify({ error: { message: "This model's maximum context length is 100 tokens." } }), reason: '输入超过模型上下文长度限制' },
  { body: JSON.stringify({ error: { message: `Content Exists Risk: ${privateText}` } }), reason: '输入内容未通过安全检查' },
  { body: `Failed to parse the request body as JSON: lone leading surrogate in hex escape. ${privateText}`, reason: '请求 JSON 或字符编码格式有误' },
  { body: JSON.stringify({ error: { code: 'invalid_json', message: privateText } }), reason: '请求 JSON 或字符编码格式有误' },
  { body: JSON.stringify({ error: { code: 'invalid_request_error', message: privateText }, prompt: 'Content Exists Risk' }), reason: '' },
  { body: '{malformed error body', reason: '' },
]
for (const { body: errorBody, reason } of errorCases) {
  const failure = createDeepSeekClient({ enabled: true, apiKey: 'test-placeholder' }, async () => new Response(errorBody, { status: 400 }))
  await assert.rejects(() => failure.complete({ messages: [] }), {
    name: 'DeepSeekError', status: 502, message: refusal + (reason ? `：${reason}` : ''),
  })
}
let canceledErrorBody = false
let chunksRead = 0
const oversized = createDeepSeekClient({ enabled: true, apiKey: 'test-placeholder' }, async () => new Response(new ReadableStream<Uint8Array>({
  pull(controller) {
    chunksRead++
    assert.ok(chunksRead < 4, 'stop reading the oversized upstream error')
    controller.enqueue(new Uint8Array(8192))
  },
  cancel() { canceledErrorBody = true },
}, { highWaterMark: 0 }), { status: 400 }))
await assert.rejects(() => oversized.complete({ messages: [] }), error => error instanceof DeepSeekError && error.message === refusal)
assert.equal(canceledErrorBody, true)
assert.equal(chunksRead, 2)

const file = { name: 'example.pdf', bytes: new Uint8Array([37, 80, 68, 70]), mimeType: 'application/pdf' }
responseBody = { id: 'file-api-example' }
assert.equal((await client.uploadFile(file)).id, 'file-api-example')
const form = requests.at(-1)?.init.body
assert.ok(form instanceof FormData)
assert.deepEqual([...form.keys()], ['purpose', 'file'])
assert.equal(form.get('purpose'), 'text_recognition')
assert.equal((requests.at(-1)?.init.headers as Record<string, string>)['Content-Type'], undefined)
responseBody = { pages: [{ text: '第一页', finish_reason: 'stop' }, { text: '第二页', finish_reason: 'stop' }] }
assert.equal((await client.ocr(file)).content, '第一页\n\n第二页')
assert.equal(requests.at(-1)?.url, 'https://api.deepseek.com/v1/tools/ocr')
responseBody = { pages: [{ text: 'partial', finish_reason: 'length' }] }
await assert.rejects(() => client.ocr(file), /不完整/)
await assert.rejects(() => client.uploadFile({ ...file, name: '../example.pdf' }), /文件名/)
await assert.rejects(() => client.transcribe(file), /WAV/)
responseBody = { text: '识别文本' }
assert.equal((await client.transcribe({ name: 'sample.wav', bytes: new Uint8Array(Buffer.from('RIFFxxxxWAVE')) })).text, '识别文本')
assert.equal(requests.at(-1)?.url, 'https://api.deepseek.com/v1/tools/asr')
assert.deepEqual([...(requests.at(-1)?.init.body as FormData).keys()], ['file'])
await assert.rejects(() => client.speak('中'.repeat(5001)), /计费字符/)
await assert.rejects(() => client.speak('test'), /未返回音频/)
const audioClient = createDeepSeekClient({ enabled: true, apiKey: 'test-placeholder' }, async (_input, init) => {
  assert.deepEqual(JSON.parse(String(init?.body)), { text: '正文', voice_id: 'tide', format: 'wav', filter_markdown: true })
  return new Response('RIFFxxxxWAVE', { headers: { 'content-type': 'audio/wav' } })
})
assert.equal((await audioClient.speak('正文', 'tide')).headers.get('content-type'), 'audio/wav')
console.log('DeepSeek mocked API contract, safety, input limits and no-retry tests passed')

const dataDir = mkdtempSync(join(tmpdir(), 'autowriting-deepseek-model-'))
process.env.DATA_DIR = dataDir
process.env.LOG_DIR = join(dataDir, 'logs')
const { createArticleModel } = await import('../server/utils/public.ts')
const { resolveStageModelConfig, isPlatformArticleReady } = await import('../server/aiPlatformConfig.ts')
const { db } = await import('../server/db.ts')
try {
  const model = createArticleModel({
    articleProvider: 'deepseek', articleApiKey: 'unrelated-test-key', articleBaseUrl: 'https://example.invalid', articleModel: 'wrong-model',
  }, client)
  const messages = [{ role: 'user', content: '用已审核的素材生成中文候选稿' }]
  responseBody = {
    choices: [{ finish_reason: 'stop', message: { content: '# 标题\n\n审核通过的中文正文' } }],
    usage: { prompt_tokens: 12, completion_tokens: 15, total_tokens: 27 },
  }
  assert.equal(model.model, 'deepseek-flash')
  const approved = await model.stream({ messages })
  assert.equal(await consumeOpenAiContentStream(approved.data, () => {}, { requireCompletion: true }), '# 标题\n\n审核通过的中文正文')
  assert.equal(requests.at(-1)?.url, 'https://api.deepseek.com/chat/completions')
  const workflowRequest = JSON.parse(String(requests.at(-1)?.init.body))
  assert.deepEqual(workflowRequest.safety_check, { level: 'high' })
  assert.equal(workflowRequest.model, 'deepseek-flash')
  assert.equal(workflowRequest.stream, false)
  assert.ok(!Object.hasOwn(workflowRequest, 'max_tokens'))
  assert.equal(workflowRequest.tools, undefined, 'Writing never starts a paid web search on its own')
  assert.equal(new Headers(requests.at(-1)?.init.headers).get('authorization'), 'Bearer test-placeholder-not-a-secret')
  assert.equal((await model.complete({ messages })).data.usage?.total_tokens, 27)

  const cfg = { articleProvider: 'deepseek', articleModel: 'deepseek-v4-pro', researchModel: 'deepseek-flash', polishModel: 'deepseek-reasoner' }
  for (const stage of ['research', 'draft', 'polish'] as const) {
    const expected = stage === 'research' ? cfg.researchModel : stage === 'polish' ? cfg.polishModel : cfg.articleModel
    const routed = createArticleModel(resolveStageModelConfig(cfg, stage), client)
    if (stage === 'draft') await routed.stream({ messages })
    else await routed.complete({ messages })
    assert.equal(routed.model, expected)
    assert.equal(JSON.parse(String(requests.at(-1)?.init.body)).model, expected)
  }
  assert.equal(isPlatformArticleReady({ ...cfg, articleApiKey: 'other-provider-key' }), false)
  const brokenBody = createDeepSeekClient({ enabled: true, apiKey: 'test-placeholder' }, async () =>
    new Response(new ReadableStream({ start(controller) { controller.error(new Error('connection closed')) } })))
  await assert.rejects(() => brokenBody.complete({ messages }), /响应读取中断或超时/)

  responseBody = { choices: [{ finish_reason: 'content_filter', message: { content: 'unapproved response' } }] }
  const beforeRefusal = requests.length
  await assert.rejects(() => model.stream({ messages }), /安全检查/)
  assert.equal(requests.length, beforeRefusal + 1)
  responseStatus = 500
  const beforeFailure = requests.length
  await assert.rejects(() => model.complete({ messages }, 3), /HTTP 500/)
  assert.equal(requests.length, beforeFailure + 1)
  await assert.rejects(() => createArticleModel({ articleProvider: 'deepseek' }, disabled).stream({ messages }), /尚未启用/)
  console.log('DeepSeek article model keeps the workflow stream contract and releases only reviewed content')
} finally {
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
}

// 引入文章模型时会启动服务端的日志清理定时器。
process.exit(0)
