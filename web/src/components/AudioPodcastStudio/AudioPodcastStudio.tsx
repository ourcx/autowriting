import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  Copy,
  Download,
  FilePlus2,
  Headphones,
  Info,
  Loader2,
  Mic,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  X,
} from "lucide-react"
import {
  estimateSpeechSeconds,
  type PodcastMode,
  type PodcastScriptResult,
  type PodcastTurn,
  type PodcastVoice,
} from "../../../shared/editorialStudio"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import {
  deepSeekRequest,
  extractErrorMessage,
  generatePodcastScript,
} from "../../utils/apiHelpers"
import { stitchWavBlobs } from "../../utils/wavStitcher"
import Button from "../Button/Button"
import { Textarea } from "../FormControls/FormControls"
import { showConfirm, toast } from "../Toast/Toast"
import "./AudioPodcastStudio.css"

export interface AudioPodcastStudioProps {
  articleId: string
  title: string
  content: string
  deepseekReady?: boolean
  onInsertIntroCard?: (markdownCard: string) => void
  onClose: () => void
}

interface CachedModeScript {
  title: string
  turns: PodcastTurn[]
  usedAI: boolean
}

interface SynthesizedWavState {
  url: string
  sizeBytes: number
  turnCount: number
  stale: boolean
}

interface TtsProgressState {
  current: number
  total: number
  turnId: string | null
  label: string
}

const MIN_CONTENT_LENGTH = 30
const WAV_PAUSE_MS = 260
const DEEPSEEK_DISABLED_TIP =
  "配置 DeepSeek API Key 后可解锁 stella / tide 双声线高清 WAV 合成；浏览器即时试听、台本编辑与导读卡插入现已可用"

const SPEAKER_META: Record<
  PodcastTurn["speaker"],
  {
    name: string
    guideName: string
    copyTag: string
    voice: PodcastVoice
    pillLabel: string
    pitch: number
  }
> = {
  host: {
    name: "主播 · 林晚",
    guideName: "专栏导读 · 林晚",
    copyTag: "主播·林晚",
    voice: "stella",
    pillLabel: "主播 · 林晚 (stella)",
    pitch: 1.06,
  },
  guest: {
    name: "主笔 · 周明",
    guideName: "主笔 · 周明",
    copyTag: "主笔·周明",
    voice: "tide",
    pillLabel: "主笔 · 周明 (tide)",
    pitch: 0.90,
  },
}

function isBrowserSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  )
}

function pickChineseSpeechVoice(): SpeechSynthesisVoice | null {
  if (!isBrowserSpeechSupported()) return null
  const voices = window.speechSynthesis.getVoices()
  if (voices.length === 0) return null
  return (
    voices.find(voice => /^zh[-_]cn$/i.test(voice.lang) && voice.localService) ??
    voices.find(voice => /^zh[-_]cn$/i.test(voice.lang)) ??
    voices.find(voice => /^zh/i.test(voice.lang)) ??
    null
  )
}

function formatEstimatedDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds))
  if (safeSeconds < 60) {
    return `${safeSeconds} 秒`
  }
  const minutes = Math.floor(safeSeconds / 60)
  const remainder = safeSeconds % 60
  if (remainder === 0) {
    return `${minutes} 分钟`
  }
  return `${minutes} 分 ${remainder} 秒`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function normalizeTurn(turn: PodcastTurn, mode: PodcastMode, index: number): PodcastTurn {
  const speaker: PodcastTurn["speaker"] =
    mode === "guide" ? "host" : turn.speaker === "guest" ? "guest" : "host"
  const meta = SPEAKER_META[speaker]
  return {
    id: turn.id?.trim() ? turn.id : `${mode}-${index + 1}-${Date.now()}`,
    speaker,
    speakerName: mode === "guide" ? meta.guideName : meta.name,
    voice: meta.voice,
    text: turn.text ?? "",
  }
}

function buildCopyScriptText(
  scriptTitle: string,
  turns: ReadonlyArray<PodcastTurn>,
): string {
  const validTurns = turns.filter(turn => turn.text.trim().length > 0)
  const lines = validTurns.map(turn => {
    const tag = SPEAKER_META[turn.speaker].copyTag
    return `[${tag}] ${turn.text.trim()}`
  })
  const header = scriptTitle.trim() ? `${scriptTitle.trim()}\n\n` : ""
  return `${header}${lines.join("\n\n")}`
}

