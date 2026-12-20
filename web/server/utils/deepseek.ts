/** Official DeepSeek application APIs. No automatic retries: tools may already be billed. */
import { assertPublicHttpUrl } from './networkPolicy.ts'
import { trackGeneration } from '../posthogAi.ts'

export interface DeepSeekConfig {
  enabled: boolean
  apiKey: string
}
export type DeepSeekFilePurpose = 'user_data' | 'text_recognition' | 'rich_layout_recognition'
export interface DeepSeekFile {
  name: string
  bytes: Uint8Array
  mimeType?: string
}
export type DeepSeekContentPart =
  | { type: 'text'; text: string }
  | { type: 'file'; file_id: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }

export interface DeepSeekToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface DeepSeekMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | DeepSeekContentPart[]
  reasoning_content?: string
  tool_calls?: DeepSeekToolCall[]
  tool_call_id?: string
  server_tool_calls?: unknown[]
}
export interface DeepSeekChatOptions {
  messages: DeepSeekMessage[]
  thinking?: boolean
  webSearch?: boolean
  readUrl?: boolean
}
export interface DeepSeekCitation {
  type: 'url_citation'
  url_citation: { url: string; title: string; start_index: number; end_index: number }
}
export interface DeepSeekChatResult {
  content: string
  reasoningContent: string
  annotations: DeepSeekCitation[]
  serverToolCalls: unknown[]
  usage: Record<string, unknown>
}
export class DeepSeekError extends Error {
  readonly status: number
  constructor(message: string, status = 502) {
    super(message)
    this.name = 'DeepSeekError'
    this.status = status
  }
}
export class DeepSeekOutputLengthError extends DeepSeekError {}

export const DEEPSEEK_ORIGIN = 'https://api.deepseek.com'
export const DEEPSEEK_MODEL = 'deepseek-flash'

export function isDeepSeekReady(config: DeepSeekConfig): boolean {
  return config.enabled && Boolean(config.apiKey.trim())
}
const MiB = 1024 * 1024
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function string(value: unknown): string { return typeof value === 'string' ? value : '' }

async function badRequestReason(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  // 上游错误可能回显用户材料。只辨认短错误说明，向调用方返回固定文案。
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 8192) return ''
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } catch {
    return ''
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  let message = text.trim()
  let code = ''
  if (message.startsWith('{')) {
    try {
      const error = object(object(JSON.parse(message)).error)
      message = string(error.message).trim()
      code = string(error.code)
    } catch {
      return ''
    }
  }
  if (code === 'content_exists_risk' || /^Content Exists Risk\b/i.test(message)) return '输入内容未通过安全检查'
  if (code === 'context_length_exceeded' || /^(?:(?:this model's )?maximum context length (?:is|exceeded)|context length exceeded|input length\b.*\bexceeds (?:the )?(?:model's )?(?:maximum )?context length)/i.test(message)) {
    return '输入超过模型上下文长度限制'
  }
  if (code === 'invalid_json' || /^(?:invalid (?:JSON|Unicode|UTF-8)\b|failed to (?:parse|deserialize) (?:the )?(?:request body as JSON|JSON body)\b|lone (?:leading|trailing) surrogate\b)/i.test(message)) {
    return '请求 JSON 或字符编码格式有误'
  }
  return ''
}

function requireText(value: string, maximum: number, label: string): void {
  if (typeof value !== 'string' || !value.trim() || [...value].length > maximum) {
    throw new DeepSeekError(`${label}必须为 1–${maximum} 个字符`, 400)
  }
}
function validateFile(file: DeepSeekFile, maximum: number): void {
  if (!file.bytes.length || file.bytes.length > maximum || !file.name || /[\r\n\0/\\]/.test(file.name)) {
    throw new DeepSeekError('文件为空、过大或文件名不合法', 400)
  }
}
function fileForm(file: DeepSeekFile, purpose?: DeepSeekFilePurpose): FormData {
  const form = new FormData()
  // DeepSeek requires purpose BEFORE file in multipart bodies.
  if (purpose) form.append('purpose', purpose)
  form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.mimeType || 'application/octet-stream' }), file.name)
  return form
}
function validatePurpose(file: DeepSeekFile, purpose: DeepSeekFilePurpose): void {
  if (!['user_data', 'text_recognition', 'rich_layout_recognition'].includes(purpose)) {
    throw new DeepSeekError('文件解析方式不合法', 400)
  }
  validateFile(file, purpose === 'user_data' ? 32 * MiB : 100 * MiB)
}

