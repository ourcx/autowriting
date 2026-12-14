/**
 * 平台级 AI 配置共享模型（由 Admin 统一配置，按 5 大域清晰划分）
 * 供服务端配置中心、管理后台 UI 及前端能力发现共享。
 */

import type { AgentHarnessMode, ModelCapabilities } from "./modelCapabilities.ts"

export type PlatformArticleProvider = "deepseek" | "zhipu" | "openai" | "openai-compat" | "maas"

export type PlatformImageProvider =
  | "dashscope"
  | "doubao"
  | "zhipu"
  | "siliconflow"
  | "z-image"
  | "flux-schnell"
  | "flux-dev"
  | "flux-pro"
  | "qwen-edit"
  | "gpt-image"
  | "openai"
  | "openrouter"
  | "openai-compat"
  | "stability"
  | "local"

export type PlatformSearchProvider = "zhipu" | "serper" | "searxng" | "deepseek"

export interface SecretStatus {
  configured: boolean
  masked: string
}

export interface PlatformWritingConfig {
  articleProvider: PlatformArticleProvider
  articleModel: string
  articleBaseUrl: string
  /** 调研 / 素材分类 / 事实核查阶段模型（留空则跟随主力模型） */
  researchModel: string
  /** 独立审稿 / 说人话精修阶段模型（留空则跟随主力模型） */
  polishModel: string
  /** Agent Harness 执行引擎：auto（前沿模型默认原生并行工具调用）/ parallel / classic（旧 JSON 单步模式） */
  harnessMode?: AgentHarnessMode
  /** 是否在调研、视觉自检与复杂审稿阶段启用模型深度思考（DeepSeek thinking） */
  enableThinking?: boolean
  maasBaseUrl: string
  maasUserEmail: string
}

export interface PlatformImageConfig {
  coverProvider: PlatformImageProvider
  /** 正文 AI 配图默认引擎（留空则跟随封面引擎） */
  inlineProvider: PlatformImageProvider | ""
  dashscopeBaseUrl: string
  dashscopeModel: string
  doubaoBaseUrl: string
  doubaoModel: string
  zhipuImageModel: string
  siliconflowBaseUrl: string
  siliconflowModel: string
  openaiImageModel: string
  openrouterImageModel: string
  customImageBaseUrl: string
  customImageModel: string
  stabilityBaseUrl: string
}

export interface PlatformRagConfig {
  embeddingBaseUrl: string
  embeddingModel: string
  embeddingDimensions: string
  embeddingInstruction: string
  embeddingBatchSize: string
  embeddingBatchDelayMs: string
  /** 国内服务器默认关闭本地 HuggingFace 下载回退，避免持续 fetch failed */
  allowLocalFallback: boolean
  zhipuKnowledgeMode: "off" | "remote" | "hybrid"
  zhipuKnowledgeIds: string
  zhipuKnowledgeRecallMethod: "embedding" | "keyword" | "mixed"
  zhipuKnowledgeRerank: boolean
}

export interface PlatformSearchConfig {
  searchProvider: PlatformSearchProvider
  searchEngine: string
  searxngUrl: string
}

export interface PlatformQuotaConfig {
  trialEnabled: boolean
  defaultTrialArticles: number
}

export interface PlatformSecrets {
  articleApiKey: string
  deepseekApiKey: string
  zhipuApiKey: string
  maasApiKey: string
  dashscopeApiKey: string
  doubaoApiKey: string
  zhipuImageApiKey: string
  siliconflowApiKey: string
  coverApiKey: string
  openrouterApiKey: string
  customImageApiKey: string
  stabilityApiKey: string
  embeddingApiKey: string
  searchApiKey: string
  glmApiKey: string
  jinaApiKey: string
  tikhubApiKey: string
  dajialaApiKey: string
}

export type PlatformSecretKey = keyof PlatformSecrets

export const PLATFORM_SECRET_KEYS: readonly PlatformSecretKey[] = [
  "articleApiKey",
  "deepseekApiKey",
  "zhipuApiKey",
  "maasApiKey",
  "dashscopeApiKey",
  "doubaoApiKey",
  "zhipuImageApiKey",
  "siliconflowApiKey",
  "coverApiKey",
  "openrouterApiKey",
  "customImageApiKey",
  "stabilityApiKey",
  "embeddingApiKey",
  "searchApiKey",
  "glmApiKey",
  "jinaApiKey",
  "tikhubApiKey",
  "dajialaApiKey",
] as const

