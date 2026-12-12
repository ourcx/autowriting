import React, { useCallback, useEffect, useState } from 'react'
import { Check, Image as ImageIcon, ImageOff, Trash2 } from 'lucide-react'
import Button from '../Button/Button'
import { showConfirm } from '../Toast/Toast'
import { fetchJson } from '../../utils/apiHelpers'
import './ImageLibrary.css'

export interface ImageItem {
  id: string
  title: string
  category: string
  tags: string[]
  provider: string
  imageUrl: string
  createdAt: string
  updatedAt: string
}

interface ImageLibraryProps {
  onImageSelect?: (image: ImageItem) => void
  selectedImageUrl?: string | null
  selectionLabel?: string
}

interface ImageStats {
  totalImages: number
  categories: number
  providers: number
}

export const ImageLibrary: React.FC<ImageLibraryProps> = ({
  onImageSelect,
  selectedImageUrl = null,
  selectionLabel = '设为封面',
}) => {
  const [images, setImages] = useState<ImageItem[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [allTags, setAllTags] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [stats, setStats] = useState<ImageStats | null>(null)
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({})

  const loadImages = useCallback(async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams()
      if (selectedCategory) params.append('category', selectedCategory)
      if (selectedTags.length > 0) params.append('tags', selectedTags.join(','))

      setImages(await fetchJson<ImageItem[]>(`/api/images?${params}`))
    } catch (error) {
      console.error('Error loading images:', error)
    } finally {
      setLoading(false)
    }
  }, [selectedCategory, selectedTags])

  const loadCategories = useCallback(async () => {
    try {
      setCategories(await fetchJson<string[]>('/api/images/categories'))
    } catch (error) {
      console.error('Error loading categories:', error)
    }
  }, [])

  const loadTags = useCallback(async () => {
    try {
      setAllTags(await fetchJson<string[]>('/api/images/tags'))
    } catch (error) {
      console.error('Error loading tags:', error)
    }
  }, [])

  const loadStats = useCallback(async () => {
    try {
      setStats(await fetchJson<ImageStats>('/api/images/stats'))
    } catch (error) {
      console.error('Error loading stats:', error)
    }
  }, [])

  useEffect(() => {
    void loadCategories()
    void loadTags()
    void loadStats()
  }, [loadCategories, loadStats, loadTags])

  useEffect(() => {
    void loadImages()
  }, [loadImages])

  const handleDeleteImage = (id: string) => {
    showConfirm({
      message: '确定要删除这张图片吗？',
      confirmText: '删除',
      danger: true,
      onConfirm: async () => {
        try {
          await fetchJson(`/api/images/${id}`, { method: 'DELETE' })
          void loadImages()
          void loadStats()
        } catch (error) {
          console.error('Error deleting image:', error)
        }
      },
    })
  }

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    )
  }

  const markImageBroken = (key: string) => {
    setBrokenImages((prev) => (prev[key] ? prev : { ...prev, [key]: true }))
  }

  return (
    <div className="image-library">
      <div className="library-header">
        <div className="library-title-group">
          <h3>图片库</h3>
          <span className="library-subtitle">复用已保存的封面与文章配图</span>
        </div>
        {stats && (
          <div className="library-stats">
            <span className="library-stat-pill">总计 {stats.totalImages} 张</span>
            <span className="library-stat-pill">分类 {stats.categories} 个</span>
            <span className="library-stat-pill">来源 {stats.providers} 个</span>
          </div>
        )}
      </div>

      {/* 筛选器 */}
      <div className="library-filters">
        <div className="filter-section">
          <h4>分类</h4>
          <div className="filter-options">
            <Button
              variant="plain"
              className={`filter-btn ${!selectedCategory ? 'active' : ''}`}
              onClick={() => setSelectedCategory(null)}
              aria-pressed={!selectedCategory}
            >
              全部
            </Button>
            {categories.map((cat) => (
              <Button
                variant="plain"
                key={cat}
                className={`filter-btn ${selectedCategory === cat ? 'active' : ''}`}
                onClick={() => setSelectedCategory(cat)}
                aria-pressed={selectedCategory === cat}
              >
                {cat}
              </Button>
            ))}
          </div>
        </div>

        {allTags.length > 0 && (
          <div className="filter-section">
            <h4>标签</h4>
            <div className="filter-tags">
              {allTags.map((tag) => (
                <Button
                  variant="plain"
                  key={tag}
                  className={`tag-btn ${selectedTags.includes(tag) ? 'active' : ''}`}
                  onClick={() => toggleTag(tag)}
                  aria-pressed={selectedTags.includes(tag)}
                >
                  {tag}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 图片网格 */}
      {loading ? (
        <div className="library-loading">加载中...</div>
      ) : images.length === 0 ? (
        <div className="library-empty">
          <div className="library-empty-icon">
            <ImageIcon size={24} aria-hidden="true" />
          </div>
          <p>暂无图片</p>
          <span>生成或上传图片后会显示在这里</span>
        </div>
      ) : (
        <div className="images-grid">
          {images.map((image) => {
            const selected = image.imageUrl === selectedImageUrl
            const imageKey = `${image.id}:${image.imageUrl}`
            const isBroken = !image.imageUrl || Boolean(brokenImages[imageKey])

            const previewMedia = isBroken ? (
              <div className="image-preview-fallback">
                <ImageOff size={22} aria-hidden="true" />
                <span>图片加载失败</span>
              </div>
            ) : (
              <img
                src={image.imageUrl}
                alt={`${image.title || '未命名'}图片素材`}
                onError={() => markImageBroken(imageKey)}
              />
            )

            return (
              <div key={image.id} className={`image-card${selected ? ' is-selected' : ''}`}>
                <div className="image-preview">
                  {onImageSelect ? (
                    <Button
                      variant="plain"
                      className="image-preview-button"
                      type="button"
                      onClick={() => onImageSelect(image)}
                      aria-label={`${selectionLabel}：${image.title || '未命名图片'}`}
                    >
                      {previewMedia}
                    </Button>
                  ) : (
                    previewMedia
                  )}
                  {selected && (
                    <span className="image-selected-badge">
                      <Check size={12} aria-hidden="true" />
                      当前封面
                    </span>
                  )}
                </div>

                <div className="image-info">
                  <h5 title={image.title || '未命名图片'}>{image.title || '未命名图片'}</h5>
                  <div className="image-meta-row">
                    {image.category && <span className="image-category">{image.category}</span>}
                    {image.provider && <span className="image-provider">{image.provider}</span>}
                  </div>
                  {image.tags.length > 0 && (
                    <div className="image-tags">
                      {image.tags.map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="image-date">
                    {new Date(image.createdAt).toLocaleDateString('zh-CN')}
                  </p>
                  <div className={`image-actions${onImageSelect ? '' : ' image-actions--single'}`}>
                    {onImageSelect && (
                      <Button
                        variant={selected ? 'secondary' : 'brand'}
                        className={`btn-select-image${selected ? ' is-selected' : ''}`}
                        type="button"
                        onClick={() => onImageSelect(image)}
                        disabled={selected}
                      >
                        {selected ? <Check size={14} aria-hidden="true" /> : <ImageIcon size={14} aria-hidden="true" />}
                        {selected ? '已设为封面' : selectionLabel}
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      className="btn-delete"
                      type="button"
                      onClick={() => handleDeleteImage(image.id)}
                      title="删除图片"
                      aria-label={`删除图片：${image.title || '未命名图片'}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default ImageLibrary
