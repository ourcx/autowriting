import { normalizeWechatArticleUrl } from "../shared/wechatArticleUrl.ts"
import type { YuanbaoArticle } from "../shared/yuanbaoSearch.ts"
import { SERVER_AI_CONFIG, YUANBAO_SEARCH_ENABLED } from "./config.ts"
import { resolveDeepSeekConfig } from "./deepseekCredentials.ts"
import type { AIConfig } from "./types.ts"
import { createDeepSeekClient, isDeepSeekReady } from "./utils/deepseek.ts"
import { resolveZhipuApiKey } from "./utils/providerKeys.ts"
import { createSearchProvider } from "./utils/search/providers/index.ts"
import type { SearchResult } from "./utils/search/types.ts"
import { readArticlePage } from "./utils/search/readArticlePage.ts"
import { searchYuanbao } from "./utils/yuanbaoSearch.ts"
import { logger } from "./logger.ts"

export function publicSourceUrl(value: string): string {
  try {
    const url = new URL(normalizeWechatArticleUrl(value) || value)
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password
      || (url.port && !["80", "443"].includes(url.port)) || value.length > 2048) return ""
    const wechatArticle = Boolean(normalizeWechatArticleUrl(value))
    if ([...url.searchParams.keys()].some(key => /^(?:access[_-]?token|token|auth|api[_-]?key|key|password|sig(?:nature)?|x-amz-.+|x-oss-.+)$/i.test(key)
      && !(wechatArticle && key === "signature"))) return ""
    url.hash = ""
    return url.href
  } catch { return "" }
}

export interface WritingWebResearch {
  search?: (_query: string, _signal: AbortSignal) => Promise<SearchResult[]>
  findWechatOriginals?: (_query: string, _signal: AbortSignal) => Promise<Pick<YuanbaoArticle, "url" | "title" | "content" | "publishedOn">[]>
  read: (_url: string, _signal: AbortSignal) => Promise<string>
}

export function createWritingWebResearch(config: AIConfig): WritingWebResearch {
  const provider = String(config.searchProvider || SERVER_AI_CONFIG.searchProvider || "")
  const deepseekConfig = resolveDeepSeekConfig(config.deepseekApiKey)
  const deepseekReady = isDeepSeekReady(deepseekConfig)
  const searchApiKey = String(config.searchApiKey || SERVER_AI_CONFIG.searchApiKey || "")
  const zhipuApiKey = resolveZhipuApiKey(config)
  const defaultSearch = !provider || (provider === "serper" && !searchApiKey)
  const deepseek = deepseekReady && (provider === "deepseek" || defaultSearch) ? createDeepSeekClient(deepseekConfig) : undefined
  const read: WritingWebResearch["read"] = async (url, signal) => (await readArticlePage(url, {
    signal, fullText: true, jinaApiKey: String(config.jinaApiKey || SERVER_AI_CONFIG.jinaApiKey || ""),
    fetchWithDeepSeek: deepseek ? async (page, deadline) => (await deepseek.fetchUrl(page, deadline)).content : undefined,
  })).content
  const research: WritingWebResearch = {
    read,
    ...(YUANBAO_SEARCH_ENABLED && {
      async findWechatOriginals(query, signal) {
        const { articles } = await searchYuanbao(query, signal, { fullText: true })
        // 元宝只提供入口。只有读取器从公众号原址抓回的正文可以用于写作。
        return articles.flatMap(({ url, title, content, publishedOn }) =>
          content ? [{ url, title, content, publishedOn }] : [])
      },
    }),
  }
  if (deepseek) {
    return {
      ...research,
      async search(query, signal) {
        const rows = await deepseek.search(query, 5, signal)
        return rows.map(row => ({
          title: row.title, url: row.url, snippet: row.summary || row.snippet,
          source: row.siteName, datePublished: row.datePublished,
        }))
      },
    }
  }
  const configuredSearxng = String(config.searxngUrl || SERVER_AI_CONFIG.searxngUrl || "")
  const selectedProvider = provider === "deepseek" || provider === "bing" ? null : createSearchProvider({
    searchProvider: provider,
    searchApiKey,
    glmApiKey: zhipuApiKey,
    searxngUrl: configuredSearxng,
  })
  // 构造容错回退链：主搜索服务（如 Serper 403 额度耗尽）失败时自动回退到已配置的智谱 / DeepSeek / SearXNG
  const searchChain: Array<{ name: string; run: (_query: string, _signal: AbortSignal) => Promise<SearchResult[]> }> = []
  const seen = new Set<string>()
  const pushProvider = (name: string, run: (_query: string, _signal: AbortSignal) => Promise<SearchResult[]>) => {
    if (seen.has(name)) return
    seen.add(name)
    searchChain.push({ name, run })
  }
  if (selectedProvider) {
    pushProvider(selectedProvider.name(), (query, signal) => selectedProvider.search(query, 5, signal))
  }
  if (zhipuApiKey) {
    const zhipuFallback = createSearchProvider({ searchProvider: "zhipu", glmApiKey: zhipuApiKey })
    if (zhipuFallback) pushProvider("zhipu", (query, signal) => zhipuFallback.search(query, 5, signal))
  }
  if (deepseekReady) {
    const dsFallback = createDeepSeekClient(deepseekConfig)
    pushProvider("deepseek", async (query, signal) => {
      const rows = await dsFallback.search(query, 5, signal)
      return rows.map(row => ({
        title: row.title, url: row.url, snippet: row.summary || row.snippet,
        source: row.siteName, datePublished: row.datePublished,
      }))
    })
  }
  if (defaultSearch || configuredSearxng) {
    const searxFallback = createSearchProvider({ searchProvider: "searxng", searxngUrl: configuredSearxng })
    if (searxFallback) pushProvider("searxng", (query, signal) => searxFallback.search(query, 5, signal))
  }

  return {
    ...research,
    ...(searchChain.length > 0 && {
      async search(query: string, signal: AbortSignal) {
        let lastError: unknown
        for (let i = 0; i < searchChain.length; i++) {
          const entry = searchChain[i]
          try {
            return await entry.run(query, signal)
          } catch (error) {
            signal.throwIfAborted()
            lastError = error
            if (i + 1 < searchChain.length) {
              logger.warn("WRITING-SEARCH", `搜索服务 ${entry.name} 失败，自动回退到 ${searchChain[i + 1].name}`, {
                query,
                error: error instanceof Error ? error.message : String(error),
              })
            }
          }
        }
        throw lastError instanceof Error ? lastError : new Error("搜索服务均不可用")
      },
    }),
  }
}
