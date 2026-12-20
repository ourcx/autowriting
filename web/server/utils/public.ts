/**
 * 公共工具函数
 * 存储层已迁移至 SQLite（db.ts），本文件保留图片生成、工具函数
 */
import fs from "fs"
import path from "path"
import crypto from "crypto"
import axios from "axios"
import { Readable } from "node:stream"
import { browserArticleEndpoint, OPENAI_IMAGE_ENDPOINT } from "../../shared/browserModel.ts"
import { browserModelJson, inBrowserModelSession, requestBrowserModel } from "../browserModel.ts"
import {
  SERVER_AI_CONFIG,
  XIAOHONGSHU_DEBUG_DIR,
  XIAOHONGSHU_DEBUG_MAX_BYTES,
  XIAOHONGSHU_DEBUG_RETENTION_DAYS,
  XIAOHONGSHU_PUBLISH_LOCK_FILE,
} from "../config.ts"
import {
  getCoverCache,
  setCoverCache,
  addCoverHistory,
  listCoverHistory,
  addImageToLibrary as dbAddImage,
  addPublishHistory,
} from "../db.ts"
import type { AIConfig } from "../types.ts"
import { logger } from "../logger.ts"
import { resolveArticleApiKey } from "./providerKeys.ts"
import { createDeepSeekClient, DEEPSEEK_MODEL, DEEPSEEK_ORIGIN, type DeepSeekToolCall } from "./deepseek.ts"
import { resolveDeepSeekConfig } from "../deepseekCredentials.ts"
import { resolveModelCapabilities } from "../../shared/modelCapabilities.ts"
import { summarizeChatCompletion, trackGeneration, trackStreamGeneration } from "../posthogAi.ts"

// ── LLM 请求构建（统一入口）────────────────────────────────────────────────────

interface LLMRequest {
  url: string
  model: string
  headers: Record<string, string>
}

/**
 * 根据 cfg 构造 LLM 请求所需的 url、model、headers
 * 支持 maas / openai / openai-compat / zhipu / deepseek provider
 */
export function buildLLMRequest(cfg: AIConfig): LLMRequest {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  let url: string
  let model: string

  if (cfg.articleProvider === "deepseek") {
    return { url: `${DEEPSEEK_ORIGIN}/chat/completions`, model: DEEPSEEK_MODEL, headers }
  }

  if (cfg.articleProvider === "maas") {
    url = `${cfg.maasBaseUrl}/chat/completions`
    model = (cfg.maasModel as string) || "deepseek-v4-pro"
    headers["api-key"] = (cfg.maasApiKey as string) || ""
    headers["x-maas-user-email"] = (cfg.maasUserEmail as string) || ""
    headers["x-maas-app-id"] = "qs-api"
  } else {
    url = `${cfg.articleBaseUrl}/chat/completions`
    model = (cfg.articleModel as string) || "gpt-4o"
    headers["Authorization"] = `Bearer ${resolveArticleApiKey(cfg)}`
  }

  return { url, model, headers }
}

export type OpenAiToolCall = DeepSeekToolCall

export interface ArticleCompletionMessage {
  content: string | null
  reasoning_content?: string
  tool_calls?: OpenAiToolCall[]
}

export interface ArticleCompletion {
  choices: Array<{ message: ArticleCompletionMessage; finish_reason?: string }>
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}

function articleCompletionBody(body: Record<string, unknown>, model: string, url: string): Record<string, unknown> {
  const request: Record<string, unknown> = { ...body, model }
  // 非 DeepSeek 端点不透传布尔 thinking 字段（DeepSeek 官方在 deepseekClient 内部处理）
  if (typeof request.thinking === "boolean") {
    if (url.includes("api.deepseek.com")) {
      request.thinking = { type: request.thinking ? "enabled" : "disabled" }
    } else {
      delete request.thinking
    }
  }
  if (url !== "https://api.openai.com/v1/chat/completions" || !/^gpt-6(?:[.-]|$)/i.test(model) || body.reasoning_effort === "none") return request
  // GPT-6 推理模型拒绝非默认采样参数，测试连接的短请求没有带这些字段。
  for (const key of ["temperature", "top_p", "top_logprobs", "logprobs"]) delete request[key]
  return request
}

