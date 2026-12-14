import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Quote,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react"
import {
  buildSocialCardDeck,
  type MomentsQuoteCard,
  type SocialCardSlide,
  type SocialSlideKind,
} from "../../../shared/socialCardDeck"
import Button from "../Button/Button"
import { Input, Textarea } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import "./SocialCardStudio.css"

export interface SocialCardStudioProps {
  title: string
  markdown: string
  accentColor?: string
  coverImageUrl?: string | null
  accountName?: string
  onClose: () => void
}

type StudioMode = "xhs" | "moments"

interface EditorialTheme {
  id: string
  name: string
  accent: string
  tint: string
  border: string
  paper: string
  ink: string
  body: string
  muted: string
  mutedSoft: string
}

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans SC\", \"Inter\", sans-serif"
const FONT_SERIF =
  "\"Songti SC\", \"STSong\", \"Noto Serif SC\", \"Source Han Serif SC\", \"SimSun\", Georgia, serif"
const FONT_MONO =
  "\"SF Mono\", \"JetBrains Mono\", ui-monospace, Menlo, monospace"

const XHS_WIDTH = 1080
const XHS_HEIGHT = 1440
const MOMENTS_WIDTH = 1080
const MOMENTS_HEIGHT = 1600

const CURATED_THEMES: ReadonlyArray<EditorialTheme> = [
  {
    id: "emerald",
    name: "编辑部翠绿",
    accent: "#065f46",
    tint: "#edf7f2",
    border: "#e3e1d9",
    paper: "#FAF9F6",
    ink: "#161614",
    body: "#363632",
    muted: "#6f6f67",
    mutedSoft: "#9d9d94",
  },
  {
    id: "latepost",
    name: "晚点石墨",
    accent: "#1d4ed8",
    tint: "#eef4ff",
    border: "#dfe3ec",
    paper: "#FAF9F6",
    ink: "#161614",
    body: "#343740",
    muted: "#666b77",
    mutedSoft: "#969ba6",
  },
  {
    id: "sspai",
    name: "少数派丹红",
    accent: "#c93b3b",
    tint: "#fdf1f1",
    border: "#eae0de",
    paper: "#FAF9F6",
    ink: "#161614",
    body: "#383232",
    muted: "#706666",
    mutedSoft: "#a09695",
  },
  {
    id: "owspace",
    name: "单读暖棕",
    accent: "#7c4d3a",
    tint: "#f7f1ec",
    border: "#e7ded6",
    paper: "#FAF9F6",
    ink: "#1d1815",
    body: "#3d342f",
    muted: "#73675f",
    mutedSoft: "#a3978e",
  },
  {
    id: "swiss",
    name: "瑞士极简黑",
    accent: "#18181b",
    tint: "#f2f2ef",
    border: "#e2e2dc",
    paper: "#FAF9F6",
    ink: "#161614",
    body: "#363632",
    muted: "#6f6f67",
    mutedSoft: "#9d9d94",
  },
]

const SLIDE_KIND_LABELS: Record<SocialSlideKind, string> = {
  cover: "杂志封面",
  section: "核心要点",
  metrics: "数据信息卡",
  quote: "金句收藏",
  takeaway: "结论提炼",
}

const CLOSING_PUNCTUATION = /^[，。、；：！？》）】」』”’,.!?;:%]/

function normalizeHexColor(raw?: string): string | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return null
}