export interface PlatformAIConfigView {
  writing: PlatformWritingConfig
  image: PlatformImageConfig
  rag: PlatformRagConfig
  search: PlatformSearchConfig
  quota: PlatformQuotaConfig
  secrets: Record<PlatformSecretKey, SecretStatus>
  updatedAt: string | null
}

export interface PlatformAIConfigUpdateInput {
  writing?: Partial<PlatformWritingConfig>
  image?: Partial<PlatformImageConfig>
  rag?: Partial<PlatformRagConfig>
  search?: Partial<PlatformSearchConfig>
  quota?: Partial<PlatformQuotaConfig>
  secrets?: Partial<PlatformSecrets>
  clearSecrets?: PlatformSecretKey[]
}

export interface ImageProviderCatalogItem {
  id: PlatformImageProvider
  name: string
  vendor: string
  desc: string
  domestic: boolean
  supportsCover: boolean
  supportsInline: boolean
  supportsEdit: boolean
  defaultModel: string
  models: string[]
  ready?: boolean
}

export const IMAGE_PROVIDER_CATALOG: readonly ImageProviderCatalogItem[] = [
  {
    id: "dashscope",
    name: "通义万相 / 千问生图",
    vendor: "阿里云百炼 DashScope",
    desc: "国内直连稳定，中文文字与写实画质表现出色",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "wanx2.1-t2i-turbo",
    models: ["wan2.6-t2i", "wan2.5-t2i-preview", "wanx2.1-t2i-turbo", "wanx2.1-t2i-plus", "qwen-image"],
  },
  {
    id: "doubao",
    name: "豆包 Seedream",
    vendor: "火山方舟",
    desc: "中文提示词理解准确，封面质感与构图稳定",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "doubao-seedream-3-0-t2i-250415",
    models: ["doubao-seedream-4-0-250828", "doubao-seedream-3-0-t2i-250415"],
  },
  {
    id: "zhipu",
    name: "智谱 GLM-Image / CogView",
    vendor: "智谱开放平台",
    desc: "可复用智谱 Key，支持免费/低成本 CogView-3-Flash 与高质 GLM-Image",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "glm-image",
    models: ["glm-image", "cogview-4-250304", "cogview-3-flash"],
  },
  {
    id: "siliconflow",
    name: "Kolors 可图",
    vendor: "SiliconFlow",
    desc: "国内聚合平台，中文生成性价比高",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "Kwai-Kolors/Kolors",
    models: ["Kwai-Kolors/Kolors"],
  },
  {
    id: "z-image",
    name: "Z-Image 造相",
    vendor: "SiliconFlow",
    desc: "擅长复杂细节与中文海报感提示词",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "Tongyi-MAI/Z-Image",
    models: ["Tongyi-MAI/Z-Image"],
  },
  {
    id: "flux-schnell",
    name: "FLUX.1 Schnell",
    vendor: "SiliconFlow",
    desc: "极速出图，适合文章插图与批量探索",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "black-forest-labs/FLUX.1-schnell",
    models: ["black-forest-labs/FLUX.1-schnell"],
  },
  {
    id: "flux-dev",
    name: "FLUX.1 Dev",
    vendor: "SiliconFlow",
    desc: "构图与摄影质感均衡，适合深度图文",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "black-forest-labs/FLUX.1-dev",
    models: ["black-forest-labs/FLUX.1-dev"],
  },
  {
    id: "flux-pro",
    name: "FLUX.1 Pro",
    vendor: "SiliconFlow",
    desc: "高精商业级画质",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "black-forest-labs/FLUX.1-pro",
    models: ["black-forest-labs/FLUX.1-pro"],
  },
  {
    id: "qwen-edit",
    name: "Qwen 图片精修",
    vendor: "SiliconFlow",
    desc: "基于参考图做局部修改与风格重绘",
    domestic: true,
    supportsCover: true,
    supportsInline: false,
    supportsEdit: true,
    defaultModel: "Qwen/Qwen-Image-Edit",
    models: ["Qwen/Qwen-Image-Edit"],
  },
  {
    id: "gpt-image",
    name: "GPT Image 官方",
    vendor: "OpenAI",
    desc: "文字渲染与概念图理解顶尖",
    domestic: false,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "gpt-image-1",
    models: ["gpt-image-2", "gpt-image-1"],
  },
  {
    id: "openai",
    name: "DALL-E 3",
    vendor: "OpenAI",
    desc: "经典 OpenAI 文生图接口",
    domestic: false,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "dall-e-3",
    models: ["dall-e-3"],
  },
  {
    id: "openrouter",
    name: "OpenRouter 生图",
    vendor: "OpenRouter",
    desc: "聚合 GPT Image / FLUX 等海外模型",
    domestic: false,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "openai/gpt-image-2",
    models: ["openai/gpt-image-2", "openai/gpt-image-1"],
  },
  {
    id: "openai-compat",
    name: "自定义兼容生图",
    vendor: "OpenAI 兼容接口",
    desc: "对接任意支持 /images/generations 的中转站或私有服务",
    domestic: true,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "gpt-image-1",
    models: ["gpt-image-1", "flux-pro", "dall-e-3"],
  },
  {
    id: "stability",
    name: "Stability AI",
    vendor: "Stability",
    desc: "Stable Diffusion 3 大模型",
    domestic: false,
    supportsCover: true,
    supportsInline: true,
    supportsEdit: false,
    defaultModel: "stable-diffusion-3-large",
    models: ["stable-diffusion-3-large"],
  },
  {
    id: "local",
    name: "本地 SVG 占位",
    vendor: "内置",
    desc: "零成本免费兜底，即时生成排版封面",
    domestic: true,
    supportsCover: true,
    supportsInline: false,
    supportsEdit: false,
    defaultModel: "svg-local",
    models: ["svg-local"],
  },
] as const

