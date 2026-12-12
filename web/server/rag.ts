/**
 * RAG 模块：向量索引 + 混合检索（向量 + 关键词）
 *
 * LangChain HNSWLib 默认使用 cosine 空间，返回值是余弦距离：
 *   cosine_distance = 1 - cosine_similarity
 * 距离越小越相似，不能再按 L2 距离平方换算，否则会把相似度严重抬高。
 */
import fs from "fs"
import { browserModelEndpoint } from "../shared/browserModel.ts"
import { browserModelJson, inBrowserModelSession } from "./browserModel.ts"
import path from "path"
import crypto from "node:crypto"
import { HNSWLib } from "@langchain/community/vectorstores/hnswlib"
import { Embeddings } from "@langchain/core/embeddings"
import { Document } from "@langchain/core/documents"
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters"
import { DATA_DIR, DRAFTS_DIR, SERVER_AI_CONFIG } from "./config.ts"
import { resolveEffectiveAIConfig } from "./aiPlatformConfig.ts"
import type { AIConfig, SearchResult } from "./types.ts"
import { logger } from "./logger.ts"
import { replaceDirectoryAtomically } from "./utils/atomicDirectory.ts"
import { formatWechatAudienceEvidence, getWechatAnalyticsSnapshots } from "./wechatAnalyticsStore.ts"
import { getExampleArticles } from "./db.ts"
import { resolveEmbeddingApiKey } from "./utils/providerKeys.ts"
import { hasZhipuKnowledge, retrieveZhipuKnowledge } from "./utils/zhipuKnowledge.ts"

// ── 本地向量模型默认配置 ───────────────────────────────────────────────────────
const LOCAL_EMBED_MODEL = "Xenova/multilingual-e5-small"

// ── 检索默认参数 ───────────────────────────────────────────────────────────────
// HNSWLib 返回余弦距离；0.45 表示至少保留 55% 的余弦相似度。
// 阈值不能过宽，否则大部分语料都会进入候选集，导致不同主题反复出现同一批文章。
const DEFAULT_SCORE_THRESHOLD = 0.45
const DEFAULT_TOP_K = 10
const KEYWORD_WEIGHT = 0.25

// ── 索引目录 ──────────────────────────────────────────────────────────────────

const INDEX_DIR = path.join(DATA_DIR, "rag_index")

export function getUserIndexDir(userId?: string): string {
  return userId
    ? path.join(DATA_DIR, "rag_index_users", String(userId))
    : INDEX_DIR
}

function getUserDraftsDir(userId?: string): string {
  return userId
    ? path.join(DRAFTS_DIR, String(userId))
    : DRAFTS_DIR
}

// ── 索引元数据 ─────────────────────────────────────────────────────────────────

const META_FILE = "index_meta.json"

interface IndexMeta {
  embedKey?: string
  embedMode?: string
  model?: string
  dimensions?: number
  builtAt?: string
  chunks?: number
  docs?: number
}

function saveIndexMeta(indexDir: string, meta: IndexMeta): void {
  fs.writeFileSync(path.join(indexDir, META_FILE), JSON.stringify(meta, null, 2))
}

function loadIndexMeta(indexDir: string): IndexMeta | null {
  const p = path.join(indexDir, META_FILE)
  if (!fs.existsSync(p)) return null
  try { return JSON.parse(fs.readFileSync(p, "utf-8")) as IndexMeta } catch { return null }
}