/** 创建本次文章请求的模型客户端。DeepSeek 只使用本次请求的凭据。 */
export function createArticleModel(config: AIConfig, deepseek?: ReturnType<typeof createDeepSeekClient>) {
  const { url, model, headers } = buildLLMRequest(config)
  const browserUrl = inBrowserModelSession() ? browserArticleEndpoint(config.articleProvider, config.articleBaseUrl) : undefined
  const isDeepSeek = config.articleProvider === "deepseek"
  const capabilities = resolveModelCapabilities(config.articleProvider, model, url)
  const deepseekClient = isDeepSeek ? deepseek ?? createDeepSeekClient(resolveDeepSeekConfig(config.deepseekApiKey)) : undefined
  async function complete(body: Record<string, unknown>, maxRetries = 3, timeoutMs = 90000, signal?: AbortSignal): Promise<{ data: ArticleCompletion }> {
    // DeepSeek 直连路径在 deepseek.ts 的 complete 内上报，这里只上报浏览器中转与 HTTP 直连路径
    if (browserUrl) {
      const requestBody = articleCompletionBody(body, model, browserUrl)
      return trackGeneration(
        { provider: config.articleProvider, model, body: requestBody },
        async () => ({ data: await browserModelJson<ArticleCompletion>(browserUrl, requestBody, timeoutMs, signal) }),
        result => summarizeChatCompletion(result.data),
      )
    }
    if (!deepseekClient) {
      const requestBody = articleCompletionBody(body, model, url)
      return trackGeneration(
        { provider: config.articleProvider, model, body: requestBody },
        () => callLLMWithRetry(url, requestBody, headers, maxRetries, timeoutMs, signal),
        result => summarizeChatCompletion(result.data),
      )
    }
    const { content, reasoningContent, toolCalls, finishReason, usage } = await deepseekClient.complete(body, signal, timeoutMs)
    return {
      data: {
        choices: [{
          message: {
            content,
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
            ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          },
          finish_reason: finishReason,
        }],
        usage,
      },
    }
  }

  async function stream(body: Record<string, unknown>, options: { timeout?: number; signal?: AbortSignal } = {}): Promise<{ data: Readable }> {
    if (browserUrl) {
      const requestBody = { ...articleCompletionBody(body, model, browserUrl), stream: true }
      return trackStreamGeneration(
        { provider: config.articleProvider, model, body: requestBody },
        async () => ({ data: await requestBrowserModel(browserUrl, requestBody, options.timeout ?? 120000, options.signal) }),
      )
    }
    if (!isDeepSeek) {
      const requestBody = { ...articleCompletionBody(body, model, url), stream: true }
      return trackStreamGeneration(
        { provider: config.articleProvider, model, body: requestBody },
        () => axios.post(url, requestBody, { ...options, headers, responseType: "stream" }),
      )
    }
    const { data } = await complete(body, 1, options.timeout ?? 120000, options.signal)
    options.signal?.throwIfAborted()
    const chunks = [
      {
        choices: [{
          delta: {
            content: data.choices[0].message.content || "",
            ...(data.choices[0].message.reasoning_content ? { reasoning_content: data.choices[0].message.reasoning_content } : {}),
          },
          finish_reason: "stop",
        }],
      },
      { choices: [], usage: data.usage },
    ]
    // 沿用工作流的 SSE 事件，审核通过后才发送正文，拒答不会写入候选稿。
    return { data: Readable.from([...chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`), "data: [DONE]\n\n"]) }
  }

  return { model, complete, stream, isDeepSeek, capabilities }
}

/**
 * 带指数退避重试的 LLM 调用（非流式）
 * 只重试网络错误和 5xx，4xx 直接抛出
 */
export async function callLLMWithRetry(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  maxRetries = 6,
  timeoutMs = 90000,
  signal?: AbortSignal,
): Promise<{ data: ArticleCompletion }> {
  let lastErr: unknown
  for (let i = 0; i < maxRetries; i++) {
    try {
      signal?.throwIfAborted()
      return await axios.post(url, body, { headers, timeout: timeoutMs, signal })
    } catch (err: unknown) {
      signal?.throwIfAborted()
      lastErr = err
      const axiosErr = err as { response?: { status?: number }; message?: string }
      const status = axiosErr.response?.status
      // 4xx 客户端错误（如鉴权失败、参数错误）不重试
      if (status && status >= 400 && status < 500) throw err
      if (i < maxRetries - 1) {
        const delay = Math.min(1000 * Math.pow(2, i), 8000)
        logger.warn("LLM", "请求失败，等待重试", { attempt: i + 1, delayMs: delay, error: axiosErr.message })
        await new Promise((r) => setTimeout(r, delay))
      }
    }
  }
  throw lastErr
}

/**
 * 日志脱敏：将对象中的 apiKey / api_key / key 字段打码
 */
export function maskApiKey(obj: Record<string, unknown>): Record<string, unknown> {
  if (!obj || typeof obj !== "object") return obj
  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    const lk = k.toLowerCase()
    if (
      (lk.includes("key") || lk.includes("api") || lk.includes("secret")) &&
      typeof v === "string" &&
      v.length > 8
    ) {
      result[k] = `sk-...${v.slice(-6)}`
    } else if (v && typeof v === "object") {
      result[k] = maskApiKey(v as Record<string, unknown>)
    } else {
      result[k] = v
    }
  }
  return result
}

// ── 文件系统工具 ──────────────────────────────────────────────────────────────

export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function saveXiaohongshuDebugArtifacts(input: {
  step: string
  screenshot: Buffer
  html: string
}): { screenshotPath: string; htmlPath: string } {
  ensureDir(XIAOHONGSHU_DEBUG_DIR)
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const safeStep = input.step.replace(/[^\w\u4e00-\u9fa5-]+/g, "-").slice(0, 40)
  const screenshotPath = path.join(XIAOHONGSHU_DEBUG_DIR, `${timestamp}-${safeStep}.png`)
  const htmlPath = path.join(XIAOHONGSHU_DEBUG_DIR, `${timestamp}-${safeStep}.html`)
  fs.writeFileSync(screenshotPath, input.screenshot)
  fs.writeFileSync(htmlPath, input.html, "utf8")
  cleanupXiaohongshuDebugArtifacts()
  return { screenshotPath, htmlPath }
}

interface DebugArtifactFile {
  path: string
  mtimeMs: number
  size: number
}

export function cleanupXiaohongshuDebugArtifacts(): { deleted: number; bytesFreed: number } {
  if (!fs.existsSync(XIAOHONGSHU_DEBUG_DIR)) return { deleted: 0, bytesFreed: 0 }

  const now = Date.now()
  const cutoff = XIAOHONGSHU_DEBUG_RETENTION_DAYS > 0
    ? now - XIAOHONGSHU_DEBUG_RETENTION_DAYS * 24 * 60 * 60 * 1000
    : 0
  const artifacts: DebugArtifactFile[] = []
  for (const name of fs.readdirSync(XIAOHONGSHU_DEBUG_DIR)) {
    const artifactPath = path.join(XIAOHONGSHU_DEBUG_DIR, name)
    const stat = fs.statSync(artifactPath)
    if (stat.isFile()) artifacts.push({ path: artifactPath, mtimeMs: stat.mtimeMs, size: stat.size })
  }

  const toDelete = new Set<string>()
  if (cutoff) {
    for (const artifact of artifacts) {
      if (artifact.mtimeMs < cutoff) toDelete.add(artifact.path)
    }
  }

  if (XIAOHONGSHU_DEBUG_MAX_BYTES > 0) {
    let retainedBytes = artifacts
      .filter((artifact) => !toDelete.has(artifact.path))
      .reduce((total, artifact) => total + artifact.size, 0)
    for (const artifact of artifacts
      .filter((item) => !toDelete.has(item.path))
      .sort((left, right) => left.mtimeMs - right.mtimeMs)) {
      if (retainedBytes <= XIAOHONGSHU_DEBUG_MAX_BYTES) break
      toDelete.add(artifact.path)
      retainedBytes -= artifact.size
    }
  }

  let bytesFreed = 0
  for (const artifact of artifacts) {
    if (!toDelete.has(artifact.path)) continue
    try {
      fs.unlinkSync(artifact.path)
      bytesFreed += artifact.size
    } catch (error: unknown) {
      logger.warn("XIAOHONGSHU", "清理调试工件失败", {
        path: artifact.path,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return { deleted: toDelete.size, bytesFreed }
}

export function createXiaohongshuPublishLock(): void {
  ensureDir(path.dirname(XIAOHONGSHU_PUBLISH_LOCK_FILE))
  fs.writeFileSync(XIAOHONGSHU_PUBLISH_LOCK_FILE, new Date().toISOString(), "utf8")
}

export function removeXiaohongshuPublishLock(): void {
  try {
    fs.unlinkSync(XIAOHONGSHU_PUBLISH_LOCK_FILE)
  } catch (error: unknown) {
    const nodeError = error as NodeJS.ErrnoException
    if (nodeError.code !== "ENOENT") throw error
  }
}

// ── 封面缓存（SQLite） ────────────────────────────────────────────────────────

export function generateCacheKey(title: string, style: string, color: string): string {
  return crypto.createHash("md5").update(`${title}|${style}|${color}`).digest("hex")
}

export function getCachedImage(cacheKey: string): ReturnType<typeof getCoverCache> {
  return getCoverCache(cacheKey)
}

export function cacheImage(cacheKey: string, imageUrl: string, metadata: Record<string, unknown>): void {
  setCoverCache(cacheKey, imageUrl, metadata)
}

// ── 封面历史（SQLite） ────────────────────────────────────────────────────────

export function loadHistory(): ReturnType<typeof listCoverHistory> {
  return listCoverHistory()
}

export function saveHistory(_history: unknown[]): void {
  // 已由 SQLite 管理，保留签名兼容旧调用
  void _history
}

export function addToHistory(
  title: string,
  style: string,
  color: string,
  provider: string,
  imageUrl: string,
  cacheKey: string,
) {
  return addCoverHistory(title, style, color, provider, imageUrl, cacheKey)
}

// ── 图片元数据（SQLite） ──────────────────────────────────────────────────────

export function addImageToLibrary(
  imageUrl: string,
  title: string,
  category: string,
  tags: string[],
  provider: string,
) {
  return dbAddImage(imageUrl, title, category, tags, provider)
}

// ── 封面图生成辅助 ────────────────────────────────────────────────────────────

export function generatePlaceholderCover(title: string, style: string, color: string): string {
  const colorMap: Record<string, string> = {
    matcha: "#078a52",
    slushie: "#3bd3fd",
    lemon: "#fbbd41",
    ube: "#43089f",
    pomegranate: "#fc7981",
    blueberry: "#01418d",
  }
  const bgColor = colorMap[color] || "#078a52"
  const stylePatterns: Record<string, string> = {
    modern: `<rect x="0" y="0" width="1200" height="630" fill="${bgColor}"/><circle cx="600" cy="315" r="200" fill="rgba(255,255,255,0.1)"/>`,
    minimalist: `<rect x="0" y="0" width="1200" height="630" fill="${bgColor}"/><line x1="100" y1="100" x2="1100" y2="100" stroke="white" stroke-width="2"/>`,
    gradient: `<defs><linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" style="stop-color:${bgColor};stop-opacity:1" /><stop offset="100%" style="stop-color:rgba(255,255,255,0.3);stop-opacity:1" /></linearGradient></defs><rect x="0" y="0" width="1200" height="630" fill="url(#grad)"/>`,
    illustration: `<rect x="0" y="0" width="1200" height="630" fill="${bgColor}"/><circle cx="200" cy="200" r="80" fill="rgba(255,255,255,0.2)"/><circle cx="1000" cy="500" r="120" fill="rgba(255,255,255,0.15)"/>`,
    photography: `<rect x="0" y="0" width="1200" height="630" fill="${bgColor}"/><rect x="50" y="50" width="1100" height="530" fill="none" stroke="white" stroke-width="3"/>`,
    abstract: `<rect x="0" y="0" width="1200" height="630" fill="${bgColor}"/><polygon points="600,100 1100,400 600,630 100,400" fill="rgba(255,255,255,0.1)"/>`,
  }
  const pattern = stylePatterns[style] || stylePatterns.modern
  const truncated = title.length > 30 ? title.substring(0, 27) + "..." : title
  return `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
    <defs><style>.tt{font-family:'Roobert',Arial,sans-serif;font-size:48px;font-weight:600;fill:white;text-anchor:middle}</style></defs>
    ${pattern}
    <text x="600" y="280" class="tt">${truncated}</text>
  </svg>`
}

export async function generateWithDallE(prompt: string, apiKey: string): Promise<string> {
  const body = { model: "dall-e-3", prompt, n: 1, size: "1792x1024", quality: "hd", style: "vivid" }
  const key = apiKey || (SERVER_AI_CONFIG.coverApiKey as string)
  if (!key && !inBrowserModelSession()) throw new Error("OpenAI API key not configured. 请前往「AI 配置」页面设置。")
  const data = inBrowserModelSession()
    ? await browserModelJson<{ data?: Array<{ url: string }> }>(OPENAI_IMAGE_ENDPOINT, body, 180_000)
    : (await axios.post<{ data?: Array<{ url: string }> }>(OPENAI_IMAGE_ENDPOINT, body, {
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    })).data
  if (data.data?.length) return data.data[0].url
  throw new Error("No image generated by DALL-E")
}

export async function generateWithSiliconFlow(prompt: string, apiKey: string, model: string): Promise<string> {
  const key = apiKey || (SERVER_AI_CONFIG.siliconflowApiKey as string)
  if (!key) throw new Error("SiliconFlow API key not configured. 请前往「AI 配置」页面设置。")
  const baseUrl = SERVER_AI_CONFIG.siliconflowBaseUrl as string
  const modelId = model || (SERVER_AI_CONFIG.siliconflowModel as string)
  const response = await axios.post(
    `${baseUrl}/images/generations`,
    {
      model: modelId,
      prompt,
      image_size: "1024x576",
      batch_size: 1,
      num_inference_steps: 30,
      guidance_scale: 8.5,
    },
    { headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" } },
  )
  if (response.data.images?.length > 0) return response.data.images[0].url
  throw new Error("No image generated by SiliconFlow")
}

export async function generateWithQwenEdit(
  prompt: string,
  apiKey: string,
  baseImageBuffer: Buffer,
  baseImageType: string,
): Promise<string> {
  const key = apiKey || (SERVER_AI_CONFIG.siliconflowApiKey as string)
  if (!key) throw new Error("SiliconFlow API key not configured. 请前往「AI 配置」页面设置。")

  const formData = new FormData()
  formData.append("model", "Qwen/Qwen-Image-Edit-2509")
  formData.append("prompt", prompt)
  formData.append("size", "1024x1024")
  formData.append("n", "1")

  if (baseImageBuffer) {
    // Node.js Buffer 与 DOM Blob 类型冲突，运行时正确处理
    const blob = new Blob([baseImageBuffer as unknown as BlobPart], { type: baseImageType || "image/png" })
    formData.append("image", blob, "base.png")
  }

  const response = await fetch(`${SERVER_AI_CONFIG.siliconflowBaseUrl}/images/edits`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: formData,
  })

  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: { message?: string } }).error?.message || `Qwen Image Edit error: ${response.status}`)
  }

  const data = await response.json()
  if ((data as { data?: Array<{ url: string }> }).data?.[0]?.url)
    return (data as { data: Array<{ url: string }> }).data[0].url
  if ((data as { images?: Array<{ url: string }> }).images?.[0]?.url)
    return (data as { images: Array<{ url: string }> }).images[0].url
  throw new Error("No image returned by Qwen Image Edit")
}

// ── 发布草稿（存储改走 SQLite） ───────────────────────────────────────────────

export function generateDraftFile(title: string, content: string, coverImage: string) {
  return addPublishHistory(title, content, coverImage)
}
