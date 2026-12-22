/**
 * 封面路由：单张生成、批量生成、历史管理、缓存统计
 * 全部收口至统一生图引擎 web/server/imageGeneration.ts
 */
import { Router } from "express"
import axios from "axios"
import {
  generateCacheKey, getCachedImage, cacheImage,
  loadHistory, addToHistory,
  addImageToLibrary,
  generatePrompt, generatePlaceholderCover,
} from "../utils"
import { deleteCoverHistory, clearCoverHistory, getCoverCacheCount } from "../db.js"
import { mapWithConcurrency } from "../utils/concurrency.ts"
import { authMiddleware } from "../authMiddleware.ts"
import { logger } from "../logger.ts"
import { resolveEffectiveAIConfig } from "../aiPlatformConfig.ts"
import { generateUnifiedImage, ImageGenerationError, persistGeneratedCoverFile } from "../imageGeneration.ts"
import type { PlatformImageProvider } from "../../shared/platformAiConfig.ts"
import type { AuthedRequest } from "../types.ts"

const router = Router()
router.use([
  "/generate-cover",
  "/generate-covers-batch",
  "/cover-history",
  "/cover-history/:id",
  "/cache-stats",
], authMiddleware)

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorDetail(error: unknown): string {
  if (axios.isAxiosError(error) && error.response?.data) {
    return JSON.stringify(error.response.data)
  }
  return errorMessage(error)
}

async function resolveBaseImage(baseImageUrl?: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!baseImageUrl) return null
  if (baseImageUrl.startsWith("data:")) {
    const match = baseImageUrl.match(/^data:([^;]+);base64,(.+)$/)
    if (match) return { mimeType: match[1], buffer: Buffer.from(match[2], "base64") }
    return null
  }
  const resp = await axios.get<ArrayBuffer>(baseImageUrl, { responseType: "arraybuffer", timeout: 20_000 })
  return {
    buffer: Buffer.from(resp.data),
    mimeType: String(resp.headers["content-type"] || "image/png"),
  }
}

// ── POST /api/generate-cover ──────────────────────────────────────────────────

router.post("/generate-cover", async (req, res) => {
  try {
    const { title, content, style, color, provider: reqProvider, model: reqModel, aiConfig, customPrompt, baseImageUrl, articleId } = req.body
    if (!title) return res.status(400).json({ error: "标题不能为空" })

    const authed = req as AuthedRequest
    const cfg = resolveEffectiveAIConfig({ role: authed.user?.role, requestConfig: aiConfig })
    const provider = (reqProvider || cfg.coverProvider || "local") as PlatformImageProvider
    const coverUserId = authed.user?.id || ""

    const providerCacheKey = provider === "gpt-image"
      ? `official:${cfg.openaiImageModel}|user:${coverUserId}`
      : provider === "doubao"
        ? `${provider}:${reqModel || cfg.doubaoModel}`
        : provider === "dashscope"
          ? `${provider}:${reqModel || cfg.dashscopeModel}`
          : provider === "zhipu"
            ? `${provider}:${reqModel || cfg.zhipuImageModel}`
            : provider === "openrouter"
              ? `openrouter:${reqModel || cfg.openrouterImageModel}:v1`
              : provider

    const cacheKey = provider === "openrouter"
      ? generateCacheKey(String(title).trim(), "fixed", `${providerCacheKey}|user:${coverUserId}`)
      : generateCacheKey(title, style, `${color}|${providerCacheKey}`)

    if (!customPrompt && provider !== "qwen-edit") {
      const cached = getCachedImage(cacheKey)
      if (cached) {
        if (provider !== "local" && cached.imageUrl?.startsWith("data:image/svg")) {
          logger.debug("COVERS", "跳过旧 SVG 缓存，重新生成", { provider })
        } else {
          const historyItem = addToHistory(title, style, color, provider, cached.imageUrl, cacheKey)
          return res.json({ imageUrl: cached.imageUrl, cached: true, historyId: historyItem.id, provider })
        }
      }
    }

    const baseImage = provider === "qwen-edit" ? await resolveBaseImage(baseImageUrl) : null
    const finalPrompt = customPrompt || generatePrompt(title, content, style, color)

    const result = await generateUnifiedImage({
      prompt: finalPrompt,
      purpose: provider === "qwen-edit" ? "edit" : "cover",
      provider,
      model: typeof reqModel === "string" ? reqModel : undefined,
      config: cfg,
      title,
      style,
      color,
      baseImageBuffer: baseImage?.buffer,
      baseImageType: baseImage?.mimeType,
    })

    const persistedImageUrl = await persistGeneratedCoverFile(result, {
      title: String(title),
      articleId: typeof articleId === "string" ? articleId : undefined,
    })

    if (provider !== "qwen-edit") {
      cacheImage(cacheKey, persistedImageUrl, { title, style, color, provider: result.provider, model: result.model })
    }
    const historyItem = addToHistory(title, style, color, result.provider, persistedImageUrl, cacheKey)
    addImageToLibrary(persistedImageUrl, title, "cover", [style, color].filter(Boolean), result.provider)
    return res.json({ imageUrl: persistedImageUrl, historyId: historyItem.id, provider: result.provider, model: result.model })
  } catch (error: unknown) {
    if (error instanceof ImageGenerationError) {
      logger.warn("COVERS", "封面生成被拒或配置缺失", { status: error.status, error: error.message })
      return res.status(error.status).json({ error: error.message })
    }
    const detail = errorDetail(error)
    logger.error("COVERS", "封面生成失败", { error: detail })
    res.status(500).json({ error: detail || "封面生成失败，请检查生图配置和网络连接" })
  }
})