function getEmbeddingKey(cfg: AIConfig): string {
  const apiKey = resolveEmbeddingApiKey(cfg)
  if (!apiKey) {
    const model = (cfg.localEmbeddingModel || LOCAL_EMBED_MODEL) as string
    return `local:${model}`
  }
  const model = (cfg.embeddingModel || "text-embedding-3-small") as string
  const dims = (cfg.embeddingDimensions || "native") as string
  return `remote:${model}:${dims}`
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// ── 余弦距离 → 余弦相似度转换 ─────────────────────────────────────────────────

/**
 * 将 HNSWLib 返回的余弦距离转换为余弦相似度（0~1）。
 * 做边界裁剪是为了兼容浮点误差，避免 UI 出现负数或超过 100%。
 */
export function cosineDistanceToSimilarity(distance: number): number {
  return Math.max(0, Math.min(1, 1 - distance))
}

// ── 远端 Embedding ─────────────────────────────────────────────────────────────

interface RawEmbeddingsOptions {
  apiKey: string
  baseURL: string
  model: string
  dimensions?: number
  instruction?: string
  extraHeaders?: Record<string, string>
  batchSize?: number
  batchDelayMs?: number
}

export function normalizeEmbeddingBaseUrl(baseURL: string): string {
  return baseURL.trim().replace(/\/+$/, "").replace(/\/embeddings$/i, "")
}

type EmbeddingResponse = { data?: Array<{ embedding: number[] }> }

class RawEmbeddings extends Embeddings {
  apiKey: string
  baseURL: string
  model: string
  dimensions: number | undefined
  instruction: string | undefined
  extraHeaders: Record<string, string>
  batchSize: number
  batchDelayMs: number
  _cacheKey?: string

  constructor({ apiKey, baseURL, model, dimensions, instruction, extraHeaders = {}, batchSize = 4, batchDelayMs = 1000 }: RawEmbeddingsOptions) {
    super({})
    this.apiKey = apiKey
    this.baseURL = normalizeEmbeddingBaseUrl(baseURL)
    this.model = model
    this.dimensions = dimensions
    this.instruction = instruction
    this.extraHeaders = extraHeaders
    this.batchSize = batchSize
    this.batchDelayMs = batchDelayMs
  }

  async embedQuery(text: string): Promise<number[]> { return this._embedWithRetry(text) }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const results: number[][] = []
    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = texts.slice(i, i + this.batchSize)
      const vecs = await Promise.all(batch.map((t) => this._embedWithRetry(t)))
      results.push(...vecs)
      if (i + this.batchSize < texts.length) {
        await sleep(this.batchDelayMs)
      }
    }
    return results
  }

  async _embedWithRetry(text: string, maxRetries = 3): Promise<number[]> {
    const RETRY_DELAYS = [500, 2000, 8000]
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await this._embed(text)
      } catch (e: unknown) {
        const err = e as Error
        const is429 = err.message?.startsWith("429")
        const is503 = err.message?.startsWith("503")

        // 余额不足 / 配额耗尽是永久性错误，不重试（避免浪费 10 秒）
        const isBalanceExhausted = is429 && /余额不足|无可用资源包|insufficient|quota/i.test(err.message)

        if (isBalanceExhausted) {
          throw new Error(
            `Embedding API 配额已用完（429 Too Many Requests）。\n请等待配额恢复后重试，或切换到「本地向量模型」。\n原始错误：${err.message}`
          )
        }

        if ((!is429 && !is503) || attempt === maxRetries) {
          if (is429) {
            throw new Error(
              `Embedding API 被限流（429 Too Many Requests），已重试 ${maxRetries} 次仍失败。\n请稍后重试，或切换到「本地向量模型」。\n原始错误：${err.message}`
            )
          }
          throw e
        }
        const delay = RETRY_DELAYS[attempt]
        logger.warn("RAG", `Embedding 请求被限流（${err.message.slice(0, 80)}），${delay}ms 后重试（${attempt + 1}/${maxRetries}）...`)
        await sleep(delay)
      }
    }
    throw new Error("unreachable")
  }

  async _embed(text: string): Promise<number[]> {
    const body: Record<string, unknown> = { model: this.model, input: text }
    if (this.dimensions) body.dimensions = this.dimensions
    if (this.instruction) body.instruction = this.instruction

    const url = inBrowserModelSession() ? browserModelEndpoint(this.baseURL, "/embeddings") : undefined
    const data = url
      ? await browserModelJson<EmbeddingResponse>(url, body, 20_000)
      : await this._requestEmbedding(body)
    const vec = data?.data?.[0]?.embedding
    if (!Array.isArray(vec)) throw new Error("Embedding API 返回格式异常：" + JSON.stringify(data))
    return vec
  }

  private async _requestEmbedding(body: Record<string, unknown>): Promise<EmbeddingResponse> {
    const resp = await fetch(`${this.baseURL}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.apiKey}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify(body),
    })

    if (!resp.ok) {
      const err = await resp.text()
      throw new Error(`${resp.status} [${resp.statusText}] ${err}`)
    }

    return await resp.json() as EmbeddingResponse
  }
}

// ── 本地 Embedding ────────────────────────────────────────────────────────────

class LocalEmbeddings extends Embeddings {
  modelName: string
  _pipeline: unknown = null
  _dims: number | null = null

  constructor(modelName = LOCAL_EMBED_MODEL) {
    super({})
    this.modelName = modelName
  }

  async _getPipeline(): Promise<unknown> {
    if (!this._pipeline) {
      let pipeline: (task: string, model: string, options?: Record<string, unknown>) => Promise<unknown>
      try {
        const mod = await import("@xenova/transformers") as { pipeline: typeof pipeline }
        pipeline = mod.pipeline
      } catch (importErr: unknown) {
        const err = importErr as Error & { code?: string }
        // 区分"依赖未安装"和"原生模块加载失败"（如 sharp 在 Linux 上缺预编译二进制）
        if (err.message?.includes("Cannot find module") || err.code === "ERR_MODULE_NOT_FOUND") {
          throw new Error(
            "本地向量模型依赖未安装。请在 web/ 目录执行：pnpm add @xenova/transformers"
          )
        }
        // sharp / onnxruntime-node 等原生模块加载失败
        throw new Error(
          `本地向量模型原生依赖加载失败：${err.message}\n` +
          `常见原因：sharp 或 onnxruntime-node 的预编译二进制缺失。\n` +
          `解决方法：\n` +
          `  1. Linux 服务器：pnpm rebuild sharp 或 npm install --platform=linux --arch=x64 sharp\n` +
          `  2. 或切换到远端 Embedding API（在设置页面配置 Embedding API Key）`
        )
      }
      logger.info("RAG", `加载本地向量模型：${this.modelName}（首次运行需下载模型文件，请稍候…）`)
      try {
        this._pipeline = await pipeline("feature-extraction", this.modelName, { quantized: true })
      } catch (loadErr: unknown) {
        const err = loadErr as Error
        throw new Error(`本地向量模型加载失败：${err.message}`)
      }
      logger.info("RAG", `本地向量模型加载完成：${this.modelName}`)
    }
    return this._pipeline
  }

  _wrapQuery(text: string): string {
    return this.modelName.toLowerCase().includes("e5") ? `query: ${text}` : text
  }
  _wrapPassage(text: string): string {
    return this.modelName.toLowerCase().includes("e5") ? `passage: ${text}` : text
  }

  async embedQuery(text: string): Promise<number[]> {
    const pipe = await this._getPipeline() as { (text: string, opts?: Record<string, unknown>): Promise<{ data: Float32Array }> }
    const output = await pipe(this._wrapQuery(text), { pooling: "mean", normalize: true })
    const vec = Array.from(output.data)
    if (!this._dims) this._dims = vec.length
    return vec
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const pipe = await this._getPipeline() as { (text: string, opts?: Record<string, unknown>): Promise<{ data: Float32Array }> }
    const results: number[][] = []
    for (const text of texts) {
      const output = await pipe(this._wrapPassage(text), { pooling: "mean", normalize: true })
      const vec = Array.from(output.data)
      if (!this._dims) this._dims = vec.length
      results.push(vec)
    }
    return results
  }
}

// ── Embeddings 实例缓存 ───────────────────────────────────────────────────────

let _embeddings: RawEmbeddings | null = null
let _localEmbeddings: LocalEmbeddings | null = null

function getLocalEmbeddings(cfg: AIConfig = {}): LocalEmbeddings {
  const localModel = (cfg.localEmbeddingModel || LOCAL_EMBED_MODEL) as string
  if (!_localEmbeddings || _localEmbeddings.modelName !== localModel) {
    _localEmbeddings = new LocalEmbeddings(localModel)
  }
  return _localEmbeddings
}

function getRemoteEmbeddings(cfg: AIConfig): RawEmbeddings | null {
  const apiKey = resolveEmbeddingApiKey(cfg)
  if (!apiKey) return null

  const baseURL = (cfg.embeddingBaseUrl || (
    cfg.articleBaseUrl && cfg.articleProvider !== "maas"
      ? cfg.articleBaseUrl
      : "https://api.openai.com/v1"
  )) as string
  const model = (cfg.embeddingModel || "text-embedding-3-small") as string
  const dimensions = cfg.embeddingDimensions as number | undefined
  const instruction = cfg.embeddingInstruction as string | undefined
  const batchSize = (cfg.embeddingBatchSize || 4) as number
  const batchDelayMs = (cfg.embeddingBatchDelayMs || 1000) as number

  let extraHeaders: Record<string, string> = {}
  if (cfg.embeddingExtraHeaders) {
    try {
      extraHeaders = typeof cfg.embeddingExtraHeaders === "string"
        ? JSON.parse(cfg.embeddingExtraHeaders) as Record<string, string>
        : cfg.embeddingExtraHeaders as Record<string, string>
    } catch { /* 忽略 */ }
  }

  const cacheKey = JSON.stringify({ apiKey, baseURL, model, dimensions, instruction, extraHeaders, batchSize, batchDelayMs })
  if (!_embeddings || _embeddings._cacheKey !== cacheKey) {
    _embeddings = new RawEmbeddings({ apiKey, baseURL, model, dimensions, instruction, extraHeaders, batchSize, batchDelayMs })
    _embeddings._cacheKey = cacheKey
  }
  return _embeddings
}

async function resolveEmbeddings(aiConfig: AIConfig = {}): Promise<{ embeddings: RawEmbeddings | LocalEmbeddings; mode: string; model: string }> {
  const cfg = resolveEffectiveAIConfig({ requestConfig: aiConfig })
  const remote = getRemoteEmbeddings(cfg)

  if (!remote) {
    if (cfg.allowLocalEmbeddingFallback !== true) {
      throw new Error("未配置远端 Embedding API Key，请由管理员在「管理后台 → AI 平台配置 → 知识库」配置国内直连向量模型")
    }
    const emb = getLocalEmbeddings(cfg)
    logger.info("RAG", `未配置 Embedding API Key，使用本地模型: ${emb.modelName}`)
    return { embeddings: emb, mode: "local", model: emb.modelName }
  }

  try {
    await remote.embedQuery("向量化探测")
    const model = (cfg.embeddingModel || "embedding-3") as string
    const dims = cfg.embeddingDimensions
    logger.info("RAG", `远端 Embedding 可用: ${model}${dims ? `（${dims}维）` : ""}`)
    return { embeddings: remote, mode: "remote", model }
  } catch (e: unknown) {
    const reason = (e as Error).message?.slice(0, 160) || String(e)
    logger.warn("RAG", `远端 Embedding 不可用（${reason}）`)
    if (cfg.allowLocalEmbeddingFallback !== true) {
      throw new Error(`远端 Embedding 不可用：${reason}`)
    }
    logger.warn("RAG", "自动切换到本地模型 fallback...")
    const emb = getLocalEmbeddings(cfg)
    return { embeddings: emb, mode: "local", model: emb.modelName }
  }
}

// ── 文本切割器 ────────────────────────────────────────────────────────────────

const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 800,
  chunkOverlap: 120,
  separators: ["\n\n\n", "\n\n", "\n", "。", "！", "？", "；", "，", ""],
})

// ── 文本预处理 ─────────────────────────────────────────────────────────────────

function cleanText(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => {
      if (/^[-=*_]{3,}$/.test(line.trim())) return false
      if (/^https?:\/\/\S+$/.test(line.trim())) return false
      return true
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// ── 扫描草稿目录 ───────────────────────────────────────────────────────────────

interface RawDoc {
  content: string
  metadata: {
    source: string
    dir: string
    type: "article" | "task" | "materials" | "task_sub"
  }
}

function collectDocs(userId?: string, articleOnly = false): RawDoc[] {
  const docs: RawDoc[] = []
  const draftsDir = getUserDraftsDir(userId)
  if (!fs.existsSync(draftsDir)) return docs

  const dirs = fs.readdirSync(draftsDir, { withFileTypes: true }).filter(entry => entry.isDirectory() && /^\d{8}/.test(entry.name)).map(entry => entry.name)
  for (const dir of dirs) {
    const base = path.join(draftsDir, dir)
    const files = articleOnly ? [] : [
      { file: path.join(base, "prompt", "task.md"), type: "task" as const },
      { file: path.join(base, "prompt", "materials.md"), type: "materials" as const },
    ]
    for (const { file, type } of files) {
      if (fs.existsSync(file)) {
        const raw = fs.readFileSync(file, "utf-8")
        const content = cleanText(raw)
        if (content.length > 50) {
          docs.push({ content, metadata: { source: file, dir, type } })
        }
      }
    }
    const promptDir = path.join(base, "prompt")
    if (!articleOnly && fs.existsSync(promptDir)) {
      for (const f of fs.readdirSync(promptDir)) {
        const fp = path.join(promptDir, f)
        if (!fs.statSync(fp).isFile()) continue
        if (f === "task.md" || f === "materials.md") continue
        if (!f.endsWith(".md") && !f.endsWith(".txt")) continue
        const raw = fs.readFileSync(fp, "utf-8")
        const content = cleanText(raw)
        if (content.length > 50) {
          docs.push({ content, metadata: { source: fp, dir, type: "task_sub" } })
        }
      }
    }
    const rawDir = path.join(base, "raw")
    if (fs.existsSync(rawDir) && fs.lstatSync(rawDir).isDirectory()) {
      for (const f of fs.readdirSync(rawDir)) {
        const fp = path.join(rawDir, f)
        if (!fs.lstatSync(fp).isFile()) continue
        if (!f.startsWith("article_raw") || !f.endsWith(".md")) continue
        const raw = fs.readFileSync(fp, "utf-8")
        const content = cleanText(raw)
        if (content.length > 50) {
          docs.push({ content, metadata: { source: fp, dir, type: "article" } })
        }
      }
    }
  }
  return docs
}

// ── 构建/更新索引 ─────────────────────────────────────────────────────────────

export async function buildIndex(
  aiConfig: AIConfig = {},
  userId?: string,
  options: { atomic?: boolean } = {},
) {
  const { embeddings, mode, model } = await resolveEmbeddings(aiConfig)

  const rawDocs = collectDocs(userId)
  if (rawDocs.length === 0) return { indexed: 0, chunks: 0 }

  const langchainDocs: Document[] = []
  for (const { content, metadata } of rawDocs) {
    const chunks = await splitter.splitText(content)
    for (const chunk of chunks) {
      langchainDocs.push(new Document({ pageContent: chunk, metadata }))
    }
  }

  const finalIndexDir = getUserIndexDir(userId)
  const indexDir = options.atomic ? `${finalIndexDir}.staging-${crypto.randomUUID()}` : finalIndexDir
  let dims: number | string = "?"
  try {
    fs.mkdirSync(indexDir, { recursive: true })
    const vectorStore = await HNSWLib.fromDocuments(langchainDocs, embeddings)
    await vectorStore.save(indexDir)

    saveChunkStore(indexDir, langchainDocs)

    if (mode === "local" && (_localEmbeddings?._dims)) {
      dims = _localEmbeddings._dims
    } else {
      try {
        const sample = await embeddings.embedQuery("维度探测")
        dims = sample.length
      } catch { /* 忽略 */ }
    }

    const embedKey = mode === "local" ? `local:${model}` : getEmbeddingKey({ ...SERVER_AI_CONFIG as unknown as AIConfig, ...aiConfig })

    saveIndexMeta(indexDir, {
      embedKey,
      embedMode: mode,
      model,
      dimensions: typeof dims === "number" ? dims : undefined,
      builtAt: new Date().toISOString(),
      chunks: langchainDocs.length,
      docs: rawDocs.length,
    })
    if (options.atomic) replaceDirectoryAtomically(indexDir, finalIndexDir)
  } catch (error) {
    if (options.atomic && fs.existsSync(indexDir)) fs.rmSync(indexDir, { recursive: true, force: true })
    throw error
  }

  logger.info("RAG", `索引构建完成：${rawDocs.length} 篇 / ${langchainDocs.length} chunks / 维度 ${dims} / 模型 ${model}`)

  return { indexed: rawDocs.length, chunks: langchainDocs.length, dimensions: dims, model, embedMode: mode }
}

// ── 查询预处理：提取检索关键词 ───────────────────────────────────────────────

/**
 * 中文停用词表：过滤掉指令性、功能性词汇，避免关键词搜索引入噪音。
 * 任务描述通常包含"请写一篇关于..."等指令语句，直接全文匹配会命中大量不相关文章。
 */
const STOP_WORDS = new Set([
  "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "上", "也", "很",
  "到", "说", "要", "去", "你", "会", "着", "没", "看", "好", "这", "那", "他", "她", "它",
  "请", "写", "一篇", "文章", "关于", "主题", "内容", "要求", "素材", "参考", "需要",
  "应该", "必须", "可以", "或者", "以及", "但是", "因为", "所以", "如果", "虽然",
  "什么", "怎么", "为什么", "哪些", "这个", "那个", "这些", "那些", "一个", "一些",
  "不要", "不能", "没有", "已经", "还是", "而且", "然后", "不过", "只有", "只要",
])

/**
 * 从查询文本中提取有意义的检索关键词。
 * 1. 按标点/空白分段，提取 2-10 字的词组（过滤停用词）
 * 2. 对长段落提取 2-gram（过滤含停用词的 gram）
 * 3. 提取引号/书名号内的内容（通常是核心主题）
 * 4. 提取数字+单位组合（如 "2024年", "GPT-4"）
 */
function extractKeywords(text: string): string[] {
  if (!text || text.trim().length === 0) return []

  const keywords = new Set<string>()

  // 1. 按标点/空白分词
  const segments = text.split(/[\s,，。！？；：、""''（）()【】《》\-—…·\n\r]+/)
  for (const seg of segments) {
    const trimmed = seg.trim()
    if (trimmed.length < 2) continue
    if (STOP_WORDS.has(trimmed)) continue
    // 提取长度 2-10 的词组
    if (trimmed.length >= 2 && trimmed.length <= 10) {
      keywords.add(trimmed)
    }
    // 对长段提取 2-gram
    if (trimmed.length > 4) {
      for (let i = 0; i < trimmed.length - 1; i++) {
        const bigram = trimmed.slice(i, i + 2)
        if (!STOP_WORDS.has(bigram[0]) && !STOP_WORDS.has(bigram[1])) {
          keywords.add(bigram)
        }
      }
    }
  }

  // 2. 提取引号/书名号内的内容
  const quoteMatches = text.match(/[""''《]([^""''》]+)[""''》]/g)
  if (quoteMatches) {
    for (const qm of quoteMatches) {
      const inner = qm.replace(/^[""''《]|[""''》]$/g, "").trim()
      if (inner.length >= 2) keywords.add(inner)
    }
  }

  // 3. 提取数字+单位/字母+数字组合
  const numMatches = text.match(/\d+[\w年月日时分秒亿万亿%]+/g)
  if (numMatches) {
    for (const nm of numMatches) keywords.add(nm)
  }

  return Array.from(keywords).slice(0, 30)
}

/**
 * 从任务描述中提取更适合向量检索的查询文本。
 * 任务描述通常是指令性文本（"请写一篇关于XX的文章，要求..."），
 * 直接用全文做向量检索会受指令噪音干扰。
 * 此函数提取核心主题部分，提升检索质量。
 */
export function extractSearchQuery(task: string): string {
  if (!task || task.trim().length === 0) return ""

  // 尝试提取"主题：XXX"或"文章主题：XXX"格式
  const topicMatch = task.match(/文章?主题[：:]\s*(.+?)(\n|$)/i)
  if (topicMatch && topicMatch[1].trim().length > 2) {
    return topicMatch[1].trim()
  }

  // 尝试提取引号内的内容
  const quotedMatch = task.match(/[""''《]([^""''》]{3,})[""''》]/)
  if (quotedMatch) {
    return quotedMatch[1].trim()
  }

  // 尝试提取"关于XXX"后的内容
  const aboutMatch = task.match(/关于(.+?)(?:的|，|。|;|；|\n|$)/)
  if (aboutMatch && aboutMatch[1].trim().length > 2) {
    return aboutMatch[1].trim()
  }

  // fallback：取前 300 字（去掉指令性前缀）
  const lines = task.split("\n").filter((l) => l.trim().length > 0)
  // 跳过以"请"、"写"、"生成"开头的指令行
  const contentLines = lines.filter((l) => !/^\s*(请|写|生成|要求|注意|格式|输出)\s*[写生要注格输]/.test(l))
  const source = contentLines.length > 0 ? contentLines.join(" ") : task
  return source.slice(0, 300).trim()
}

/**
 * 生成候选文章面板使用的检索文本。
 * 写作模板可能长期不变，因此同时加入素材摘要，让不同文章即使复用同一模板也能形成不同查询。
 */
export function buildCandidateSearchQuery(task: string, materials = ""): string {
  const taskQuery = extractSearchQuery(task) || task.trim()
  const materialsQuery = extractSearchQuery(materials) || materials.trim().slice(0, 300)

  if (!materialsQuery || taskQuery.includes(materialsQuery)) return taskQuery
  return `${taskQuery}\n${materialsQuery}`.slice(0, 600).trim()
}

// ── 关键词全文检索 ─────────────────────────────────────────────────────────────

const CHUNK_STORE_FILE = "chunk_store.json"

interface ChunkStoreItem {
  content: string
  metadata: { source: string; dir: string; type: string }
}

function saveChunkStore(indexDir: string, docs: Document[]): void {
  const store: ChunkStoreItem[] = docs.map((doc) => ({
    content: doc.pageContent,
    metadata: doc.metadata as { source: string; dir: string; type: string },
  }))
  fs.writeFileSync(path.join(indexDir, CHUNK_STORE_FILE), JSON.stringify(store))
}

function loadChunkStore(indexDir: string): ChunkStoreItem[] {
  const p = path.join(indexDir, CHUNK_STORE_FILE)
  if (!fs.existsSync(p)) return []
  try { return JSON.parse(fs.readFileSync(p, "utf-8")) as ChunkStoreItem[] } catch { return [] }
}

function keywordSearch(query: string, chunks: ChunkStoreItem[], topK: number): SearchResult[] {
  if (!chunks.length) return []

  const keywords = extractKeywords(query)
  if (keywords.length === 0) return []

  const kwLower = keywords.map((k) => k.toLowerCase())

  const scored = chunks.map((chunk) => {
    const content = chunk.content.toLowerCase()
    let hits = 0
    let totalOccurrences = 0
    for (const kw of kwLower) {
      if (content.includes(kw)) {
        hits++
        // 计算出现次数，多次出现加权
        const occurrences = content.split(kw).length - 1
        totalOccurrences += occurrences
      }
    }
    // 命中率（主权重）+ 出现频次加权（辅助权重）
    const hitRate = hits / kwLower.length
    // 词频只能放大已经覆盖到的关键词，避免“信息”等单个常见词重复出现就拿到高分。
    const freqBonus = Math.min(totalOccurrences / Math.max(kwLower.length * 3, 1), 0.15) * hitRate
    const score = hitRate * 0.85 + freqBonus
    return { chunk, score }
  })

  return scored
    .filter(({ score }) => score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK * 2)
    .map(({ chunk, score }) => ({
      content: chunk.content,
      source: chunk.metadata.source,
      type: chunk.metadata.type,
      dir: chunk.metadata.dir,
      score: 0,
      kwScore: parseFloat(score.toFixed(4)),
    }))
}

// ── 混合检索 ───────────────────────────────────────────────────────────────────

interface VectorResult {
  content: string
  source: string
  type: string
  dir: string
  score: number  // 余弦距离（越小越相似）
}

interface MergedResult {
  content: string
  source: string
  type: string
  dir: string
  score: number      // 余弦距离
  sim: number        // 余弦相似度 [0, 1]
  kwScore: number    // 关键词得分 [0, 1]
  finalScore: number // 综合得分 [0, 1]
  hasVector: boolean // 是否有向量检索结果
}

function mergeResults(vectorResults: VectorResult[], kwResults: SearchResult[], threshold: number): MergedResult[] {
  const merged = new Map<string, MergedResult>()

  for (const r of vectorResults) {
    const key = r.content.slice(0, 100)
    const sim = cosineDistanceToSimilarity(r.score)
    merged.set(key, {
      ...r,
      sim,
      kwScore: 0,
      finalScore: (1 - KEYWORD_WEIGHT) * sim,
      hasVector: true,
    })
  }

  for (const r of kwResults) {
    const key = r.content.slice(0, 100)
    if (merged.has(key)) {
      const entry = merged.get(key)!
      entry.kwScore = r.kwScore ?? 0
      entry.finalScore = (1 - KEYWORD_WEIGHT) * entry.sim + KEYWORD_WEIGHT * (r.kwScore ?? 0)
    } else {
      merged.set(key, {
        ...r,
        score: 1,  // 无向量距离，设为较大值
        sim: 0,
        kwScore: r.kwScore ?? 0,
        finalScore: KEYWORD_WEIGHT * (r.kwScore ?? 0),
        hasVector: false,
      })
    }
  }

  return Array.from(merged.values())
    .filter((r) => {
      if (r.hasVector) {
        // 有向量结果：用余弦距离阈值过滤
        return r.score < threshold
      }
      // 纯关键词结果：要求关键词得分足够高
      return (r.kwScore ?? 0) > 0.15
    })
    .sort((a, b) => b.finalScore - a.finalScore)
}

function formatLocalResults(results: MergedResult[]): SearchResult[] {
  return results.map((result) => ({
    content: result.content,
    source: result.source,
    type: result.type,
    dir: result.dir,
    score: result.score,
    sim: parseFloat((result.sim * 100).toFixed(1)),
    kwScore: result.kwScore || 0,
    finalScore: parseFloat((result.finalScore * 100).toFixed(1)),
  }))
}

function combineSearchResults(cloudResults: SearchResult[], localResults: SearchResult[], topK: number): SearchResult[] {
  return [...cloudResults, ...localResults]
    .sort((a, b) => (b.finalScore || 0) - (a.finalScore || 0))
    .slice(0, topK)
}

// ── 检索相关文档 ──────────────────────────────────────────────────────────────

interface RetrieveOptions {
  topK?: number
  aiConfig?: AIConfig
  userId?: string
  scoreThreshold?: number
  types?: string[]
}

export async function retrieveRelevant(query: string, { topK = DEFAULT_TOP_K, aiConfig = {}, userId, scoreThreshold, types }: RetrieveOptions = {}): Promise<SearchResult[]> {
  const threshold = scoreThreshold ?? DEFAULT_SCORE_THRESHOLD
  const cfg = resolveEffectiveAIConfig({ requestConfig: aiConfig })
  const indexDir = getUserIndexDir(userId)

  // 候选文章面板依赖本地目录元数据，云知识库结果不能冒充本地文章。
  const useCloud = !types?.length && hasZhipuKnowledge(cfg)
  const cloudMode = cfg.zhipuKnowledgeMode || "off"
  let cloudResults: SearchResult[] = []
  if (useCloud) {
    try {
      cloudResults = await retrieveZhipuKnowledge(query, cfg, topK)
      if (cloudMode === "remote") return cloudResults.slice(0, topK)
    } catch (error: unknown) {
      logger.warn("RAG", "智谱云知识库检索失败，继续使用本地索引", {
        error: error instanceof Error ? error.message : String(error),
      })
      if (cloudMode === "remote") throw error
    }
  }

  const chunks = loadChunkStore(indexDir).filter((chunk) => !types?.length || types.includes(chunk.metadata.type))
  const kwResults = keywordSearch(query, chunks, topK)
  const keywordFallback = (): SearchResult[] => combineSearchResults(
    cloudResults,
    formatLocalResults(mergeResults([], kwResults, threshold).slice(0, topK)),
    topK,
  )

  if (!fs.existsSync(path.join(indexDir, "hnswlib.index"))) return keywordFallback()

  const meta = loadIndexMeta(indexDir)

  let embeddings: RawEmbeddings | LocalEmbeddings
  if (meta?.embedMode === "local") {
    const localModel = meta.model || LOCAL_EMBED_MODEL
    embeddings = _localEmbeddings?.modelName === localModel
      ? _localEmbeddings
      : new LocalEmbeddings(localModel)
  } else if (meta?.embedMode === "remote" && meta?.embedKey) {
    const currentKey = getEmbeddingKey(cfg)
    if (meta.embedKey !== currentKey) {
      logger.warn(
        "RAG",
        `Embedding 配置已变更，索引需要重建。\n  旧: ${meta.embedKey}\n  新: ${currentKey}\n  请在知识库页面点击「重建索引」`
      )
      return keywordFallback()
    }
    const remote = getRemoteEmbeddings(cfg)
    if (!remote && cfg.allowLocalEmbeddingFallback !== true) {
      return keywordFallback()
    }
    embeddings = remote || getLocalEmbeddings(cfg)
  } else {
    const remote = getRemoteEmbeddings(cfg)
    if (remote) {
      embeddings = remote
      logger.info("RAG", "旧索引无 embedMode 记录，使用当前远端配置检索")
    } else if (cfg.allowLocalEmbeddingFallback === true) {
      embeddings = getLocalEmbeddings(cfg)
      logger.info("RAG", "旧索引无 embedMode 记录，无 API Key，使用本地模型检索")
    } else {
      return keywordFallback()
    }
  }

  try {
    const vectorStore = await HNSWLib.load(indexDir, embeddings)
    // 候选文章面板只检索正文，避免每篇都相似的任务模板和素材说明挤占结果。
    const typeFilter = types?.length
      ? (doc: Document) => types.includes(String(doc.metadata.type))
      : undefined
    const vectorRaw = await vectorStore.similaritySearchWithScore(query, topK * 3, typeFilter)
    const vectorResults: VectorResult[] = vectorRaw.map(([doc, score]) => ({
      content: doc.pageContent,
      source: doc.metadata.source as string,
      type: doc.metadata.type as string,
      dir: doc.metadata.dir as string,
      score: parseFloat(score.toFixed(4)),
    }))

    const merged = mergeResults(vectorResults, kwResults, threshold)
    const results = merged.slice(0, topK)

    // 日志：输出 top-3 的详细信息，方便调试
    const topDetails = results.slice(0, 3).map((r) =>
      `  → dir=${r.dir} cosineDistance=${r.score.toFixed(3)} cos=${(r.sim * 100).toFixed(0)}% kw=${r.kwScore.toFixed(2)} final=${(r.finalScore * 100).toFixed(0)}%`
    ).join("\n")

    logger.debug(
      "RAG",
      `检索完成 | query="${query.slice(0, 40)}" | 向量候选:${vectorResults.length} 关键词候选:${kwResults.length} 混合后:${merged.length} 返回:${results.length}\n${topDetails}`
    )

    return combineSearchResults(cloudResults, formatLocalResults(results), topK)
  } catch (e: unknown) {
    const fallbackResults = keywordFallback()
    logger.warn("RAG", "向量检索失败，已降级为关键词检索", {
      error: (e as Error).message,
      keywordCandidates: kwResults.length,
      returned: fallbackResults.length,
    })
    return fallbackResults
  }
}

/** 从现有索引排序，并用当前磁盘正文补上刚改完、尚未入索引的文章。 */
export async function findWritingExamples(userId: string, articleId: string, query: string, aiConfig: AIConfig, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!userId || /[/\\\0]/.test(userId) || userId.includes("..")) return []
  const live = collectDocs(userId, true)
  const idFor = (source: string, dir: string) => {
    const suffix = path.basename(source).slice("article_raw".length, -".md".length)
    return suffix ? `${dir.slice(0, 8)}${suffix}` : dir
  }
  const owned = live.filter(doc => idFor(doc.metadata.source, doc.metadata.dir) !== articleId)
  if (!owned.length) return []
  const byPath = new Map(owned.map(doc => [doc.metadata.source, doc]))
  const indexed = await retrieveRelevant(query, { topK: 24, aiConfig, userId, types: ["article"] })
  signal.throwIfAborted()
  const freshKeywords = keywordSearch(query, owned, 12)
  const selected = new Map<string, number>()
  for (const result of [...indexed, ...freshKeywords]) {
    const doc = byPath.get(result.source)
    if (!doc) continue
    // 只使用仍存在的正文，并以当前正文核对索引片段，删除或改写的内容不会复用。
    const snippet = result.content.trim()
    if (!snippet || !doc.content.includes(snippet)) continue
    const score = result.finalScore ?? (result.kwScore || 0) * 100
    if (score > (selected.get(result.source) ?? -1)) selected.set(result.source, score)
  }
  const ranked = [...selected.entries()].sort((left, right) => right[1] - left[1]).map(([source]) => source)
  const confirmedArticles = new Set(getWechatAnalyticsSnapshots(userId).flatMap(snapshot => snapshot.articles.map(article => article.localArticleId).filter(Boolean)))
  const recent = [...owned].sort((left, right) => {
    const leftPublished = confirmedArticles.has(idFor(left.metadata.source, left.metadata.dir))
    const rightPublished = confirmedArticles.has(idFor(right.metadata.source, right.metadata.dir))
    return Number(rightPublished) - Number(leftPublished) || right.metadata.dir.localeCompare(left.metadata.dir)
  })
  if (ranked.length < 2) {
    for (const doc of recent) {
      if (selected.has(doc.metadata.source) || doc.content.length < 180) continue
      ranked.push(doc.metadata.source)
      if (ranked.length >= 2) break
    }
  }

  return ranked.slice(0, 3).flatMap(source => {
    const doc = byPath.get(source)
    if (!doc) return []
    const title = doc.content.split("\n", 1)[0].replace(/^#+\s*/, "").slice(0, 120) || doc.metadata.dir
    return [{ id: idFor(source, doc.metadata.dir), title, excerpt: doc.content }]
  })
}

export interface AggregatedArticleCandidate {
  dir: string
  score: number
  sim: number
  finalScore: number
  types: Set<string>
  snippets: string[]
}

/**
 * 将 chunk 结果聚合成文章候选。
 * 排名使用向量与关键词的综合分，而不是某个 chunk 的最高向量相似度，避免通用段落长期霸榜。
 */
export function aggregateArticleCandidates(results: SearchResult[]): AggregatedArticleCandidate[] {
  const dirMap = new Map<string, AggregatedArticleCandidate>()

  for (const result of results) {
    if (result.type !== "article") continue

    const rankScore = result.finalScore ?? result.sim ?? 0
    const entry = dirMap.get(result.dir)
    if (!entry) {
      dirMap.set(result.dir, {
        dir: result.dir,
        score: result.score,
        sim: result.sim ?? 0,
        finalScore: rankScore,
        types: new Set([result.type]),
        snippets: [result.content],
      })
      continue
    }

    if (rankScore > entry.finalScore) {
      entry.score = result.score
      entry.sim = result.sim ?? 0
      entry.finalScore = rankScore
    }
    entry.types.add(result.type)
    if (entry.snippets.length < 3) entry.snippets.push(result.content)
  }

  return Array.from(dirMap.values())
    .sort((a, b) => b.finalScore - a.finalScore || b.sim - a.sim)
}

// ── 格式化为 prompt 片段 ───────────────────────────────────────────────────────

export function formatRetrievedContext(docs: SearchResult[]): string {
  if (!docs.length) return ""
  const typeLabel: Record<string, string> = {
    article: "往期文章",
    task: "任务参考",
    materials: "素材参考",
    task_sub: "任务参考",
  }
  const parts = docs.map((d, i) => {
    const label = typeLabel[d.type] || "参考"
    const simStr = d.sim != null ? `相似度 ${d.sim}%` : ""
    const meta = [label, `目录 ${d.dir}`, simStr].filter(Boolean).join(" · ")
    return `### 参考${i + 1}（${meta}）\n${d.content}`
  })
  return `# 往期相关内容参考（自动检索，仅供风格和结构参考）\n\n${parts.join("\n\n---\n\n")}`
}

