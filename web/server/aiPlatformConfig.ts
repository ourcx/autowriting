/**
 * 平台级 AI 配置中心（服务端唯一真相源）
 *
 * 职责：
 * 1. 所有模型凭据仅由 Admin 在服务端管理，使用 AES-256-GCM 加密落盘于 SQLite settings['platform_ai_config']；
 * 2. 永远不向任何前端接口返回明文 API Key，Admin 后台仅见脱敏状态；
 * 3. 普通用户请求统一使用平台托管凭据，禁止客户端注入覆盖服务端 Key；
 * 4. 兼容旧环境变量 SERVER_AI_CONFIG 与既有单测/Admin 临时测试覆盖。
 */

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DATA_DIR, SERVER_AI_CONFIG, YUANBAO_SEARCH_ENABLED } from "./config.ts"
import { resolveModelCapabilities } from "../shared/modelCapabilities.ts"
import { getSetting, setSetting } from "./db.ts"
import { logger } from "./logger.ts"
import type { AIConfig } from "./types.ts"
import {
  DEFAULT_PLATFORM_IMAGE,
  DEFAULT_PLATFORM_QUOTA,
  DEFAULT_PLATFORM_RAG,
  DEFAULT_PLATFORM_SEARCH,
  DEFAULT_PLATFORM_WRITING,
  IMAGE_PROVIDER_CATALOG,
  PLATFORM_SECRET_KEYS,
  type ImageProviderCatalogItem,
  type PlatformAIConfigUpdateInput,
  type PlatformAIConfigView,
  type PlatformArticleProvider,
  type PlatformImageConfig,
  type PlatformImageProvider,
  type PlatformQuotaConfig,
  type PlatformRagConfig,
  type PlatformSearchConfig,
  type PlatformSecretKey,
  type PlatformSecrets,
  type PlatformWritingConfig,
  type SecretStatus,
} from "../shared/platformAiConfig.ts"

export const PLATFORM_AI_CONFIG_SETTING_KEY = "platform_ai_config"

interface EncryptedBlob {
  __enc: "aes-256-gcm-v1"
  iv: string
  tag: string
  data: string
}

interface StoredPlatformConfig {
  version: 1
  writing: PlatformWritingConfig
  image: PlatformImageConfig
  rag: PlatformRagConfig
  search: PlatformSearchConfig
  quota: PlatformQuotaConfig
  secrets: Partial<Record<PlatformSecretKey, EncryptedBlob>>
  updatedAt: string | null
}

let cachedMasterKey: Buffer | null = null

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey
  const envSeed = process.env.PLATFORM_CONFIG_SECRET || process.env.JWT_SECRET || ""
  const keyFile = path.join(DATA_DIR, ".platform-config.key")
  let fileSeed = ""
  try {
    if (fs.existsSync(keyFile)) {
      fileSeed = fs.readFileSync(keyFile, "utf8").trim()
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      fileSeed = crypto.randomBytes(32).toString("hex")
      fs.writeFileSync(keyFile, fileSeed, { encoding: "utf8", mode: 0o600 })
    }
  } catch (error) {
    logger.warn("AI-CONFIG", "读取或初始化本机加密密钥文件失败，回退环境变量派生", {
      error: error instanceof Error ? error.message : String(error),
    })
  }
  const material = `${envSeed}:${fileSeed || "autowriting-platform-fallback"}`
  cachedMasterKey = crypto.scryptSync(material, "dashy-platform-ai-config-v1", 32)
  return cachedMasterKey
}

function encryptSecret(plaintext: string): EncryptedBlob {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", getMasterKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    __enc: "aes-256-gcm-v1",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  }
}

function decryptSecret(blob: unknown): string {
  if (!blob || typeof blob !== "object") return ""
  const candidate = blob as Partial<EncryptedBlob>
  if (candidate.__enc !== "aes-256-gcm-v1" || !candidate.iv || !candidate.tag || !candidate.data) return ""
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getMasterKey(),
      Buffer.from(candidate.iv, "base64"),
    )
    decipher.setAuthTag(Buffer.from(candidate.tag, "base64"))
    const plain = Buffer.concat([
      decipher.update(Buffer.from(candidate.data, "base64")),
      decipher.final(),
    ])
    return plain.toString("utf8")
  } catch {
    return ""
  }
}

