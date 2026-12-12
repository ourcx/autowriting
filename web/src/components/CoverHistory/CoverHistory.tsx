import React, { useCallback, useEffect, useState } from 'react'
import { Copy, Download, History, ImageOff, RefreshCw, Trash2 } from 'lucide-react'
import Button from '../Button/Button'
import { showConfirm, toast } from '../Toast/Toast'
import { fetchJson } from '../../utils/apiHelpers'
import './CoverHistory.css'

interface HistoryItem {
  id: string
  title: string
  style: string
  color: string
  provider: string
  imageUrl: string
  cacheKey: string
  createdAt: string
  cached: boolean
}

interface CacheStats {
  historyCount: number
  cacheCount: number
  cacheSize: string
}

const STYLE_LABELS: Record<string, string> = {
  modern: '现代风格',
  minimalist: '极简风格',
  gradient: '渐变风格',
  illustration: '插画风格',
  photography: '摄影风格',
  abstract: '抽象风格',
}

const COLOR_LABELS: Record<string, string> = {
  matcha: '抹茶绿',
  slushie: '冰沙蓝',
  lemon: '柠檬黄',
  ube: '紫薯紫',
  pomegranate: '石榴红',
  blueberry: '蓝莓蓝',
}

function buildDownloadFilename(title: string): string {
  return `cover-${title || 'untitled'}-${Date.now()}.png`
}

export const CoverHistory: React.FC = () => {
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({})
  const [stats, setStats] = useState<CacheStats>({ historyCount: 0, cacheCount: 0, cacheSize: '0 MB' })

  const fetchHistory = useCallback(async () => {
    try {
      setLoading(true)
      const data = await fetchJson<HistoryItem[]>('/api/cover-history')
      setHistory(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error('Failed to fetch history:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchStats = useCallback(async () => {
    try {
      const data = await fetchJson<CacheStats>('/api/cache-stats')
      if (data) setStats(data)
    } catch (error) {
      console.error('Failed to fetch stats:', error)
    }
  }, [])

  useEffect(() => {
    void fetchHistory()
    void fetchStats()
  }, [fetchHistory, fetchStats])

  const handleDelete = (id: string) => {
    showConfirm({
      message: '确定要删除这条记录吗？',
      confirmText: '删除',
      danger: true,
      onConfirm: async () => {
        try {
          await fetchJson(`/api/cover-history/${id}`, { method: 'DELETE' })
          void fetchHistory()
          void fetchStats()
        } catch (error) {
          console.error('Failed to delete history:', error)
        }
      },
    })
  }

  const handleClearAll = () => {
    showConfirm({
      message: '确定要清除所有历史记录吗？',
      detail: '这个操作无法撤销。',
      confirmText: '清除全部',
      danger: true,
      onConfirm: async () => {
        try {
          await fetchJson('/api/cover-history', { method: 'DELETE' })
          setHistory([])
          void fetchStats()
        } catch (error) {
          console.error('Failed to clear history:', error)
        }
      },
    })
  }

  const handleDownload = (imageUrl: string, title: string) => {
    const link = document.createElement('a')
    link.href = imageUrl
    link.download = buildDownloadFilename(title)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const handleCopyUrl = (imageUrl: string) => {
    void navigator.clipboard.writeText(imageUrl)
    toast.info('图片 URL 已复制到剪贴板')
  }

  const markBroken = (key: string) => {
    setBrokenImages(prev => (prev[key] ? prev : { ...prev, [key]: true }))
  }

  return (
    <div className="cover-history">
      <div className="history-header">
        <div className="history-title">
          <History size={18} aria-hidden="true" />
          <h3>生成历史</h3>
        </div>
        <div className="header-actions">
          <Button
            variant="secondary"
            className="btn-icon"
            onClick={() => void fetchHistory()}
            title="刷新"
            aria-label="刷新生成历史"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </Button>
          {history.length > 0 && (
            <Button
              variant="danger"
              className="btn-icon"
              onClick={handleClearAll}
              title="清除所有"
              aria-label="清除所有生成历史"
            >
              <Trash2 size={15} aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="history-stats">
        <div className="stat-item">
          <span className="stat-label">历史记录</span>
          <span className="stat-value">{stats.historyCount}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">缓存数量</span>
          <span className="stat-value">{stats.cacheCount}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">缓存大小</span>
          <span className="stat-value">{stats.cacheSize}</span>
        </div>
      </div>

      {loading ? (
        <div className="history-loading">加载中...</div>
      ) : history.length === 0 ? (
        <div className="history-empty">
          <p>还没有生成历史</p>
          <p className="empty-hint">生成封面后会显示在这里</p>
        </div>
      ) : (
        <div className="history-list">
          {history.map((item) => {
            const imageKey = `${item.id}:${item.imageUrl}`
            const isBroken = !item.imageUrl || Boolean(brokenImages[imageKey])

            return (
              <div
                key={item.id}
                className={`history-item ${selectedId === item.id ? 'selected' : ''}`}
                onClick={() => setSelectedId(item.id)}
              >
                <div className="item-preview">
                  {isBroken ? (
                    <div className="item-preview-fallback">
                      <ImageOff size={18} aria-hidden="true" />
                    </div>
                  ) : (
                    <img
                      src={item.imageUrl}
                      alt={`《${item.title || '未命名文章'}》历史封面`}
                      onError={() => markBroken(imageKey)}
                    />
                  )}
                  {item.cached && <span className="cached-badge">缓存</span>}
                </div>
                <div className="item-info">
                  <h4 title={item.title}>{item.title || '未命名文章'}</h4>
                  <div className="item-meta">
                    {item.style && (
                      <span className="meta-tag">{STYLE_LABELS[item.style] || item.style}</span>
                    )}
                    {item.color && (
                      <span className="meta-tag">{COLOR_LABELS[item.color] || item.color}</span>
                    )}
                    {item.provider && (
                      <span className="meta-tag meta-tag--provider">{item.provider}</span>
                    )}
                  </div>
                  <p className="item-time">
                    {new Date(item.createdAt).toLocaleString('zh-CN')}
                  </p>
                </div>
                <div className="item-actions">
                  <Button
                    variant="secondary"
                    className="btn-action"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDownload(item.imageUrl, item.title)
                    }}
                    title="下载"
                    aria-label={`下载《${item.title || '未命名文章'}》封面`}
                  >
                    <Download size={14} aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    className="btn-action"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleCopyUrl(item.imageUrl)
                    }}
                    title="复制 URL"
                    aria-label="复制图片 URL"
                  >
                    <Copy size={14} aria-hidden="true" />
                  </Button>
                  <Button
                    variant="danger"
                    className="btn-action"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDelete(item.id)
                    }}
                    title="删除"
                    aria-label={`删除《${item.title || '未命名文章'}》记录`}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default CoverHistory
