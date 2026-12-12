/**
 * 纯函数：解析并映射浏览器旧版 localStorage（wx-ai-config-v1）中的 AI 配置
 * 到新版服务端五域平台配置（PlatformAIConfigUpdateInput）。
 */

import {
  IMAGE_PROVIDER_CATALOG,
  type PlatformAIConfigUpdateInput,
  type PlatformAIConfigView,
  type PlatformArticleProvider,
  type PlatformImageProvider,
  type PlatformSearchProvider,
  type PlatformSecretKey,
} from "./platformAiConfig.ts"

export const LEGACY_BROWSER_AI_STORAGE_KEY = "wx-ai-config-v1"

const VALID_ARTICLE_PROVIDERS = new Set<PlatformArticleProvider>([
  "deepseek",
  "zhipu",
  "openai",
  "openai-compat",
  "maas",
])

const VALID_IMAGE_PROVIDERS = new Set<PlatformImageProvider>(
  IMAGE_PROVIDER_CATALOG.map(item => item.id),
)

const VALID_SEARCH_PROVIDERS = new Set<PlatformSearchProvider>([
  "zhipu",
  "serper",
  "searxng",
  "deepseek",
])

const LEGACY_SECRET_FIELD_LABELS: ReadonlyArray<{
  localKey: string
  platformKey: PlatformSecretKey
  label: string
}> = [
  { localKey: "articleApiKey", platformKey: "articleApiKey", label: "主力写作 Key" },
  { localKey: "deepseekApiKey", platformKey: "deepseekApiKey", label: "DeepSeek Key" },
  { localKey: "zhipuApiKey", platformKey: "zhipuApiKey", label: "智谱公共 Key" },
  { localKey: "maasApiKey", platformKey: "maasApiKey", label: "MaaS Key" },
  { localKey: "dashscopeApiKey", platformKey: "dashscopeApiKey", label: "通义万相 DashScope Key" },
  { localKey: "doubaoApiKey", platformKey: "doubaoApiKey", label: "豆包 Seedream Key" },
  { localKey: "zhipuImageApiKey", platformKey: "zhipuImageApiKey", label: "智谱生图 Key" },
  { localKey: "siliconflowApiKey", platformKey: "siliconflowApiKey", label: "SiliconFlow Key" },
  { localKey: "coverApiKey", platformKey: "coverApiKey", label: "OpenAI / 封面生图 Key" },
  { localKey: "openrouterApiKey", platformKey: "openrouterApiKey", label: "OpenRouter Key" },
  { localKey: "customImageApiKey", platformKey: "customImageApiKey", label: "自定义生图 Key" },
  { localKey: "stabilityApiKey", platformKey: "stabilityApiKey", label: "Stability AI Key" },
  { localKey: "embeddingApiKey", platformKey: "embeddingApiKey", label: "Embedding 向量 Key" },
  { localKey: "searchApiKey", platformKey: "searchApiKey", label: "联网搜索 Key" },
  { localKey: "glmApiKey", platformKey: "glmApiKey", label: "智谱搜索 Key" },
  { localKey: "jinaApiKey", platformKey: "jinaApiKey", label: "Jina Reader Key" },
  { localKey: "tikhubApiKey", platformKey: "tikhubApiKey", label: "TikHub Key" },
  { localKey: "dajialaApiKey", platformKey: "dajialaApiKey", label: "极致了 Key" },
]

export interface LegacyBrowserAiSnapshot {
  raw: Record<string, unknown>
  secretKeys: PlatformSecretKey[]
  secretLabels: string[]
  hasSecrets: boolean
}

function cleanStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

export function parseLegacyBrowserAiRaw(rawObj: Record<string, unknown> | null): LegacyBrowserAiSnapshot {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return { raw: {}, secretKeys: [], secretLabels: [], hasSecrets: false }
  }
  const secretKeys: PlatformSecretKey[] = []
  const secretLabels: string[] = []
  for (const field of LEGACY_SECRET_FIELD_LABELS) {
    if (cleanStr(rawObj[field.localKey])) {
      secretKeys.push(field.platformKey)
      secretLabels.push(field.label)
    }
  }
  return {
    raw: rawObj,
    secretKeys,
    secretLabels,
    hasSecrets: secretKeys.length > 0,
  }
}

