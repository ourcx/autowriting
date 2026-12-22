/**
 * 统一生图引擎（封面生成 + 文章正文配图 + 图片精修共享）
 *
 * 已接入并统一抽象的生图提供商：
 * - dashscope   : 阿里云百炼 / 通义万相（wan2.6-t2i / wanx2.1-t2i-turbo / qwen-image）
 * - doubao      : 火山方舟 / 豆包 Seedream（3.0 / 4.0）
 * - zhipu       : 智谱 GLM-Image / CogView-4 / CogView-3-Flash
 * - siliconflow : Kwai-Kolors/Kolors
 * - z-image     : Tongyi-MAI/Z-Image
 * - flux-schnell / flux-dev / flux-pro : SiliconFlow FLUX.1 系列
 * - qwen-edit   : SiliconFlow Qwen-Image-Edit 精修
 * - gpt-image   : OpenAI GPT Image（支持服务端直连 + 浏览器中继回退）
 * - openai      : OpenAI DALL-E 3
 * - openrouter  : OpenRouter 生图（GPT Image 2 等）
 * - openai-compat : 自定义 OpenAI 兼容 /images/generations 端点
 * - stability   : Stability AI SD3
 * - local       : 免费本地 SVG 占位图
 */

import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import axios from "axios"
import sharp from "sharp"
import { UPLOAD_DIR } from "./config.ts"
import { addUploadedImage } from "./db.ts"
import { browserModelJson, inBrowserModelSession } from "./browserModel.ts"
import { isStabilityCoverEndpoint } from "../shared/browserModel.ts"
import { IMAGE_PROVIDER_CATALOG, type PlatformImageProvider } from "../shared/platformAiConfig.ts"
import { isImageProviderConfigured } from "./aiPlatformConfig.ts"
import { generatePlaceholderCover, generateWithDallE, generateWithQwenEdit } from "./utils/public.ts"
import { generateWithDoubao } from "./utils/doubaoImage.ts"
import { generateOfficialImage } from "./utils/openaiImage.ts"
import { generateOpenRouterCoverPrompt } from "./utils/coverPrompt.ts"
import { openRouterForbiddenMessage } from "./utils/openrouterError.ts"
import { resolveOpenRouterApiKey, resolveZhipuApiKey } from "./utils/providerKeys.ts"
import { fetchPublicUrl } from "./utils/networkPolicy.ts"
import { logger } from "./logger.ts"
import type { AIConfig } from "./types.ts"

export type ImagePurpose = "cover" | "article_inline" | "edit"

export interface UnifiedImageRequest {
  prompt: string
  purpose: ImagePurpose
  provider?: PlatformImageProvider
  model?: string
  config: AIConfig
  title?: string
  style?: string
  color?: string
  baseImageBuffer?: Buffer
  baseImageType?: string
  signal?: AbortSignal
}

export interface UnifiedImageResult {
  provider: PlatformImageProvider
  model: string
  imageUrl: string
  buffer?: Buffer
  mimeType: string
}

export class ImageGenerationError extends Error {
  readonly status: number
  constructor(message: string, status = 500) {
    super(message)
    this.name = "ImageGenerationError"
    this.status = status
  }
}

const SILICONFLOW_MODEL_MAP: Partial<Record<PlatformImageProvider, string>> = {
  "z-image": "Tongyi-MAI/Z-Image",
  "flux-schnell": "black-forest-labs/FLUX.1-schnell",
  "flux-dev": "black-forest-labs/FLUX.1-dev",
  "flux-pro": "black-forest-labs/FLUX.1-pro",
}

export function resolveSiliconFlowImageParams(provider: PlatformImageProvider, config: AIConfig, overrideModel?: string) {
  const model = overrideModel?.trim()
    || SILICONFLOW_MODEL_MAP[provider]
    || String(config.siliconflowModel || "Kwai-Kolors/Kolors").trim()
  const baseUrl = String(config.siliconflowBaseUrl || "https://api.siliconflow.cn/v1").replace(/\/+$/, "")
  const isSchnell = model.toLowerCase().includes("schnell")
  return {
    model,
    baseUrl,
    steps: isSchnell ? 4 : 28,
    guidanceScale: isSchnell ? 3.5 : 7.5,
  }
}