export interface UserQuotaSnapshot {
  total: number
  used: number
  remaining: number | null
  unlimited: boolean
}

export const DEFAULT_PLATFORM_WRITING: PlatformWritingConfig = {
  articleProvider: "deepseek",
  articleModel: "deepseek-flash",
  articleBaseUrl: "https://api.deepseek.com",
  researchModel: "",
  polishModel: "",
  harnessMode: "auto",
  enableThinking: true,
  maasBaseUrl: "https://maas.devops.xiaohongshu.com/v1",
  maasUserEmail: "",
}

export type { AgentHarnessMode, ModelCapabilities }

export const DEFAULT_PLATFORM_IMAGE: PlatformImageConfig = {
  coverProvider: "local",
  inlineProvider: "",
  dashscopeBaseUrl: "https://dashscope.aliyuncs.com",
  dashscopeModel: "wanx2.1-t2i-turbo",
  doubaoBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  doubaoModel: "",
  zhipuImageModel: "glm-image",
  siliconflowBaseUrl: "https://api.siliconflow.cn/v1",
  siliconflowModel: "Kwai-Kolors/Kolors",
  openaiImageModel: "gpt-image-1",
  openrouterImageModel: "openai/gpt-image-2",
  customImageBaseUrl: "",
  customImageModel: "",
  stabilityBaseUrl: "https://api.stability.ai/v1",
}

export const DEFAULT_PLATFORM_RAG: PlatformRagConfig = {
  embeddingBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
  embeddingModel: "embedding-3",
  embeddingDimensions: "",
  embeddingInstruction: "",
  embeddingBatchSize: "8",
  embeddingBatchDelayMs: "300",
  allowLocalFallback: false,
  zhipuKnowledgeMode: "off",
  zhipuKnowledgeIds: "",
  zhipuKnowledgeRecallMethod: "mixed",
  zhipuKnowledgeRerank: true,
}

export const DEFAULT_PLATFORM_SEARCH: PlatformSearchConfig = {
  searchProvider: "zhipu",
  searchEngine: "google",
  searxngUrl: "",
}

export const DEFAULT_PLATFORM_QUOTA: PlatformQuotaConfig = {
  trialEnabled: true,
  defaultTrialArticles: 5,
}
