import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  CheckCircle2,
  FileAudio,
  FilePlus2,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react"
import {
  cleanSpokenFillerWords,
  type VoiceOutputMode,
} from "../../../shared/voiceTranscript"
import {
  extractErrorMessage,
  transcribeDeepSeekMaterial,
  voiceTranscriptToDraft,
  type VoiceToDraftResponse,
} from "../../utils/apiHelpers"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import Button from "../Button/Button"
import { FilePicker, Textarea } from "../FormControls/FormControls"
import { showConfirm, toast } from "../Toast/Toast"
import "./VoiceDictationModal.css"

export interface VoiceDictationModalProps {
  articleId: string
  title?: string
  deepseekReady?: boolean
  onApplyToMaterials: (markdown: string) => void
  onApplyToArticle: (markdown: string) => void
  onClose: () => void
}

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string
  readonly confidence: number
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined
}

interface SpeechRecognitionResultListLike {
  readonly length: number
  readonly [index: number]: SpeechRecognitionResultLike | undefined
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number
  readonly results: SpeechRecognitionResultListLike
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string
  readonly message?: string
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: ((event: Event) => void) | null
  onend: ((event: Event) => void) | null
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor
  webkitSpeechRecognition?: SpeechRecognitionConstructor
}

const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const MIN_TRANSCRIPT_LENGTH = 10
const MAX_TRANSCRIPT_LENGTH = 30000

const END_PUNCTUATION_RE = /[，。！？；：、,.!?;:\s]$/
const START_PUNCTUATION_RE = /^[，。！？；：、,.!?;:]/

const STRIPPED_FILLERS: ReadonlyArray<string> = [
  "嗯",
  "啊",
  "那个",
  "就是说",
  "然后呢",
  "对吧",
]

const PRESERVED_TRAITS: ReadonlyArray<{ title: string; detail: string }> = [
  {
    title: "第一人称真实经历",
    detail: "保留「我当时怎么想、怎么踩坑」的一手叙事视角，不改写成腔调统一的模板文",
  },
  {
    title: "口头金句",
    detail: "保留讲述时的犀利比喻、自然停顿与鲜活短句，适合直接变成文章金句引文",
  },
  {
    title: "鲜明判断",
    detail: "保留你的立场与取舍，杜绝「综上所述」「值得注意的是」等 AI 套话",
  },
]

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null
  const speechWin = window as SpeechRecognitionWindow
  return speechWin.SpeechRecognition ?? speechWin.webkitSpeechRecognition ?? null
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}

function appendSpokenChunk(prev: string, rawChunk: string): string {
  const chunk = rawChunk.trim()
  if (!chunk) return prev
  const base = prev.trimEnd()
  if (!base) return chunk
  if (END_PUNCTUATION_RE.test(base) || START_PUNCTUATION_RE.test(chunk)) {
    return `${base}${chunk}`
  }
  return `${base}，${chunk}`
}

function appendParagraphChunk(prev: string, rawText: string): string {
  const text = rawText.trim()
  if (!text) return prev
  const base = prev.trimEnd()
  return base ? `${base}\n\n${text}` : text
}

function describeSpeechError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "麦克风权限未开启，请在浏览器地址栏允许访问麦克风"
    case "audio-capture":
      return "未检测到可用麦克风设备，请检查系统音频输入"
    case "network":
      return "浏览器语音识别服务网络异常，可上传录音文件或直接粘贴转写"
    default:
      return "语音识别中断，已录入的文字已保留"
  }
}