export function maskSecret(value: string): SecretStatus {
  const trimmed = value.trim()
  if (!trimmed) return { configured: false, masked: "" }
  if (trimmed.length <= 8) return { configured: true, masked: `${trimmed.slice(0, 2)}****` }
  return { configured: true, masked: `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}` }
}

function envFallbackSecrets(): PlatformSecrets {
  return {
    articleApiKey: String(SERVER_AI_CONFIG.articleApiKey || ""),
    deepseekApiKey: String(process.env.DEEPSEEK_API_KEY || ""),
    zhipuApiKey: String(SERVER_AI_CONFIG.zhipuApiKey || ""),
    maasApiKey: String(SERVER_AI_CONFIG.maasApiKey || ""),
    dashscopeApiKey: String(process.env.DASHSCOPE_API_KEY || ""),
    doubaoApiKey: String(SERVER_AI_CONFIG.doubaoApiKey || ""),
    zhipuImageApiKey: String(SERVER_AI_CONFIG.zhipuImageApiKey || ""),
    siliconflowApiKey: String(SERVER_AI_CONFIG.siliconflowApiKey || ""),
    coverApiKey: String(SERVER_AI_CONFIG.coverApiKey || ""),
    openrouterApiKey: String(SERVER_AI_CONFIG.openrouterApiKey || ""),
    customImageApiKey: String(process.env.CUSTOM_IMAGE_API_KEY || ""),
    stabilityApiKey: String(SERVER_AI_CONFIG.stabilityApiKey || ""),
    embeddingApiKey: String(SERVER_AI_CONFIG.embeddingApiKey || ""),
    searchApiKey: String(SERVER_AI_CONFIG.searchApiKey || ""),
    glmApiKey: String(SERVER_AI_CONFIG.glmApiKey || ""),
    jinaApiKey: String(SERVER_AI_CONFIG.jinaApiKey || ""),
    tikhubApiKey: String(SERVER_AI_CONFIG.tikhubApiKey || ""),
    dajialaApiKey: String(SERVER_AI_CONFIG.dajialaApiKey || ""),
  }
}

function readStoredPlatformConfig(): StoredPlatformConfig | null {
  const raw = getSetting(PLATFORM_AI_CONFIG_SETTING_KEY)
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  return raw as StoredPlatformConfig
}

function readLegacyPreferences(): Record<string, unknown> {
  const legacy = getSetting("ai-config")
  return legacy && typeof legacy === "object" && !Array.isArray(legacy)
    ? (legacy as Record<string, unknown>)
    : {}
}

function normalizeArticleProvider(value: unknown, fallback: PlatformArticleProvider): PlatformArticleProvider {
  if (value === "deepseek" || value === "zhipu" || value === "openai" || value === "openai-compat" || value === "maas") {
    return value
  }
  return fallback
}

function normalizeImageProvider(value: unknown, fallback: PlatformImageProvider): PlatformImageProvider {
  const valid = IMAGE_PROVIDER_CATALOG.some(item => item.id === value)
  return valid ? (value as PlatformImageProvider) : fallback
}