function mixHexWithWhite(hex: string, whiteRatio: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  const mix = (channel: number) => Math.round(channel * (1 - whiteRatio) + 255 * whiteRatio)
  const toHex = (value: number) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0")
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`
}

function buildPaletteList(accentColor?: string): { palettes: EditorialTheme[]; initialId: string } {
  const normalized = normalizeHexColor(accentColor)
  if (!normalized) {
    return { palettes: [...CURATED_THEMES], initialId: CURATED_THEMES[0].id }
  }
  const matched = CURATED_THEMES.find(item => item.accent.toLowerCase() === normalized)
  if (matched) {
    return { palettes: [...CURATED_THEMES], initialId: matched.id }
  }
  const syncedTheme: EditorialTheme = {
    id: "synced",
    name: "同步主题色",
    accent: normalized,
    tint: mixHexWithWhite(normalized, 0.91),
    border: "#e3e1d9",
    paper: "#FAF9F6",
    ink: "#161614",
    body: "#363632",
    muted: "#6f6f67",
    mutedSoft: "#9d9d94",
  }
  return { palettes: [syncedTheme, ...CURATED_THEMES], initialId: syncedTheme.id }
}

function formatTodayDate(): string {
  return new Date().toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
}

function cleanBullets(bullets: string[]): string[] {
  return bullets.map(line => line.trim()).filter(Boolean)
}

function isSameOriginUrl(url: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true
  try {
    return new URL(url, window.location.href).origin === window.location.origin
  } catch {
    return false
  }
}

function loadCoverImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image()
    if (!isSameOriginUrl(url)) {
      img.crossOrigin = "anonymous"
    }
    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(result)
    }
    const timer = window.setTimeout(() => finish(null), 6000)
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img)
      } else {
        finish(null)
      }
    }
    img.onerror = () => finish(null)
    img.src = url
  })
}

// ── Canvas 2D Drawing Primitives ─────────────────────────────────────────────

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function tokenizeEditorialText(paragraph: string): string[] {
  const chars = Array.from(paragraph)
  const rawTokens: string[] = []
  let asciiBuffer = ""

  const flushAscii = () => {
    if (asciiBuffer) {
      rawTokens.push(asciiBuffer)
      asciiBuffer = ""
    }
  }

  for (const ch of chars) {
    if (/[A-Za-z0-9._:/+-]/.test(ch)) {
      asciiBuffer += ch
    } else if (ch === " " || ch === "\t") {
      flushAscii()
      rawTokens.push(" ")
    } else {
      flushAscii()
      rawTokens.push(ch)
    }
  }
  flushAscii()

  // 避免中文与英文收尾标点孤立出现在行首
  const merged: string[] = []
  for (const token of rawTokens) {
    if (CLOSING_PUNCTUATION.test(token) && merged.length > 0 && merged[merged.length - 1] !== " ") {
      merged[merged.length - 1] += token
    } else {
      merged.push(token)
    }
  }
  return merged
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim()
  if (!cleaned || maxLines <= 0) return []

  const paragraphs = cleaned.split("\n")
  const lines: string[] = []
  let overflowed = false

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx].trim()
    if (!para) continue
    const tokens = tokenizeEditorialText(para)
    let current = ""

    for (const token of tokens) {
      if (!current && token === " ") continue
      const candidate = current + token
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate
        continue
      }

      if (current) {
        lines.push(current.trimEnd())
        current = ""
        if (lines.length >= maxLines) {
          overflowed = true
          break
        }
      }

      if (token === " ") continue

      if (ctx.measureText(token).width <= maxWidth) {
        current = token
      } else {
        // 超长英文单词/URL 按字符安全折行
        for (const ch of Array.from(token)) {
          const piece = current + ch
          if (ctx.measureText(piece).width <= maxWidth || !current) {
            current = piece
          } else {
            lines.push(current)
            current = ch
            if (lines.length >= maxLines) {
              overflowed = true
              break
            }
          }
        }
        if (overflowed) break
      }
    }

    if (overflowed) break

    if (current.trim()) {
      lines.push(current.trimEnd())
      if (lines.length >= maxLines && pIdx < paragraphs.length - 1) {
        overflowed = true
        break
      }
    }
  }

  if (lines.length > maxLines) {
    lines.length = maxLines
    overflowed = true
  }

  if (overflowed && lines.length > 0) {
    const ellipsis = "…"
    let last = lines[lines.length - 1].replace(/[，。、；：！？,.;:\s]+$/, "")
    while (last.length > 1 && ctx.measureText(last + ellipsis).width > maxWidth) {
      const chars = Array.from(last)
      chars.pop()
      last = chars.join("")
    }
    lines[lines.length - 1] = last + ellipsis
  }

  return lines
}

function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
): number {
  let cursor = y
  for (const line of lines) {
    ctx.fillText(line, x, cursor)
    cursor += lineHeight
  }
  return cursor
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  weight: number,
  family: string,
): number {
  for (let size = maxSize; size >= minSize; size -= 2) {
    ctx.font = `${weight} ${size}px ${family}`
    if (ctx.measureText(text).width <= maxWidth) return size
  }
  return minSize
}

function drawCoverImageCrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  const srcRatio = img.naturalWidth / img.naturalHeight
  const dstRatio = dw / dh
  let sx = 0
  let sy = 0
  let sw = img.naturalWidth
  let sh = img.naturalHeight

  if (srcRatio > dstRatio) {
    sw = img.naturalHeight * dstRatio
    sx = (img.naturalWidth - sw) / 2
  } else {
    sh = img.naturalWidth / dstRatio
    sy = (img.naturalHeight - sh) / 2
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)
}

interface SlideRenderMeta {
  slideIndex: number
  totalSlides: number
  accountName: string
  dateLabel: string
}

function drawSlideChrome(
  ctx: CanvasRenderingContext2D,
  slide: SocialCardSlide,
  theme: EditorialTheme,
  meta: SlideRenderMeta,
  darkOnPhoto: boolean,
): void {
  const padX = 88
  const innerW = XHS_WIDTH - padX * 2
  const pageTag = `${String(meta.slideIndex + 1).padStart(2, "0")} / ${String(meta.totalSlides).padStart(2, "0")}`
  const kickerText = (slide.kicker || meta.accountName).trim()

  if (!darkOnPhoto) {
    ctx.fillStyle = theme.accent
    ctx.fillRect(0, 0, XHS_WIDTH, 10)
  }

  // Top Masthead
  ctx.textBaseline = "top"
  if (darkOnPhoto) {
    ctx.font = `700 24px ${FONT_SANS}`
    const pillText = kickerText.slice(0, 18)
    const pillW = Math.min(ctx.measureText(pillText).width + 44, 540)
    drawRoundedRect(ctx, padX, 66, pillW, 48, 10)
    ctx.fillStyle = theme.accent
    ctx.fill()
    ctx.fillStyle = "#ffffff"
    ctx.fillText(pillText, padX + 22, 78)
  } else {
    ctx.fillStyle = theme.accent
    ctx.beginPath()
    ctx.arc(padX + 7, 92, 7, 0, Math.PI * 2)
    ctx.fill()

    ctx.font = `700 26px ${FONT_SANS}`
    ctx.fillStyle = theme.accent
    const clampedKicker = wrapTextLines(ctx, kickerText, 560, 1)[0] ?? kickerText
    ctx.fillText(clampedKicker, padX + 26, 78)
  }

  ctx.font = `600 24px ${FONT_MONO}`
  ctx.fillStyle = darkOnPhoto ? "rgba(255, 255, 255, 0.78)" : theme.muted
  ctx.textAlign = "right"
  ctx.fillText(pageTag, XHS_WIDTH - padX, 80)
  ctx.textAlign = "left"

  // Masthead hairline rule
  ctx.fillStyle = darkOnPhoto ? "rgba(255, 255, 255, 0.24)" : theme.border
  ctx.fillRect(padX, 138, innerW, 2)
  ctx.fillStyle = darkOnPhoto ? "#ffffff" : theme.accent
  ctx.fillRect(padX, 137, 76, 4)

  // Bottom Colophon Footer
  ctx.fillStyle = darkOnPhoto ? "rgba(255, 255, 255, 0.24)" : theme.border
  ctx.fillRect(padX, 1312, innerW, 2)

  ctx.fillStyle = darkOnPhoto ? "#ffffff" : theme.accent
  ctx.fillRect(padX, 1352, 12, 12)

  ctx.font = `500 24px ${FONT_SANS}`
  ctx.fillStyle = darkOnPhoto ? "rgba(255, 255, 255, 0.9)" : theme.muted
  const footerText = `${meta.accountName} · ${meta.dateLabel}`
  const clampedFooter = wrapTextLines(ctx, footerText, 600, 1)[0] ?? footerText
  ctx.fillText(clampedFooter, padX + 26, 1344)

  const rightCue =
    meta.slideIndex === meta.totalSlides - 1
      ? "END · 收藏备用"
      : meta.slideIndex === 0
        ? "EDITORIAL · SWIPE →"
        : "SWIPE →"
  ctx.font = `600 21px ${FONT_MONO}`
  ctx.fillStyle = darkOnPhoto ? "rgba(255, 255, 255, 0.7)" : theme.mutedSoft
  ctx.textAlign = "right"
  ctx.fillText(rightCue, XHS_WIDTH - padX, 1346)
  ctx.textAlign = "left"
}

function drawSlideOnCanvas(
  ctx: CanvasRenderingContext2D,
  slide: SocialCardSlide,
  theme: EditorialTheme,
  coverImage: HTMLImageElement | null,
  meta: SlideRenderMeta,
): void {
  const padX = 88
  const innerW = XHS_WIDTH - padX * 2
  const isPhotoCover = slide.kind === "cover" && coverImage !== null

  // Base surface
  ctx.fillStyle = theme.paper
  ctx.fillRect(0, 0, XHS_WIDTH, XHS_HEIGHT)

  if (isPhotoCover && coverImage) {
    drawCoverImageCrop(ctx, coverImage, 0, 0, XHS_WIDTH, XHS_HEIGHT)
    const scrim = ctx.createLinearGradient(0, 0, 0, XHS_HEIGHT)
    scrim.addColorStop(0, "rgba(18, 18, 16, 0.56)")
    scrim.addColorStop(0.26, "rgba(18, 18, 16, 0.16)")
    scrim.addColorStop(0.5, "rgba(18, 18, 16, 0.36)")
    scrim.addColorStop(0.74, "rgba(18, 18, 16, 0.82)")
    scrim.addColorStop(1, "rgba(18, 18, 16, 0.94)")
    ctx.fillStyle = scrim
    ctx.fillRect(0, 0, XHS_WIDTH, XHS_HEIGHT)
  }

  drawSlideChrome(ctx, slide, theme, meta, isPhotoCover)
  ctx.textBaseline = "top"

  if (slide.kind === "cover") {
    if (isPhotoCover) {
      // Bottom-up editorial title lockup over photo scrim
      const headingSize = slide.heading.length > 28 ? 60 : 68
      const headingLH = Math.round(headingSize * 1.28)
      ctx.font = `800 ${headingSize}px ${FONT_SANS}`
      const headingLines = wrapTextLines(ctx, slide.heading || "未命名文章", innerW, 4)

      ctx.font = `400 31px ${FONT_SANS}`
      const digestLines = slide.body.trim()
        ? wrapTextLines(ctx, slide.body, innerW, 3)
        : []

      const digestBlockH = digestLines.length > 0 ? digestLines.length * 50 + 28 : 0
      const accentBarH = 38
      const headingBlockH = headingLines.length * headingLH
      const startY = Math.max(540, 1256 - digestBlockH - accentBarH - headingBlockH)

      ctx.save()
      ctx.shadowColor = "rgba(0, 0, 0, 0.36)"
      ctx.shadowBlur = 18
      ctx.shadowOffsetY = 4
      ctx.font = `800 ${headingSize}px ${FONT_SANS}`
      ctx.fillStyle = "#ffffff"
      let y = drawLines(ctx, headingLines, padX, startY, headingLH)
      ctx.restore()

      y += 16
      drawRoundedRect(ctx, padX, y, 82, 7, 4)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      y += 32

      if (digestLines.length > 0) {
        ctx.font = `400 31px ${FONT_SANS}`
        ctx.fillStyle = "rgba(255, 255, 255, 0.88)"
        drawLines(ctx, digestLines, padX, y, 50)
      }
      return
    }

    // Pure typographic magazine cover
    ctx.save()
    ctx.globalAlpha = 0.075
    ctx.font = `800 184px ${FONT_MONO}`
    ctx.fillStyle = theme.accent
    ctx.textAlign = "right"
    ctx.fillText("01", XHS_WIDTH - padX + 8, 174)
    ctx.restore()
    ctx.textAlign = "left"

    // Category pill
    const badgeLabel = "精选刊物 · 深度长图"
    ctx.font = `700 24px ${FONT_SANS}`
    const badgeW = ctx.measureText(badgeLabel).width + 44
    drawRoundedRect(ctx, padX, 220, badgeW, 52, 10)
    ctx.fillStyle = theme.tint
    ctx.fill()
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.fillStyle = theme.accent
    ctx.fillText(badgeLabel, padX + 22, 234)

    // Hero display headline
    const headingSize = slide.heading.length > 26 ? 64 : 74
    const headingLH = Math.round(headingSize * 1.26)
    ctx.font = `800 ${headingSize}px ${FONT_SANS}`
    ctx.fillStyle = theme.ink
    const headingLines = wrapTextLines(ctx, slide.heading || "未命名文章", innerW, 4)
    let y = drawLines(ctx, headingLines, padX, 316, headingLH)

    y += 32
    drawRoundedRect(ctx, padX, y, 88, 7, 4)
    ctx.fillStyle = theme.accent
    ctx.fill()
    y += 46

    // Digest lead card
    if (slide.body.trim()) {
      ctx.font = `400 32px ${FONT_SANS}`
      const digestLines = wrapTextLines(ctx, slide.body, innerW - 84, 4)
      const cardH = Math.max(144, digestLines.length * 54 + 68)
      drawRoundedRect(ctx, padX, y, innerW, cardH, 18)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1.5
      ctx.stroke()

      drawRoundedRect(ctx, padX, y, 10, cardH, 5)
      ctx.fillStyle = theme.accent
      ctx.fill()

      ctx.fillStyle = theme.body
      drawLines(ctx, digestLines, padX + 44, y + 36, 54)
    }

    ctx.font = `500 24px ${FONT_SANS}`
    ctx.fillStyle = theme.muted
    ctx.fillText(`向左滑动阅读核心要点 · 共 ${meta.totalSlides} 页`, padX, 1228)
    return
  }

  if (slide.kind === "metrics") {
    // Oversized watermark
    ctx.save()
    ctx.globalAlpha = 0.07
    ctx.font = `800 156px ${FONT_MONO}`
    ctx.fillStyle = theme.accent
    ctx.textAlign = "right"
    ctx.fillText("DATA", XHS_WIDTH - padX + 6, 174)
    ctx.restore()
    ctx.textAlign = "left"

    // Index lockup
    const badgeLabel = slide.indexLabel || "DATA"
    ctx.font = `700 24px ${FONT_MONO}`
    const badgeW = Math.max(94, ctx.measureText(badgeLabel).width + 38)
    drawRoundedRect(ctx, padX, 194, badgeW, 50, 10)
    ctx.fillStyle = theme.accent
    ctx.fill()
    ctx.fillStyle = "#ffffff"
    ctx.textAlign = "center"
    ctx.fillText(badgeLabel, padX + badgeW / 2, 207)
    ctx.textAlign = "left"

    ctx.fillStyle = theme.border
    ctx.fillRect(padX + badgeW + 22, 219, innerW - badgeW - 22, 2)

    ctx.font = `800 54px ${FONT_SANS}`
    ctx.fillStyle = theme.ink
    const headingLines = wrapTextLines(ctx, slide.heading || "核心数据一览", innerW, 2)
    let y = drawLines(ctx, headingLines, padX, 278, 72)

    if (slide.body.trim()) {
      ctx.font = `400 29px ${FONT_SANS}`
      ctx.fillStyle = theme.muted
      const subLines = wrapTextLines(ctx, slide.body, innerW, 2)
      y = drawLines(ctx, subLines, padX, y + 12, 44)
    }

    const metrics = slide.metrics.length > 0
      ? slide.metrics.slice(0, 4)
      : [{ value: "01", label: "核心数据指标", note: "可在左侧编辑数值与说明" }]

    const gridTop = y + 40
    const availH = 1266 - gridTop
    const gap = 28
    const singleCol = metrics.length <= 2
    const cols = singleCol ? 1 : 2
    const rows = Math.ceil(metrics.length / cols)
    const cardW = singleCol ? innerW : (innerW - gap) / 2
    const cardH = Math.min(singleCol ? 280 : 340, Math.floor((availH - gap * (rows - 1)) / rows))

    metrics.forEach((item, idx) => {
      const col = idx % cols
      const row = Math.floor(idx / cols)
      const cx = padX + col * (cardW + gap)
      const cy = gridTop + row * (cardH + gap)

      drawRoundedRect(ctx, cx, cy, cardW, cardH, 22)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1.5
      ctx.stroke()

      drawRoundedRect(ctx, cx + 32, cy + 28, 52, 7, 4)
      ctx.fillStyle = theme.accent
      ctx.fill()

      const innerCardW = cardW - 64
      const valFont = fitFontSize(ctx, item.value || "—", innerCardW, 70, 38, 800, FONT_SANS)
      ctx.font = `800 ${valFont}px ${FONT_SANS}`
      ctx.fillStyle = theme.accent
      const valText = wrapTextLines(ctx, item.value || "—", innerCardW, 1)[0] ?? (item.value || "—")
      ctx.fillText(valText, cx + 32, cy + 56)

      const labelY = cy + 56 + valFont + 20
      ctx.font = `700 29px ${FONT_SANS}`
      ctx.fillStyle = theme.ink
      const labelLines = wrapTextLines(ctx, item.label || "指标名称", innerCardW, 2)
      const afterLabelY = drawLines(ctx, labelLines, cx + 32, labelY, 42)

      if (item.note && item.note.trim() && afterLabelY + 42 < cy + cardH - 16) {
        ctx.font = `400 23px ${FONT_SANS}`
        ctx.fillStyle = theme.muted
        const noteLines = wrapTextLines(ctx, item.note, innerCardW, 2)
        drawLines(ctx, noteLines, cx + 32, afterLabelY + 10, 34)
      }
    })
    return
  }

  if (slide.kind === "quote") {
    const boxX = padX
    const boxY = 196
    const boxW = innerW
    const boxH = 1054

    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 24)
    ctx.fillStyle = "#ffffff"
    ctx.fill()
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1.5
    ctx.stroke()

    drawRoundedRect(ctx, boxX + 56, boxY, 112, 8, 4)
    ctx.fillStyle = theme.accent
    ctx.fill()

    const quoteBody = (slide.quote || slide.body || slide.heading).trim()
    const quoteFont = quoteBody.length <= 42 ? 52 : quoteBody.length <= 86 ? 44 : 38
    const quoteLH = Math.round(quoteFont * 1.66)

    ctx.font = `600 ${quoteFont}px ${FONT_SERIF}`
    const quoteLines = wrapTextLines(ctx, quoteBody, boxW - 128, 8)
    const quoteBlockH = quoteLines.length * quoteLH
    const sourceText = `—— 《${slide.heading || "本篇摘录"}》`
    ctx.font = `500 28px ${FONT_SANS}`
    const sourceLines = wrapTextLines(ctx, sourceText, boxW - 128, 2)
    const extraLines = slide.body.trim()
      ? wrapTextLines(ctx, slide.body, boxW - 128, 2)
      : []

    const totalContentH = 110 + quoteBlockH + 64 + sourceLines.length * 42 + extraLines.length * 38
    const contentTop = Math.max(boxY + 64, boxY + Math.floor((boxH - totalContentH) / 2))

    ctx.save()
    ctx.globalAlpha = 0.22
    ctx.font = `700 184px ${FONT_SERIF}`
    ctx.fillStyle = theme.accent
    ctx.fillText("“", boxX + 46, contentTop - 36)
    ctx.restore()

    ctx.font = `600 ${quoteFont}px ${FONT_SERIF}`
    ctx.fillStyle = theme.ink
    let y = drawLines(ctx, quoteLines, boxX + 64, contentTop + 82, quoteLH)

    y += 30
    drawRoundedRect(ctx, boxX + 64, y, 76, 5, 3)
    ctx.fillStyle = theme.accent
    ctx.fill()
    y += 32

    ctx.font = `500 28px ${FONT_SANS}`
    ctx.fillStyle = theme.muted
    y = drawLines(ctx, sourceLines, boxX + 64, y, 42)

    if (extraLines.length > 0) {
      ctx.font = `400 25px ${FONT_SANS}`
      ctx.fillStyle = theme.mutedSoft
      drawLines(ctx, extraLines, boxX + 64, y + 10, 38)
    }
    return
  }

  // Default: "section" | "takeaway"
  ctx.save()
  ctx.globalAlpha = 0.075
  ctx.font = `800 184px ${FONT_MONO}`
  ctx.fillStyle = theme.accent
  ctx.textAlign = "right"
  ctx.fillText(slide.indexLabel || "01", XHS_WIDTH - padX + 8, 168)
  ctx.restore()
  ctx.textAlign = "left"

  // Index pill + leader rule
  const idxText = slide.indexLabel || "01"
  ctx.font = `700 26px ${FONT_MONO}`
  const idxW = Math.max(88, ctx.measureText(idxText).width + 38)
  drawRoundedRect(ctx, padX, 196, idxW, 52, 10)
  ctx.fillStyle = theme.accent
  ctx.fill()
  ctx.fillStyle = "#ffffff"
  ctx.textAlign = "center"
  ctx.fillText(idxText, padX + idxW / 2, 209)
  ctx.textAlign = "left"

  ctx.fillStyle = theme.border
  ctx.fillRect(padX + idxW + 22, 221, innerW - idxW - 22, 2)

  // Heading
  const headingSize = slide.heading.length > 26 ? 50 : 56
  const headingLH = Math.round(headingSize * 1.3)
  ctx.font = `800 ${headingSize}px ${FONT_SANS}`
  ctx.fillStyle = theme.ink
  const headingLines = wrapTextLines(ctx, slide.heading || "核心要点", innerW, 3)
  let y = drawLines(ctx, headingLines, padX, 286, headingLH)

  y += 24
  drawRoundedRect(ctx, padX, y, 72, 6, 3)
  ctx.fillStyle = theme.accent
  ctx.fill()
  y += 36

  const validBullets = cleanBullets(slide.bullets).slice(0, 4)

  if (slide.body.trim()) {
    if (validBullets.length === 0) {
      ctx.font = `400 35px ${FONT_SANS}`
      const soloLines = wrapTextLines(ctx, slide.body, innerW - 88, 9)
      const boxH = Math.min(1264 - y, Math.max(220, soloLines.length * 62 + 84))
      drawRoundedRect(ctx, padX, y, innerW, boxH, 22)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1.5
      ctx.stroke()

      ctx.fillStyle = theme.body
      drawLines(ctx, soloLines, padX + 44, y + 42, 62)
      return
    }

    ctx.font = `400 32px ${FONT_SANS}`
    ctx.fillStyle = theme.body
    const bodyMaxLines = validBullets.length >= 4 ? 3 : 4
    const bodyLines = wrapTextLines(ctx, slide.body, innerW, bodyMaxLines)
    y = drawLines(ctx, bodyLines, padX, y, 52)
    y += 28
  }

  // Bullets cards
  for (let i = 0; i < validBullets.length; i++) {
    const text = validBullets[i]
    ctx.font = `500 29px ${FONT_SANS}`
    const lines = wrapTextLines(ctx, text, innerW - 116, 2)
    const cardH = Math.max(92, lines.length * 44 + 44)
    if (y + cardH > 1272) break

    drawRoundedRect(ctx, padX, y, innerW, cardH, 18)
    ctx.fillStyle = "#ffffff"
    ctx.fill()
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1.5
    ctx.stroke()

    const badgeCx = padX + 44
    const badgeCy = y + cardH / 2
    ctx.fillStyle = theme.tint
    ctx.beginPath()
    ctx.arc(badgeCx, badgeCy, 22, 0, Math.PI * 2)
    ctx.fill()

    ctx.font = `700 22px ${FONT_MONO}`
    ctx.fillStyle = theme.accent
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(String(i + 1), badgeCx, badgeCy + 1)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"

    ctx.font = `500 29px ${FONT_SANS}`
    ctx.fillStyle = theme.ink
    const textTop = y + Math.floor((cardH - lines.length * 44) / 2) + 4
    drawLines(ctx, lines, padX + 86, textTop, 44)
    y += cardH + 18
  }
}

function renderSlideToPngDataUrl(
  slide: SocialCardSlide,
  theme: EditorialTheme,
  coverImage: HTMLImageElement | null,
  meta: SlideRenderMeta,
): string {
  const canvas = document.createElement("canvas")
  canvas.width = XHS_WIDTH
  canvas.height = XHS_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return ""

  drawSlideOnCanvas(ctx, slide, theme, coverImage, meta)
  try {
    return canvas.toDataURL("image/png")
  } catch {
    // 若外链封面图触发跨域污染，自动降级为纯排版杂志封面确保导出成功
    ctx.clearRect(0, 0, XHS_WIDTH, XHS_HEIGHT)
    drawSlideOnCanvas(ctx, slide, theme, null, meta)
    return canvas.toDataURL("image/png")
  }
}

function renderMomentsQuoteToPngDataUrl(
  quote: MomentsQuoteCard,
  theme: EditorialTheme,
  accountNameOverride?: string,
): string {
  const canvas = document.createElement("canvas")
  canvas.width = MOMENTS_WIDTH
  canvas.height = MOMENTS_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return ""

  const padX = 96
  const innerW = MOMENTS_WIDTH - padX * 2
  const displayAccount = (accountNameOverride || quote.accountName || "Dashy 专栏").trim()
  const monogram = Array.from(displayAccount)[0] ?? "D"

  // Warm archival paper
  ctx.fillStyle = theme.paper
  ctx.fillRect(0, 0, MOMENTS_WIDTH, MOMENTS_HEIGHT)

  // Top editorial accent bar
  ctx.fillStyle = theme.accent
  ctx.fillRect(0, 0, MOMENTS_WIDTH, 12)

  // Inset editorial frame
  drawRoundedRect(ctx, 40, 44, MOMENTS_WIDTH - 80, MOMENTS_HEIGHT - 84, 24)
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Masthead
  ctx.textBaseline = "top"
  ctx.fillStyle = theme.accent
  ctx.fillRect(padX, 102, 12, 12)

  ctx.font = `700 24px ${FONT_SANS}`
  ctx.fillStyle = theme.accent
  ctx.fillText("DAILY QUOTE · 朋友圈金句海报", padX + 26, 95)

  ctx.font = `600 23px ${FONT_MONO}`
  ctx.fillStyle = theme.muted
  ctx.textAlign = "right"
  ctx.fillText(quote.dateLabel || formatTodayDate(), MOMENTS_WIDTH - padX, 97)
  ctx.textAlign = "left"

  ctx.fillStyle = theme.border
  ctx.fillRect(padX, 152, innerW, 2)
  ctx.fillStyle = theme.accent
  ctx.fillRect(padX, 151, 80, 4)

  // Center quote composition
  const quoteText = (quote.quote || "").trim() || "写下值得反复咀嚼的一句话。"
  const quoteFont = quoteText.length <= 44 ? 56 : quoteText.length <= 92 ? 48 : 40
  const quoteLH = Math.round(quoteFont * 1.72)

  ctx.font = `600 ${quoteFont}px ${FONT_SERIF}`
  const quoteLines = wrapTextLines(ctx, quoteText, innerW - 56, 9)
  const quoteBlockH = quoteLines.length * quoteLH

  ctx.font = `500 28px ${FONT_SANS}`
  const sourceText = quote.sourceTitle.trim() || `摘自《${quote.contextTitle || "精选文章"}》`
  const sourceLines = wrapTextLines(ctx, sourceText, innerW - 56, 2)

  const composeH = 120 + quoteBlockH + 76 + sourceLines.length * 42
  const composeTop = Math.max(216, 210 + Math.floor((1040 - composeH) / 2))

  ctx.save()
  ctx.globalAlpha = 0.18
  ctx.font = `700 210px ${FONT_SERIF}`
  ctx.fillStyle = theme.accent
  ctx.fillText("“", padX - 8, composeTop - 42)
  ctx.restore()

  const quoteStartY = composeTop + 102
  ctx.save()
  ctx.globalAlpha = 0.36
  drawRoundedRect(ctx, padX, quoteStartY + 8, 6, Math.max(64, quoteBlockH - 16), 3)
  ctx.fillStyle = theme.accent
  ctx.fill()
  ctx.restore()

  ctx.font = `600 ${quoteFont}px ${FONT_SERIF}`
  ctx.fillStyle = theme.ink
  let y = drawLines(ctx, quoteLines, padX + 42, quoteStartY, quoteLH)

  y += 34
  drawRoundedRect(ctx, padX + 42, y, 76, 5, 3)
  ctx.fillStyle = theme.accent
  ctx.fill()
  y += 32

  ctx.font = `500 28px ${FONT_SANS}`
  ctx.fillStyle = theme.body
  drawLines(ctx, sourceLines, padX + 42, y, 42)

  // Bottom signature band
  const sigY = 1320
  const sigH = 186
  drawRoundedRect(ctx, padX, sigY, innerW, sigH, 22)
  ctx.fillStyle = theme.tint
  ctx.fill()
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  const avatarCx = padX + 68
  const avatarCy = sigY + sigH / 2
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.arc(avatarCx, avatarCy, 36, 0, Math.PI * 2)
  ctx.fill()

  ctx.font = `700 32px ${FONT_SANS}`
  ctx.fillStyle = "#ffffff"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(monogram, avatarCx, avatarCy + 1)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"

  ctx.font = `700 31px ${FONT_SANS}`
  ctx.fillStyle = theme.ink
  const clampedAccount = wrapTextLines(ctx, displayAccount, 480, 1)[0] ?? displayAccount
  ctx.fillText(clampedAccount, padX + 126, sigY + 54)

  ctx.font = `400 23px ${FONT_SANS}`
  ctx.fillStyle = theme.muted
  ctx.fillText("长按保存图片 · 分享给同频的朋友", padX + 126, sigY + 102)

  ctx.font = `600 19px ${FONT_MONO}`
  ctx.fillStyle = theme.mutedSoft
  ctx.textAlign = "right"
  ctx.fillText("DASHY", MOMENTS_WIDTH - padX - 32, sigY + 62)
  ctx.fillText("EDITORIAL", MOMENTS_WIDTH - padX - 32, sigY + 92)
  ctx.textAlign = "left"

  return canvas.toDataURL("image/png")
}

function downloadDataUrl(dataUrl: string, filename: string): void {
  if (!dataUrl) return
  const link = document.createElement("a")
  link.href = dataUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => {
    window.setTimeout(resolve, ms)
  })
}

// ── Main Component ───────────────────────────────────────────────────────────

export default function SocialCardStudio({
  title,
  markdown,
  accentColor,
  coverImageUrl,
  accountName,
  onClose,
}: SocialCardStudioProps) {
  const initialDeck = useMemo(
    () => buildSocialCardDeck({ title, markdown, accountName }),
    [title, markdown, accountName],
  )
  const { palettes, initialId } = useMemo(
    () => buildPaletteList(accentColor),
    [accentColor],
  )

  const trimmedCoverUrl = (coverImageUrl || "").trim() || null

  const [mode, setMode] = useState<StudioMode>("xhs")
  const [activePaletteId, setActivePaletteId] = useState<string>(initialId)
  const [xhsSlides, setXhsSlides] = useState<SocialCardSlide[]>(() => initialDeck.xhsSlides)
  const [momentsQuotes, setMomentsQuotes] = useState<MomentsQuoteCard[]>(() => initialDeck.momentsQuotes)
  const [activeSlideIdx, setActiveSlideIdx] = useState(0)
  const [activeQuoteIdx, setActiveQuoteIdx] = useState(0)
  const [signatureName, setSignatureName] = useState(
    () => (accountName || "").trim() || "Dashy 专栏",
  )
  const [useCoverPhoto, setUseCoverPhoto] = useState(() => Boolean(trimmedCoverUrl))
  const [loadedCoverImg, setLoadedCoverImg] = useState<HTMLImageElement | null>(null)
  const [coverExportBlocked, setCoverExportBlocked] = useState(false)
  const [isDirty, setIsDirty] = useState(false)
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null)

  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // 预加载封面图片（支持跨域探测，失败则自动优雅降级为纯排版封面）
  useEffect(() => {
    if (!trimmedCoverUrl) {
      setLoadedCoverImg(null)
      setCoverExportBlocked(false)
      return
    }
    let cancelled = false
    setCoverExportBlocked(false)
    loadCoverImage(trimmedCoverUrl).then(img => {
      if (cancelled) return
      setLoadedCoverImg(img)
      if (!img) {
        setCoverExportBlocked(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [trimmedCoverUrl])

  const activeTheme = useMemo(
    () => palettes.find(p => p.id === activePaletteId) ?? palettes[0],
    [palettes, activePaletteId],
  )

  const safeSlideIdx = Math.min(activeSlideIdx, Math.max(0, xhsSlides.length - 1))
  const safeQuoteIdx = Math.min(activeQuoteIdx, Math.max(0, momentsQuotes.length - 1))
  const activeSlide = xhsSlides[safeSlideIdx]
  const activeQuote = momentsQuotes[safeQuoteIdx]
  const dateLabel = activeQuote?.dateLabel || initialDeck.momentsQuotes[0]?.dateLabel || formatTodayDate()

  const activeCount = mode === "xhs" ? xhsSlides.length : momentsQuotes.length
  const activeIndex = mode === "xhs" ? safeSlideIdx : safeQuoteIdx

  const handleStep = useCallback(
    (delta: number) => {
      if (mode === "xhs") {
        setActiveSlideIdx(prev => Math.max(0, Math.min(xhsSlides.length - 1, prev + delta)))
      } else {
        setActiveQuoteIdx(prev => Math.max(0, Math.min(momentsQuotes.length - 1, prev + delta)))
      }
    },
    [mode, xhsSlides.length, momentsQuotes.length],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose()
        return
      }
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA") return
      if (event.key === "ArrowLeft") handleStep(-1)
      if (event.key === "ArrowRight") handleStep(1)
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [onClose, handleStep])

  const patchActiveSlide = useCallback(
    (patch: Partial<SocialCardSlide>) => {
      setIsDirty(true)
      setXhsSlides(prev =>
        prev.map((slide, idx) => (idx === safeSlideIdx ? { ...slide, ...patch } : slide)),
      )
    },
    [safeSlideIdx],
  )

  const patchActiveMetric = useCallback(
    (metricIdx: number, field: "value" | "label" | "note", value: string) => {
      setIsDirty(true)
      setXhsSlides(prev =>
        prev.map((slide, idx) => {
          if (idx !== safeSlideIdx) return slide
          const nextMetrics = slide.metrics.map((metric, mIdx) =>
            mIdx === metricIdx ? { ...metric, [field]: value } : metric,
          )
          return { ...slide, metrics: nextMetrics }
        }),
      )
    },
    [safeSlideIdx],
  )

  const patchActiveQuote = useCallback(
    (patch: Partial<MomentsQuoteCard>) => {
      setIsDirty(true)
      setMomentsQuotes(prev =>
        prev.map((item, idx) => (idx === safeQuoteIdx ? { ...item, ...patch } : item)),
      )
    },
    [safeQuoteIdx],
  )

  const handleResetEdits = useCallback(() => {
    setXhsSlides(initialDeck.xhsSlides)
    setMomentsQuotes(initialDeck.momentsQuotes)
    setSignatureName((accountName || "").trim() || "Dashy 专栏")
    setIsDirty(false)
    toast.info("已恢复为文章自动提取文案")
  }, [initialDeck, accountName])

  const showPhotoOnPreview = Boolean(
    activeSlide?.kind === "cover" && useCoverPhoto && trimmedCoverUrl && !coverExportBlocked,
  )

  const resolveCoverForExport = useCallback(async (): Promise<HTMLImageElement | null> => {
    if (!useCoverPhoto || !trimmedCoverUrl || coverExportBlocked) return null
    if (loadedCoverImg) return loadedCoverImg
    const img = await loadCoverImage(trimmedCoverUrl)
    if (mountedRef.current) {
      setLoadedCoverImg(img)
      if (!img) setCoverExportBlocked(true)
    }
    return img
  }, [useCoverPhoto, trimmedCoverUrl, coverExportBlocked, loadedCoverImg])

  const handleDownloadCurrent = useCallback(async () => {
    if (exportProgress) return
    try {
      const safeSignature = signatureName.trim() || "Dashy 专栏"
      if (mode === "xhs" && activeSlide) {
        const coverForSlide =
          activeSlide.kind === "cover" ? await resolveCoverForExport() : null
        const dataUrl = renderSlideToPngDataUrl(
          activeSlide,
          activeTheme,
          coverForSlide,
          {
            slideIndex: safeSlideIdx,
            totalSlides: xhsSlides.length,
            accountName: safeSignature,
            dateLabel,
          },
        )
        const filename =
          safeSlideIdx === 0 && activeSlide.kind === "cover"
            ? "xhs-01-cover.png"
            : `xhs-${String(safeSlideIdx + 1).padStart(2, "0")}.png`
        downloadDataUrl(dataUrl, filename)
        toast.success(`已导出高清卡片 ${filename}（1080×1440）`)
      } else if (mode === "moments" && activeQuote) {
        const dataUrl = renderMomentsQuoteToPngDataUrl(activeQuote, activeTheme, safeSignature)
        const filename = `moments-quote-${String(safeQuoteIdx + 1).padStart(2, "0")}.png`
        downloadDataUrl(dataUrl, filename)
        toast.success(`已导出朋友圈海报 ${filename}（1080×1600）`)
      }
    } catch {
      toast.error("图片导出失败，请重试")
    }
  }, [
    exportProgress,
    mode,
    activeSlide,
    activeQuote,
    activeTheme,
    resolveCoverForExport,
    safeSlideIdx,
    safeQuoteIdx,
    xhsSlides.length,
    signatureName,
    dateLabel,
  ])

  const handleDownloadAll = useCallback(async () => {
    if (exportProgress) return
    const safeSignature = signatureName.trim() || "Dashy 专栏"
    const total = mode === "xhs" ? xhsSlides.length : momentsQuotes.length
    if (total === 0) return

    try {
      setExportProgress({ current: 0, total })
      if (mode === "xhs") {
        const coverForDeck = await resolveCoverForExport()
        for (let i = 0; i < xhsSlides.length; i++) {
          if (!mountedRef.current) return
          const slide = xhsSlides[i]
          setExportProgress({ current: i + 1, total })
          const dataUrl = renderSlideToPngDataUrl(
            slide,
            activeTheme,
            slide.kind === "cover" ? coverForDeck : null,
            {
              slideIndex: i,
              totalSlides: xhsSlides.length,
              accountName: safeSignature,
              dateLabel,
            },
          )
          const filename =
            i === 0 && slide.kind === "cover"
              ? "xhs-01-cover.png"
              : `xhs-${String(i + 1).padStart(2, "0")}.png`
          downloadDataUrl(dataUrl, filename)
          if (i < xhsSlides.length - 1) {
            await waitMs(220)
          }
        }
        if (mountedRef.current) {
          toast.success(`已顺序导出全部 ${xhsSlides.length} 张小红书杂志图集`)
        }
      } else {
        for (let i = 0; i < momentsQuotes.length; i++) {
          if (!mountedRef.current) return
          setExportProgress({ current: i + 1, total })
          const dataUrl = renderMomentsQuoteToPngDataUrl(
            momentsQuotes[i],
            activeTheme,
            safeSignature,
          )
          const filename = `moments-quote-${String(i + 1).padStart(2, "0")}.png`
          downloadDataUrl(dataUrl, filename)
          if (i < momentsQuotes.length - 1) {
            await waitMs(220)
          }
        }
        if (mountedRef.current) {
          toast.success(`已顺序导出全部 ${momentsQuotes.length} 张朋友圈金句海报`)
        }
      }
    } catch {
      if (mountedRef.current) {
        toast.error("批量导出中断，请尝试单张导出")
      }
    } finally {
      if (mountedRef.current) {
        setExportProgress(null)
      }
    }
  }, [
    exportProgress,
    mode,
    xhsSlides,
    momentsQuotes,
    activeTheme,
    resolveCoverForExport,
    signatureName,
    dateLabel,
  ])

  const isExporting = exportProgress !== null
  const displaySignature = signatureName.trim() || "Dashy 专栏"
  const activeBulletsClean = activeSlide ? cleanBullets(activeSlide.bullets).slice(0, 4) : []
  const monogramChar = Array.from(displaySignature)[0] ?? "D"

  return (
    <div
      className="scs-overlay"
      onClick={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="scs-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="社媒杂志出图工坊"
      >
        {/* Header */}
        <div className="scs-header">
          <div className="scs-header-brand">
            <span className="scs-header-badge" aria-hidden="true">
              <Sparkles size={17} />
            </span>
            <div className="scs-header-copy">
              <h2 className="scs-title">社媒杂志出图工坊</h2>
              <p className="scs-subtitle">一稿两吃：实时渲染 2× 高清中文图片，绝不乱码</p>
            </div>
          </div>

          <div className="scs-header-actions">
            <div className="scs-mode-tabs" role="tablist" aria-label="出图模式切换">
              <Button
                variant="plain"
                role="tab"
                aria-selected={mode === "xhs"}
                className={`scs-mode-tab ${mode === "xhs" ? "is-active" : ""}`}
                onClick={() => setMode("xhs")}
              >
                <Layers size={14} aria-hidden="true" />
                <span>小红书 3:4 杂志图集</span>
                <span className="scs-mode-count">{xhsSlides.length}</span>
              </Button>
              <Button
                variant="plain"
                role="tab"
                aria-selected={mode === "moments"}
                className={`scs-mode-tab ${mode === "moments" ? "is-active" : ""}`}
                onClick={() => setMode("moments")}
              >
                <Quote size={14} aria-hidden="true" />
                <span>朋友圈金句海报</span>
                <span className="scs-mode-count">{momentsQuotes.length}</span>
              </Button>
            </div>

            <Button
              variant="plain"
              className="scs-close"
              onClick={onClose}
              aria-label="关闭社媒杂志出图工坊"
            >
              <X size={17} />
            </Button>
          </div>
        </div>

        {/* Main Workspace */}
        <div className="scs-workspace">
          {/* Left Panel (320px) */}
          <aside className="scs-sidebar">
            <div className="scs-sidebar-scroll">
              {/* Palette Swatches */}
              <section className="scs-section">
                <div className="scs-section-head">
                  <span className="scs-section-title">刊物主题色</span>
                  <span className="scs-section-meta">{activeTheme.name}</span>
                </div>
                <div className="scs-swatch-row" role="radiogroup" aria-label="刊物主题色板">
                  {palettes.map(palette => {
                    const selected = palette.id === activeTheme.id
                    return (
                      <Button
                        key={palette.id}
                        variant="plain"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${palette.name} ${palette.accent}`}
                        title={`${palette.name} (${palette.accent})`}
                        className={`scs-swatch ${selected ? "is-active" : ""}`}
                        style={{ backgroundColor: palette.accent }}
                        onClick={() => setActivePaletteId(palette.id)}
                      >
                        {selected && <Check size={14} strokeWidth={2.75} aria-hidden="true" />}
                      </Button>
                    )
                  })}
                </div>
              </section>

              <div className="scs-divider" />

              {/* Slide / Quote Selector */}
              <section className="scs-section">
                <div className="scs-section-head">
                  <span className="scs-section-title">
                    {mode === "xhs" ? "图集卡片" : "精选金句"}
                  </span>
                  <span className="scs-section-meta">
                    {mode === "xhs"
                      ? `共 ${xhsSlides.length} 张 · 3:4`
                      : `共 ${momentsQuotes.length} 张 · 9:13`}
                  </span>
                </div>

                {mode === "xhs" ? (
                  <div className="scs-slide-list">
                    {xhsSlides.map((slide, idx) => {
                      const selected = idx === safeSlideIdx
                      return (
                        <Button
                          key={slide.id}
                          variant="plain"
                          className={`scs-slide-item ${selected ? "is-active" : ""}`}
                          onClick={() => setActiveSlideIdx(idx)}
                        >
                          <span
                            className="scs-slide-badge"
                            style={
                              selected
                                ? { backgroundColor: activeTheme.accent, color: "#ffffff" }
                                : undefined
                            }
                          >
                            {slide.indexLabel}
                          </span>
                          <span className="scs-slide-item-copy">
                            <span className="scs-slide-item-title">
                              {slide.heading || slide.kicker || "未命名卡片"}
                            </span>
                            <span className="scs-slide-item-sub">
                              {SLIDE_KIND_LABELS[slide.kind]}
                            </span>
                          </span>
                        </Button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="scs-slide-list">
                    {momentsQuotes.map((quote, idx) => {
                      const selected = idx === safeQuoteIdx
                      return (
                        <Button
                          key={quote.id}
                          variant="plain"
                          className={`scs-slide-item ${selected ? "is-active" : ""}`}
                          onClick={() => setActiveQuoteIdx(idx)}
                        >
                          <span
                            className="scs-slide-badge"
                            style={
                              selected
                                ? { backgroundColor: activeTheme.accent, color: "#ffffff" }
                                : undefined
                            }
                          >
                            {`Q${String(idx + 1).padStart(2, "0")}`}
                          </span>
                          <span className="scs-slide-item-copy">
                            <span className="scs-slide-item-title">
                              {quote.quote || "空白金句"}
                            </span>
                            <span className="scs-slide-item-sub">{quote.sourceTitle}</span>
                          </span>
                        </Button>
                      )
                    })}
                  </div>
                )}
              </section>

              <div className="scs-divider" />

              {/* Live Copy Editor */}
              <section className="scs-section">
                <div className="scs-section-head">
                  <span className="scs-section-title">实时文案编辑</span>
                  {isDirty && (
                    <Button
                      variant="plain"
                      className="scs-reset-btn"
                      onClick={handleResetEdits}
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      <span>恢复默认</span>
                    </Button>
                  )}
                </div>

                {mode === "xhs" && activeSlide ? (
                  <div className="scs-editor-fields">
                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-kicker">
                        <span>栏目标签</span>
                        <span className="scs-label-hint">Kicker</span>
                      </label>
                      <Input
                        id="scs-kicker"
                        className="scs-input"
                        value={activeSlide.kicker}
                        onChange={e => patchActiveSlide({ kicker: e.target.value })}
                        placeholder="例：要点 01 / 专栏名"
                      />
                    </div>

                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-heading">
                        <span>
                          {activeSlide.kind === "quote" ? "出处文章标题" : "卡片主标题"}
                        </span>
                      </label>
                      <Input
                        id="scs-heading"
                        className="scs-input"
                        value={activeSlide.heading}
                        onChange={e => patchActiveSlide({ heading: e.target.value })}
                        placeholder="输入卡片主标题"
                      />
                    </div>

                    {activeSlide.kind === "cover" && (
                      <>
                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-cover-body">
                            <span>封面导读摘要</span>
                          </label>
                          <Textarea
                            id="scs-cover-body"
                            className="scs-textarea"
                            rows={3}
                            value={activeSlide.body}
                            onChange={e => patchActiveSlide({ body: e.target.value })}
                            placeholder="一两句话点出这篇笔记最值得划下去的理由"
                          />
                        </div>

                        {trimmedCoverUrl && (
                          <div className="scs-field">
                            <div className="scs-cover-toggle-row">
                              <span className="scs-cover-toggle-label">
                                <ImageIcon size={14} aria-hidden="true" />
                                <span>使用封面配图</span>
                              </span>
                              <Button
                                variant="plain"
                                className={`scs-cover-toggle-btn ${useCoverPhoto ? "is-on" : ""}`}
                                onClick={() => setUseCoverPhoto(prev => !prev)}
                              >
                                {useCoverPhoto ? "已开启" : "纯排版"}
                              </Button>
                            </div>
                            {useCoverPhoto && coverExportBlocked && (
                              <p className="scs-cover-note">
                                封面图外链受跨域限制，预览与导出已自动切换为纯排版杂志封面。
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )}

                    {(activeSlide.kind === "section" || activeSlide.kind === "takeaway") && (
                      <>
                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-sec-body">
                            <span>正文摘录</span>
                          </label>
                          <Textarea
                            id="scs-sec-body"
                            className="scs-textarea"
                            rows={3}
                            value={activeSlide.body}
                            onChange={e => patchActiveSlide({ body: e.target.value })}
                            placeholder="本页核心论述"
                          />
                        </div>

                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-sec-bullets">
                            <span>要点清单</span>
                            <span className="scs-label-hint">每行 1 条，最多 4 条</span>
                          </label>
                          <Textarea
                            id="scs-sec-bullets"
                            className="scs-textarea"
                            rows={3}
                            value={activeSlide.bullets.join("\n")}
                            onChange={e =>
                              patchActiveSlide({ bullets: e.target.value.split("\n") })
                            }
                            placeholder="每行输入一条干货要点"
                          />
                        </div>
                      </>
                    )}

                    {activeSlide.kind === "metrics" && (
                      <>
                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-metrics-body">
                            <span>副标题说明</span>
                          </label>
                          <Input
                            id="scs-metrics-body"
                            className="scs-input"
                            value={activeSlide.body}
                            onChange={e => patchActiveSlide({ body: e.target.value })}
                            placeholder="例：文章关键指标提炼"
                          />
                        </div>

                        <div className="scs-field">
                          <span className="scs-label">
                            <span>指标卡片</span>
                            <span className="scs-label-hint">数值 / 名称</span>
                          </span>
                          <div className="scs-metric-editor-list">
                            {activeSlide.metrics.slice(0, 4).map((metric, mIdx) => (
                              <div key={mIdx} className="scs-metric-editor-row">
                                <div className="scs-metric-editor-pair">
                                  <Input
                                    className="scs-input"
                                    value={metric.value}
                                    onChange={e => patchActiveMetric(mIdx, "value", e.target.value)}
                                    placeholder="数值"
                                    aria-label={`指标 ${mIdx + 1} 数值`}
                                  />
                                  <Input
                                    className="scs-input"
                                    value={metric.label}
                                    onChange={e => patchActiveMetric(mIdx, "label", e.target.value)}
                                    placeholder="指标名"
                                    aria-label={`指标 ${mIdx + 1} 名称`}
                                  />
                                </div>
                                <Input
                                  className="scs-input"
                                  value={metric.note ?? ""}
                                  onChange={e => patchActiveMetric(mIdx, "note", e.target.value)}
                                  placeholder="补充注释（选填）"
                                  aria-label={`指标 ${mIdx + 1} 注释`}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {activeSlide.kind === "quote" && (
                      <>
                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-xhs-quote">
                            <span>金句正文</span>
                          </label>
                          <Textarea
                            id="scs-xhs-quote"
                            className="scs-textarea"
                            rows={4}
                            value={activeSlide.quote ?? ""}
                            onChange={e => patchActiveSlide({ quote: e.target.value })}
                            placeholder="输入值得收藏的核心金句"
                          />
                        </div>
                        <div className="scs-field">
                          <label className="scs-label" htmlFor="scs-xhs-quote-note">
                            <span>补充短注</span>
                            <span className="scs-label-hint">选填</span>
                          </label>
                          <Input
                            id="scs-xhs-quote-note"
                            className="scs-input"
                            value={activeSlide.body}
                            onChange={e => patchActiveSlide({ body: e.target.value })}
                            placeholder="例：收藏这份清单，写作前翻一翻"
                          />
                        </div>
                      </>
                    )}

                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-signature">
                        <span>底部署名水印</span>
                      </label>
                      <Input
                        id="scs-signature"
                        className="scs-input"
                        value={signatureName}
                        onChange={e => {
                          setIsDirty(true)
                          setSignatureName(e.target.value)
                        }}
                        placeholder="公众号 / 专栏名"
                      />
                    </div>
                  </div>
                ) : activeQuote ? (
                  <div className="scs-editor-fields">
                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-moments-quote">
                        <span>金句正文</span>
                      </label>
                      <Textarea
                        id="scs-moments-quote"
                        className="scs-textarea"
                        rows={4}
                        value={activeQuote.quote}
                        onChange={e => patchActiveQuote({ quote: e.target.value })}
                        placeholder="输入适合朋友圈分享的金句"
                      />
                    </div>

                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-moments-source">
                        <span>出处标题</span>
                      </label>
                      <Input
                        id="scs-moments-source"
                        className="scs-input"
                        value={activeQuote.sourceTitle}
                        onChange={e => patchActiveQuote({ sourceTitle: e.target.value })}
                        placeholder="例：摘自《文章标题》"
                      />
                    </div>

                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-moments-account">
                        <span>底部署名</span>
                      </label>
                      <Input
                        id="scs-moments-account"
                        className="scs-input"
                        value={signatureName}
                        onChange={e => {
                          setIsDirty(true)
                          setSignatureName(e.target.value)
                          patchActiveQuote({ accountName: e.target.value })
                        }}
                        placeholder="公众号 / 作者署名"
                      />
                    </div>

                    <div className="scs-field">
                      <label className="scs-label" htmlFor="scs-moments-date">
                        <span>日期落款</span>
                      </label>
                      <Input
                        id="scs-moments-date"
                        className="scs-input"
                        value={activeQuote.dateLabel}
                        onChange={e => patchActiveQuote({ dateLabel: e.target.value })}
                        placeholder="例：2026/05/01"
                      />
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </aside>

          {/* Right Stage */}
          <div className="scs-stage-col">
            <div className="scs-stage-bar">
              <div className="scs-stage-specs">
                <span className="scs-spec-pill scs-spec-pill--mono">
                  {mode === "xhs" ? "3:4 · 1080×1440 px" : "9:13 · 1080×1600 px"}
                </span>
                {mode === "xhs" && activeSlide && (
                  <span className="scs-spec-pill">{SLIDE_KIND_LABELS[activeSlide.kind]}</span>
                )}
                {mode === "moments" && (
                  <span className="scs-spec-pill">微信朋友圈金句海报</span>
                )}
              </div>

              <div className="scs-stage-nav">
                <Button
                  variant="plain"
                  className="scs-nav-btn"
                  disabled={activeIndex <= 0}
                  onClick={() => handleStep(-1)}
                  aria-label="上一张卡片"
                >
                  <ChevronLeft size={15} />
                </Button>
                <span className="scs-nav-counter">
                  {activeIndex + 1} / {Math.max(1, activeCount)}
                </span>
                <Button
                  variant="plain"
                  className="scs-nav-btn"
                  disabled={activeIndex >= activeCount - 1}
                  onClick={() => handleStep(1)}
                  aria-label="下一张卡片"
                >
                  <ChevronRight size={15} />
                </Button>
              </div>
            </div>

            {/* Center Gallery Canvas */}
            <div className="scs-stage-viewport">
              <div className="scs-card-frame">
                {mode === "xhs" && activeSlide ? (
                  <article
                    className={`scs-preview-card scs-preview-card--xhs ${
                      showPhotoOnPreview ? "is-photo-cover" : ""
                    }`}
                    style={{ backgroundColor: activeTheme.paper }}
                    aria-label={`小红书卡片预览 ${activeSlide.indexLabel}`}
                  >
                    {showPhotoOnPreview && trimmedCoverUrl ? (
                      <>
                        <img
                          className="scs-cover-photo-bg"
                          src={trimmedCoverUrl}
                          alt="文章封面背景"
                          onError={() => setCoverExportBlocked(true)}
                        />
                        <div className="scs-cover-photo-scrim" aria-hidden="true" />
                      </>
                    ) : (
                      <div
                        className="scs-card-top-ribbon"
                        style={{ backgroundColor: activeTheme.accent }}
                        aria-hidden="true"
                      />
                    )}

                    <div className="scs-card-inner">
                      {/* Masthead */}
                      <header className="scs-card-masthead">
                        <span
                          className="scs-card-masthead-accent"
                          style={{
                            backgroundColor: showPhotoOnPreview ? "#ffffff" : activeTheme.accent,
                          }}
                          aria-hidden="true"
                        />
                        {showPhotoOnPreview ? (
                          <span
                            className="scs-card-kicker"
                            style={{
                              backgroundColor: activeTheme.accent,
                              color: "#ffffff",
                              padding: "3px 9px",
                              borderRadius: "5px",
                            }}
                          >
                            {activeSlide.kicker || displaySignature}
                          </span>
                        ) : (
                          <span
                            className="scs-card-kicker"
                            style={{ color: activeTheme.accent }}
                          >
                            <span
                              className="scs-card-kicker-dot"
                              style={{ backgroundColor: activeTheme.accent }}
                              aria-hidden="true"
                            />
                            <span>{activeSlide.kicker || displaySignature}</span>
                          </span>
                        )}
                        <span className="scs-card-issue">
                          {`${String(safeSlideIdx + 1).padStart(2, "0")} / ${String(
                            xhsSlides.length,
                          ).padStart(2, "0")}`}
                        </span>
                      </header>

                      {/* Slide Body */}
                      <div className="scs-card-body">
                        {activeSlide.kind === "cover" && showPhotoOnPreview ? (
                          <div className="scs-photo-cover-bottom">
                            <h3 className="scs-photo-cover-heading">
                              {activeSlide.heading || "未命名文章"}
                            </h3>
                            <span
                              className="scs-accent-bar"
                              style={{ backgroundColor: "#ffffff", margin: "4px 0" }}
                              aria-hidden="true"
                            />
                            {activeSlide.body.trim() && (
                              <p className="scs-photo-cover-digest">{activeSlide.body}</p>
                            )}
                          </div>
                        ) : activeSlide.kind === "cover" ? (
                          <>
                            <span
                              className="scs-card-watermark-num"
                              style={{ color: activeTheme.accent }}
                              aria-hidden="true"
                            >
                              01
                            </span>
                            <span
                              className="scs-cover-pill"
                              style={{
                                backgroundColor: activeTheme.tint,
                                color: activeTheme.accent,
                              }}
                            >
                              精选刊物 · 深度长图
                            </span>
                            <h3 className="scs-cover-heading">
                              {activeSlide.heading || "未命名文章"}
                            </h3>
                            <span
                              className="scs-accent-bar"
                              style={{ backgroundColor: activeTheme.accent }}
                              aria-hidden="true"
                            />
                            {activeSlide.body.trim() && (
                              <div
                                className="scs-cover-digest-box"
                                style={{ borderLeftColor: activeTheme.accent }}
                              >
                                {activeSlide.body}
                              </div>
                            )}
                            <div className="scs-cover-swipe-cue">
                              <span>{`向左滑动阅读核心要点 · 共 ${xhsSlides.length} 页`}</span>
                            </div>
                          </>
                        ) : activeSlide.kind === "metrics" ? (
                          <>
                            <span
                              className="scs-card-watermark-num"
                              style={{ color: activeTheme.accent }}
                              aria-hidden="true"
                            >
                              DATA
                            </span>
                            <div className="scs-index-lockup">
                              <span
                                className="scs-index-pill"
                                style={{ backgroundColor: activeTheme.accent }}
                              >
                                {activeSlide.indexLabel || "DATA"}
                              </span>
                              <span className="scs-index-rule" aria-hidden="true" />
                            </div>
                            <h3 className="scs-section-heading">
                              {activeSlide.heading || "核心数据一览"}
                            </h3>
                            {activeSlide.body.trim() && (
                              <p className="scs-metrics-sub">{activeSlide.body}</p>
                            )}
                            <div
                              className={`scs-metrics-grid ${
                                activeSlide.metrics.length <= 2 ? "scs-metrics-grid--single" : ""
                              }`}
                            >
                              {(activeSlide.metrics.length > 0
                                ? activeSlide.metrics.slice(0, 4)
                                : [{ value: "01", label: "核心数据指标", note: "" }]
                              ).map((metric, mIdx) => (
                                <div key={mIdx} className="scs-metric-card">
                                  <span
                                    className="scs-metric-cap"
                                    style={{ backgroundColor: activeTheme.accent }}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="scs-metric-value"
                                    style={{ color: activeTheme.accent }}
                                  >
                                    {metric.value || "—"}
                                  </span>
                                  <span className="scs-metric-label">
                                    {metric.label || "指标名称"}
                                  </span>
                                  {metric.note && metric.note.trim() && (
                                    <span className="scs-metric-note">{metric.note}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </>
                        ) : activeSlide.kind === "quote" ? (
                          <div className="scs-xhs-quote-box">
                            <span
                              className="scs-quote-glyph"
                              style={{ color: activeTheme.accent }}
                              aria-hidden="true"
                            >
                              “
                            </span>
                            <p
                              className={`scs-quote-text ${
                                (activeSlide.quote || "").length > 68 ? "scs-quote-text--compact" : ""
                              }`}
                            >
                              {activeSlide.quote || activeSlide.body || activeSlide.heading}
                            </p>
                            <span
                              className="scs-accent-bar"
                              style={{ backgroundColor: activeTheme.accent }}
                              aria-hidden="true"
                            />
                            <p className="scs-quote-source">
                              {`—— 《${activeSlide.heading || "本篇摘录"}》`}
                            </p>
                            {activeSlide.body.trim() && (
                              <p className="scs-quote-source">{activeSlide.body}</p>
                            )}
                          </div>
                        ) : (
                          <>
                            <span
                              className="scs-card-watermark-num"
                              style={{ color: activeTheme.accent }}
                              aria-hidden="true"
                            >
                              {activeSlide.indexLabel || "01"}
                            </span>
                            <div className="scs-index-lockup">
                              <span
                                className="scs-index-pill"
                                style={{ backgroundColor: activeTheme.accent }}
                              >
                                {activeSlide.indexLabel || "01"}
                              </span>
                              <span className="scs-index-rule" aria-hidden="true" />
                            </div>
                            <h3 className="scs-section-heading">
                              {activeSlide.heading || "核心要点"}
                            </h3>
                            <span
                              className="scs-accent-bar"
                              style={{ backgroundColor: activeTheme.accent, margin: "12px 0" }}
                              aria-hidden="true"
                            />
                            {activeSlide.body.trim() && (
                              <p
                                className={`scs-section-body ${
                                  activeBulletsClean.length === 0 ? "scs-section-body--solo" : ""
                                }`}
                              >
                                {activeSlide.body}
                              </p>
                            )}
                            {activeBulletsClean.length > 0 && (
                              <div className="scs-bullet-list">
                                {activeBulletsClean.map((bullet, bIdx) => (
                                  <div key={bIdx} className="scs-bullet-card">
                                    <span
                                      className="scs-bullet-num"
                                      style={{
                                        backgroundColor: activeTheme.tint,
                                        color: activeTheme.accent,
                                      }}
                                    >
                                      {bIdx + 1}
                                    </span>
                                    <span className="scs-bullet-text">{bullet}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* Footer Brand Watermark */}
                      <footer className="scs-card-footer">
                        <span className="scs-card-footer-brand">
                          <span
                            className="scs-card-footer-mark"
                            style={{
                              backgroundColor: showPhotoOnPreview ? "#ffffff" : activeTheme.accent,
                            }}
                            aria-hidden="true"
                          />
                          <span>{`${displaySignature} · ${dateLabel}`}</span>
                        </span>
                        <span className="scs-card-footer-right">
                          {safeSlideIdx === xhsSlides.length - 1 ? "END · 收藏" : "SWIPE →"}
                        </span>
                      </footer>
                    </div>
                  </article>
                ) : activeQuote ? (
                  <article
                    className="scs-preview-card scs-preview-card--moments"
                    style={{ backgroundColor: activeTheme.paper }}
                    aria-label="朋友圈金句海报预览"
                  >
                    <div
                      className="scs-card-top-ribbon"
                      style={{ backgroundColor: activeTheme.accent }}
                      aria-hidden="true"
                    />
                    <div className="scs-moments-frame">
                      <header className="scs-card-masthead">
                        <span
                          className="scs-card-masthead-accent"
                          style={{ backgroundColor: activeTheme.accent }}
                          aria-hidden="true"
                        />
                        <span
                          className="scs-card-kicker"
                          style={{ color: activeTheme.accent }}
                        >
                          <span
                            className="scs-card-footer-mark"
                            style={{ backgroundColor: activeTheme.accent }}
                            aria-hidden="true"
                          />
                          <span>DAILY QUOTE · 金句海报</span>
                        </span>
                        <span className="scs-card-issue">{activeQuote.dateLabel}</span>
                      </header>

                      <div className="scs-moments-body">
                        <span
                          className="scs-quote-glyph"
                          style={{ color: activeTheme.accent }}
                          aria-hidden="true"
                        >
                          “
                        </span>
                        <div
                          className="scs-moments-quote-wrap"
                          style={{ borderLeftColor: activeTheme.accent }}
                        >
                          <p
                            className={`scs-moments-quote ${
                              activeQuote.quote.length > 72 ? "scs-moments-quote--compact" : ""
                            }`}
                          >
                            {activeQuote.quote || "写下值得反复咀嚼的一句话。"}
                          </p>
                          <span
                            className="scs-accent-bar"
                            style={{ backgroundColor: activeTheme.accent, margin: "14px 0 0" }}
                            aria-hidden="true"
                          />
                          <p className="scs-moments-source">{activeQuote.sourceTitle}</p>
                        </div>
                      </div>

                      <footer
                        className="scs-moments-sig-card"
                        style={{ backgroundColor: activeTheme.tint }}
                      >
                        <div className="scs-moments-sig-left">
                          <span
                            className="scs-moments-avatar"
                            style={{ backgroundColor: activeTheme.accent }}
                            aria-hidden="true"
                          >
                            {monogramChar}
                          </span>
                          <div className="scs-moments-sig-text">
                            <div className="scs-moments-sig-name">{displaySignature}</div>
                            <div className="scs-moments-sig-sub">长按保存 · 分享同频共鸣</div>
                          </div>
                        </div>
                        <div className="scs-moments-stamp">
                          <div>DASHY</div>
                          <div>EDITORIAL</div>
                        </div>
                      </footer>
                    </div>
                  </article>
                ) : null}
              </div>
            </div>

            {/* Footer Export Bar */}
            <footer className="scs-footer">
              <div className="scs-footer-info">
                <span
                  className="scs-footer-dot"
                  style={{ backgroundColor: activeTheme.accent }}
                  aria-hidden="true"
                />
                <span>
                  {exportProgress
                    ? `正在渲染并导出第 ${exportProgress.current} / ${exportProgress.total} 张高清 PNG...`
                    : mode === "xhs"
                      ? `2× 高清 Canvas 渲染 · 1080×1440 px · 当前第 ${safeSlideIdx + 1}/${xhsSlides.length} 张`
                      : `2× 高清 Canvas 渲染 · 1080×1600 px · 金句 ${safeQuoteIdx + 1}/${momentsQuotes.length}`}
                </span>
              </div>

              <div className="scs-footer-actions">
                <Button
                  variant={activeCount > 1 ? "secondary" : "brand"}
                  onClick={handleDownloadCurrent}
                  disabled={isExporting}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>下载当前卡片 PNG</span>
                </Button>

                {activeCount > 1 && (
                  <Button
                    variant="brand"
                    onClick={handleDownloadAll}
                    disabled={isExporting}
                  >
                    {isExporting ? (
                      <Loader2 size={14} className="scs-spin" aria-hidden="true" />
                    ) : (
                      <Package size={14} aria-hidden="true" />
                    )}
                    <span>{`一键打包下载全部 ${activeCount} 张`}</span>
                  </Button>
                )}
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  )
}
