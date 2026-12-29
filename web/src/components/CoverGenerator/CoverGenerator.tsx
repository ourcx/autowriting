import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { BookmarkPlus, ClipboardPaste, Download, ImageOff, RefreshCw, Sparkles } from 'lucide-react'
import Button from '../Button/Button'
import { FilePicker, Select, Textarea } from '../FormControls/FormControls'
import { toast } from '../Toast/Toast'
import './CoverGenerator.css'
import { loadAIConfig, loadGenCliPairingCode, type CoverProvider } from '../../utils/aiConfig'
import { IMAGE_PROVIDER_CATALOG, type ImageProviderCatalogItem } from '../../../shared/platformAiConfig'
import {
  fetchImageProviders,
  generateCoverImage,
  generateCoverWithLocalGenCli,
  generateOpenRouterCoverInBrowser,
  uploadBase64Image,
} from '../../utils/apiHelpers'

interface CoverGeneratorProps {
  title: string
  content: string
  articleId?: string
  onCoverGenerated?: (imageUrl: string) => void
}

interface ProviderOption {
  id: CoverProvider
  name: string
  desc: string
  vendor: string
  domestic: boolean
  ready: boolean
  models: string[]
}

function buildFallbackProviders(): ProviderOption[] {
  return [
    ...IMAGE_PROVIDER_CATALOG.map(item => ({
      id: item.id as CoverProvider,
      name: item.name,
      desc: item.desc,
      vendor: item.vendor,
      domestic: item.domestic,
      ready: item.id === 'local',
      models: item.models,
    })),
    {
      id: 'gencli',
      name: 'Gen CLI',
      desc: '本机终端调用 GPT Image 2',
      vendor: '本机',
      domestic: true,
      ready: Boolean(loadGenCliPairingCode()),
      models: [],
    },
  ]
}

function mapServerProviders(items: ImageProviderCatalogItem[]): ProviderOption[] {
  const list: ProviderOption[] = items.map(item => ({
    id: item.id as CoverProvider,
    name: item.name,
    desc: item.desc,
    vendor: item.vendor,
    domestic: item.domestic,
    ready: Boolean(item.ready || item.id === 'local'),
    models: item.models || [],
  }))
  list.push({
    id: 'gencli',
    name: 'Gen CLI',
    desc: '本机终端调用 GPT Image 2',
    vendor: '本机',
    domestic: true,
    ready: Boolean(loadGenCliPairingCode()),
    models: [],
  })
  return list
}

// localStorage key for persisting cover image per article
const coverStorageKey = (id?: string) =>
  id ? `cover_image_${id}` : null

function defaultCoverPrompt(title: string): string {
  return `生成一个微信公众号文章封面，画幅 2.35:1，简约、有设计感，不使用写实物体，不添加 Logo 或水印。文章标题是：${title.trim() || '公众号文章标题'}。`
}

function buildTimestampedFilename(prefix: string, ext: string): string {
  return `${prefix}-${Date.now()}.${ext}`
}