function buildBaselineDomains(): Omit<StoredPlatformConfig, "version" | "secrets" | "updatedAt"> {
  const legacy = readLegacyPreferences()
  const envProvider = normalizeArticleProvider(
    legacy.articleProvider || SERVER_AI_CONFIG.articleProvider,
    DEFAULT_PLATFORM_WRITING.articleProvider,
  )
  return {
    writing: {
      ...DEFAULT_PLATFORM_WRITING,
      articleProvider: envProvider,
      articleModel: String(legacy.articleModel || SERVER_AI_CONFIG.articleModel || DEFAULT_PLATFORM_WRITING.articleModel),
      articleBaseUrl: String(SERVER_AI_CONFIG.articleBaseUrl || DEFAULT_PLATFORM_WRITING.articleBaseUrl),
      maasBaseUrl: String(SERVER_AI_CONFIG.maasBaseUrl || DEFAULT_PLATFORM_WRITING.maasBaseUrl),
      maasUserEmail: String(SERVER_AI_CONFIG.maasUserEmail || ""),
    },
    image: {
      ...DEFAULT_PLATFORM_IMAGE,
      coverProvider: normalizeImageProvider(legacy.coverProvider || SERVER_AI_CONFIG.coverProvider, "local"),
      dashscopeBaseUrl: String(process.env.DASHSCOPE_BASE_URL || DEFAULT_PLATFORM_IMAGE.dashscopeBaseUrl),
      dashscopeModel: String(process.env.DASHSCOPE_IMAGE_MODEL || DEFAULT_PLATFORM_IMAGE.dashscopeModel),
      doubaoBaseUrl: String(SERVER_AI_CONFIG.doubaoBaseUrl || DEFAULT_PLATFORM_IMAGE.doubaoBaseUrl),
      doubaoModel: String(legacy.doubaoModel || SERVER_AI_CONFIG.doubaoModel || ""),
      siliconflowBaseUrl: String(SERVER_AI_CONFIG.siliconflowBaseUrl || DEFAULT_PLATFORM_IMAGE.siliconflowBaseUrl),
      siliconflowModel: String(legacy.siliconflowModel || SERVER_AI_CONFIG.siliconflowModel || DEFAULT_PLATFORM_IMAGE.siliconflowModel),
      openaiImageModel: String(legacy.openaiImageModel || SERVER_AI_CONFIG.openaiImageModel || DEFAULT_PLATFORM_IMAGE.openaiImageModel),
      stabilityBaseUrl: String(SERVER_AI_CONFIG.stabilityBaseUrl || DEFAULT_PLATFORM_IMAGE.stabilityBaseUrl),
    },
    rag: {
      ...DEFAULT_PLATFORM_RAG,
      embeddingBaseUrl: String(SERVER_AI_CONFIG.embeddingBaseUrl || DEFAULT_PLATFORM_RAG.embeddingBaseUrl),
      embeddingModel: String(legacy.embeddingModel || SERVER_AI_CONFIG.embeddingModel || DEFAULT_PLATFORM_RAG.embeddingModel),
      embeddingDimensions: String(legacy.embeddingDimensions ?? SERVER_AI_CONFIG.embeddingDimensions ?? ""),
      embeddingInstruction: String(legacy.embeddingInstruction ?? SERVER_AI_CONFIG.embeddingInstruction ?? ""),
      embeddingBatchSize: String(legacy.embeddingBatchSize ?? SERVER_AI_CONFIG.embeddingBatchSize ?? DEFAULT_PLATFORM_RAG.embeddingBatchSize),
      embeddingBatchDelayMs: String(legacy.embeddingBatchDelayMs ?? SERVER_AI_CONFIG.embeddingBatchDelayMs ?? DEFAULT_PLATFORM_RAG.embeddingBatchDelayMs),
      zhipuKnowledgeMode: (legacy.zhipuKnowledgeMode === "remote" || legacy.zhipuKnowledgeMode === "hybrid" || legacy.zhipuKnowledgeMode === "off")
        ? legacy.zhipuKnowledgeMode
        : DEFAULT_PLATFORM_RAG.zhipuKnowledgeMode,
      zhipuKnowledgeIds: String(legacy.zhipuKnowledgeIds ?? SERVER_AI_CONFIG.zhipuKnowledgeIds ?? ""),
      zhipuKnowledgeRecallMethod: (legacy.zhipuKnowledgeRecallMethod === "embedding" || legacy.zhipuKnowledgeRecallMethod === "keyword" || legacy.zhipuKnowledgeRecallMethod === "mixed")
        ? legacy.zhipuKnowledgeRecallMethod
        : DEFAULT_PLATFORM_RAG.zhipuKnowledgeRecallMethod,
      zhipuKnowledgeRerank: typeof legacy.zhipuKnowledgeRerank === "boolean"
        ? legacy.zhipuKnowledgeRerank
        : DEFAULT_PLATFORM_RAG.zhipuKnowledgeRerank,
    },
    search: {
      ...DEFAULT_PLATFORM_SEARCH,
      searchProvider: (legacy.searchProvider === "zhipu" || legacy.searchProvider === "serper" || legacy.searchProvider === "searxng" || legacy.searchProvider === "deepseek")
        ? legacy.searchProvider
        : (SERVER_AI_CONFIG.searchProvider === "serper" && !SERVER_AI_CONFIG.searchApiKey ? "zhipu" : DEFAULT_PLATFORM_SEARCH.searchProvider),
      searchEngine: String(legacy.searchEngine || SERVER_AI_CONFIG.searchEngine || "google"),
      searxngUrl: String(SERVER_AI_CONFIG.searxngUrl || ""),
    },
    quota: { ...DEFAULT_PLATFORM_QUOTA },
  }
}

