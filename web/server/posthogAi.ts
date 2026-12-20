/**
 * PostHog AI Observability（手动采集 $ai_generation / $ai_span）
 *
 * 应用通过原生 HTTP（axios / fetch）直接调用各家 chat/completions 接口，没有厂商 SDK 可包装，
 * 因此在统一的模型入口处显式上报：
 *   - 会话（$ai_session_id）：同一篇文章的所有请求共用 `article-<articleId>`，非文章请求为 null
 *   - 链路（$ai_trace_id）：每个已登录的 HTTP 请求（或后台任务的一次运行）一个 trace
 *   - 用户（distinctId）：与前端 posthog.identify 使用同一个用户 id
 * 采集失败或 PostHog 不可用都不会影响模型调用本身。
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import { StringDecoder } from "node:string_decoder"
import { Transform, type Readable } from "node:stream"
import { PostHog } from "posthog-node"
import { logger } from "./logger.ts"

/**
 * 隐私模式：设为 true 后不再上报提示词与回答正文
 * （$ai_input、$ai_output_choices，以及工具 span 的入参与出参），仍上报模型、token、延迟等指标。
 * 文档：https://posthog.com/docs/ai-observability/privacy-mode
 */
const AI_PRIVACY_MODE = false

const TOKEN_ENV = "POSTHOG_PROJECT_TOKEN"
const SESSION_ID_PATTERN = /^[A-Za-z0-9_~.@()!':|-]{1,128}$/
const MAX_STATE_CHARS = 20_000

interface AiTraceContext {
  distinctId?: string
  sessionId: string | null
  traceId: string
}

const scope = new AsyncLocalStorage<AiTraceContext>()

let client: PostHog | null | undefined

function getClient(): PostHog | null {
  if (client !== undefined) return client
  const token = process.env[TOKEN_ENV] || process.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
  if (!token) {
    client = null
    if (process.env.NODE_ENV !== "production") {
      logger.warn(
        "POSTHOG",
        `${TOKEN_ENV} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${TOKEN_ENV} is configured`,
      )
    }
    return null
  }
  client = new PostHog(token, { host: process.env.POSTHOG_HOST || process.env.VITE_PUBLIC_POSTHOG_HOST || undefined })
  return client
}

/**
 * 在一个 trace 作用域内运行 fn：fn 内（含其异步延续）的所有模型调用共享同一个 trace id 与用户。
 * - requestUrl 形如 /api/articles/:articleId/...，会话取自文章 id；传 null 表示后台任务或无会话
 * - 已处于某个 trace 内（同一请求重复经过认证中间件）时直接复用
 */
export function runWithAiTrace<T>(userId: string | undefined, requestUrl: string | null, fn: () => T): T {
  if (scope.getStore()) return fn()
  const articleId = requestUrl ? /^\/api\/articles\/([^/?#]+)/.exec(requestUrl)?.[1] : undefined
  const sessionId = articleId && SESSION_ID_PATTERN.test(`article-${articleId}`) ? `article-${articleId}` : null
  return scope.run({ distinctId: userId, sessionId, traceId: randomUUID() }, fn)
}

function emit(event: string, properties: Record<string, unknown>): void {
  try {
    const posthog = getClient()
    if (!posthog) return
    const ctx = scope.getStore()
    const payload = {
      distinctId: ctx?.distinctId ?? "server-background",
      event,
      properties: {
        $ai_trace_id: ctx?.traceId ?? randomUUID(),
        $ai_session_id: ctx?.sessionId ?? null,
        // 没有登录用户的后台调用不创建 person 档案
        ...(ctx?.distinctId ? {} : { $process_person_profile: false }),
        ...properties,
      },
    }
    if (typeof posthog.captureAi === "function") posthog.captureAi(payload)
    else posthog.capture(payload)
  } catch (error: unknown) {
    logger.warn("POSTHOG", "AI 观测事件上报失败", { error: error instanceof Error ? error.message : String(error) })
  }
}

export interface GenerationMeta {
  provider?: string
  model: string
  /** 发给模型的请求体（取 messages / temperature / max_tokens / tools） */
  body: Record<string, unknown>
}

export interface GenerationSummary {
  output?: unknown
  inputTokens?: number
  outputTokens?: number
  stopReason?: string
}

interface EmitExtras {
  stream?: boolean
  timeToFirstToken?: number
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/** 内联 base64 图片体积很大，只保留占位，不上报图片内容 */
function redactMessages(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages
  return messages.map((message: unknown) => {
    const content = (message as { content?: unknown } | null)?.content
    if (!message || typeof message !== "object" || !Array.isArray(content)) return message
    return {
      ...(message as Record<string, unknown>),
      content: content.map((part: unknown) => {
        const url = (part as { image_url?: { url?: unknown } } | null)?.image_url?.url
        return typeof url === "string" && url.startsWith("data:")
          ? { type: "image_url", image_url: { url: "[inline image omitted]" } }
          : part
      }),
    }
  })
}

function emitGeneration(meta: GenerationMeta, startedAt: number, summary: GenerationSummary, error?: unknown, extras: EmitExtras = {}): void {
  try {
    const { body } = meta
    const status = (error as { response?: { status?: number } } | undefined)?.response?.status
    emit("$ai_generation", {
      $ai_model: meta.model,
      $ai_provider: meta.provider,
      ...(AI_PRIVACY_MODE ? {} : { $ai_input: redactMessages(body.messages), $ai_output_choices: summary.output }),
      $ai_input_tokens: summary.inputTokens,
      $ai_output_tokens: summary.outputTokens,
      $ai_latency: (Date.now() - startedAt) / 1000,
      $ai_temperature: num(body.temperature),
      $ai_max_tokens: num(body.max_tokens) ?? num(body.max_completion_tokens),
      $ai_tools: Array.isArray(body.tools) && body.tools.length ? body.tools : undefined,
      $ai_stop_reason: summary.stopReason,
      $ai_stream: extras.stream ?? false,
      $ai_time_to_first_token: extras.timeToFirstToken,
      $ai_http_status: status,
      $ai_is_error: Boolean(error),
      ...(error ? { $ai_error: error instanceof Error ? error.message : String(error) } : {}),
    })
  } catch (captureError: unknown) {
    logger.warn("POSTHOG", "AI 观测事件构建失败", { error: captureError instanceof Error ? captureError.message : String(captureError) })
  }
}

/** 把 OpenAI 兼容的 chat/completions 响应整理成上报所需的摘要 */
export function summarizeChatCompletion(data: unknown): GenerationSummary {
  const d = data as {
    choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: string }>
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  } | undefined
  const choice = d?.choices?.[0]
  return {
    output: choice?.message
      ? [{ role: "assistant", content: choice.message.content ?? "", ...(choice.message.tool_calls ? { tool_calls: choice.message.tool_calls } : {}) }]
      : undefined,
    inputTokens: num(d?.usage?.prompt_tokens),
    outputTokens: num(d?.usage?.completion_tokens),
    stopReason: choice?.finish_reason,
  }
}

/** 非流式调用：计时、上报成功或失败，并原样返回/抛出调用方的结果 */
export async function trackGeneration<T>(meta: GenerationMeta, run: () => Promise<T>, summarize: (result: T) => GenerationSummary): Promise<T> {
  const startedAt = Date.now()
  let result: T
  try {
    result = await run()
  } catch (error: unknown) {
    emitGeneration(meta, startedAt, {}, error)
    throw error
  }
  try {
    emitGeneration(meta, startedAt, summarize(result))
  } catch { /* 上报失败不影响调用 */ }
  return result
}

/**
 * 流式调用（SSE）：不改变返回给调用方的数据，只在中间透传并解析 chat.completion.chunk，
 * 流结束（或出错、被中断）时上报一次 $ai_generation。
 */
export async function trackStreamGeneration<R extends { data: Readable }>(meta: GenerationMeta, open: () => Promise<R>): Promise<R> {
  const startedAt = Date.now()
  let response: R
  try {
    response = await open()
  } catch (error: unknown) {
    emitGeneration(meta, startedAt, {}, error, { stream: true })
    throw error
  }
  try {
    ;(response as { data: Readable }).data = tapStream(meta, startedAt, response.data)
  } catch { /* 保持原始流 */ }
  return response
}

function tapStream(meta: GenerationMeta, startedAt: number, source: Readable): Readable {
  const decoder = new StringDecoder("utf8")
  let buffer = ""
  let content = ""
  let firstTokenAt: number | undefined
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let stopReason: string | undefined
  let finished = false

  const finish = (error?: unknown): void => {
    if (finished) return
    finished = true
    emitGeneration(
      meta,
      startedAt,
      { output: [{ role: "assistant", content }], inputTokens, outputTokens, stopReason },
      error,
      { stream: true, timeToFirstToken: firstTokenAt ? (firstTokenAt - startedAt) / 1000 : undefined },
    )
  }

  const readLine = (line: string): void => {
    if (!line.startsWith("data:")) return
    const payload = line.slice(5).trim()
    if (!payload || payload === "[DONE]") return
    try {
      const chunk = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: unknown }; finish_reason?: string }>
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      const choice = chunk.choices?.[0]
      if (typeof choice?.delta?.content === "string" && choice.delta.content) {
        content += choice.delta.content
        firstTokenAt ??= Date.now()
      }
      if (choice?.finish_reason) stopReason = choice.finish_reason
      if (chunk.usage) {
        inputTokens = num(chunk.usage.prompt_tokens) ?? inputTokens
        outputTokens = num(chunk.usage.completion_tokens) ?? outputTokens
      }
    } catch { /* 忽略无法解析的行 */ }
  }

  const tap = new Transform({
    transform(chunk, _encoding, callback) {
      try {
        buffer += decoder.write(chunk)
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) readLine(line)
      } catch { /* 解析失败不影响透传 */ }
      callback(null, chunk)
    },
    flush(callback) {
      try {
        buffer += decoder.end()
        if (buffer) readLine(buffer)
      } catch { /* 忽略 */ }
      finish()
      callback()
    },
  })
  source.on("error", (error: unknown) => {
    finish(error)
    tap.destroy(error instanceof Error ? error : new Error(String(error)))
  })
  tap.on("close", () => {
    finish(new Error("stream closed before completion"))
    if (!source.destroyed) source.destroy()
  })
  return source.pipe(tap)
}

function clip(text: string): string {
  return text.length > MAX_STATE_CHARS ? `${text.slice(0, MAX_STATE_CHARS)}…[truncated]` : text
}

/** 智能体每次工具执行记录为一个 $ai_span，挂在当前请求的 trace 下 */
export function captureToolSpan(input: {
  toolCallId: string
  name: string
  round: number
  argsRaw: string
  outputText: string
  durationMs: number
  status?: "done" | "failed" | "skipped"
  parallel: boolean
}): void {
  const ctx = scope.getStore()
  emit("$ai_span", {
    $ai_span_name: input.name,
    $ai_span_id: input.toolCallId,
    ...(ctx ? { $ai_parent_id: ctx.traceId } : {}),
    ...(AI_PRIVACY_MODE ? {} : { $ai_input_state: clip(input.argsRaw), $ai_output_state: clip(input.outputText) }),
    $ai_latency: input.durationMs / 1000,
    $ai_is_error: input.status === "failed",
    tool_round: input.round,
    tool_parallel: input.parallel,
  })
}