export function buildDashScopeImagePayload(prompt: string, model: string, purpose: ImagePurpose) {
  const size = purpose === "cover" ? "1440*640" : "1280*720"
  return {
    model: model || "wanx2.1-t2i-turbo",
    input: { prompt: prompt.slice(0, 800) },
    parameters: {
      size,
      n: 1,
      prompt_extend: true,
      watermark: false,
    },
  }
}

export function resolveZhipuImagePayload(prompt: string, model: string, purpose: ImagePurpose) {
  const effectiveModel = (model || "glm-image").trim()
  const isGlmImage = effectiveModel === "glm-image"
  const size = isGlmImage ? "1728x960" : (purpose === "cover" ? "1440x720" : "1344x768")
  return {
    model: effectiveModel,
    prompt: prompt.slice(0, 1000),
    size,
  }
}

/** 为正文自动配图挑选最佳已就绪生图引擎 */
export function resolveBestInlineImageProvider(config: AIConfig, explicit?: PlatformImageProvider): PlatformImageProvider | null {
  const candidates: Array<PlatformImageProvider | undefined> = [
    explicit,
    config.inlineImageProvider as PlatformImageProvider | undefined,
    config.coverProvider as PlatformImageProvider | undefined,
    ...IMAGE_PROVIDER_CATALOG.filter(item => item.supportsInline && item.domestic).map(item => item.id),
    ...IMAGE_PROVIDER_CATALOG.filter(item => item.supportsInline && !item.domestic).map(item => item.id),
  ]
  for (const candidate of candidates) {
    if (!candidate || candidate === "local" || candidate === "qwen-edit") continue
    const meta = IMAGE_PROVIDER_CATALOG.find(item => item.id === candidate)
    if (!meta?.supportsInline) continue
    if (isImageProviderConfigured(candidate, config)) return candidate
  }
  return null
}