export interface DecryptedPlatformConfig {
  writing: PlatformWritingConfig
  image: PlatformImageConfig
  rag: PlatformRagConfig
  search: PlatformSearchConfig
  quota: PlatformQuotaConfig
  secrets: PlatformSecrets
  updatedAt: string | null
}

export function getPlatformAIConfigDecrypted(): DecryptedPlatformConfig {
  const baseline = buildBaselineDomains()
  const stored = readStoredPlatformConfig()
  const envSecrets = envFallbackSecrets()
  const mergedSecrets: PlatformSecrets = { ...envSecrets }

  if (stored?.secrets) {
    for (const key of PLATFORM_SECRET_KEYS) {
      const decrypted = decryptSecret(stored.secrets[key])
      if (decrypted) mergedSecrets[key] = decrypted
    }
  }

  return {
    writing: { ...baseline.writing, ...(stored?.writing || {}) },
    image: { ...baseline.image, ...(stored?.image || {}) },
    rag: { ...baseline.rag, ...(stored?.rag || {}), allowLocalFallback: false },
    search: { ...baseline.search, ...(stored?.search || {}) },
    quota: {
      trialEnabled: stored?.quota?.trialEnabled ?? baseline.quota.trialEnabled,
      defaultTrialArticles: Math.max(0, Math.min(1000, Number(stored?.quota?.defaultTrialArticles ?? baseline.quota.defaultTrialArticles) || 0)),
    },
    secrets: mergedSecrets,
    updatedAt: stored?.updatedAt || null,
  }
}

export function getPlatformAIConfigMasked(): PlatformAIConfigView {
  const full = getPlatformAIConfigDecrypted()
  const maskedSecrets = {} as Record<PlatformSecretKey, SecretStatus>
  for (const key of PLATFORM_SECRET_KEYS) {
    maskedSecrets[key] = maskSecret(full.secrets[key])
  }
  return {
    writing: full.writing,
    image: full.image,
    rag: full.rag,
    search: full.search,
    quota: full.quota,
    secrets: maskedSecrets,
    updatedAt: full.updatedAt,
  }
}

export function savePlatformAIConfig(input: PlatformAIConfigUpdateInput): PlatformAIConfigView {
  const existingStored = readStoredPlatformConfig()
  const current = getPlatformAIConfigDecrypted()

  const nextSecretsBlob: Partial<Record<PlatformSecretKey, EncryptedBlob>> = {
    ...(existingStored?.secrets || {}),
  }

  if (Array.isArray(input.clearSecrets)) {
    for (const key of input.clearSecrets) {
      if ((PLATFORM_SECRET_KEYS as readonly string[]).includes(key)) {
        delete nextSecretsBlob[key]
      }
    }
  }

  if (input.secrets) {
    for (const key of PLATFORM_SECRET_KEYS) {
      const val = input.secrets[key]
      if (typeof val === "string" && val.trim()) {
        nextSecretsBlob[key] = encryptSecret(val.trim())
      }
    }
  }

  const nextStored: StoredPlatformConfig = {
    version: 1,
    writing: {
      ...current.writing,
      ...(input.writing || {}),
      articleProvider: normalizeArticleProvider(input.writing?.articleProvider ?? current.writing.articleProvider, current.writing.articleProvider),
    },
    image: {
      ...current.image,
      ...(input.image || {}),
      coverProvider: normalizeImageProvider(input.image?.coverProvider ?? current.image.coverProvider, current.image.coverProvider),
      inlineProvider: input.image?.inlineProvider === ""
        ? ""
        : input.image?.inlineProvider
          ? normalizeImageProvider(input.image.inlineProvider, current.image.coverProvider)
          : current.image.inlineProvider,
    },
    rag: {
      ...current.rag,
      ...(input.rag || {}),
      allowLocalFallback: false,
    },
    search: {
      ...current.search,
      ...(input.search || {}),
    },
    quota: {
      trialEnabled: input.quota?.trialEnabled ?? current.quota.trialEnabled,
      defaultTrialArticles: Math.max(
        0,
        Math.min(1000, Math.round(Number(input.quota?.defaultTrialArticles ?? current.quota.defaultTrialArticles) || 0)),
      ),
    },
    secrets: nextSecretsBlob,
    updatedAt: new Date().toISOString(),
  }

  setSetting(PLATFORM_AI_CONFIG_SETTING_KEY, nextStored)
  logger.info("AI-CONFIG", "管理员已更新平台 AI 配置", {
    articleProvider: nextStored.writing.articleProvider,
    coverProvider: nextStored.image.coverProvider,
    searchProvider: nextStored.search.searchProvider,
    defaultTrialArticles: nextStored.quota.defaultTrialArticles,
  })
  return getPlatformAIConfigMasked()
}

