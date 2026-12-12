import React, { useState } from 'react'
import { ImageOff, Layers, Plus, Sparkles, Trash2, X, Zap } from 'lucide-react'
import Button from '../Button/Button'
import { Input, Select, Textarea } from '../FormControls/FormControls'
import { toast } from '../Toast/Toast'
import { fetchJson } from '../../utils/apiHelpers'
import './BatchCoverGenerator.css'

// 暂时停止使用
interface CoverConfig {
  id: string
  title: string
  content: string
  style: string
  color: string
}

export interface BatchCoverResult {
  index: number
  title: string
  imageUrl: string
  cached?: boolean
  warning?: string
}

interface BatchCoverResponse {
  results: BatchCoverResult[]
}

interface BatchCoverGeneratorProps {
  onClose: () => void
  onSuccess?: (results: BatchCoverResult[]) => void
}

const STYLE_OPTIONS = [
  { value: 'modern', label: '现代风格' },
  { value: 'minimalist', label: '极简风格' },
  { value: 'gradient', label: '渐变风格' },
  { value: 'illustration', label: '插画风格' },
  { value: 'photography', label: '摄影风格' },
  { value: 'abstract', label: '抽象风格' },
] as const

const COLOR_OPTIONS = [
  { value: 'matcha', label: '抹茶绿' },
  { value: 'slushie', label: '冰沙蓝' },
  { value: 'lemon', label: '柠檬黄' },
  { value: 'ube', label: '紫薯紫' },
  { value: 'pomegranate', label: '石榴红' },
  { value: 'blueberry', label: '蓝莓蓝' },
] as const

