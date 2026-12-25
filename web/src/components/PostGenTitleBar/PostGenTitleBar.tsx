import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowRight, RefreshCw, Sparkles, X } from "lucide-react"
import { loadAIConfig } from "../../utils/aiConfig"
import {
  extractErrorMessage,
  suggestTitlesFromArticles,
  type TitleSuggestionItem,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import "./PostGenTitleBar.css"

export interface PostGenTitleBarProps {
  articleId: string
  busyTitle?: string | null
  onSelectTitle: (item: TitleSuggestionItem) => Promise<void> | void
  onClose: () => void
}

const DEFAULT_SUGGESTION_COUNT = 5

export default function PostGenTitleBar({
  articleId,
  busyTitle = null,
  onSelectTitle,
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
      setError(extractErrorMessage(err, "推荐新标题失败，请重试"))
    } finally {
      setLoading(false)
    }
  }, [articleId])

  useEffect(() => {
    if (!articleId || fetchedArticleRef.current === articleId) return
    fetchedArticleRef.current = articleId
    setSeenTitles([])
    void fetchBatch([])
  }, [articleId, fetchBatch])

  return (
    <aside className="pgt-bar" aria-label="基于当前文章推荐的新标题">
      <div className="pgt-head">
        <div className="pgt-title-group">
          <Sparkles size={14} className="pgt-icon" aria-hidden="true" />
          <strong>推荐下一篇标题</strong>
          <span className="pgt-sub">基于当前文章与历史内容生成，选中后直接开写</span>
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
            const isPicking = busyTitle === item.title
            const disabled = Boolean(busyTitle) || loading
            return (
              <li key={item.title} className="pgt-item">
                <div className="pgt-item-copy">
                  <span className="pgt-item-title">{item.title}</span>
                  <span className="pgt-item-angle">{item.angle}</span>
                </div>
                <Button
                  variant="secondary"
                  className="pgt-pick-btn"
                  disabled={disabled}
                  onClick={() => void onSelectTitle(item)}
                >
                  <span>{isPicking ? "创建中…" : "用这个生成"}</span>
                  <ArrowRight size={12} />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