/** 转为现有业务模块通用的扁平 AIConfig 结构 */
export function platformConfigToFlatAIConfig(cfg: DecryptedPlatformConfig = getPlatformAIConfigDecrypted()): AIConfig {
  const dim = Number.parseInt(cfg.rag.embeddingDimensions, 10)
  const batchSize = Number.parseInt(cfg.rag.embeddingBatchSize, 10)
  const batchDelay = Number.parseInt(cfg.rag.embeddingBatchDelayMs, 10)
  const effectiveZhipu = cfg.secrets.zhipuApiKey || cfg.secrets.glmApiKey
  return {
    articleProvider: cfg.writing.articleProvider,
    articleModel: cfg.writing.articleModel,
    articleBaseUrl: cfg.writing.articleBaseUrl,
    researchModel: cfg.writing.researchModel || undefined,
    polishModel: cfg.writing.polishModel || undefined,
    harnessMode: cfg.writing.harnessMode ?? "auto",
    enableThinking: cfg.writing.enableThinking ?? true,
    articleApiKey: cfg.secrets.articleApiKey,
    deepseekApiKey: cfg.secrets.deepseekApiKey,
    zhipuApiKey: effectiveZhipu,
    glmApiKey: cfg.secrets.glmApiKey || effectiveZhipu,
    maasApiKey: cfg.secrets.maasApiKey,
    maasBaseUrl: cfg.writing.maasBaseUrl,
    maasUserEmail: cfg.writing.maasUserEmail,
    coverProvider: cfg.image.coverProvider,
    inlineImageProvider: cfg.image.inlineProvider || cfg.image.coverProvider,
    dashscopeApiKey: cfg.secrets.dashscopeApiKey,
    dashscopeBaseUrl: cfg.image.dashscopeBaseUrl,
    dashscopeModel: cfg.image.dashscopeModel,
    doubaoApiKey: cfg.secrets.doubaoApiKey,
    doubaoBaseUrl: cfg.image.doubaoBaseUrl,
    doubaoModel: cfg.image.doubaoModel,
    zhipuImageApiKey: cfg.secrets.zhipuImageApiKey || effectiveZhipu,
    zhipuImageModel: cfg.image.zhipuImageModel,
    siliconflowApiKey: cfg.secrets.siliconflowApiKey,
    siliconflowBaseUrl: cfg.image.siliconflowBaseUrl,
    siliconflowModel: cfg.image.siliconflowModel,
    coverApiKey: cfg.secrets.coverApiKey || cfg.secrets.articleApiKey,
    openaiImageModel: cfg.image.openaiImageModel,
    openrouterApiKey: cfg.secrets.openrouterApiKey,
    openrouterImageModel: cfg.image.openrouterImageModel,
    customImageApiKey: cfg.secrets.customImageApiKey,
    customImageBaseUrl: cfg.image.customImageBaseUrl,
    customImageModel: cfg.image.customImageModel,
    stabilityApiKey: cfg.secrets.stabilityApiKey,
    stabilityBaseUrl: cfg.image.stabilityBaseUrl,
    embeddingApiKey: cfg.secrets.embeddingApiKey || (cfg.rag.embeddingBaseUrl.includes("bigmodel.cn") ? effectiveZhipu : ""),
    embeddingBaseUrl: cfg.rag.embeddingBaseUrl,
    embeddingModel: cfg.rag.embeddingModel,
    embeddingDimensions: Number.isFinite(dim) && dim > 0 ? dim : undefined,
    embeddingInstruction: cfg.rag.embeddingInstruction,
    embeddingBatchSize: Number.isFinite(batchSize) && batchSize > 0 ? batchSize : 8,
    embeddingBatchDelayMs: Number.isFinite(batchDelay) && batchDelay >= 0 ? batchDelay : 300,
    allowLocalEmbeddingFallback: false,
    zhipuKnowledgeMode: cfg.rag.zhipuKnowledgeMode,
    zhipuKnowledgeIds: cfg.rag.zhipuKnowledgeIds,
    zhipuKnowledgeRecallMethod: cfg.rag.zhipuKnowledgeRecallMethod,
    zhipuKnowledgeRerank: cfg.rag.zhipuKnowledgeRerank,
    searchProvider: cfg.search.searchProvider,
    searchApiKey: cfg.secrets.searchApiKey,
    searchEngine: cfg.search.searchEngine,
    searxngUrl: cfg.search.searxngUrl,
    jinaApiKey: cfg.secrets.jinaApiKey,
    tikhubApiKey: cfg.secrets.tikhubApiKey,
    dajialaApiKey: cfg.secrets.dajialaApiKey,
  }
}