async function generateWithDashScope(
  prompt: string,
  config: AIConfig,
  purpose: ImagePurpose,
  overrideModel?: string,
  signal?: AbortSignal,
): Promise<UnifiedImageResult> {
  const apiKey = String(config.dashscopeApiKey || "").trim()
  if (!apiKey) throw new ImageGenerationError("平台尚未配置阿里云百炼 DashScope API Key，请联系管理员", 400)
  const baseUrl = String(config.dashscopeBaseUrl || "https://dashscope.aliyuncs.com").replace(/\/+$/, "")
  const model = (overrideModel || String(config.dashscopeModel || "wanx2.1-t2i-turbo")).trim()
  const payload = buildDashScopeImagePayload(prompt, model, purpose)

  const submitResp = await axios.post<{
    output?: { task_id?: string; task_status?: string; results?: Array<{ url?: string }> }
    message?: string
  }>(
    `${baseUrl}/api/v1/services/aigc/text2image/image-synthesis`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-DashScope-Async": "enable",
      },
      timeout: 30_000,
      signal,
    },
  )

  const directUrl = submitResp.data?.output?.results?.[0]?.url
  if (directUrl) {
    return { provider: "dashscope", model, imageUrl: directUrl, mimeType: "image/png" }
  }

  const taskId = submitResp.data?.output?.task_id
  if (!taskId) {
    throw new ImageGenerationError(submitResp.data?.message || "通义万相未返回任务 ID", 502)
  }

  // 轮询异步生成任务（最多约 90 秒）
  for (let attempt = 0; attempt < 45; attempt++) {
    signal?.throwIfAborted()
    await new Promise(resolve => setTimeout(resolve, 2000))
    signal?.throwIfAborted()
    const pollResp = await axios.get<{
      output?: { task_status?: string; results?: Array<{ url?: string }>; message?: string }
    }>(`${baseUrl}/api/v1/tasks/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 15_000,
      signal,
    })
    const status = pollResp.data?.output?.task_status
    if (status === "SUCCEEDED") {
      const resultUrl = pollResp.data?.output?.results?.[0]?.url
      if (!resultUrl) throw new ImageGenerationError("通义万相任务完成但未返回图片链接", 502)
      return { provider: "dashscope", model, imageUrl: resultUrl, mimeType: "image/png" }
    }
    if (status === "FAILED" || status === "CANCELED") {
      throw new ImageGenerationError(pollResp.data?.output?.message || `通义万相生图失败（${status}）`, 502)
    }
  }
  throw new ImageGenerationError("通义万相生图超时，请稍后重试", 504)
}

async function generateWithSiliconFlowAdapter(
  provider: PlatformImageProvider,
  prompt: string,
  config: AIConfig,
  purpose: ImagePurpose,
  overrideModel?: string,
  signal?: AbortSignal,
): Promise<UnifiedImageResult> {
  const apiKey = String(config.siliconflowApiKey || "").trim()
  if (!apiKey) throw new ImageGenerationError("平台尚未配置 SiliconFlow API Key，请联系管理员", 400)
  const { model, baseUrl, steps, guidanceScale } = resolveSiliconFlowImageParams(provider, config, overrideModel)
  const imageSize = purpose === "cover" ? "1024x576" : "1024x768"
  const response = await axios.post<{
    images?: Array<{ url?: string }>
    data?: Array<{ url?: string; b64_json?: string }>
  }>(
    `${baseUrl}/images/generations`,
    {
      model,
      prompt,
      image_size: imageSize,
      batch_size: 1,
      num_inference_steps: steps,
      guidance_scale: guidanceScale,
    },
    {
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      timeout: 120_000,
      signal,
    },
  )
  const url = response.data?.images?.[0]?.url || response.data?.data?.[0]?.url
  const b64 = response.data?.data?.[0]?.b64_json
  if (url) return { provider, model, imageUrl: url, mimeType: "image/png" }
  if (b64) {
    const buffer = Buffer.from(b64, "base64")
    return { provider, model, buffer, imageUrl: `data:image/png;base64,${b64}`, mimeType: "image/png" }
  }
  throw new ImageGenerationError(`SiliconFlow (${model}) 未返回图片`, 502)
}

async function generateWithCustomOpenAICompat(
  prompt: string,
  config: AIConfig,
  purpose: ImagePurpose,
  overrideModel?: string,
  signal?: AbortSignal,
): Promise<UnifiedImageResult> {
  const baseUrl = String(config.customImageBaseUrl || "").trim().replace(/\/+$/, "")
  const apiKey = String(config.customImageApiKey || "").trim()
  const model = (overrideModel || String(config.customImageModel || "")).trim()
  if (!baseUrl || !apiKey || !model) {
    throw new ImageGenerationError("自定义兼容生图接口未完整配置（需 Base URL、API Key 与模型名）", 400)
  }
  const size = purpose === "cover" ? "1536x1024" : "1024x1024"
  const response = await axios.post<{
    data?: Array<{ url?: string; b64_json?: string }>
  }>(
    `${baseUrl}/images/generations`,
    { model, prompt, n: 1, size },
    {
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      timeout: 180_000,
      signal,
    },
  )
  const first = response.data?.data?.[0]
  if (first?.b64_json) {
    const buffer = Buffer.from(first.b64_json, "base64")
    return { provider: "openai-compat", model, buffer, imageUrl: `data:image/png;base64,${first.b64_json}`, mimeType: "image/png" }
  }
  if (first?.url) {
    return { provider: "openai-compat", model, imageUrl: first.url, mimeType: "image/png" }
  }
  throw new ImageGenerationError("自定义生图接口未返回有效图片", 502)
}

async function generateWithGptImageServerOrRelay(
  prompt: string,
  config: AIConfig,
  purpose: ImagePurpose,
  signal?: AbortSignal,
): Promise<UnifiedImageResult> {
  const model = String(config.openaiImageModel || "gpt-image-1").trim()
  const apiKey = String(config.coverApiKey || config.articleApiKey || "").trim()
  const isCover = purpose === "cover"

  // 优先走浏览器会话（兼容现有浏览端直连），否则服务端直接调用 OpenAI 官方接口
  if (inBrowserModelSession()) {
    const buf = await generateOfficialImage(prompt, config, signal, isCover)
    return {
      provider: "gpt-image",
      model,
      buffer: buf,
      imageUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
      mimeType: "image/jpeg",
    }
  }

  if (!apiKey) throw new ImageGenerationError("平台尚未配置 OpenAI 生图 API Key", 400)
  const resp = await axios.post<{ data?: Array<{ b64_json?: string; url?: string }> }>(
    "https://api.openai.com/v1/images/generations",
    { model, prompt, n: 1, size: "1536x1024", quality: "medium", output_format: "jpeg" },
    {
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      timeout: 240_000,
      signal,
    },
  )
  const item = resp.data?.data?.[0]
  if (item?.b64_json) {
    const rawBuf = Buffer.from(item.b64_json, "base64")
    const img = sharp(rawBuf, { limitInputPixels: 40_000_000 })
    const out = await (isCover ? img.resize(1410, 600, { fit: "cover" }) : img.resize({ width: 1600, withoutEnlargement: true }))
      .jpeg({ quality: 90 }).toBuffer()
    return {
      provider: "gpt-image",
      model,
      buffer: out,
      imageUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
      mimeType: "image/jpeg",
    }
  }
  if (item?.url) {
    return { provider: "gpt-image", model, imageUrl: item.url, mimeType: "image/jpeg" }
  }
  throw new ImageGenerationError("OpenAI GPT Image 未返回图片", 502)
}

/** 统一生图主入口 */
export async function generateUnifiedImage(req: UnifiedImageRequest): Promise<UnifiedImageResult> {
  const { config, purpose, signal } = req
  const provider: PlatformImageProvider = req.provider
    || (purpose === "article_inline"
      ? (resolveBestInlineImageProvider(config) || "local")
      : ((config.coverProvider as PlatformImageProvider) || "local"))

  logger.debug("IMAGE-GEN", "调用统一生图引擎", { provider, purpose, model: req.model || "" })

  if (provider === "local") {
    const svg = generatePlaceholderCover(req.title || req.prompt.slice(0, 30), req.style || "minimal", req.color || "brand")
    return {
      provider: "local",
      model: "svg-local",
      imageUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
      mimeType: "image/svg+xml",
    }
  }

  if (provider === "dashscope") {
    return generateWithDashScope(req.prompt, config, purpose, req.model, signal)
  }

  if (provider === "doubao") {
    const key = String(config.doubaoApiKey || "").trim()
    const model = (req.model || String(config.doubaoModel || "")).trim()
    const baseUrl = String(config.doubaoBaseUrl || "https://ark.cn-beijing.volces.com/api/v3").trim()
    if (!key || !model) throw new ImageGenerationError("豆包方舟 API Key 或图片模型未配置，请联系管理员在管理后台配置", 400)
    const imageUrl = await generateWithDoubao(req.prompt, key, model, baseUrl)
    return { provider: "doubao", model, imageUrl, mimeType: "image/png" }
  }

  if (provider === "zhipu") {
    const zhipuKey = resolveZhipuApiKey(config, String(config.zhipuImageApiKey || ""))
    if (!zhipuKey) throw new ImageGenerationError("平台尚未配置智谱生图 API Key", 400)
    const payload = resolveZhipuImagePayload(req.prompt, req.model || String(config.zhipuImageModel || "glm-image"), purpose)
    const response = await axios.post<{ data?: Array<{ url?: string }> }>(
      "https://open.bigmodel.cn/api/paas/v4/images/generations",
      payload,
      { headers: { Authorization: `Bearer ${zhipuKey}`, "Content-Type": "application/json" }, timeout: 120_000, signal },
    )
    const imageUrl = response.data?.data?.[0]?.url
    if (!imageUrl) throw new ImageGenerationError("智谱生图未返回图片 URL", 502)
    return { provider: "zhipu", model: payload.model, imageUrl, mimeType: "image/png" }
  }

  if (provider === "siliconflow" || provider === "z-image" || provider === "flux-schnell" || provider === "flux-dev" || provider === "flux-pro") {
    return generateWithSiliconFlowAdapter(provider, req.prompt, config, purpose, req.model, signal)
  }

  if (provider === "qwen-edit") {
    const sfKey = String(config.siliconflowApiKey || "").trim()
    if (!sfKey) throw new ImageGenerationError("平台尚未配置 SiliconFlow API Key", 400)
    if (!req.baseImageBuffer) throw new ImageGenerationError("Qwen 图片编辑需要先选择或生成一张基础封面", 400)
    const imageUrl = await generateWithQwenEdit(req.prompt, sfKey, req.baseImageBuffer, req.baseImageType || "image/png")
    return { provider: "qwen-edit", model: "Qwen/Qwen-Image-Edit-2509", imageUrl, mimeType: "image/png" }
  }

  if (provider === "gpt-image") {
    return generateWithGptImageServerOrRelay(req.prompt, config, purpose, signal)
  }

  if (provider === "openai") {
    const key = String(config.coverApiKey || config.articleApiKey || "").trim()
    if (!key && !inBrowserModelSession()) throw new ImageGenerationError("平台尚未配置 OpenAI API Key", 400)
    const imageUrl = await generateWithDallE(req.prompt, key)
    return { provider: "openai", model: "dall-e-3", imageUrl, mimeType: "image/png" }
  }

  if (provider === "openrouter") {
    const openrouterKey = resolveOpenRouterApiKey(config, String(config.openrouterApiKey || ""))
    if (!openrouterKey || openrouterKey.length > 512 || /[\r\n]/.test(openrouterKey)) {
      throw new ImageGenerationError("OpenRouter API Key 未配置或格式不正确，请联系管理员在管理后台配置", 400)
    }
    const model = (req.model || String(config.openrouterImageModel || "openai/gpt-image-2")).trim()
    const finalPrompt = purpose === "cover" && req.title ? generateOpenRouterCoverPrompt(req.title) : req.prompt
    let response
    try {
      response = await axios.post<{ data?: Array<{ b64_json?: string; url?: string }> }>(
        "https://openrouter.ai/api/v1/images",
        { model, prompt: finalPrompt, aspect_ratio: purpose === "cover" ? "21:9" : "16:9", n: 1 },
        { headers: { Authorization: `Bearer ${openrouterKey}`, "Content-Type": "application/json" }, timeout: 180_000, signal },
      )
    } catch (error: unknown) {
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        throw new ImageGenerationError(openRouterForbiddenMessage(error.response.data), 403)
      }
      throw error
    }
    const encoded = response.data?.data?.[0]?.b64_json
    if (typeof encoded === "string" && encoded) {
      const rawBuf = Buffer.from(encoded, "base64")
      const processed = purpose === "cover"
        ? await sharp(rawBuf, { limitInputPixels: 40_000_000 }).resize(1410, 600, { fit: "cover", position: "centre" }).png().toBuffer()
        : rawBuf
      return {
        provider: "openrouter",
        model,
        buffer: processed,
        imageUrl: `data:image/png;base64,${processed.toString("base64")}`,
        mimeType: "image/png",
      }
    }
    const remoteUrl = response.data?.data?.[0]?.url
    if (remoteUrl) return { provider: "openrouter", model, imageUrl: remoteUrl, mimeType: "image/png" }
    throw new ImageGenerationError("OpenRouter 未返回图片", 502)
  }

  if (provider === "openai-compat") {
    return generateWithCustomOpenAICompat(req.prompt, config, purpose, req.model, signal)
  }

  if (provider === "stability") {
    const apiKey = String(config.stabilityApiKey || config.coverApiKey || "").trim()
    if (!apiKey) throw new ImageGenerationError("平台尚未配置 Stability AI Key", 400)
    const baseUrl = String(config.stabilityBaseUrl || "https://api.stability.ai/v1").replace(/\/+$/, "")
    const url = `${baseUrl}/text-to-image/v1/engines/${process.env.STABILITY_ENGINE || "stable-diffusion-3-large"}/text-to-image`
    const body = { text_prompts: [{ text: req.prompt, weight: 1 }], cfg_scale: 7, height: 640, width: 1216, samples: 1, steps: 30 }
    type StabilityImage = { artifacts?: Array<{ base64: string }> }
    const data = inBrowserModelSession() && isStabilityCoverEndpoint(url)
      ? await browserModelJson<StabilityImage>(url, body, 180_000)
      : (await axios.post<StabilityImage>(url, body, {
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
        timeout: 120_000,
        signal,
      })).data
    if (!data.artifacts?.length) throw new ImageGenerationError("Stability AI 未返回图片", 502)
    const buffer = Buffer.from(data.artifacts[0].base64, "base64")
    return {
      provider: "stability",
      model: process.env.STABILITY_ENGINE || "stable-diffusion-3-large",
      buffer,
      imageUrl: `data:image/png;base64,${data.artifacts[0].base64}`,
      mimeType: "image/png",
    }
  }

  throw new ImageGenerationError(`未知的生图服务商：${String(provider)}`, 400)
}

/** 将统一生图结果规范化为二进制 Buffer（供正文配图落盘和裁剪使用） */
export async function imageResultToBuffer(result: UnifiedImageResult, signal?: AbortSignal): Promise<Buffer> {
  if (result.buffer) return result.buffer
  if (result.imageUrl.startsWith("data:")) {
    const match = result.imageUrl.match(/^data:[^;]+;base64,(.+)$/)
    if (!match) throw new ImageGenerationError("生图返回了无效的 Base64 数据", 502)
    return Buffer.from(match[1], "base64")
  }
  const response = await fetchPublicUrl(result.imageUrl, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    headers: { Accept: "image/*", "User-Agent": "Mozilla/5.0" },
  })
  const arrayBuf = await response.arrayBuffer()
  return Buffer.from(arrayBuf)
}

/**
 * 将生成的封面图落盘到 UPLOAD_DIR 并登记到 uploaded_images（可选绑定 articleId），
 * 返回短且永久有效的站内路径 `/api/images/uploads/<filename>`，避免：
 * 1) 几 MB 的 base64 data URL 撑爆前端 localStorage 导致发布页丢失封面；
 * 2) 第三方云厂商临时签名链接过期后无法上传到微信。
 */
export async function persistGeneratedCoverFile(
  result: UnifiedImageResult,
  options: { title: string; articleId?: string },
  signal?: AbortSignal,
): Promise<string> {
  if (result.provider === "local" || result.imageUrl.startsWith("data:image/svg")) {
    return result.imageUrl
  }
  if (result.imageUrl.startsWith("/api/images/uploads/")) {
    return result.imageUrl
  }
  try {
    const rawBuffer = await imageResultToBuffer(result, signal)
    let outputBuffer = rawBuffer
    let ext = "jpg"
    let mimeType = "image/jpeg"
    try {
      outputBuffer = await sharp(rawBuffer, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality: 90, mozjpeg: true })
        .toBuffer()
    } catch {
      if (result.mimeType.includes("png")) {
        ext = "png"
        mimeType = "image/png"
      } else if (result.mimeType.includes("webp")) {
        ext = "webp"
        mimeType = "image/webp"
      }
    }

    const id = randomUUID()
    const filename = `${Date.now()}-${id.slice(0, 8)}.${ext}`
    await fs.mkdir(UPLOAD_DIR, { recursive: true })
    const targetPath = path.join(UPLOAD_DIR, filename)
    await fs.writeFile(targetPath, outputBuffer, { flag: "wx" })

    const safeTitle = String(options.title || "cover")
      .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "cover"
    const normalizedArticleId = typeof options.articleId === "string" && options.articleId.trim() && !options.articleId.startsWith("local:")
      ? options.articleId.trim()
      : null

    try {
      addUploadedImage({
        id,
        filename,
        originalName: `cover-${safeTitle}.${ext}`,
        mimeType,
        size: outputBuffer.length,
        articleId: normalizedArticleId,
      })
    } catch (dbErr) {
      await fs.unlink(targetPath).catch(() => {})
      throw dbErr
    }
    return `/api/images/uploads/${filename}`
  } catch (err) {
    logger.warn("COVERS", "封面落盘到本地图片目录失败，回退使用原始地址", {
      provider: result.provider,
      error: err instanceof Error ? err.message : String(err),
    })
    return result.imageUrl
  }
}