function buildIntroSummaryCard(
  articleTitle: string,
  mode: PodcastMode,
  turns: ReadonlyArray<PodcastTurn>,
  estimatedSeconds: number,
): string {
  const durationLabel = formatEstimatedDuration(estimatedSeconds)
  const modeLabel = mode === "podcast" ? "双人播客对谈" : "60 秒音频导读"
  const cleanTitle = articleTitle.trim()
  const validTexts = turns.map(turn => turn.text.trim()).filter(Boolean)

  const summaryLead = cleanTitle
    ? `> 本篇音频导读要点：用约 ${durationLabel}（${modeLabel}）先听懂《${cleanTitle}》的核心判断。`
    : `> 本篇音频导读要点：用约 ${durationLabel}（${modeLabel}）快速把握全文核心脉络。`

  const bulletLines = validTexts.slice(0, 4).map(text => {
    const compact = text.replace(/\s+/g, " ")
    const clipped =
      compact.length > 90
        ? `${compact.slice(0, 89).replace(/[，。、；：！？,.;:\s]+$/, "")}…`
        : compact
    return `> - ${clipped}`
  })

  return [
    "> [!SUMMARY]",
    summaryLead,
    ...(bulletLines.length > 0 ? [">", ...bulletLines] : []),
  ].join("\n")
}

function buildWavDownloadName(articleTitle: string, mode: PodcastMode): string {
  const sanitized = articleTitle
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 36)
  const base = sanitized || "文章音频"
  return `${base}-${mode === "podcast" ? "双人播客" : "音频导读"}.wav`
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 降级到 execCommand 兜底
    }
  }
  if (typeof document === "undefined") return false
  const helper = document.createElement("textarea")
  helper.value = text
  helper.setAttribute("readonly", "true")
  helper.style.position = "fixed"
  helper.style.opacity = "0"
  document.body.appendChild(helper)
  helper.select()
  try {
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    document.body.removeChild(helper)
  }
}

