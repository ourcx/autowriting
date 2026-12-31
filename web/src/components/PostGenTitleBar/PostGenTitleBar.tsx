import { useCallback, useEffect, useRef, useState } from "react"
import { Check, RefreshCw, Sparkles, X } from "lucide-react"
import { loadAIConfig } from "../../utils/aiConfig"
import { titleBodyExcerpt } from "../../../shared/titleSuggestions"
import {
  extractErrorMessage,
  suggestTitlesFromArticles,
  type TitleSuggestionItem,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import "./PostGenTitleBar.css"

export interface PostGenTitleBarProps {
  articleId: string
  currentTitle: string
  articleContent: string
  busyTitle?: string | null
  onReplaceTitle: (item: TitleSuggestionItem) => Promise<void> | void
  onClose: () => void
}

const DEFAULT_SUGGESTION_COUNT = 5

export default function PostGenTitleBar({
  articleId,
  currentTitle,
  articleContent,
  busyTitle = null,
  onReplaceTitle,
  onClose,
}: PostGenTitleBarProps) {
  const [suggestions, setSuggestions] = useState<TitleSuggestionItem[]>([])
  const [seenTitles, setSeenTitles] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const fetchedArticleRef = useRef("")

  const fetchBatch = useCallback(async (excludeTitles: string[]) => {
    setLoading(true)
    setError("")
    try {
      const aiConfig = loadAIConfig()
      const res = await suggestTitlesFromArticles(
        {
          count: DEFAULT_SUGGESTION_COUNT,
          focusArticleId: articleId,
          currentTitle,
          articleContent: titleBodyExcerpt(articleContent),
          excludeTitles: excludeTitles.slice(-30),
        },
        aiConfig,
      )
      setSuggestions(res.suggestions)
      setSeenTitles(prev => {
        const merged = new Set([...prev, ...res.suggestions.map(item => item.title)])
        return [...merged].slice(-40)
      })
    } catch (err) {
      setError(extractErrorMessage(err, "生成备选标题失败，请重试"))
    } finally {
      setLoading(false)
    }
  }, [articleContent, articleId, currentTitle])

  useEffect(() => {
    if (!articleId || !articleContent.trim() || fetchedArticleRef.current === articleId) return
    fetchedArticleRef.current = articleId
    setSeenTitles([])
    void fetchBatch([])
  }, [articleContent, articleId, fetchBatch])

  return (
    <aside className="pgt-bar" aria-label="为当前文章推荐备选标题">
      <div className="pgt-head">
        <div className="pgt-title-group">
          <Sparkles size={14} className="pgt-icon" aria-hidden="true" />
          <strong>为本文推荐标题</strong>
          <span className="pgt-sub">根据本文正文与以往文章标题风格生成，点击直接替换当前标题</span>
        </div>
        <div className="pgt-head-actions">
          <Button
            variant="plain"
            className="pgt-refresh"
            disabled={loading || Boolean(busyTitle)}
            onClick={() => void fetchBatch(seenTitles)}
          >
            <RefreshCw size={12} className={loading ? "pgt-spin" : undefined} />
            <span>{loading ? "生成中…" : "换一批"}</span>
          </Button>
          <Button
            variant="plain"
            className="pgt-close"
            onClick={onClose}
            aria-label="收起推荐标题"
          >
            <X size={14} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="pgt-error" role="alert">
          <span>{error}</span>
          <Button
            variant="plain"
            className="pgt-retry"
            disabled={loading}
            onClick={() => void fetchBatch(seenTitles)}
          >
            重试
          </Button>
        </div>
      )}

      {loading && suggestions.length === 0 && (
        <div className="pgt-loading" aria-busy="true">
          <div className="pgt-skel" />
          <div className="pgt-skel" />
          <div className="pgt-skel" />
        </div>
      )}

      {suggestions.length > 0 && (
        <ul className="pgt-list">
          {suggestions.map(item => {
            const isCurrent = item.title.trim() === currentTitle.trim()
            const isApplying = busyTitle === item.title
            const disabled = isCurrent || Boolean(busyTitle) || loading
            return (
              <li key={item.title} className="pgt-item">
                <div className="pgt-item-copy">
                  <span className="pgt-item-title">{item.title}</span>
                  <span className="pgt-item-angle">{item.angle}</span>
                </div>
                <Button
                  variant={isCurrent ? "plain" : "secondary"}
                  className="pgt-pick-btn"
                  disabled={disabled}
                  onClick={() => void onReplaceTitle(item)}
                >
                  <Check size={12} />
                  <span>{isCurrent ? "当前标题" : isApplying ? "替换中…" : "使用此标题"}</span>
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