/**
 * 统一解析业务请求生效的 AI 配置：
 * - 普通用户：强制只使用 Admin 托管的平台配置，忽略客户端传来的任意密钥与地址（防止 BYOK 混乱与 SSRF）；
 * - Admin / 内部测试调用：在平台配置基础上允许显式非空字段临时覆盖（兼容连通性测试与自动化单测）。
 */
export function resolveEffectiveAIConfig(options: {
  role?: "admin" | "user"
  requestConfig?: unknown
  requestDeepSeekKey?: string
} = {}): AIConfig {
  const base = platformConfigToFlatAIConfig()
  if (options.role === "user") {
    return base
  }
  const merged: AIConfig = { ...base }
  if (options.requestConfig && typeof options.requestConfig === "object" && !Array.isArray(options.requestConfig)) {
    for (const [key, value] of Object.entries(options.requestConfig as Record<string, unknown>)) {
      if (value !== undefined && value !== null && value !== "") {
        merged[key] = value
      }
    }
  }
  if (typeof options.requestDeepSeekKey === "string" && options.requestDeepSeekKey.trim()) {
    merged.deepseekApiKey = options.requestDeepSeekKey.trim()
  }
  return merged
}

/** 按写作流水线阶段路由模型（research / draft / polish） */
export function resolveStageModelConfig(config: AIConfig, stage: "research" | "draft" | "polish"): AIConfig {
  if (stage === "research" && typeof config.researchModel === "string" && config.researchModel.trim()) {
    return { ...config, articleModel: config.researchModel.trim() }
  }
  if (stage === "polish" && typeof config.polishModel === "string" && config.polishModel.trim()) {
    return { ...config, articleModel: config.polishModel.trim() }
  }
  return config
}

export function isImageProviderConfigured(provider: PlatformImageProvider, flat: AIConfig): boolean {
  switch (provider) {
    case "local":
      return true
    case "dashscope":
      return Boolean(String(flat.dashscopeApiKey || "").trim())
    case "doubao":
      return Boolean(String(flat.doubaoApiKey || "").trim() && String(flat.doubaoModel || "").trim())
    case "zhipu":
      return Boolean(String(flat.zhipuImageApiKey || flat.zhipuApiKey || "").trim())
    case "siliconflow":
    case "z-image":
    case "flux-schnell":
    case "flux-dev":
    case "flux-pro":
    case "qwen-edit":
      return Boolean(String(flat.siliconflowApiKey || "").trim())
    case "gpt-image":
    case "openai":
      return Boolean(String(flat.coverApiKey || flat.articleApiKey || "").trim())
    case "openrouter":
      return Boolean(String(flat.openrouterApiKey || "").trim())
    case "openai-compat":
      return Boolean(String(flat.customImageBaseUrl || "").trim() && String(flat.customImageApiKey || "").trim() && String(flat.customImageModel || "").trim())
    case "stability":
      return Boolean(String(flat.stabilityApiKey || "").trim())
    default:
      return false
  }
}

