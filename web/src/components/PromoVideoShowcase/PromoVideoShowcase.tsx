import { useEffect, useRef, useState } from "react"
import { Maximize2, Pause, Play, Volume2, VolumeX, X } from "lucide-react"
import Button from "../Button/Button"
import "./PromoVideoShowcase.css"

export interface PromoChapter {
  label: string
  time: number
  timeLabel: string
}

export interface PromoVideoShowcaseProps {
  videoSrc: string
  posterSrc: string
  modalOpen: boolean
  onOpenModal: () => void
  onCloseModal: () => void
}

const PROMO_CHAPTERS: ReadonlyArray<PromoChapter> = [
  { label: "选题·RAG", time: 6.2, timeLabel: "0:06" },
  { label: "48套换肤", time: 13.2, timeLabel: "0:13" },
  { label: "一稿三端", time: 19.6, timeLabel: "0:19" },
  { label: "排期·MCP", time: 22.2, timeLabel: "0:22" },
  { label: "脱敏后台", time: 27.2, timeLabel: "0:27" },
  { label: "草稿箱", time: 30.0, timeLabel: "0:30" },
]

export default function PromoVideoShowcase({
  videoSrc,
  posterSrc,
  modalOpen,
  onOpenModal,
  onCloseModal,
}: PromoVideoShowcaseProps) {
  const inlineVideoRef = useRef<HTMLVideoElement | null>(null)
  const modalVideoRef = useRef<HTMLVideoElement | null>(null)
  const [isPlaying, setIsPlaying] = useState(true)
  const [isMuted, setIsMuted] = useState(true)
  const [activeChapterTime, setActiveChapterTime] = useState<number>(0)

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const video = inlineVideoRef.current
    if (!video) return
    if (mediaQuery.matches) {
      video.pause()
      setIsPlaying(false)
      return
    }
    video.play().catch(() => {
      setIsPlaying(false)
    })
  }, [])

  useEffect(() => {
    const inlineVideo = inlineVideoRef.current
    if (!inlineVideo) return
    if (modalOpen) {
      inlineVideo.pause()
      setIsPlaying(false)
    } else if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      inlineVideo.play().then(() => setIsPlaying(true)).catch(() => {})
    }
  }, [modalOpen])

  useEffect(() => {
    if (!modalOpen) return
    const modalVideo = modalVideoRef.current
    if (modalVideo) {
      modalVideo.muted = false
      modalVideo.play().catch(() => {
        modalVideo.muted = true
        modalVideo.play().catch(() => {})
      })
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseModal()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [modalOpen, onCloseModal])

  const toggleInlinePlay = () => {
    const video = inlineVideoRef.current
    if (!video) return
    if (video.paused) {
      video.play().then(() => setIsPlaying(true)).catch(() => {})
    } else {
      video.pause()
      setIsPlaying(false)
    }
  }

  const toggleInlineMute = () => {
    const video = inlineVideoRef.current
    if (!video) return
    const nextMuted = !isMuted
    video.muted = nextMuted
    setIsMuted(nextMuted)
    if (!nextMuted && video.paused) {
      video.play().then(() => setIsPlaying(true)).catch(() => {})
    }
  }

  const jumpInlineTo = (time: number) => {
    const video = inlineVideoRef.current
    if (!video) return
    video.currentTime = time
    setActiveChapterTime(time)
    video.play().then(() => setIsPlaying(true)).catch(() => {})
  }

  const jumpModalTo = (time: number) => {
    const video = modalVideoRef.current
    if (!video) return
    video.currentTime = time
    setActiveChapterTime(time)
    video.play().catch(() => {})
  }

  const handleTimeUpdate = (currentTime: number) => {
    let matched = 0
    for (const chapter of PROMO_CHAPTERS) {
      if (currentTime >= chapter.time - 0.15) {
        matched = chapter.time
      }
    }
    if (matched !== activeChapterTime) {
      setActiveChapterTime(matched)
    }
  }

  return (
    <>
      <div className="ph-hero-visual" aria-label="Dashy 36 秒全功能脱敏有声宣传片">
        <div className="ph-browser ph-promo-browser">
          <div className="ph-browser-bar">
            <div className="ph-browser-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="ph-browser-url">dashy.studio / 全功能宣传片 · 脱敏实录</span>
            <span className="ph-promo-live-pill">36s 有声实录</span>
          </div>

          <div className="ph-browser-body ph-promo-body">
            <div className="ph-browser-media ph-promo-media">
              <video
                ref={inlineVideoRef}
                className="ph-promo-video"
                src={videoSrc}
                poster={posterSrc}
                muted={isMuted}
                loop
                playsInline
                preload="metadata"
                aria-label="Dashy 全链路 AI 创作与多端排版工作台宣传片（脱敏演示）"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={(event) => handleTimeUpdate(event.currentTarget.currentTime)}
                onClick={onOpenModal}
              />

              <div className="ph-promo-fab-group">
                <Button
                  variant="plain"
                  className="ph-promo-fab"
                  onClick={toggleInlineMute}
                  aria-label={isMuted ? "开启宣传片配乐" : "静音宣传片"}
                >
                  {isMuted ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
                  <span>{isMuted ? "开启配乐" : "已开声"}</span>
                </Button>
                <Button
                  variant="plain"
                  className="ph-promo-fab"
                  onClick={onOpenModal}
                  aria-label="放大观看 Dashy 有声宣传片"
                >
                  <Maximize2 size={15} aria-hidden="true" />
                  <span>放大观看</span>
                </Button>
              </div>
            </div>
          </div>

          <div className="ph-promo-controls">
            <Button
              variant="plain"
              className="ph-promo-play-btn"
              onClick={toggleInlinePlay}
              aria-label={isPlaying ? "暂停宣传片预览" : "播放宣传片预览"}
            >
              {isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
              <span>{isPlaying ? "暂停" : "播放"}</span>
            </Button>

            <div className="ph-promo-chapters" role="group" aria-label="宣传片章节跳转">
              {PROMO_CHAPTERS.map((chapter) => (
                <Button
                  key={chapter.label}
                  variant="plain"
                  className={`ph-promo-chapter${activeChapterTime === chapter.time ? " is-active" : ""}`}
                  onClick={() => jumpInlineTo(chapter.time)}
                >
                  {chapter.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {modalOpen && (
        <div
          className="ph-promo-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ph-promo-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) onCloseModal()
          }}
        >
          <div className="ph-promo-modal">
            <div className="ph-promo-modal-header">
              <div className="ph-promo-modal-heading">
                <span className="ph-pill ph-pill--emerald">36s 有声宣传片 · 脱敏实录</span>
                <h2 id="ph-promo-modal-title" className="ph-promo-modal-title">
                  选题雷达 · RAG 写作 · 48 套换肤 · 一稿三端 · MCP 生态
                </h2>
              </div>
              <Button
                variant="plain"
                className="ph-promo-modal-close"
                onClick={onCloseModal}
                aria-label="关闭宣传片窗口"
              >
                <X size={18} aria-hidden="true" />
              </Button>
            </div>

            <div className="ph-promo-modal-stage">
              <video
                ref={modalVideoRef}
                className="ph-promo-modal-video"
                src={videoSrc}
                poster={posterSrc}
                controls
                autoPlay
                playsInline
                onTimeUpdate={(event) => handleTimeUpdate(event.currentTarget.currentTime)}
              />
            </div>

            <div className="ph-promo-modal-footer">
              <div className="ph-promo-modal-chapters" role="group" aria-label="全屏章节定位">
                <Button
                  variant="plain"
                  className={`ph-promo-chapter${activeChapterTime === 0 ? " is-active" : ""}`}
                  onClick={() => jumpModalTo(0)}
                >
                  开场 0:00
                </Button>
                {PROMO_CHAPTERS.map((chapter) => (
                  <Button
                    key={chapter.label}
                    variant="plain"
                    className={`ph-promo-chapter${activeChapterTime === chapter.time ? " is-active" : ""}`}
                    onClick={() => jumpModalTo(chapter.time)}
                  >
                    {chapter.label} {chapter.timeLabel}
                  </Button>
                ))}
              </div>
              <span className="ph-promo-modal-note">admin*** 脱敏工作区实录 · 1080p 立体声配乐</span>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