export default function VoiceDictationModal({
  articleId,
  title,
  deepseekReady = false,
  onApplyToMaterials,
  onApplyToArticle,
  onClose,
}: VoiceDictationModalProps) {
  const titleId = useId()
  const speechSupported = useMemo(() => getSpeechRecognitionCtor() !== null, [])

  const [transcript, setTranscript] = useState("")
  const [interimText, setInterimText] = useState("")
  const [isRecording, setIsRecording] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [transcribing, setTranscribing] = useState(false)

  const [mode, setMode] = useState<VoiceOutputMode>("draft")
  const [generating, setGenerating] = useState(false)
  const [generationResult, setGenerationResult] = useState<VoiceToDraftResponse | null>(null)
  const [editableOutput, setEditableOutput] = useState("")

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const timerRef = useRef<number | null>(null)
  const stoppingRef = useRef(false)
  const mountedRef = useRef(true)

  const cleanupRecognition = useCallback(() => {
    stoppingRef.current = true
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    const instance = recognitionRef.current
    recognitionRef.current = null
    if (instance) {
      instance.onstart = null
      instance.onend = null
      instance.onresult = null
      instance.onerror = null
      try {
        instance.stop()
      } catch {
        try {
          instance.abort()
        } catch {
          // 忽略已经停止的识别实例报错
        }
      }
    }
  }, [])

  const stopRecording = useCallback(() => {
    cleanupRecognition()
    setIsRecording(false)
    setInterimText("")
  }, [cleanupRecognition])

  const handleClose = useCallback(() => {
    cleanupRecognition()
    onClose()
  }, [cleanupRecognition, onClose])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupRecognition()
    }
  }, [cleanupRecognition])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleClose()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleClose])

  const startRecording = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor()
    if (!SpeechRecognitionCtor) return

    cleanupRecognition()
    stoppingRef.current = false

    const recognition = new SpeechRecognitionCtor()
    recognition.lang = "zh-CN"
    recognition.continuous = true
    recognition.interimResults = true

    recognition.onstart = () => {
      if (!mountedRef.current) return
      setIsRecording(true)
      setElapsedSeconds(0)
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current)
      }
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds(prev => prev + 1)
      }, 1000)
    }

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (!mountedRef.current) return
      let finalSegment = ""
      let interimSegment = ""

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i]
        const alt = res?.[0]
        if (!res || !alt) continue
        if (res.isFinal) {
          finalSegment += alt.transcript
        } else {
          interimSegment += alt.transcript
        }
      }

      if (finalSegment.trim()) {
        setTranscript(prev => appendSpokenChunk(prev, finalSegment))
      }
      setInterimText(interimSegment.trim())
    }

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (!mountedRef.current) return
      if (stoppingRef.current && event.error === "aborted") return
      if (event.error === "no-speech") return
      toast.error(describeSpeechError(event.error))
      stopRecording()
    }

    recognition.onend = () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current)
        timerRef.current = null
      }
      recognitionRef.current = null
      if (!mountedRef.current) return
      setIsRecording(false)
      setInterimText("")
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
    } catch {
      cleanupRecognition()
      toast.error("无法启动语音口述，请检查浏览器麦克风权限")
    }
  }, [cleanupRecognition, stopRecording])

  const handleToggleRecording = () => {
    if (isRecording) {
      stopRecording()
      return
    }
    startRecording()
  }

  const runAudioTranscribe = useCallback(async (file: File) => {
    setTranscribing(true)
    try {
      const { text } = await transcribeDeepSeekMaterial(file)
      if (!mountedRef.current) return
      if (!text.trim()) {
        toast.warn("未识别出有效语音内容，请检查录音音量或清晰度")
        return
      }
      setTranscript(prev => appendParagraphChunk(prev, text))
      toast.success(`已完成「${file.name}」转写并追加到口述区`)
    } catch (error: unknown) {
      if (!mountedRef.current) return
      toast.error(extractErrorMessage(error, "录音转写失败，请稍后重试"))
    } finally {
      if (mountedRef.current) {
        setTranscribing(false)
      }
    }
  }, [])

  const handlePickAudioFile = (file: File) => {
    if (!deepseekReady || transcribing || generating) return
    if (!file.size || file.size > MAX_AUDIO_BYTES) {
      toast.warn("音频文件须为 1 字节至 8 MiB 的 .wav 或 .ogg 文件")
      return
    }
    showConfirm({
      message: `使用 DeepSeek 转写「${file.name}」？`,
      detail: "将上传该音频至 DeepSeek ASR 接口并按调用计费，转写文字会自动追加到左侧口述文本框。",
      confirmText: "确认转写",
      cancelText: "取消",
      onConfirm: () => {
        void runAudioTranscribe(file)
      },
    })
  }

  const handleClearTranscript = () => {
    if (isRecording) {
      stopRecording()
    }
    setTranscript("")
    setInterimText("")
    setElapsedSeconds(0)
  }

  const clientPreview = useMemo(() => cleanSpokenFillerWords(transcript), [transcript])
  const trimmedTranscript = transcript.trim()
  const isTooShort = trimmedTranscript.length > 0 && trimmedTranscript.length < MIN_TRANSCRIPT_LENGTH
  const isTooLong = trimmedTranscript.length > MAX_TRANSCRIPT_LENGTH
  const canGenerate =
    trimmedTranscript.length >= MIN_TRANSCRIPT_LENGTH &&
    !isTooLong &&
    !generating &&
    !transcribing

  const handleGenerate = async () => {
    if (!canGenerate) return
    if (isRecording) {
      stopRecording()
    }
    setGenerating(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const data = await voiceTranscriptToDraft(articleId, {
        transcript: trimmedTranscript,
        mode,
        title: title?.trim() || undefined,
        aiConfig: aiPayload,
      })
      if (!mountedRef.current) return
      setGenerationResult(data)
      setEditableOutput(data.result)
      toast.success(
        data.usedAI
          ? "已完成 AI 保留原声润色"
          : "已完成本地快速去口水话整理",
      )
    } catch (error: unknown) {
      if (!mountedRef.current) return
      toast.error(extractErrorMessage(error, "口述整理失败，请稍后重试"))
    } finally {
      if (mountedRef.current) {
        setGenerating(false)
      }
    }
  }

  const trimmedOutput = editableOutput.trim()
  const outputCharCount = useMemo(
    () => trimmedOutput.replace(/\s+/g, "").length,
    [trimmedOutput],
  )

  const handleApplyMaterials = () => {
    if (!trimmedOutput) return
    onApplyToMaterials(trimmedOutput)
    toast.success("已追加到本篇素材")
    handleClose()
  }

  const handleApplyArticle = () => {
    if (!trimmedOutput) return
    onApplyToArticle(trimmedOutput)
    toast.success("已直接写入正文初稿")
    handleClose()
  }

  return (
    <div
      className="vdm-overlay"
      onClick={event => {
        if (event.target === event.currentTarget) handleClose()
      }}
    >
      <div
        className="vdm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {/* ── Header ── */}
        <header className="vdm-header">
          <div className="vdm-header-brand">
            <span className="vdm-header-badge" aria-hidden="true">
              <Mic size={18} />
            </span>
            <div className="vdm-header-copy">
              <h2 id={titleId} className="vdm-title">语音口述 · 去口水话直出</h2>
              <p className="vdm-subtitle">
                随口录 3 分钟想法，保留你的真实语感、口头案例与鲜明态度，天然 0 AI 味
              </p>
            </div>
          </div>
          <Button
            variant="plain"
            className="vdm-close"
            onClick={handleClose}
            aria-label="关闭语音口述弹窗"
          >
            <X size={17} aria-hidden="true" />
          </Button>
        </header>

        {/* ── 2-Column Studio Body ── */}
        <div className="vdm-body">
          {/* Left Column: 1. 口述录音或导入转写 */}
          <section className="vdm-col vdm-col--input" aria-label="口述录音或导入转写">
            <div className="vdm-col-head">
              <div className="vdm-step-heading">
                <span className="vdm-step-index" aria-hidden="true">1</span>
                <h3 className="vdm-col-title">口述录音或导入转写</h3>
              </div>
              {isRecording && (
                <span className="vdm-live-badge" role="status">
                  <span className="vdm-rec-dot is-recording" aria-hidden="true" />
                  正在实时收音
                </span>
              )}
            </div>

            <div className="vdm-col-scroll">
              {/* Live Microphone Recorder Card */}
              <div className={`vdm-recorder-card ${isRecording ? "is-recording" : ""}`}>
                {speechSupported ? (
                  <>
                    <div className="vdm-recorder-top">
                      <Button
                        variant={isRecording ? "danger" : "secondary"}
                        className={`vdm-record-btn ${isRecording ? "is-recording" : ""}`}
                        onClick={handleToggleRecording}
                        disabled={transcribing || generating}
                      >
                        {isRecording ? (
                          <>
                            <Square size={13} aria-hidden="true" />
                            停止口述
                          </>
                        ) : (
                          <>
                            <Mic size={14} aria-hidden="true" />
                            开始实时语音口述
                          </>
                        )}
                      </Button>

                      <div className="vdm-recorder-meta">
                        <span
                          className={`vdm-rec-dot ${isRecording ? "is-recording" : "is-ready"}`}
                          aria-hidden="true"
                        />
                        <span className="vdm-timer" aria-label="录音时长">
                          {formatDuration(elapsedSeconds)}
                        </span>
                        <span className="vdm-recorder-status">
                          {isRecording ? "连续中文转写中" : "支持边讲边转文字"}
                        </span>
                      </div>
                    </div>

                    {(isRecording || interimText) && (
                      <div className="vdm-interim-bar" aria-live="polite">
                        <span className="vdm-interim-label">实时识别</span>
                        <span className="vdm-interim-text">
                          {interimText || "请直接开口讲述你的真实案例、观点或情绪…"}
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="vdm-unsupported-notice" role="status">
                    <MicOff size={15} className="vdm-unsupported-icon" aria-hidden="true" />
                    <span>当前浏览器不支持网页直录，可直接上传录音文件或粘贴手机语音转写</span>
                  </div>
                )}

                {/* Audio File Upload Strip */}
                <div className="vdm-upload-row">
                  {deepseekReady ? (
                    <>
                      <FilePicker
                        accept=".wav,.ogg"
                        disabled={transcribing || generating || isRecording}
                        onPick={handlePickAudioFile}
                      >
                        {transcribing ? "音频转写中…" : "上传 .wav / .ogg 录音"}
                      </FilePicker>
                      <span className="vdm-upload-hint">
                        DeepSeek ASR · 最长 120 秒 · 最大 8 MiB
                      </span>
                    </>
                  ) : (
                    <div className="vdm-upload-locked">
                      <FileAudio size={14} aria-hidden="true" />
                      <span>配置 DeepSeek ASR 后可解锁上传 .wav / .ogg 录音文件自动转写</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Transcript Textarea Block */}
              <div className="vdm-transcript-block">
                <div className="vdm-transcript-head">
                  <div className="vdm-transcript-stats">
                    <span className="vdm-field-label">原始口述内容</span>
                    <span className="vdm-word-count">
                      {clientPreview.originalLength} 字
                    </span>
                    {clientPreview.removedFillerCount > 0 ? (
                      <span className="vdm-filler-pill">
                        <Scissors size={11} aria-hidden="true" />
                        预估 {clientPreview.removedFillerCount} 处口语卡顿
                      </span>
                    ) : clientPreview.originalLength >= MIN_TRANSCRIPT_LENGTH ? (
                      <span className="vdm-filler-pill is-clean">
                        语感干净 · 可直接整理
                      </span>
                    ) : null}
                  </div>
                  <Button
                    variant="ghost"
                    className="vdm-clear-btn"
                    onClick={handleClearTranscript}
                    disabled={(!transcript && !interimText) || generating || transcribing}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    清空
                  </Button>
                </div>

                <Textarea
                  className="ui-textarea vdm-transcript-textarea"
                  value={transcript}
                  onChange={event => setTranscript(event.target.value)}
                  placeholder="可以直接按上方麦克风开讲，或粘贴 iOS 语音备忘录、飞书妙记、微信语音转文字的原始口语..."
                  disabled={transcribing}
                  spellCheck={false}
                />

                {isTooShort && (
                  <p className="vdm-validation-hint">
                    至少录入 {MIN_TRANSCRIPT_LENGTH} 个字即可整理（当前 {trimmedTranscript.length} 字）
                  </p>
                )}
                {isTooLong && (
                  <p className="vdm-validation-hint is-error">
                    单次口述文本不能超过 {MAX_TRANSCRIPT_LENGTH} 字，请适当分段整理
                  </p>
                )}
              </div>
            </div>

            {/* Bottom Controls: Output Mode Switcher + Emerald CTA */}
            <div className="vdm-input-footer">
              <div className="vdm-mode-group">
                <div className="vdm-mode-switch" role="radiogroup" aria-label="输出模式">
                  <Button
                    variant="plain"
                    role="radio"
                    aria-checked={mode === "materials"}
                    className={`vdm-mode-option ${mode === "materials" ? "is-active" : ""}`}
                    onClick={() => setMode("materials")}
                    disabled={generating}
                  >
                    整理成结构化素材
                  </Button>
                  <Button
                    variant="plain"
                    role="radio"
                    aria-checked={mode === "draft"}
                    className={`vdm-mode-option ${mode === "draft" ? "is-active" : ""}`}
                    onClick={() => setMode("draft")}
                    disabled={generating}
                  >
                    去口水话直出初稿
                  </Button>
                </div>
                <p className="vdm-mode-desc">
                  {mode === "materials"
                    ? "提炼核心观点、一手案例与原话金句，适合继续扩写成深度长文"
                    : "只去卡顿与废话，保留你的说话节奏与态度，直出手机端易读初稿"}
                </p>
              </div>

              <Button
                variant="brand"
                className="vdm-generate-btn"
                onClick={() => void handleGenerate()}
                disabled={!canGenerate}
              >
                {generating ? (
                  <>
                    <Loader2 size={15} className="vdm-spin" aria-hidden="true" />
                    正在去口水话并保留原声…
                  </>
                ) : (
                  <>
                    <Sparkles size={15} aria-hidden="true" />
                    去除口水话并生成
                  </>
                )}
              </Button>
            </div>
          </section>

          {/* Right Column: 2. 零 AI 味成稿预览 */}
          <section className="vdm-col vdm-col--preview" aria-label="零 AI 味成稿预览">
            <div className="vdm-col-head">
              <div className="vdm-step-heading">
                <span className="vdm-step-index vdm-step-index--brand" aria-hidden="true">2</span>
                <h3 className="vdm-col-title">零 AI 味成稿预览</h3>
              </div>
              {generationResult && (
                <span className="vdm-word-count">{outputCharCount} 字</span>
              )}
            </div>

            {!generationResult && !generating && (
              <div className="vdm-guide">
                <div className="vdm-guide-card">
                  <div className="vdm-guide-card-head">
                    <span className="vdm-guide-tag vdm-guide-tag--strip">自动剔除</span>
                    <span className="vdm-guide-card-sub">清理口语卡顿与无意义垫词</span>
                  </div>
                  <div className="vdm-filler-chips" aria-label="会被自动剔除的口语词">
                    {STRIPPED_FILLERS.map(word => (
                      <span key={word} className="vdm-filler-chip">
                        {word}
                      </span>
                    ))}
                  </div>
                  <p className="vdm-guide-note">
                    去除重复绕圈与碎裂标点，并按手机端阅读节奏自动断句分段。
                  </p>
                </div>

                <div className="vdm-guide-card vdm-guide-card--preserve">
                  <div className="vdm-guide-card-head">
                    <span className="vdm-guide-tag vdm-guide-tag--keep">100% 保留</span>
                    <span className="vdm-guide-card-sub">守护你本人的文字辨识度</span>
                  </div>
                  <ul className="vdm-preserve-list">
                    {PRESERVED_TRAITS.map(item => (
                      <li key={item.title} className="vdm-preserve-item">
                        <CheckCircle2 size={15} className="vdm-preserve-icon" aria-hidden="true" />
                        <div className="vdm-preserve-copy">
                          <strong className="vdm-preserve-title">{item.title}</strong>
                          <p className="vdm-preserve-detail">{item.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {trimmedTranscript.length >= MIN_TRANSCRIPT_LENGTH && (
                  <div className="vdm-ready-banner">
                    <Sparkles size={14} aria-hidden="true" />
                    <span>
                      已准备 {clientPreview.originalLength} 字口述
                      {clientPreview.removedFillerCount > 0
                        ? `（检测到约 ${clientPreview.removedFillerCount} 处口语卡顿）`
                        : ""}
                      ，点击左侧「去除口水话并生成」即可查看成稿。
                    </span>
                  </div>
                )}
              </div>
            )}

            {generating && !generationResult && (
              <div className="vdm-loading-state" role="status" aria-live="polite">
                <span className="vdm-loading-badge" aria-hidden="true">
                  <Loader2 size={20} className="vdm-spin" />
                </span>
                <p className="vdm-loading-title">正在去口水话并保留你的真实语感…</p>
                <p className="vdm-loading-sub">
                  按「{mode === "materials" ? "结构化素材" : "去口水话直出初稿"}」整理段落节奏，不引入 AI 套话
                </p>
              </div>
            )}

            {generationResult && (
              <>
                <div className="vdm-result-body">
                  <div className="vdm-status-strip">
                    <span
                      className={`vdm-engine-badge ${generationResult.usedAI ? "is-ai" : "is-local"}`}
                    >
                      {generationResult.usedAI ? (
                        <>
                          <Sparkles size={12} aria-hidden="true" />
                          AI 保留原声润色
                        </>
                      ) : (
                        <>
                          <Scissors size={12} aria-hidden="true" />
                          本地快速去口水话
                        </>
                      )}
                    </span>
                    <span className="vdm-removed-pill">
                      已剔除 {generationResult.removedFillerCount} 处口语卡顿
                    </span>
                  </div>

                  <p className="vdm-edit-hint">
                    支持在下方直接微调 Markdown 措辞，确认满意后再写入文章或素材
                  </p>

                  <Textarea
                    className="ui-textarea vdm-preview-textarea"
                    value={editableOutput}
                    onChange={event => setEditableOutput(event.target.value)}
                    disabled={generating}
                    spellCheck={false}
                    aria-label="成稿 Markdown 预览与微调"
                  />
                </div>

                <div className="vdm-preview-footer">
                  <Button
                    variant="secondary"
                    onClick={handleApplyMaterials}
                    disabled={!trimmedOutput || generating}
                  >
                    <FilePlus2 size={14} aria-hidden="true" />
                    追加到本篇素材
                  </Button>
                  <Button
                    variant="brand"
                    onClick={handleApplyArticle}
                    disabled={!trimmedOutput || generating}
                  >
                    <FileText size={14} aria-hidden="true" />
                    直接写入正文初稿
                  </Button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