export const BatchCoverGenerator: React.FC<BatchCoverGeneratorProps> = ({
  onClose,
  onSuccess,
}) => {
  const [covers, setCover] = useState<CoverConfig[]>([
    {
      id: '1',
      title: '',
      content: '',
      style: 'modern',
      color: 'matcha',
    },
  ])
  const [provider, setProvider] = useState<'local' | 'stability'>('local')
  const [generating, setGenerating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<BatchCoverResult[]>([])
  const [showResults, setShowResults] = useState(false)
  const [brokenResults, setBrokenResults] = useState<Record<number, boolean>>({})

  const addCover = () => {
    const newId = (Math.max(...covers.map(c => parseInt(c.id, 10))) + 1).toString()
    setCover([
      ...covers,
      {
        id: newId,
        title: '',
        content: '',
        style: 'modern',
        color: 'matcha',
      },
    ])
  }

  const removeCover = (id: string) => {
    if (covers.length > 1) {
      setCover(covers.filter(c => c.id !== id))
    }
  }

  const updateCover = (id: string, field: keyof Omit<CoverConfig, 'id'>, value: string) => {
    setCover(covers.map(c => (c.id === id ? { ...c, [field]: value } : c)))
  }

  const handleGenerate = async () => {
    const validCovers = covers.filter(c => c.title.trim())
    if (validCovers.length === 0) {
      toast.warn('请至少输入一个标题')
      return
    }

    if (validCovers.length > 10) {
      toast.warn('单次最多生成 10 个封面')
      return
    }

    try {
      setGenerating(true)
      setProgress(0)
      setResults([])
      setBrokenResults({})

      const data = await fetchJson<BatchCoverResponse>('/api/generate-covers-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ covers: validCovers, provider }),
      })

      const nextResults = Array.isArray(data.results) ? data.results : []
      setResults(nextResults)
      setProgress(100)
      setShowResults(true)
      onSuccess?.(nextResults)
    } catch (error) {
      console.error('Batch generation error:', error)
      toast.error('批量生成失败，请重试')
    } finally {
      setGenerating(false)
    }
  }

  if (showResults) {
    return (
      <div className="batch-modal-overlay" onClick={onClose}>
        <div className="batch-modal" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <div className="modal-title-group">
              <Sparkles size={18} aria-hidden="true" />
              <h2>生成结果</h2>
            </div>
            <Button variant="ghost" className="btn-close" onClick={onClose} aria-label="关闭">
              <X size={18} aria-hidden="true" />
            </Button>
          </div>

          <div className="results-container">
            {results.map((result) => {
              const isBroken = !result.imageUrl || Boolean(brokenResults[result.index])
              return (
                <div key={result.index} className="result-item">
                  {isBroken ? (
                    <div className="result-fallback">
                      <ImageOff size={20} aria-hidden="true" />
                      <span>加载失败</span>
                    </div>
                  ) : (
                    <img
                      src={result.imageUrl}
                      alt={`《${result.title || '未命名文章'}》候选封面`}
                      onError={() => setBrokenResults(prev => ({ ...prev, [result.index]: true }))}
                    />
                  )}
                  <div className="result-info">
                    <h4 title={result.title}>{result.title}</h4>
                    {result.cached && <span className="cached-badge">缓存</span>}
                    {result.warning && <p className="warning">{result.warning}</p>}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="modal-footer">
            <Button variant="secondary" onClick={onClose}>
              关闭
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="batch-modal-overlay" onClick={onClose}>
      <div className="batch-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Layers size={18} aria-hidden="true" />
            <h2>批量生成封面</h2>
          </div>
          <Button variant="ghost" className="btn-close" onClick={onClose} aria-label="关闭">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>

        <div className="modal-content">
          {/* API 提供商选择 */}
          <div className="form-section">
            <label className="form-label">API 提供商</label>
            <div className="provider-options">
              <label className={`radio-option ${provider === 'local' ? 'is-selected' : ''}`}>
                <Input
                  type="radio"
                  value="local"
                  checked={provider === 'local'}
                  onChange={() => setProvider('local')}
                />
                <span>本地生成（演示）</span>
              </label>
              <label className={`radio-option ${provider === 'stability' ? 'is-selected' : ''}`}>
                <Input
                  type="radio"
                  value="stability"
                  checked={provider === 'stability'}
                  onChange={() => setProvider('stability')}
                />
                <span>Stability AI</span>
                <span className="provider-ready-pill">已配置</span>
              </label>
            </div>
          </div>

          {/* 封面列表 */}
          <div className="form-section">
            <div className="section-header">
              <label className="form-label">封面配置</label>
              <span className="count-badge">{covers.length} / 10</span>
            </div>

            <div className="covers-list">
              {covers.map((cover, index) => (
                <div key={cover.id} className="cover-config">
                  <div className="config-number">{index + 1}</div>

                  <div className="config-fields">
                    <div className="field-group">
                      <label>标题 *</label>
                      <Input
                        type="text"
                        value={cover.title}
                        onChange={(e) => updateCover(cover.id, 'title', e.target.value)}
                        placeholder="输入文章标题"
                      />
                    </div>

                    <div className="field-group">
                      <label>内容（可选）</label>
                      <Textarea
                        value={cover.content}
                        onChange={(e) => updateCover(cover.id, 'content', e.target.value)}
                        placeholder="输入文章内容摘要（用于生成更准确的封面）"
                        rows={2}
                      />
                    </div>

                    <div className="field-row">
                      <div className="field-group">
                        <label>风格</label>
                        <Select
                          label="风格"
                          value={cover.style}
                          onValueChange={(value) => updateCover(cover.id, 'style', value)}
                          options={STYLE_OPTIONS}
                        />
                      </div>

                      <div className="field-group">
                        <label>颜色</label>
                        <Select
                          label="颜色"
                          value={cover.color}
                          onValueChange={(value) => updateCover(cover.id, 'color', value)}
                          options={COLOR_OPTIONS}
                        />
                      </div>
                    </div>
                  </div>

                  {covers.length > 1 && (
                    <Button
                      variant="danger"
                      className="btn-remove"
                      onClick={() => removeCover(cover.id)}
                      title="删除"
                      aria-label={`删除第 ${index + 1} 条封面配置`}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))}
            </div>

            {covers.length < 10 && (
              <Button variant="secondary" className="btn-add-cover" onClick={addCover}>
                <Plus size={15} aria-hidden="true" />
                添加更多封面
              </Button>
            )}
          </div>

          {/* 进度条 */}
          {generating && (
            <div className="progress-section">
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
              <p className="progress-text">生成中... {progress}%</p>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <Button variant="secondary" onClick={onClose} disabled={generating}>
            取消
          </Button>
          <Button
            variant="brand"
            onClick={handleGenerate}
            disabled={generating || covers.every(c => !c.title.trim())}
          >
            <Zap size={15} aria-hidden="true" />
            {generating ? '生成中...' : '开始生成'}
          </Button>
        </div>
      </div>
    </div>
  )
}

export default BatchCoverGenerator