export const CoverGenerator: React.FC<CoverGeneratorProps> = ({
  title,
  content,
  articleId,
  onCoverGenerated,
}) => {
  const [providers, setProviders] = useState<ProviderOption[]>(() => buildFallbackProviders())
  const [serverDefaultProvider, setServerDefaultProvider] = useState<CoverProvider | null>(null)
  const [provider, setProvider] = useState<CoverProvider>(() => loadAIConfig().coverProvider || 'local')
  const userPickedProviderRef = useRef(false)
  const selectProvider = useCallback((next: CoverProvider) => {
    userPickedProviderRef.current = true
    setProvider(next)
  }, [])
  const [customPrompt, setCustomPrompt] = useState(() => defaultCoverPrompt(title))
  const [isGenerating, setIsGenerating] = useState(false)
  const [generatedImage, setGeneratedImage] = useState<string | null>(null)
  const [previewBroken, setPreviewBroken] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missingKey, setMissingKey] = useState<string | null>(null)
  const [isSavingToLibrary, setIsSavingToLibrary] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [isPasteZoneFocused, setIsPasteZoneFocused] = useState(false)
  const pasteZoneRef = useRef<HTMLDivElement>(null)
  const previousDefaultPromptRef = useRef(defaultCoverPrompt(title))
  // 生成与上传共用序号，避免旧请求覆盖后来选择的封面。
  const imageRequestRef = useRef(0)

  const sortedProviders = useMemo(
    () => [...providers].sort((a, b) => {
      if (serverDefaultProvider) {
        if (a.id === serverDefaultProvider && b.id !== serverDefaultProvider) return -1
        if (b.id === serverDefaultProvider && a.id !== serverDefaultProvider) return 1
      }
      return Number(b.ready) - Number(a.ready)
    }),
    [providers, serverDefaultProvider],
  )

  const providerSelectOptions = useMemo(
    () => sortedProviders.map(p => ({
      value: p.id,
      label: `${p.name} · ${p.vendor}${p.id === serverDefaultProvider ? '（默认）' : ''}${p.ready ? '（已就绪）' : '（未配置）'}`,
    })),
    [sortedProviders, serverDefaultProvider],
  )

  const quickPickProviders = useMemo(() => {
    const ready = sortedProviders.filter(p => p.ready)
    if (ready.length <= 5) return ready
    const top = ready.slice(0, 4)
    const localItem = ready.find(p => p.id === 'local')
    if (localItem && !top.some(p => p.id === 'local')) {
      return [...top, localItem]
    }
    return ready.slice(0, 5)
  }, [sortedProviders])

  const selectedProviderValue = useMemo(
    () => (sortedProviders.some(p => p.id === provider) ? provider : (sortedProviders[0]?.id ?? 'local')),
    [sortedProviders, provider],
  )

  const currentProvider = useMemo(
    () => providers.find(p => p.id === selectedProviderValue),
    [providers, selectedProviderValue],
  )

  // 拉取平台已配置的生图引擎目录，默认严格使用管理员配置的默认封面生图引擎
  useEffect(() => {
    let active = true
    fetchImageProviders()
      .then(data => {
        if (!active || !Array.isArray(data.providers) || !data.providers.length) return
        const mapped = mapServerProviders(data.providers)
        setProviders(mapped)
        const serverDefault = (data.defaultCoverProvider || null) as CoverProvider | null
        setServerDefaultProvider(serverDefault)
        const preferred = mapped.find(p => p.id === serverDefault && p.ready)
          || mapped.find(p => p.id === serverDefault)
          || mapped.find(p => p.ready && p.id !== 'local' && p.id !== 'qwen-edit' && p.id !== 'gencli')
          || mapped.find(p => p.ready && p.id !== 'local' && p.id !== 'qwen-edit')
          || mapped.find(p => p.id === 'local')
        if (preferred && !userPickedProviderRef.current) {
          setProvider(preferred.id)
        }
      })
      .catch(() => { /* 使用本地目录兜底 */ })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const nextDefaultPrompt = defaultCoverPrompt(title)
    setCustomPrompt(current => current === previousDefaultPromptRef.current ? nextDefaultPrompt : current)
    previousDefaultPromptRef.current = nextDefaultPrompt
  }, [title])

  // 挂载时从 localStorage 恢复封面（刷新后保持）
  useEffect(() => {
    imageRequestRef.current += 1
    setGeneratedImage(null)
    setPreviewBroken(false)
    setIsGenerating(false)
    const key = coverStorageKey(articleId)
    try {
      const saved = key ? localStorage.getItem(key) : null
      if (saved) {
        setGeneratedImage(saved)
        onCoverGenerated?.(saved)
      }
    } catch {
      toast.warn("无法读取浏览器中的封面缓存，请从图片库重新选择")
    }
    return () => { imageRequestRef.current += 1 }
  }, [articleId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (provider === 'gencli') {
      setMissingKey(loadGenCliPairingCode() ? null : '本机配对码')
      return
    }
    const prov = providers.find(p => p.id === provider)
    if (!prov || prov.id === 'local' || prov.ready) {
      setMissingKey(null)
      return
    }
    // 兼容管理员在浏览器保留的临时本地 Key
    const cfg = loadAIConfig()
    const hasLocalFallback = (
      (provider === 'zhipu' && Boolean((cfg.zhipuImageApiKey || cfg.zhipuApiKey).trim())) ||
      ((provider === 'gpt-image' || provider === 'openai') && Boolean((cfg.coverApiKey || cfg.articleApiKey).trim())) ||
      (provider === 'openrouter' && Boolean(cfg.openrouterApiKey.trim())) ||
      (provider === 'doubao' && Boolean(cfg.doubaoApiKey.trim() && cfg.doubaoModel.trim())) ||
      (['siliconflow', 'z-image', 'flux-schnell', 'flux-dev', 'flux-pro', 'qwen-edit'].includes(provider) && Boolean(cfg.siliconflowApiKey.trim())) ||
      (provider === 'stability' && Boolean(cfg.coverApiKey.trim()))
    )
    setMissingKey(hasLocalFallback ? null : `${prov.vendor} API Key`)
  }, [provider, providers])

  // 将封面图片 URL 持久化到 localStorage，供发布预览页读取
  const persistCover = useCallback((dataUrl: string) => {
    const key = coverStorageKey(articleId)
    if (key) {
      try { localStorage.setItem(key, dataUrl) } catch {
        toast.warn("封面缓存保存失败，刷新后可能丢失，请下载备份或从图片库重新选择")
      }
    }
    onCoverGenerated?.(dataUrl)
  }, [articleId, onCoverGenerated])

  const handleGenerate = async () => {
    if (!title.trim()) {
      setError('文章标题为空，无法生成封面')
      return
    }
    setIsGenerating(true)
    setError(null)
    const requestId = ++imageRequestRef.current
    const isCurrent = () => imageRequestRef.current === requestId

    try {
      const aiConfig = loadAIConfig()
      if (provider === 'gencli') {
        const { imageUrl } = await generateCoverWithLocalGenCli(customPrompt, loadGenCliPairingCode())
        if (!isCurrent()) return
        setGeneratedImage(imageUrl)
        setPreviewBroken(false)
        persistCover(imageUrl)
        try {
          const uploaded = await uploadBase64Image({
            data: imageUrl,
            mimeType: "image/jpeg",
            originalName: buildTimestampedFilename("cover-gencli", "jpg"),
            articleId,
          })
          if (!isCurrent()) return
          const serverUrl = new URL(uploaded.url, window.location.origin).href
          setGeneratedImage(serverUrl)
          persistCover(serverUrl)
          toast.success("封面已自动保存到图片库")
        } catch {
          if (isCurrent()) toast.warn("封面已生成，但自动保存到图片库失败，请下载备份或重试保存")
        }
        return
      }

      const body: Record<string, unknown> = {
        title,
        content: content.substring(0, 500),
        style: 'prompt',
        color: 'auto',
        provider,
        customPrompt: customPrompt.trim(),
        articleId,
        aiConfig: {
          siliconflowApiKey: aiConfig.siliconflowApiKey,
          siliconflowModel: aiConfig.siliconflowModel,
          doubaoApiKey: aiConfig.doubaoApiKey,
          doubaoBaseUrl: aiConfig.doubaoBaseUrl,
          doubaoModel: aiConfig.doubaoModel,
          coverApiKey: aiConfig.coverApiKey,
          openaiImageModel: aiConfig.openaiImageModel,
          articleApiKey: aiConfig.articleApiKey,
          zhipuApiKey: aiConfig.zhipuApiKey,
          zhipuImageApiKey: aiConfig.zhipuImageApiKey,
          glmApiKey: aiConfig.glmApiKey,
        },
      }
      // Qwen-Edit：带入当前封面作为基图
      if (provider === 'qwen-edit' && generatedImage) {
        body.baseImageUrl = generatedImage
      }

      const selectedMeta = providers.find(p => p.id === provider)
      const useBrowserOpenRouter = provider === 'openrouter' && !selectedMeta?.ready && Boolean(aiConfig.openrouterApiKey.trim())

      let data: { imageUrl: string; warning?: string } = useBrowserOpenRouter
        ? await generateOpenRouterCoverInBrowser(customPrompt, aiConfig.openrouterApiKey)
        : await generateCoverImage(body)
      if (!isCurrent()) return

      if (useBrowserOpenRouter) {
        // 上传完成前也可立即进入发布页，读取已生成的封面。
        setGeneratedImage(data.imageUrl)
        setPreviewBroken(false)
        persistCover(data.imageUrl)
        try {
          const uploaded = await uploadBase64Image({
            data: data.imageUrl,
            mimeType: 'image/png',
            originalName: buildTimestampedFilename(`cover-${title}`, 'png'),
            articleId,
          })
          data = {
            imageUrl: uploaded.url.startsWith('http')
              ? uploaded.url
              : `${window.location.origin}${uploaded.url}`,
          }
        } catch {
          if (isCurrent()) toast.warn('封面已生成，但保存到图片库失败，请先下载备份')
        }
      }
      if (!isCurrent()) return

      if (data.warning) {
        console.warn('[CoverGenerator] warning:', data.warning)
      }

      if (!data.imageUrl) {
        throw new Error('服务端未返回图片 URL')
      }

      setGeneratedImage(data.imageUrl)
      setPreviewBroken(false)
      persistCover(data.imageUrl)
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : '生成封面失败，请重试')
    } finally {
      if (isCurrent()) setIsGenerating(false)
    }
  }

  const handleDownload = () => {
    if (!generatedImage) return
    const a = document.createElement('a')
    a.href = generatedImage
    a.download = buildTimestampedFilename('cover', generatedImage.startsWith('data:image/jpeg;') ? 'jpg' : 'png')
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const handleSaveToLibrary = async () => {
    if (!generatedImage) return
    setIsSavingToLibrary(true)
    try {
      const jpeg = generatedImage.startsWith('data:image/jpeg;')
      await uploadBase64Image({
        data: generatedImage,
        mimeType: jpeg ? 'image/jpeg' : 'image/png',
        originalName: buildTimestampedFilename(`cover-${title}`, jpeg ? 'jpg' : 'png'),
      })
      toast.success('已保存到图片库')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存到图片库失败')
    } finally {
      setIsSavingToLibrary(false)
    }
  }

  // 将 File 对象读成 base64 data URL，保存到本地图片库后设为当前封面。
  const applyImageFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('只支持图片文件')
      return
    }
    const reader = new FileReader()
    const requestId = ++imageRequestRef.current
    setIsGenerating(false)
    reader.onload = async (e) => {
      if (imageRequestRef.current !== requestId) return
      const dataUrl = e.target?.result as string
      // 先保存浏览器内的图片，再异步上传图片库。用户立即切到发布页时，
      // 首次草稿也能读取封面，不必等上传接口返回后再推第二次。
      setGeneratedImage(dataUrl)
      setPreviewBroken(false)
      persistCover(dataUrl)
      try {
        const ext = file.type.split('/')[1] || 'png'
        const uploaded = await uploadBase64Image({
          data: dataUrl,
          mimeType: file.type,
          originalName: buildTimestampedFilename('cover-paste', ext),
          articleId,
        })
        if (imageRequestRef.current !== requestId) return
        const serverUrl = uploaded.url.startsWith('http')
          ? uploaded.url
          : `${window.location.origin}${uploaded.url}`
        setGeneratedImage(serverUrl)
        setPreviewBroken(false)
        persistCover(serverUrl)
        toast.success('封面已保存到本地图片库，发布预览页将自动使用')
      } catch {
        if (imageRequestRef.current === requestId) toast.warn('封面自动保存失败，暂时保留浏览器预览，请下载备份或重试保存')
      }
    }
    reader.onerror = () => {
      if (imageRequestRef.current === requestId) toast.error("无法读取图片文件，请重新选择")
    }
    reader.readAsDataURL(file)
  }, [persistCover, articleId])

  // 全局 paste 监听（聚焦到粘贴区时生效）
  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData.items)
    const imgItem = items.find(i => i.type.startsWith('image/'))
    if (imgItem) {
      e.preventDefault()
      const file = imgItem.getAsFile()
      if (file) applyImageFile(file)
    }
  }, [applyImageFile])

  // 拖拽
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(true)
  }, [])
  const handleDragLeave = useCallback(() => setIsDragOver(false), [])
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) applyImageFile(file)
  }, [applyImageFile])

  // 点击粘贴区 → 聚焦并给出明确 DOM/视觉反馈，让用户直接 Ctrl+V
  const handlePasteZoneClick = useCallback(() => {
    pasteZoneRef.current?.focus()
    setIsPasteZoneFocused(true)
  }, [])

  const isEngineReady = !missingKey

  return (
    <div className="cg-root">

      {/* ── 左列：配置面板 ── */}
      <div className="cg-config">

        {/* 文章标题 */}
        <div className="cg-field">
          <span className="cg-label">
            文章标题
            <span className="cg-label-opt">同步自当前文章，请在正文顶部修改</span>
          </span>
          <div className="cg-title-chip">{title || '（未填写标题）'}</div>
        </div>

        {/* 生成模型选择器 */}
        <div className="cg-field">
          <span className="cg-label">
            生成模型
            <span className="cg-label-opt">国内优先 · 管理员统一托管</span>
          </span>

          <Select
            label="生成模型"
            value={selectedProviderValue}
            onValueChange={(value) => selectProvider(value as CoverProvider)}
            options={providerSelectOptions}
          />

          {/* 已就绪模型快捷切换行 */}
          {quickPickProviders.length > 0 && (
            <div className="cg-quick-chips" role="group" aria-label="快捷切换已就绪生图引擎">
              {quickPickProviders.map(p => (
                <Button
                  variant="plain"
                  key={p.id}
                  className={`cg-quick-chip cg-provider-card ${selectedProviderValue === p.id ? 'is-active active' : ''}`}
                  onClick={() => selectProvider(p.id)}
                  aria-pressed={selectedProviderValue === p.id}
                >
                  <span className="cg-status-dot is-ready" aria-hidden="true" />
                  <span>{p.name}{p.id === serverDefaultProvider ? ' · 默认' : ''}</span>
                </Button>
              ))}
            </div>
          )}

          {/* 当前选中引擎详情信息盒 */}
          {currentProvider && (
            <div className="cg-engine-info">
              <div className="cg-engine-meta">
                <span className="cg-engine-vendor">{currentProvider.vendor}</span>
                <span className={`cg-engine-badge ${isEngineReady ? 'cg-engine-badge--ready' : 'cg-engine-badge--warn'}`}>
                  <span className={`cg-status-dot ${isEngineReady ? 'is-ready' : 'is-warn'}`} aria-hidden="true" />
                  {isEngineReady ? '已就绪' : '需配置 Key'}
                </span>
              </div>
              <p className="cg-engine-desc">{currentProvider.desc}</p>
            </div>
          )}
        </div>

        {/* Key 缺失提示 */}
        {missingKey && (
          <div className="cg-notice cg-notice--warn">
            <span>
              当前平台尚未配置 {missingKey}（{currentProvider?.name}），可切换带绿点已就绪的生图模型，或联系管理员在后台开启。
            </span>
          </div>
        )}

        {/* Qwen-Edit 状态提示 */}
        {provider === 'qwen-edit' && !missingKey && (
          <div className={`cg-notice ${generatedImage ? 'cg-notice--ok' : 'cg-notice--info'}`}>
            {generatedImage
              ? '将对当前封面进行 AI 精修，可在下方输入编辑指令'
              : '请先用其他模型生成一张基础封面，再切换到此模式精修'}
          </div>
        )}

        {provider === 'openrouter' && !currentProvider?.ready && (
          <div className="cg-notice cg-notice--info">
            未检测到平台托管 OpenRouter Key，将尝试使用本机配置调用。建议由管理员在「管理后台 → AI 配置」统一配置。
          </div>
        )}
        {provider === 'gpt-image' && (
          <div className="cg-notice cg-notice--info">使用 OpenAI 官方 GPT Image，支持服务端统一密钥或管理员浏览器直连。</div>
        )}
        {provider === 'gencli' && (
          <div className="cg-notice cg-notice--info">由本机 Gen CLI 调用模型，生成后自动保存到图片库，也可下载备份。</div>
        )}

        {/* 图像提示词 */}
        <div className="cg-field">
          <span className="cg-label">图像提示词</span>
          <Textarea
            className="ui-textarea cg-prompt-input"
            value={customPrompt}
            onChange={e => setCustomPrompt(e.target.value)}
            placeholder="描述需要生成的画面"
            rows={3}
          />
        </div>

        {/* 错误信息 */}
        {error && (
          <div className="cg-notice cg-notice--error">
            {error}
          </div>
        )}

        {/* 生成按钮 */}
        <Button
          variant="brand"
          className="cg-generate-btn"
          onClick={handleGenerate}
          disabled={isGenerating || !title.trim() || !customPrompt.trim() || !!missingKey}
        >
          {isGenerating ? (
            <>
              <span className="cg-spinner" aria-hidden="true" />
              生成中…
            </>
          ) : (
            <>
              <Sparkles size={15} aria-hidden="true" />
              {provider === 'qwen-edit' && generatedImage ? '精修封面' : '生成封面'}
            </>
          )}
        </Button>

      </div>

      {/* ── 右列：预览画廊卡片 ── */}
      <div className="cg-preview">
        <div className="cg-preview-header">
          <span className="cg-preview-title">公众号封面预览</span>
          <span className="cg-ratio-badge">2.35 : 1</span>
        </div>

        {generatedImage ? (
          <>
            <div className="cg-preview-frame">
              {previewBroken ? (
                <div className="cg-preview-fallback">
                  <ImageOff size={28} aria-hidden="true" />
                  <span>封面图片加载失败，可重新生成或粘贴新图片替换</span>
                </div>
              ) : (
                <img
                  src={generatedImage}
                  alt={`《${title.trim() || '未命名文章'}》封面预览`}
                  className="cg-preview-img"
                  onError={() => setPreviewBroken(true)}
                />
              )}
            </div>

            <div className="cg-preview-actions">
              <Button variant="brand" onClick={handleDownload} disabled={previewBroken}>
                <Download size={14} aria-hidden="true" />
                下载封面
              </Button>
              <Button
                variant="secondary"
                onClick={handleSaveToLibrary}
                disabled={isSavingToLibrary || previewBroken}
              >
                <BookmarkPlus size={14} aria-hidden="true" />
                {isSavingToLibrary ? '保存中...' : '保存到图片库'}
              </Button>
              <Button
                variant="secondary"
                onClick={handleGenerate}
                disabled={isGenerating}
              >
                <RefreshCw size={14} aria-hidden="true" />
                重新生成
              </Button>
            </div>

            {/* 已有封面时保留紧凑粘贴替换区 */}
            <div
              ref={pasteZoneRef}
              className={`cg-paste-zone cg-paste-zone--compact ${isDragOver ? 'drag-over' : ''} ${isPasteZoneFocused ? 'is-focused' : ''}`}
              tabIndex={0}
              role="region"
              aria-label="粘贴或拖入图片替换封面"
              onClick={handlePasteZoneClick}
              onFocus={() => setIsPasteZoneFocused(true)}
              onBlur={() => setIsPasteZoneFocused(false)}
              onPaste={handlePaste}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <ClipboardPaste size={14} aria-hidden="true" />
              <span>
                {isPasteZoneFocused
                  ? '已聚焦，按 Ctrl+V / ⌘V 粘贴图片替换封面'
                  : '点击此处后按 Ctrl+V 粘贴，或拖入图片替换封面'}
              </span>
              <span className="cg-paste-upload-btn" onClick={(e) => e.stopPropagation()}>
                <FilePicker accept="image/*" onPick={applyImageFile}>
                  选择图片
                </FilePicker>
              </span>
            </div>
          </>
        ) : (
          <>
            {/* 空状态：粘贴/拖入区作为主画布入口 */}
            <div
              ref={pasteZoneRef}
              className={`cg-paste-zone ${isDragOver ? 'drag-over' : ''} ${isPasteZoneFocused ? 'is-focused' : ''}`}
              tabIndex={0}
              role="region"
              aria-label="粘贴或拖入封面图片"
              onClick={handlePasteZoneClick}
              onFocus={() => setIsPasteZoneFocused(true)}
              onBlur={() => setIsPasteZoneFocused(false)}
              onPaste={handlePaste}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <div className="cg-paste-icon">
                <ClipboardPaste size={28} strokeWidth={1.6} aria-hidden="true" />
              </div>
              <p className="cg-paste-title">
                {isPasteZoneFocused ? '已就绪，请按 Ctrl+V / ⌘V 粘贴图片' : '粘贴剪贴板图片'}
              </p>
              <p className="cg-paste-hint">
                {isPasteZoneFocused
                  ? '也可直接把本地图片拖入此区域，或点击下方按钮选择文件'
                  : '点击此处后按 Ctrl+V，或直接拖入图片文件'}
              </p>
              <span className="cg-paste-upload-btn" onClick={(e) => e.stopPropagation()}>
                <FilePicker accept="image/*" onPick={applyImageFile}>
                  选择本地图片
                </FilePicker>
              </span>
            </div>

            <div className="cg-preview-empty">
              <p className="cg-empty-title">或在下方选择模型与提示词后点击「生成封面」</p>
              <p className="cg-empty-hint">公众号 / 今日头条推荐比例 2.35:1 · 小红书长文可复用此封面</p>
            </div>
          </>
        )}
      </div>

    </div>
  )
}

export default CoverGenerator