export default function AudioPodcastStudio({
  articleId,
  title,
  content,
  deepseekReady = false,
  onInsertIntroCard,
  onClose,
}: AudioPodcastStudioProps) {
  const titleId = useId()
  const speechSupported = useMemo(() => isBrowserSpeechSupported(), [])
  const trimmedContent = useMemo(() => content.trim(), [content])
  const hasEnoughContent = trimmedContent.length >= MIN_CONTENT_LENGTH

  const [mode, setMode] = useState<PodcastMode>("guide")
  const [scriptTitle, setScriptTitle] = useState("")
  const [turns, setTurns] = useState<PodcastTurn[]>([])
  const [usedAI, setUsedAI] = useState<boolean | null>(null)
  const [generating, setGenerating] = useState(false)
  const [scriptError, setScriptError] = useState("")

  const [isAuditioning, setIsAuditioning] = useState(false)
  const [playingTurnId, setPlayingTurnId] = useState<string | null>(null)

  const [synthesizing, setSynthesizing] = useState(false)
  const [ttsProgress, setTtsProgress] = useState<TtsProgressState | null>(null)
  const [synthesisError, setSynthesisError] = useState("")
  const [wavAudio, setWavAudio] = useState<SynthesizedWavState | null>(null)

  const [copiedScript, setCopiedScript] = useState(false)

  const mountedRef = useRef(true)
  const scriptSeqRef = useRef(0)
  const turnSeqRef = useRef(0)
  const speechSessionRef = useRef(0)
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const ttsAbortRef = useRef<AbortController | null>(null)
  const wavUrlRef = useRef<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const scriptsByModeRef = useRef<Partial<Record<PodcastMode, CachedModeScript>>>({})
  const turnElementRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const revokeWavUrl = useCallback(() => {
    if (wavUrlRef.current) {
      URL.revokeObjectURL(wavUrlRef.current)
      wavUrlRef.current = null
    }
  }, [])

  const clearWavAudio = useCallback(() => {
    revokeWavUrl()
    setWavAudio(null)
    setSynthesisError("")
  }, [revokeWavUrl])

  const stopAudition = useCallback(() => {
    speechSessionRef.current += 1
    activeUtteranceRef.current = null
    if (isBrowserSpeechSupported()) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // 忽略部分浏览器在空队列取消时的异常
      }
    }
    if (mountedRef.current) {
      setIsAuditioning(false)
      setPlayingTurnId(null)
    }
  }, [])

  const abortSynthesis = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort()
      ttsAbortRef.current = null
    }
    if (mountedRef.current) {
      setSynthesizing(false)
      setTtsProgress(null)
    }
  }, [])

  const cleanupAllResources = useCallback(() => {
    scriptSeqRef.current += 1
    speechSessionRef.current += 1
    activeUtteranceRef.current = null
    if (isBrowserSpeechSupported()) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // 忽略清理异常
      }
    }
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort()
      ttsAbortRef.current = null
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    revokeWavUrl()
  }, [revokeWavUrl])

  const handleClose = useCallback(() => {
    cleanupAllResources()
    onClose()
  }, [cleanupAllResources, onClose])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupAllResources()
    }
  }, [cleanupAllResources])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [handleClose])

  const persistModeCache = useCallback(
    (targetMode: PodcastMode, nextTitle: string, nextTurns: PodcastTurn[], nextUsedAI: boolean | null) => {
      if (nextTurns.length === 0 && nextUsedAI === null) return
      scriptsByModeRef.current[targetMode] = {
        title: nextTitle,
        turns: nextTurns,
        usedAI: nextUsedAI ?? false,
      }
    },
    [],
  )

  const requestScript = useCallback(
    async (targetMode: PodcastMode, options?: { isCancelled?: () => boolean; silentSuccess?: boolean }) => {
      if (trimmedContent.length < MIN_CONTENT_LENGTH) {
        toast.warn("正文不足 30 字，请先完善文章内容再生成音频脚本")
        return
      }

      stopAudition()
      abortSynthesis()
      clearWavAudio()

      const seq = ++scriptSeqRef.current
      setGenerating(true)
      setScriptError("")

      try {
        const aiPayload: Record<string, unknown> = Object.fromEntries(
          Object.entries(aiRequestConfig(loadAIConfig())),
        )
        const result: PodcastScriptResult = await generatePodcastScript(articleId, {
          title: title.trim() || undefined,
          content: trimmedContent,
          mode: targetMode,
          aiConfig: aiPayload,
        })

        if (!mountedRef.current || options?.isCancelled?.() || scriptSeqRef.current !== seq) {
          return
        }

        const normalizedTurns = result.turns.map((turn, idx) =>
          normalizeTurn(turn, targetMode, idx),
        )
        scriptsByModeRef.current[targetMode] = {
          title: result.title,
          turns: normalizedTurns,
          usedAI: result.usedAI,
        }
        setScriptTitle(result.title)
        setTurns(normalizedTurns)
        setUsedAI(result.usedAI)

        if (!options?.silentSuccess) {
          toast.success(
            result.usedAI
              ? `已生成 ${targetMode === "podcast" ? "双人播客" : "音频导读"} AI 台本`
              : "已生成本地结构化音频台本",
          )
        }
      } catch (error: unknown) {
        if (!mountedRef.current || options?.isCancelled?.() || scriptSeqRef.current !== seq) {
          return
        }
        const message = extractErrorMessage(error, "生成音频脚本失败，请稍后重试")
        setScriptError(message)
        toast.error(message)
      } finally {
        if (mountedRef.current && !options?.isCancelled?.() && scriptSeqRef.current === seq) {
          setGenerating(false)
        }
      }
    },
    [abortSynthesis, articleId, clearWavAudio, stopAudition, title, trimmedContent],
  )

  // 挂载及切换至未缓存模式时，正文满足 30 字自动生成台本
  useEffect(() => {
    if (!hasEnoughContent) return
    if (scriptsByModeRef.current[mode]) return
    let cancelled = false
    void requestScript(mode, { isCancelled: () => cancelled, silentSuccess: true })
    return () => {
      cancelled = true
    }
  }, [hasEnoughContent, mode, requestScript])

  const handleModeSwitch = (nextMode: PodcastMode) => {
    if (nextMode === mode) return
    persistModeCache(mode, scriptTitle, turns, usedAI)
    stopAudition()
    abortSynthesis()
    clearWavAudio()
    setScriptError("")
    setMode(nextMode)

    const cached = scriptsByModeRef.current[nextMode]
    if (cached) {
      setScriptTitle(cached.title)
      setTurns(cached.turns)
      setUsedAI(cached.usedAI)
      setGenerating(false)
    } else {
      setScriptTitle("")
      setTurns([])
      setUsedAI(null)
    }
  }

  const updateTurns = useCallback(
    (updater: (prev: PodcastTurn[]) => PodcastTurn[]) => {
      setTurns(prev => {
        const next = updater(prev)
        persistModeCache(mode, scriptTitle, next, usedAI)
        return next
      })
      setWavAudio(prev => (prev ? { ...prev, stale: true } : prev))
    },
    [mode, persistModeCache, scriptTitle, usedAI],
  )

  const handleTurnTextChange = (turnId: string, nextText: string) => {
    updateTurns(prev =>
      prev.map(turn => (turn.id === turnId ? { ...turn, text: nextText } : turn)),
    )
  }

  const handleToggleSpeaker = (turnId: string) => {
    if (mode !== "podcast") return
    updateTurns(prev =>
      prev.map(turn => {
        if (turn.id !== turnId) return turn
        const nextSpeaker: PodcastTurn["speaker"] =
          turn.speaker === "host" ? "guest" : "host"
        const meta = SPEAKER_META[nextSpeaker]
        return {
          ...turn,
          speaker: nextSpeaker,
          speakerName: meta.name,
          voice: meta.voice,
        }
      }),
    )
  }

  const handleDeleteTurn = (turnId: string) => {
    if (playingTurnId === turnId) {
      stopAudition()
    }
    updateTurns(prev => prev.filter(turn => turn.id !== turnId))
  }

  const handleAddTurn = () => {
    turnSeqRef.current += 1
    const lastTurn = turns[turns.length - 1]
    const nextSpeaker: PodcastTurn["speaker"] =
      mode === "guide"
        ? "host"
        : lastTurn?.speaker === "host"
          ? "guest"
          : "host"
    const meta = SPEAKER_META[nextSpeaker]
    const newTurn: PodcastTurn = {
      id: `${mode}-custom-${Date.now()}-${turnSeqRef.current}`,
      speaker: nextSpeaker,
      speakerName: mode === "guide" ? meta.guideName : meta.name,
      voice: meta.voice,
      text: "",
    }
    updateTurns(prev => [...prev, newTurn])
  }

  const startAuditionFromIndex = useCallback(
    (startIndex: number) => {
      if (!speechSupported) {
        toast.warn("当前浏览器不支持 Web Speech 语音朗读")
        return
      }
      const queue = turns
        .slice(startIndex)
        .filter(turn => turn.text.trim().length > 0)
      if (queue.length === 0) {
        toast.warn("暂无可试听的台词内容，请先生成或填写台本")
        return
      }

      stopAudition()
      const sessionId = ++speechSessionRef.current
      const zhVoice = pickChineseSpeechVoice()
      setIsAuditioning(true)

      const speakAt = (idx: number) => {
        if (!mountedRef.current || speechSessionRef.current !== sessionId) return
        if (idx >= queue.length) {
          activeUtteranceRef.current = null
          setIsAuditioning(false)
          setPlayingTurnId(null)
          return
        }

        const currentTurn = queue[idx]
        setPlayingTurnId(currentTurn.id)
        const cardEl = turnElementRefs.current.get(currentTurn.id)
        cardEl?.scrollIntoView({ behavior: "smooth", block: "nearest" })

        const utterance = new SpeechSynthesisUtterance(currentTurn.text.trim())
        utterance.lang = "zh-CN"
        utterance.rate = 1.02
        utterance.pitch = SPEAKER_META[currentTurn.speaker].pitch
        if (zhVoice) {
          utterance.voice = zhVoice
        }

        utterance.onend = () => {
          if (!mountedRef.current || speechSessionRef.current !== sessionId) return
          speakAt(idx + 1)
        }

        utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
          if (!mountedRef.current || speechSessionRef.current !== sessionId) return
          if (event.error === "canceled" || event.error === "interrupted") return
          stopAudition()
          toast.error("浏览器试听中断，请重试或改用高清 WAV 合成")
        }

        activeUtteranceRef.current = utterance
        try {
          window.speechSynthesis.speak(utterance)
        } catch {
          stopAudition()
          toast.error("无法启动浏览器语音朗读")
        }
      }

      speakAt(0)
    },
    [speechSupported, stopAudition, turns],
  )

  const handleToggleAudition = () => {
    if (isAuditioning) {
      stopAudition()
      return
    }
    startAuditionFromIndex(0)
  }

  const runWavSynthesis = useCallback(
    async (targetTurns: ReadonlyArray<PodcastTurn>) => {
      stopAudition()
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort()
      }

      const controller = new AbortController()
      ttsAbortRef.current = controller
      setSynthesizing(true)
      setSynthesisError("")

      const blobs: Blob[] = []
      try {
        for (let i = 0; i < targetTurns.length; i += 1) {
          if (controller.signal.aborted || !mountedRef.current) return
          const turn = targetTurns[i]
          setTtsProgress({
            current: i + 1,
            total: targetTurns.length,
            turnId: turn.id,
            label: SPEAKER_META[turn.speaker].pillLabel,
          })
          const cardEl = turnElementRefs.current.get(turn.id)
          cardEl?.scrollIntoView({ behavior: "smooth", block: "nearest" })

          const audioBlob = await deepSeekRequest(
            "tts",
            {
              text: turn.text.trim(),
              voice: turn.voice,
              confirmedCost: true,
            },
            controller.signal,
          )
          blobs.push(audioBlob)
        }

        if (controller.signal.aborted || !mountedRef.current) return
        setTtsProgress({
          current: targetTurns.length,
          total: targetTurns.length,
          turnId: null,
          label: "拼接为统一 WAV 音频",
        })

        const mergedWav = await stitchWavBlobs(blobs, WAV_PAUSE_MS)
        if (controller.signal.aborted || !mountedRef.current) return

        revokeWavUrl()
        const url = URL.createObjectURL(mergedWav)
        wavUrlRef.current = url
        setWavAudio({
          url,
          sizeBytes: mergedWav.size,
          turnCount: targetTurns.length,
          stale: false,
        })
        toast.success("高清 WAV 音频合成完成，可直接播放或下载")
      } catch (error: unknown) {
        if (controller.signal.aborted || !mountedRef.current) return
        const message = extractErrorMessage(error, "高清 WAV 音频合成失败，请稍后重试")
        setSynthesisError(message)
        toast.error(message)
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null
          if (mountedRef.current) {
            setSynthesizing(false)
            setTtsProgress(null)
          }
        }
      }
    },
    [revokeWavUrl, stopAudition],
  )

  const handleSynthesizeWavClick = () => {
    if (!deepseekReady || synthesizing || generating) return
    const validTurns = turns.filter(turn => turn.text.trim().length > 0)
    if (validTurns.length === 0) {
      toast.warn("请先生成或填写至少一段非空台词")
      return
    }
    const totalChars = validTurns.reduce(
      (sum, turn) => sum + turn.text.trim().length,
      0,
    )
    const voicesUsed = new Set(validTurns.map(turn => turn.voice))
    const voiceSummary =
      voicesUsed.size > 1
        ? "林晚 (stella) + 周明 (tide) 双声线"
        : voicesUsed.has("tide")
          ? "周明 (tide) 声线"
          : "林晚 (stella) 声线"

    showConfirm({
      message: "使用 DeepSeek 合成高清 WAV 音频？",
      detail: `将按顺序合成 ${validTurns.length} 段台词（约 ${totalChars} 字，${voiceSummary}），由 DeepSeek TTS 按字符计费并自动拼接为单个可下载 WAV 文件。`,
      confirmText: "确认合成 WAV",
      cancelText: "取消",
      onConfirm: () => {
        void runWavSynthesis(validTurns)
      },
    })
  }

  const handleDownloadWav = () => {
    if (!wavAudio) return
    const link = document.createElement("a")
    link.href = wavAudio.url
    link.download = buildWavDownloadName(title, mode)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const nonEmptyTurns = useMemo(
    () => turns.filter(turn => turn.text.trim().length > 0),
    [turns],
  )

  const totalChars = useMemo(
    () => nonEmptyTurns.reduce((sum, turn) => sum + turn.text.replace(/\s+/g, "").length, 0),
    [nonEmptyTurns],
  )

  const estimatedSeconds = useMemo(
    () => (nonEmptyTurns.length > 0 ? estimateSpeechSeconds(nonEmptyTurns) : 0),
    [nonEmptyTurns],
  )

  const hasScript = turns.length > 0

  const handleCopyFullScript = async () => {
    if (nonEmptyTurns.length === 0) return
    const formatted = buildCopyScriptText(
      scriptTitle || `${title.trim() || "本期专栏"} · ${mode === "podcast" ? "双人播客" : "音频导读"}`,
      nonEmptyTurns,
    )
    const ok = await copyTextToClipboard(formatted)
    if (!ok) {
      toast.error("复制失败，请检查浏览器剪贴板权限")
      return
    }
    setCopiedScript(true)
    toast.success("已复制完整台本到剪贴板")
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setCopiedScript(false)
      }
      copyTimerRef.current = null
    }, 2000)
  }

  const handleInsertIntroCard = () => {
    if (!onInsertIntroCard || nonEmptyTurns.length === 0) return
    const markdownCard = buildIntroSummaryCard(
      title,
      mode,
      nonEmptyTurns,
      estimatedSeconds,
    )
    onInsertIntroCard(markdownCard)
    handleClose()
  }

  const progressPercent = ttsProgress
    ? Math.round((ttsProgress.current / Math.max(1, ttsProgress.total)) * 100)
    : 0

  return (
    <div
      className="aps-overlay"
      onClick={event => {
        if (event.target === event.currentTarget) handleClose()
      }}
    >
      <div
        className="aps-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {/* ── Header ── */}
        <header className="aps-header">
          <div className="aps-header-brand">
            <span className="aps-header-badge" aria-hidden="true">
              <Headphones size={18} />
            </span>
            <div className="aps-header-copy">
              <h2 id={titleId} className="aps-title">音频导读 / 双人播客工坊</h2>
              <p className="aps-subtitle">
                基于当前文章一键生成 60 秒文首导读或双人对谈播客，支持双声线合成 WAV 与浏览器即时试听
              </p>
            </div>
          </div>

          <div className="aps-header-actions">
            <div
              className="aps-mode-switch"
              role="tablist"
              aria-label="音频形态切换"
            >
              <Button
                variant="plain"
                role="tab"
                aria-selected={mode === "guide"}
                className={`aps-mode-tab ${mode === "guide" ? "is-active" : ""}`}
                onClick={() => handleModeSwitch("guide")}
                disabled={synthesizing}
              >
                <Mic size={13} aria-hidden="true" />
                60秒单人导读
              </Button>
              <Button
                variant="plain"
                role="tab"
                aria-selected={mode === "podcast"}
                className={`aps-mode-tab ${mode === "podcast" ? "is-active" : ""}`}
                onClick={() => handleModeSwitch("podcast")}
                disabled={synthesizing}
              >
                <Users size={13} aria-hidden="true" />
                双人对谈播客
              </Button>
            </div>

            <Button
              variant="plain"
              className="aps-close"
              onClick={handleClose}
              aria-label="关闭音频播客工坊"
            >
              <X size={17} aria-hidden="true" />
            </Button>
          </div>
        </header>

        {/* ── Action & Player Bar ── */}
        <section className="aps-toolbar" aria-label="脚本生成与音频合成控制栏">
          <div className="aps-toolbar-row">
            <div className="aps-toolbar-left">
              <Button
                variant={hasScript ? "secondary" : "brand"}
                onClick={() => void requestScript(mode)}
                disabled={generating || synthesizing || !hasEnoughContent}
              >
                {generating ? (
                  <>
                    <Loader2 size={14} className="aps-spin" aria-hidden="true" />
                    正在生成台本…
                  </>
                ) : hasScript ? (
                  <>
                    <RefreshCw size={14} aria-hidden="true" />
                    重写脚本
                  </>
                ) : (
                  <>
                    <Sparkles size={14} aria-hidden="true" />
                    生成脚本
                  </>
                )}
              </Button>

              <div className="aps-stats-group" aria-label="台本统计">
                <span className="aps-stat-pill aps-tabular">
                  {turns.length} 轮对话
                </span>
                <span className="aps-stat-pill aps-tabular">
                  约 {formatEstimatedDuration(estimatedSeconds)}
                </span>
                {usedAI !== null && (
                  <span
                    className={`aps-stat-pill ${
                      usedAI ? "aps-stat-pill--ai" : "aps-stat-pill--local"
                    }`}
                  >
                    {usedAI ? (
                      <>
                        <Sparkles size={11} aria-hidden="true" />
                        AI 台本
                      </>
                    ) : (
                      "本地结构化台本"
                    )}
                  </span>
                )}
              </div>
            </div>

            <div className="aps-toolbar-right">
              <Button
                variant={isAuditioning ? "danger" : "secondary"}
                onClick={handleToggleAudition}
                disabled={
                  !speechSupported ||
                  generating ||
                  synthesizing ||
                  nonEmptyTurns.length === 0
                }
                title={
                  speechSupported
                    ? "使用浏览器内置中文语音即时试听全部台词"
                    : "当前浏览器不支持 Web Speech API"
                }
              >
                {isAuditioning ? (
                  <>
                    <Square size={13} aria-hidden="true" />
                    停止试听
                  </>
                ) : (
                  <>
                    <Play size={13} aria-hidden="true" />
                    浏览器试听
                  </>
                )}
              </Button>

              {synthesizing ? (
                <Button variant="danger" onClick={abortSynthesis}>
                  <Square size={13} aria-hidden="true" />
                  取消合成
                </Button>
              ) : deepseekReady ? (
                <Button
                  variant="brand"
                  onClick={handleSynthesizeWavClick}
                  disabled={generating || nonEmptyTurns.length === 0}
                >
                  <Volume2 size={14} aria-hidden="true" />
                  合成高清 WAV 音频
                </Button>
              ) : (
                <span
                  className="aps-disabled-wrap"
                  title={DEEPSEEK_DISABLED_TIP}
                >
                  <Button
                    variant="secondary"
                    disabled
                    aria-describedby={`${titleId}-deepseek-note`}
                  >
                    <Volume2 size={14} aria-hidden="true" />
                    合成高清 WAV 音频
                  </Button>
                </span>
              )}
            </div>
          </div>

          {/* 合成进度条 */}
          {synthesizing && ttsProgress && (
            <div className="aps-progress-bar-card" role="status" aria-live="polite">
              <div className="aps-progress-head">
                <span className="aps-progress-label">
                  <Loader2 size={13} className="aps-spin" aria-hidden="true" />
                  合成第 {ttsProgress.current}/{ttsProgress.total} 段…
                  <span className="aps-progress-speaker">{ttsProgress.label}</span>
                </span>
                <span className="aps-progress-pct aps-tabular">{progressPercent}%</span>
              </div>
              <div className="aps-progress-track" aria-hidden="true">
                <div
                  className="aps-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* 合成完成后的统一 WAV 播放器 */}
          {wavAudio && !synthesizing && (
            <div className="aps-wav-dock">
              <div className="aps-wav-meta">
                <span className="aps-wav-badge" aria-hidden="true">
                  <Radio size={14} />
                </span>
                <div className="aps-wav-meta-text">
                  <span className="aps-wav-title">
                    高清 WAV 成品音频
                    <span className="aps-wav-size aps-tabular">
                      {wavAudio.turnCount} 段拼接 · {formatBytes(wavAudio.sizeBytes)}
                    </span>
                  </span>
                  {wavAudio.stale && (
                    <span className="aps-wav-stale">台本已编辑，可重新合成以同步最新台词</span>
                  )}
                </div>
              </div>

              <audio
                controls
                src={wavAudio.url}
                className="aps-audio-player"
                aria-label="合成音频播放器"
              />

              <Button variant="secondary" onClick={handleDownloadWav}>
                <Download size={14} aria-hidden="true" />
                下载 .wav
              </Button>
            </div>
          )}

          {/* 未配置 DeepSeek 时的温和提示 */}
          {!deepseekReady && (
            <div
              id={`${titleId}-deepseek-note`}
              className="aps-info-banner"
              role="note"
            >
              <Info size={14} className="aps-info-icon" aria-hidden="true" />
              <span>
                配置 DeepSeek 后可解锁 <strong>stella</strong>（林晚）/{" "}
                <strong>tide</strong>（周明）双声线高清 WAV 合成；当前已可直接使用浏览器试听、逐轮编排台本与导出导读卡。
              </span>
            </div>
          )}

          {/* 错误反馈条 */}
          {(scriptError || synthesisError) && (
            <div className="aps-error-banner" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{synthesisError || scriptError}</span>
            </div>
          )}
        </section>

        {/* ── Interactive Turn-by-Turn Script Editor ── */}
        <main className="aps-stage" aria-label="逐轮播客台本编辑器">
          {generating && turns.length === 0 ? (
            <div className="aps-empty-card" role="status" aria-live="polite">
              <span className="aps-empty-icon aps-empty-icon--brand" aria-hidden="true">
                <Loader2 size={22} className="aps-spin" />
              </span>
              <h3 className="aps-empty-title">
                正在提炼文章脉络，生成{mode === "podcast" ? "双人对谈播客" : " 60 秒单人音频导读"}台本…
              </h3>
              <p className="aps-empty-desc">
                将自动把长文拆解为自然口语停顿与段落节奏，生成后可直接微调台词或一键试听。
              </p>
            </div>
          ) : turns.length === 0 ? (
            <div className="aps-empty-card">
              <span className="aps-empty-icon" aria-hidden="true">
                <Headphones size={22} />
              </span>
              <h3 className="aps-empty-title">
                {hasEnoughContent ? "暂未生成音频台本" : "正文内容不足 30 字"}
              </h3>
              <p className="aps-empty-desc">
                {hasEnoughContent
                  ? "点击上方「生成脚本」自动提炼全文，或直接手动追加对话轮次开始编排。"
                  : "当前文章字数少于 30 字，暂无法自动提炼导读脚本。你可以先返回撰写正文，或手动追加对话轮次试听。"}
              </p>
              <div className="aps-empty-actions">
                {hasEnoughContent && (
                  <Button
                    variant="brand"
                    onClick={() => void requestScript(mode)}
                    disabled={generating}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    立即生成脚本
                  </Button>
                )}
                <Button variant="secondary" onClick={handleAddTurn}>
                  <Plus size={14} aria-hidden="true" />
                  追加一轮对话
                </Button>
              </div>
            </div>
          ) : (
            <div className="aps-script-container">
              <div className="aps-stage-meta">
                <span className="aps-stage-title">
                  {scriptTitle || `${title.trim() || "本期专栏"} · ${mode === "podcast" ? "双人播客对谈" : "音频导读"}`}
                </span>
                <span className="aps-stage-hint aps-tabular">
                  {mode === "podcast"
                    ? "点击角色标签可切换林晚 / 周明声线 · "
                    : "单人导读声线：林晚 (stella) · "}
                  共 {totalChars} 字
                </span>
              </div>

              <div className="aps-turn-list">
                {turns.map((turn, index) => {
                  const isPlaying = playingTurnId === turn.id
                  const isSynthesizingTurn =
                    synthesizing && ttsProgress?.turnId === turn.id
                  const isGuest = turn.speaker === "guest"
                  const speakerMeta = SPEAKER_META[turn.speaker]
                  const turnCharCount = turn.text.replace(/\s+/g, "").length

                  return (
                    <div
                      key={turn.id}
                      ref={node => {
                        if (node) {
                          turnElementRefs.current.set(turn.id, node)
                        } else {
                          turnElementRefs.current.delete(turn.id)
                        }
                      }}
                      className={`aps-turn-card ${isGuest ? "is-guest" : "is-host"} ${
                        isPlaying ? "is-playing" : ""
                      } ${isSynthesizingTurn ? "is-synthesizing" : ""}`}
                    >
                      <div className="aps-turn-head">
                        <div className="aps-turn-head-left">
                          <span className="aps-turn-index aps-tabular">
                            {String(index + 1).padStart(2, "0")}
                          </span>

                          {mode === "podcast" ? (
                            <Button
                              variant="plain"
                              className={`aps-speaker-pill ${
                                isGuest ? "is-guest" : "is-host"
                              } is-clickable`}
                              onClick={() => handleToggleSpeaker(turn.id)}
                              disabled={synthesizing}
                              title="点击切换主播林晚 / 主笔周明声线"
                            >
                              <span className="aps-speaker-dot" aria-hidden="true" />
                              {speakerMeta.pillLabel}
                              <ArrowLeftRight size={11} aria-hidden="true" />
                            </Button>
                          ) : (
                            <span
                              className={`aps-speaker-pill ${
                                isGuest ? "is-guest" : "is-host"
                              }`}
                            >
                              <span className="aps-speaker-dot" aria-hidden="true" />
                              {speakerMeta.pillLabel}
                            </span>
                          )}

                          {isPlaying && (
                            <span className="aps-live-pill" role="status">
                              <span className="aps-live-dot" aria-hidden="true" />
                              正在朗读
                            </span>
                          )}

                          {isSynthesizingTurn && (
                            <span className="aps-live-pill" role="status">
                              <Loader2 size={11} className="aps-spin" aria-hidden="true" />
                              合成中
                            </span>
                          )}
                        </div>

                        <div className="aps-turn-head-right">
                          <span className="aps-turn-chars aps-tabular">
                            {turnCharCount} 字
                          </span>

                          {speechSupported && (
                            <Button
                              variant="plain"
                              className="aps-turn-icon-btn"
                              onClick={() =>
                                isPlaying
                                  ? stopAudition()
                                  : startAuditionFromIndex(index)
                              }
                              disabled={synthesizing || turn.text.trim().length === 0}
                              title={isPlaying ? "停止试听" : "从本轮开始试听"}
                              aria-label={
                                isPlaying
                                  ? `停止试听第 ${index + 1} 轮`
                                  : `从第 ${index + 1} 轮开始试听`
                              }
                            >
                              {isPlaying ? (
                                <Square size={12} aria-hidden="true" />
                              ) : (
                                <Play size={12} aria-hidden="true" />
                              )}
                            </Button>
                          )}

                          <Button
                            variant="plain"
                            className="aps-turn-icon-btn aps-turn-icon-btn--danger"
                            onClick={() => handleDeleteTurn(turn.id)}
                            disabled={synthesizing}
                            title="删除本轮台词"
                            aria-label={`删除第 ${index + 1} 轮对话`}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </Button>
                        </div>
                      </div>

                      <Textarea
                        className="aps-turn-textarea"
                        rows={3}
                        value={turn.text}
                        disabled={synthesizing}
                        placeholder="输入本轮口播台词，支持随时增删改，时长将实时重算…"
                        aria-label={`第 ${index + 1} 轮台词（${speakerMeta.pillLabel}）`}
                        onChange={event =>
                          handleTurnTextChange(turn.id, event.target.value)
                        }
                      />
                    </div>
                  )
                })}
              </div>

              <Button
                variant="secondary"
                className="aps-add-turn-btn"
                onClick={handleAddTurn}
                disabled={synthesizing}
              >
                <Plus size={14} aria-hidden="true" />
                追加一轮对话
              </Button>
            </div>
          )}
        </main>

        {/* ── Footer Utility Actions ── */}
        <footer className="aps-footer">
          <p className="aps-footer-note">
            编辑台词会实时重算朗读时长；浏览器试听已按角色区分女声高音调与男声低音调。
          </p>

          <div className="aps-footer-actions">
            <Button
              variant="secondary"
              onClick={() => void handleCopyFullScript()}
              disabled={nonEmptyTurns.length === 0}
            >
              {copiedScript ? (
                <>
                  <Check size={14} aria-hidden="true" />
                  已复制台本
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden="true" />
                  复制完整台本
                </>
              )}
            </Button>

            {onInsertIntroCard && (
              <Button
                variant="brand"
                onClick={handleInsertIntroCard}
                disabled={nonEmptyTurns.length === 0}
              >
                <FilePlus2 size={14} aria-hidden="true" />
                插入「文首听文章导读卡」
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}