export function getImageProvidersWithStatus(flat: AIConfig = platformConfigToFlatAIConfig()): ImageProviderCatalogItem[] {
  return IMAGE_PROVIDER_CATALOG.map(item => ({
    ...item,
    ready: isImageProviderConfigured(item.id, flat),
  }))
}

export function isPlatformArticleReady(flat: AIConfig = platformConfigToFlatAIConfig()): boolean {
  const provider = String(flat.articleProvider || "")
  if (provider === "deepseek") return Boolean(String(flat.deepseekApiKey || flat.articleApiKey || "").trim())
  if (provider === "maas") return Boolean(String(flat.maasApiKey || "").trim())
  if (provider === "zhipu") return Boolean(String(flat.articleApiKey || flat.zhipuApiKey || "").trim())
  return Boolean(String(flat.articleApiKey || "").trim())
}

export function getPublicPlatformStatus() {
  const decrypted = getPlatformAIConfigDecrypted()
  const flat = platformConfigToFlatAIConfig(decrypted)
  const imageProviders = getImageProvidersWithStatus(flat)
  const articleReady = isPlatformArticleReady(flat)
  const coverProvider = decrypted.image.coverProvider
  const inlineProvider = decrypted.image.inlineProvider || coverProvider
  const anyPaidImageReady = imageProviders.some(item => item.id !== "local" && item.ready)
  const articleCapabilities = resolveModelCapabilities(
    decrypted.writing.articleProvider,
    decrypted.writing.articleModel,
    decrypted.writing.articleBaseUrl,
  )

  return {
    managedByAdmin: true,
    articleProvider: decrypted.writing.articleProvider,
    articleModel: decrypted.writing.articleModel,
    articleReady,
    harnessMode: decrypted.writing.harnessMode ?? "auto",
    enableThinking: decrypted.writing.enableThinking ?? true,
    articleCapabilities,
    deepseekReady: Boolean(decrypted.secrets.deepseekApiKey),
    maasReady: Boolean(decrypted.secrets.maasApiKey),
    maasEmail: decrypted.secrets.maasApiKey ? decrypted.writing.maasUserEmail || null : null,
    openaiReady: Boolean(decrypted.secrets.articleApiKey || decrypted.secrets.coverApiKey),
    coverProvider,
    inlineImageProvider: inlineProvider,
    coverReady: coverProvider === "local" || isImageProviderConfigured(coverProvider, flat) || anyPaidImageReady,
    dashscopeReady: isImageProviderConfigured("dashscope", flat),
    doubaoReady: isImageProviderConfigured("doubao", flat),
    zhipuReady: Boolean(decrypted.secrets.zhipuApiKey || decrypted.secrets.zhipuImageApiKey),
    siliconflowReady: isImageProviderConfigured("siliconflow", flat),
    openrouterReady: isImageProviderConfigured("openrouter", flat),
    dalleReady: isImageProviderConfigured("openai", flat),
    stabilityReady: isImageProviderConfigured("stability", flat),
    customImageReady: isImageProviderConfigured("openai-compat", flat),
    ragReady: Boolean(flat.embeddingApiKey),
    searchReady: Boolean(
      (decrypted.search.searchProvider === "zhipu" && (decrypted.secrets.glmApiKey || decrypted.secrets.zhipuApiKey))
      || (decrypted.search.searchProvider === "serper" && decrypted.secrets.searchApiKey)
      || (decrypted.search.searchProvider === "deepseek" && decrypted.secrets.deepseekApiKey)
      || (decrypted.search.searchProvider === "searxng" && decrypted.search.searxngUrl),
    ),
    defaultTrialArticles: decrypted.quota.defaultTrialArticles,
    trialEnabled: decrypted.quota.trialEnabled,
    imageProviders: imageProviders.map(({ id, name, vendor, desc, domestic, supportsCover, supportsInline, supportsEdit, defaultModel, models, ready }) => ({
      id, name, vendor, desc, domestic, supportsCover, supportsInline, supportsEdit, defaultModel, models, ready: Boolean(ready),
    })),
    wechatCollectorReady: {
      yuanbao: YUANBAO_SEARCH_ENABLED,
      tikhub: Boolean(decrypted.secrets.tikhubApiKey),
      dajiala: Boolean(decrypted.secrets.dajialaApiKey),
    },
  }
}