// ── POST /api/generate-covers-batch ──────────────────────────────────────────

router.post("/generate-covers-batch", async (req, res) => {
  try {
    const { covers, provider: reqProvider, model: reqModel } = req.body
    if (!Array.isArray(covers) || covers.length === 0) return res.status(400).json({ error: "封面列表不能为空" })
    if (covers.length > 10) return res.status(400).json({ error: "单次最多生成 10 个封面" })

    const authed = req as AuthedRequest
    const cfg = resolveEffectiveAIConfig({ role: authed.user?.role })
    const provider = (reqProvider || cfg.coverProvider || "local") as PlatformImageProvider

    const outcomes = await mapWithConcurrency(covers, 3, async (cover, i) => {
      try {
        const { title, content, style, color } = cover
        if (!title) return { error: { index: i, error: "标题不能为空" } }

        const cacheKey = generateCacheKey(title, style, `${color}|${provider}`)
        const cached = getCachedImage(cacheKey)
        if (cached) {
          const h = addToHistory(title, style, color, provider, cached.imageUrl, cacheKey)
          return { result: { index: i, title, imageUrl: cached.imageUrl, cached: true, historyId: h.id } }
        }

        try {
          const prompt = generatePrompt(title, content || "", style, color)
          const generated = await generateUnifiedImage({
            prompt,
            purpose: "cover",
            provider,
            model: typeof reqModel === "string" ? reqModel : undefined,
            config: cfg,
            title,
            style,
            color,
          })
          const persistedImageUrl = await persistGeneratedCoverFile(generated, { title: String(title) })
          cacheImage(cacheKey, persistedImageUrl, { title, style, color, provider: generated.provider, model: generated.model })
          const h = addToHistory(title, style, color, generated.provider, persistedImageUrl, cacheKey)
          addImageToLibrary(persistedImageUrl, title, "cover", [style, color].filter(Boolean), generated.provider)
          return { result: { index: i, title, imageUrl: persistedImageUrl, cached: false, historyId: h.id } }
        } catch (error: unknown) {
          if (provider === "local") throw error
          logger.warn("COVERS", "批量生成封面失败，回退到本地 SVG 占位", { provider, title, error: errorMessage(error) })
          const svg = generatePlaceholderCover(title, style, color)
          const imageUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
          cacheImage(cacheKey, imageUrl, { title, style, color, provider: "local" })
          const h = addToHistory(title, style, color, "local", imageUrl, cacheKey)
          return { result: { index: i, title, imageUrl, cached: false, historyId: h.id, warning: `${provider} 生图失败，已回退本地占位封面` } }
        }
      } catch (error: unknown) {
        return { error: { index: i, error: errorMessage(error) } }
      }
    })

    const results = outcomes.flatMap(outcome => (outcome.result ? [outcome.result] : []))
    const errors = outcomes.flatMap(outcome => (outcome.error ? [outcome.error] : []))
    res.json({ success: true, results, errors: errors.length > 0 ? errors : undefined, total: covers.length, succeeded: results.length, failed: errors.length })
  } catch (error: unknown) {
    logger.error("COVERS", "批量生成封面失败", { error: errorMessage(error) })
    res.status(500).json({ error: errorMessage(error) })
  }
})

// ── GET /api/cover-history ────────────────────────────────────────────────────

router.get("/cover-history", (_req, res) => {
  try {
    res.json(loadHistory())
  } catch (error: unknown) {
    res.status(500).json({ error: errorMessage(error) })
  }
})

router.delete("/cover-history/:id", (req, res) => {
  try {
    deleteCoverHistory(req.params.id)
    res.json({ success: true })
  } catch (error: unknown) {
    res.status(500).json({ error: errorMessage(error) })
  }
})

router.delete("/cover-history", (_req, res) => {
  try {
    clearCoverHistory()
    res.json({ success: true })
  } catch (error: unknown) {
    res.status(500).json({ error: errorMessage(error) })
  }
})

router.get("/cache-stats", (_req, res) => {
  try {
    const history = loadHistory()
    const cacheCount = getCoverCacheCount()
    res.json({
      historyCount: history.length,
      cacheCount,
      cacheSize: cacheCount > 0 ? `${(cacheCount * 0.05).toFixed(2)} MB` : "0 MB",
    })
  } catch (error: unknown) {
    res.status(500).json({ error: errorMessage(error) })
  }
})

export default router