// ── 评分示例注入 ───────────────────────────────────────────────────────────────

export async function formatExampleContext(userId: string, draftsDir?: string): Promise<string> {
  try {
    void draftsDir
    const audienceEvidence = formatWechatAudienceEvidence(userId).trim()
    const examples = getExampleArticles(userId)
    const scoredEvidence = examples.good.length || examples.bad.length
      ? `# 作者标注的历史表现
以下分组来自作者录入的数据或综合评分，只能用于提出内容假设。不得把相关性当因果，也不得因为低表现就否定文章中的事实或作者立场。
${JSON.stringify({
  high: examples.good.map(item => ({
    title: item.title,
    platform: item.platform,
    score: item.composite,
    note: item.note,
  })),
  low: examples.bad.map(item => ({
    title: item.title,
    platform: item.platform,
    score: item.composite,
    note: item.note,
  })),
})}`
      : ""
    return [audienceEvidence, scoredEvidence].filter(Boolean).join("\n\n")
  } catch (e: unknown) {
    logger.warn("RAG", "formatExampleContext 失败", { error: (e as Error).message })
    return ""
  }
}

// ── 索引状态 ──────────────────────────────────────────────────────────────────

export function getIndexStatus(userId?: string) {
  const indexDir = getUserIndexDir(userId)
  const indexFile = path.join(indexDir, "hnswlib.index")
  if (!fs.existsSync(indexFile)) return { indexed: false, size: 0 }

  const stat = fs.statSync(indexFile)
  const meta = loadIndexMeta(indexDir)

  const hasChunkStore = fs.existsSync(path.join(indexDir, CHUNK_STORE_FILE))

  return {
    indexed: true,
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
    indexDir,
    embedMode: meta?.embedMode || null,
    model: meta?.model || null,
    dimensions: meta?.dimensions ?? null,
    chunks: meta?.chunks ?? null,
    docs: meta?.docs ?? null,
    embedKey: meta?.embedKey || null,
    needsRebuild: !meta,
    hybridSearch: hasChunkStore,
    scoreThreshold: DEFAULT_SCORE_THRESHOLD,
    keywordWeight: KEYWORD_WEIGHT,
  }
}