export function createDeepSeekClient(config: DeepSeekConfig, transport: typeof fetch = fetch) {
  function enabled(): void {
    if (!config.enabled) throw new DeepSeekError('DeepSeek 应用能力尚未启用', 503)
    if (!config.apiKey.trim()) throw new DeepSeekError('请在当前浏览器的 AI 配置中填写 DeepSeek Key', 503)
  }
  async function request(endpoint: string, body: Record<string, unknown> | FormData, signal?: AbortSignal, timeoutMs = 120_000): Promise<Response> {
    enabled()
    const multipart = body instanceof FormData
    let response: Response
    try {
      response = await transport(`${DEEPSEEK_ORIGIN}${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}`, ...(multipart ? {} : { 'Content-Type': 'application/json' }) },
        body: multipart ? body : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      })
    } catch {
      // Never include request headers, upstream text, or a credential-bearing transport error.
      throw new DeepSeekError('DeepSeek 请求失败或超时；未自动重试，以避免重复计费')
    }
    if (!response.ok) {
      const reason = response.status === 400 ? await badRequestReason(response) : ''
      if (response.status !== 400) await response.body?.cancel()
      const message = `DeepSeek 请求失败（HTTP ${response.status}）${reason ? `：${reason}` : ''}`
      throw new DeepSeekError(message, response.status === 429 ? 429 : 502)
    }
    return response
  }
  async function json(endpoint: string, body: Record<string, unknown> | FormData, signal?: AbortSignal, timeoutMs?: number): Promise<Record<string, unknown>> {
    const response = await request(endpoint, body, signal, timeoutMs)
    let data: Record<string, unknown>
    try { data = object(await response.json()) } catch { throw new DeepSeekError('DeepSeek 返回了无效 JSON') }
    if (data.error) throw new DeepSeekError('DeepSeek 未能完成请求；未自动重试，以避免重复计费')
    return data
  }
  async function completeUntracked(body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number) {
    // 审核在模型生成结束后才完成，调用方只接收审核通过的完整正文或合法工具调用。
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0
    const hasFunctionTools = hasTools && (body.tools as Array<Record<string, unknown>>).some(tool => tool?.type === 'function')
    const data = await json('/chat/completions', {
      messages: body.messages,
      temperature: body.temperature,
      ...(hasTools ? { tools: body.tools } : {}),
      ...(hasFunctionTools && body.parallel_tool_calls !== false ? { parallel_tool_calls: true } : {}),
      ...(hasFunctionTools && body.tool_choice !== undefined ? { tool_choice: body.tool_choice } : {}),
      model: DEEPSEEK_MODEL,
      thinking: { type: body.thinking === true ? 'enabled' : 'disabled' },
      safety_check: { level: 'high' },
      stream: false,
    }, signal, timeoutMs)
    const choice = object(Array.isArray(data.choices) ? data.choices[0] : undefined)
    if (choice.finish_reason === 'content_filter') throw new DeepSeekError('内容未通过 DeepSeek 安全检查', 422)
    if (choice.finish_reason === 'length') throw new DeepSeekOutputLengthError('DeepSeek 返回了长度截断，可能达到输出额度或上下文限制。')
    const message = object(choice.message)
    const reasoningContent = string(message.reasoning_content)
    const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    const toolCalls: DeepSeekToolCall[] = rawToolCalls.flatMap((entry: unknown) => {
      const item = object(entry)
      const fn = object(item.function)
      const id = string(item.id)
      const name = string(fn.name)
      const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {})
      return id && name ? [{ id, type: 'function' as const, function: { name, arguments: args } }] : []
    })
    if (choice.finish_reason === 'tool_calls' || (toolCalls.length > 0 && hasFunctionTools)) {
      if (!toolCalls.length) throw new DeepSeekError('DeepSeek 返回了空的工具调用。')
      return {
        message,
        content: string(message.content),
        reasoningContent,
        toolCalls,
        finishReason: 'tool_calls' as const,
        usage: object(data.usage),
      }
    }
    if (choice.finish_reason !== 'stop') throw new DeepSeekError('DeepSeek 未返回完整结果。')
    if (typeof message.content !== 'string' || !message.content.trim()) throw new DeepSeekError('DeepSeek 未返回文本回答')
    return {
      message,
      content: message.content,
      reasoningContent,
      toolCalls: [] as DeepSeekToolCall[],
      finishReason: 'stop' as const,
      usage: object(data.usage),
    }
  }
  /** 所有 DeepSeek chat/completions 调用（文章流程与 /api/deepseek 对话）统一在此上报 $ai_generation */
  function complete(body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number) {
    return trackGeneration(
      { provider: 'deepseek', model: DEEPSEEK_MODEL, body },
      () => completeUntracked(body, signal, timeoutMs),
      result => ({
        output: [{ role: 'assistant', content: result.content, ...(result.toolCalls.length ? { tool_calls: result.toolCalls } : {}) }],
        inputTokens: typeof result.usage.prompt_tokens === 'number' ? result.usage.prompt_tokens : undefined,
        outputTokens: typeof result.usage.completion_tokens === 'number' ? result.usage.completion_tokens : undefined,
        stopReason: result.finishReason,
      }),
    )
  }

  return {
    complete,
    async chat(options: DeepSeekChatOptions): Promise<DeepSeekChatResult> {
      if (!options.messages.length || options.messages.length > 100) throw new DeepSeekError('消息数量必须为 1–100', 400)
      let fileCount = 0
      let textBytes = 0
      for (const message of options.messages) {
        if (!['system', 'user', 'assistant', 'tool'].includes(message.role)) throw new DeepSeekError('消息角色不合法', 400)
        if (typeof message.content === 'string') textBytes += Buffer.byteLength(message.content)
        else for (const part of message.content) {
          if (part.type === 'file') {
            if (message.role !== 'user' || !/^file-[\w-]+$/.test(part.file_id)) throw new DeepSeekError('文件引用不合法', 400)
            fileCount++
          } else if (part.type === 'image_url') {
            const imgUrl = part.image_url?.url || ''
            const validDataImage = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(imgUrl)
            const validHttps = /^https:\/\//i.test(imgUrl) && imgUrl.length <= 2048
            if (message.role !== 'user' || (!validDataImage && !validHttps) || imgUrl.length > 16 * MiB) {
              throw new DeepSeekError('图片引用不合法或体积过大', 400)
            }
            fileCount++
          } else if (part.type === 'text') textBytes += Buffer.byteLength(part.text)
          else throw new DeepSeekError('消息内容类型不合法', 400)
        }
      }
      if (fileCount > 20 || textBytes > 8 * MiB) throw new DeepSeekError('最多 20 个文件、8 MiB 文本', 400)
      const tools = [
        ...(options.webSearch ? [{ type: 'deepseek_web_search' }] : []),
        ...(options.readUrl ? [{ type: 'deepseek_read_url' }] : []),
      ]
      const { message, content, usage } = await complete({
        messages: options.messages, thinking: options.thinking, tools,
      })
      const annotations: DeepSeekCitation[] = []
      for (const raw of Array.isArray(message.annotations) ? message.annotations : []) {
        const annotation = object(raw)
        const citation = object(annotation.url_citation)
        const url = string(citation.url)
        if (annotation.type !== 'url_citation' || !/^https?:\/\//i.test(url)) continue
        if (typeof citation.start_index !== 'number' || typeof citation.end_index !== 'number') continue
        annotations.push({ type: 'url_citation', url_citation: {
          url, title: string(citation.title), start_index: citation.start_index, end_index: citation.end_index,
        } })
      }
      return {
        content, reasoningContent: string(message.reasoning_content), annotations,
        serverToolCalls: Array.isArray(message.server_tool_calls) ? message.server_tool_calls : [],
        usage,
      }
    },
    async search(query: string, count = 10, signal?: AbortSignal) {
      requireText(query, 128, '搜索词')
      if (!Number.isInteger(count) || count < 1 || count > 50) throw new DeepSeekError('搜索结果数必须为 1–50', 400)
      const data = await json('/v1/tools/search', { query, count, need_content: false }, signal)
      if (!Array.isArray(data.results)) throw new DeepSeekError('DeepSeek 未返回搜索结果')
      return data.results.map((raw: unknown) => {
        const row = object(raw)
        return { title: string(row.title), url: string(row.url), snippet: string(row.snippet), summary: string(row.summary), content: string(row.content), siteName: string(row.site_name), datePublished: string(row.date) }
      }).filter(row => /^https?:\/\//i.test(row.url))
    },
    async fetchUrl(url: string, signal?: AbortSignal) {
      enabled()
      requireText(url, 8192, 'URL')
      await assertPublicHttpUrl(url)
      const data = await json('/v1/tools/fetch', { url }, signal)
      if (typeof data.content !== 'string' || !data.content.trim()) throw new DeepSeekError('DeepSeek 未返回网页正文')
      return { title: string(data.title), content: data.content }
    },
    async uploadFile(file: DeepSeekFile, purpose: DeepSeekFilePurpose = 'text_recognition') {
      validatePurpose(file, purpose)
      const data = await json('/files', fileForm(file, purpose))
      if (typeof data.id !== 'string' || !/^file-[\w-]+$/.test(data.id)) throw new DeepSeekError('DeepSeek 未返回文件 ID')
      return { id: data.id, purpose, filename: file.name }
    },
    async ocr(file: DeepSeekFile, purpose: Exclude<DeepSeekFilePurpose, 'user_data'> = 'text_recognition') {
      if (purpose !== 'text_recognition' && purpose !== 'rich_layout_recognition') throw new DeepSeekError('OCR 解析方式不合法', 400)
      validatePurpose(file, purpose)
      const data = await json('/v1/tools/ocr', fileForm(file, purpose))
      if (!Array.isArray(data.pages)) throw new DeepSeekError('DeepSeek 未返回 OCR 页面')
      const pages = data.pages.map((raw: unknown) => {
        const page = object(raw)
        if (page.finish_reason !== 'stop' || typeof page.text !== 'string') {
          throw new DeepSeekError('DeepSeek OCR 页面解析不完整，请减少文件页数')
        }
        return page.text
      })
      return { pages, content: pages.join('\n\n') }
    },
    async transcribe(file: DeepSeekFile) {
      validateFile(file, 8 * MiB)
      const signature = Buffer.from(file.bytes.subarray(0, 12)).toString('ascii')
      if (!(signature.startsWith('RIFF') && signature.endsWith('WAVE')) && !signature.startsWith('OggS')) {
        throw new DeepSeekError('语音仅支持 16-bit PCM WAV 或 Ogg Opus（最长 120 秒）', 400)
      }
      const data = await json('/v1/tools/asr', fileForm(file))
      if (typeof data.text !== 'string') throw new DeepSeekError('DeepSeek 未返回语音识别文本')
      return { text: data.text }
    },
    async speak(text: string, voice: 'stella' | 'tide' = 'stella') {
      requireText(text, 10000, '朗读文本')
      const billableCharacters = [...text].reduce((count, character) => count + (/\p{Script=Han}/u.test(character) ? 2 : 1), 0)
      if (billableCharacters > 10000 || Buffer.byteLength(text) > 64 * 1024) throw new DeepSeekError('朗读文本超过 10000 计费字符或 64 KiB', 400)
      if (!['stella', 'tide'].includes(voice)) throw new DeepSeekError('不支持该音色', 400)
      const response = await request('/v1/tools/tts', { text, voice_id: voice, format: 'wav', filter_markdown: true })
      if (!(response.headers.get('content-type') || '').startsWith('audio/')) {
        await response.body?.cancel()
        throw new DeepSeekError('DeepSeek 未返回音频')
      }
      return response
    },
  }
}
