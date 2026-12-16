/**
 * 低内存中文分词 + Okapi BM25 混合检索引擎
 *
 * 默认使用 Node.js 内置 ICU `Intl.Segmenter('zh-CN', { granularity: 'word' })`：
 * - 零额外常驻内存（避免在 1.6GB 低配服务器 + worker_threads 中双份加载大词典触发 PM2 420M 内存重启）
 * - C++ ICU 原生中文词边界切分 + Okapi BM25 (k1=1.5, b=0.75)
 */

const STOP_WORDS = new Set([
  "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "上", "也", "很",
  "到", "说", "要", "去", "你", "会", "着", "没", "看", "好", "这", "那", "他", "她", "它",
  "请", "写", "一篇", "文章", "关于", "主题", "内容", "要求", "素材", "参考", "需要",
  "应该", "必须", "可以", "或者", "以及", "但是", "因为", "所以", "如果", "虽然",
  "什么", "怎么", "为什么", "哪些", "这个", "那个", "这些", "那些", "一个", "一些",
  "不要", "不能", "没有", "已经", "还是", "而且", "然后", "不过", "只有", "只要",
])

const TOKEN_CLEAN_RE = /^[\p{P}\p{S}\s]+$/u
const BM25_K1 = 1.5
const BM25_B = 0.75

const zhSegmenter = typeof Intl !== "undefined" && "Segmenter" in Intl
  ? new Intl.Segmenter("zh-CN", { granularity: "word" })
  : null

export interface Bm25ChunkItem {
  content: string
  metadata: { source: string; dir: string; type: string }
}

interface IndexedDoc {
  chunk: Bm25ChunkItem
  length: number
  tf: Map<string, number>
}

export interface Bm25Index {
  docs: IndexedDoc[]
  df: Map<string, number>
  avgDocLen: number
  docCount: number
}

/**
 * 中文分词并过滤停用词与纯标点；对 4 字以上中文复合词补充 2-gram 子词提高检索召回。
 */
export function tokenizeChinese(text: string): string[] {
  if (!text || !text.trim()) return []
  const tokens: string[] = []

  const pushToken = (raw: string) => {
    const t = raw.trim().toLowerCase()
    if (!t || TOKEN_CLEAN_RE.test(t)) return
    if (STOP_WORDS.has(t)) return
    if (t.length === 1 && !/[a-z0-9]/i.test(t)) return
    tokens.push(t)
    // 对较长中文实体补充 2-gram（如「广州大学」同时保留「广州大学」「广州」「大学」）
    if (t.length >= 4 && /^[\u4e00-\u9fa5]+$/.test(t)) {
      for (let i = 0; i <= t.length - 2; i += 2) {
        const sub = t.slice(i, i + 2)
        if (!STOP_WORDS.has(sub)) tokens.push(sub)
      }
    }
  }

  if (zhSegmenter) {
    let prevZh = ""
    for (const seg of zhSegmenter.segment(text)) {
      if (seg.isWordLike) {
        const cur = seg.segment.trim().toLowerCase()
        pushToken(cur)
        if (
          prevZh
          && /^[\u4e00-\u9fa5]{1,3}$/.test(prevZh)
          && /^[\u4e00-\u9fa5]{1,3}$/.test(cur)
          && !STOP_WORDS.has(prevZh)
          && !STOP_WORDS.has(cur)
        ) {
          tokens.push(`${prevZh}${cur}`)
        }
        prevZh = cur
      } else {
        prevZh = ""
      }
    }
  } else {
    for (const seg of text.split(/[\s,，。！？；：、""''（）()【】《》\-—…·\n\r]+/)) {
      pushToken(seg)
    }
  }
  return tokens
}

export function buildBm25Index(chunks: Bm25ChunkItem[]): Bm25Index {
  const docs: IndexedDoc[] = []
  const df = new Map<string, number>()
  let totalLen = 0

  for (const chunk of chunks) {
    const tokens = tokenizeChinese(chunk.content)
    const tf = new Map<string, number>()
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1)
    }
    for (const uniqueTerm of tf.keys()) {
      df.set(uniqueTerm, (df.get(uniqueTerm) ?? 0) + 1)
    }
    totalLen += tokens.length
    docs.push({ chunk, length: tokens.length, tf })
  }

  return {
    docs,
    df,
    avgDocLen: docs.length > 0 ? totalLen / docs.length : 1,
    docCount: docs.length,
  }
}

export interface Bm25Hit {
  chunk: Bm25ChunkItem
  rawScore: number
  normalizedScore: number
}

export function searchBm25Index(
  index: Bm25Index,
  query: string,
  topK: number,
  allowedTypes?: Set<string>,
): Bm25Hit[] {
  if (index.docCount === 0) return []
  const queryTerms = Array.from(new Set(tokenizeChinese(query)))
  if (queryTerms.length === 0) return []

  const N = index.docCount
  const avgdl = Math.max(index.avgDocLen, 1)
  const hits: Bm25Hit[] = []

  for (const doc of index.docs) {
    if (allowedTypes && allowedTypes.size > 0 && !allowedTypes.has(doc.chunk.metadata.type)) {
      continue
    }
    let score = 0
    let matchedTerms = 0
    for (const term of queryTerms) {
      const freq = doc.tf.get(term)
      if (!freq) continue
      matchedTerms++
      const docFreq = index.df.get(term) ?? 0
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5))
      const denom = freq + BM25_K1 * (1 - BM25_B + BM25_B * (doc.length / avgdl))
      score += idf * ((freq * (BM25_K1 + 1)) / Math.max(denom, 0.0001))
    }
    if (score <= 0) continue
    const coverage = matchedTerms / queryTerms.length
    const normalizedScore = Math.min(1, (score / (score + 2.2)) * (0.65 + 0.35 * coverage))
    if (normalizedScore > 0.05) {
      hits.push({
        chunk: doc.chunk,
        rawScore: score,
        normalizedScore: parseFloat(normalizedScore.toFixed(4)),
      })
    }
  }

  return hits
    .sort((a, b) => b.normalizedScore - a.normalizedScore || b.rawScore - a.rawScore)
    .slice(0, topK * 2)
}