export function buildLegacyBrowserImportPayload(
  rawObj: Record<string, unknown>,
  currentServerView?: PlatformAIConfigView | null,
  options: { onlyMissingSecrets?: boolean } = {},
): { payload: PlatformAIConfigUpdateInput; importedSecrets: PlatformSecretKey[]; importedLabels: string[] } {
  const onlyMissing = options.onlyMissingSecrets !== false
  const secrets: Partial<Record<PlatformSecretKey, string>> = {}
  const importedSecrets: PlatformSecretKey[] = []
  const importedLabels: string[] = []

  for (const field of LEGACY_SECRET_FIELD_LABELS) {
    const val = cleanStr(rawObj[field.localKey])
    if (!val) continue
    if (onlyMissing && currentServerView?.secrets[field.platformKey]?.configured) continue
    secrets[field.platformKey] = val
    importedSecrets.push(field.platformKey)
    importedLabels.push(field.label)
  }

  // 旧版 Stability 复用 coverApiKey，自动补映射一份到 stabilityApiKey
  if (cleanStr(rawObj.coverProvider) === "stability" && cleanStr(rawObj.coverApiKey) && !secrets.stabilityApiKey) {
    if (!onlyMissing || !currentServerView?.secrets.stabilityApiKey?.configured) {
      secrets.stabilityApiKey = cleanStr(rawObj.coverApiKey)
      if (!importedSecrets.includes("stabilityApiKey")) {
        importedSecrets.push("stabilityApiKey")
        importedLabels.push("Stability AI Key")
      }
    }
  }

  const writing: PlatformAIConfigUpdateInput["writing"] = {}
  const rawArticleProvider = cleanStr(rawObj.articleProvider) as PlatformArticleProvider
  if (VALID_ARTICLE_PROVIDERS.has(rawArticleProvider)) writing.articleProvider = rawArticleProvider
  if (cleanStr(rawObj.articleModel)) writing.articleModel = cleanStr(rawObj.articleModel)
  if (cleanStr(rawObj.articleBaseUrl)) writing.articleBaseUrl = cleanStr(rawObj.articleBaseUrl)
  if (cleanStr(rawObj.maasBaseUrl)) writing.maasBaseUrl = cleanStr(rawObj.maasBaseUrl)
  if (cleanStr(rawObj.maasUserEmail)) writing.maasUserEmail = cleanStr(rawObj.maasUserEmail)

  const image: PlatformAIConfigUpdateInput["image"] = {}
  const rawCoverProvider = cleanStr(rawObj.coverProvider) as PlatformImageProvider
  if (VALID_IMAGE_PROVIDERS.has(rawCoverProvider)) image.coverProvider = rawCoverProvider
  if (cleanStr(rawObj.doubaoBaseUrl)) image.doubaoBaseUrl = cleanStr(rawObj.doubaoBaseUrl)
  if (cleanStr(rawObj.doubaoModel)) image.doubaoModel = cleanStr(rawObj.doubaoModel)
  if (cleanStr(rawObj.siliconflowModel)) image.siliconflowModel = cleanStr(rawObj.siliconflowModel)
  if (cleanStr(rawObj.openaiImageModel)) image.openaiImageModel = cleanStr(rawObj.openaiImageModel)

  const rag: PlatformAIConfigUpdateInput["rag"] = {
    // 始终保持关闭国内服务器易失败的 HuggingFace 本地回退
    allowLocalFallback: false,
  }
  if (cleanStr(rawObj.embeddingBaseUrl)) rag.embeddingBaseUrl = cleanStr(rawObj.embeddingBaseUrl)
  if (cleanStr(rawObj.embeddingModel)) rag.embeddingModel = cleanStr(rawObj.embeddingModel)
  if (cleanStr(rawObj.embeddingDimensions)) rag.embeddingDimensions = cleanStr(rawObj.embeddingDimensions)
  if (cleanStr(rawObj.embeddingInstruction)) rag.embeddingInstruction = cleanStr(rawObj.embeddingInstruction)
  if (cleanStr(rawObj.embeddingBatchSize)) rag.embeddingBatchSize = cleanStr(rawObj.embeddingBatchSize)
  if (cleanStr(rawObj.embeddingBatchDelayMs)) rag.embeddingBatchDelayMs = cleanStr(rawObj.embeddingBatchDelayMs)
  const zkMode = cleanStr(rawObj.zhipuKnowledgeMode)
  if (zkMode === "off" || zkMode === "remote" || zkMode === "hybrid") rag.zhipuKnowledgeMode = zkMode
  if (cleanStr(rawObj.zhipuKnowledgeIds)) rag.zhipuKnowledgeIds = cleanStr(rawObj.zhipuKnowledgeIds)
  const zkRecall = cleanStr(rawObj.zhipuKnowledgeRecallMethod)
  if (zkRecall === "embedding" || zkRecall === "keyword" || zkRecall === "mixed") rag.zhipuKnowledgeRecallMethod = zkRecall
  if (typeof rawObj.zhipuKnowledgeRerank === "boolean") rag.zhipuKnowledgeRerank = rawObj.zhipuKnowledgeRerank

  const search: PlatformAIConfigUpdateInput["search"] = {}
  const rawSearchProvider = cleanStr(rawObj.searchProvider)
  if (VALID_SEARCH_PROVIDERS.has(rawSearchProvider as PlatformSearchProvider)) {
    search.searchProvider = rawSearchProvider as PlatformSearchProvider
  } else if (rawSearchProvider === "bing" && (cleanStr(rawObj.zhipuApiKey) || cleanStr(rawObj.glmApiKey))) {
    search.searchProvider = "zhipu"
  }
  if (cleanStr(rawObj.searchEngine)) search.searchEngine = cleanStr(rawObj.searchEngine)
  if (cleanStr(rawObj.searxngUrl)) search.searxngUrl = cleanStr(rawObj.searxngUrl)

  return {
    payload: {
      ...(Object.keys(writing).length ? { writing } : {}),
      ...(Object.keys(image).length ? { image } : {}),
      rag,
      ...(Object.keys(search).length ? { search } : {}),
      secrets,
    },
    importedSecrets,
    importedLabels,
  }
}
