/**
 * Rust (lightningcss) 微信公众号 CSS 高速解析、清洗与兼容性校验引擎
 *
 * 自动处理微信公众平台编辑器不兼容的 CSS 特性：
 * 1. 移除 @import / @font-face 外部字体规则
 * 2. 降级 display: grid / inline-grid → display: block
 * 3. 检测并警告 var(--...) CSS 变量与 linear-gradient() 渐变背景
 * 4. 使用 Rust 原生 lightningcss 解析语法错误并输出规范化 CSS
 */
import { transform } from "lightningcss"

export interface WechatCssOptimizeResult {
  css: string
  valid: boolean
  warnings: string[]
  stats: {
    inputBytes: number
    outputBytes: number
    elapsedMs: number
  }
}

export function sanitizeWechatCss(
  rawCss: string,
  options: { minify?: boolean } = {},
): WechatCssOptimizeResult {
  const start = performance.now()
  const input = String(rawCss || "")
  const inputBytes = Buffer.byteLength(input, "utf-8")
  const warnings: string[] = []

  if (!input.trim()) {
    return {
      css: "",
      valid: true,
      warnings: [],
      stats: { inputBytes: 0, outputBytes: 0, elapsedMs: 0 },
    }
  }

  // 微信兼容性预检与降级
  let working = input
  if (/@import\b/i.test(working)) {
    warnings.push("已移除微信不支持的 @import 外部样式规则")
    working = working.replace(/@import\s+[^;]+;/gi, "")
  }
  if (/@font-face\b/i.test(working)) {
    warnings.push("已移除微信不支持的 @font-face 自定义字体规则")
    working = working.replace(/@font-face\s*\{[^}]*\}/gi, "")
  }
  if (/display\s*:\s*(?:inline-)?grid\b/i.test(working)) {
    warnings.push("已将微信兼容性较差的 display: grid 降级为 display: block")
    working = working.replace(/display\s*:\s*(?:inline-)?grid\b/gi, "display: block")
  }
  if (/var\(\s*--/i.test(working)) {
    warnings.push("检测到 CSS 变量 var(--...)，微信渲染器不支持，建议替换为实色 hex")
  }
  if (/(?:linear|radial|conic)-gradient\s*\(/i.test(working)) {
    warnings.push("检测到渐变函数 gradient()，微信编辑器可能会忽略或混合为纯色")
  }

  try {
    const result = transform({
      filename: "wechat-style.css",
      code: Buffer.from(working, "utf-8"),
      minify: Boolean(options.minify),
      errorRecovery: true,
      targets: {
        safari: (14 << 16),
        ios_saf: (14 << 16),
        chrome: (90 << 16),
      },
    })

    const outputCss = result.code.toString("utf-8").trim()
    for (const w of result.warnings) {
      warnings.push(`CSS 语法提醒（第 ${w.loc.line} 行）：${w.message}`)
    }

    const elapsedMs = Math.round((performance.now() - start) * 100) / 100
    return {
      css: outputCss,
      valid: result.warnings.length === 0,
      warnings,
      stats: {
        inputBytes,
        outputBytes: Buffer.byteLength(outputCss, "utf-8"),
        elapsedMs,
      },
    }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    warnings.push(`CSS 解析失败：${msg}`)
    const elapsedMs = Math.round((performance.now() - start) * 100) / 100
    return {
      css: working.trim(),
      valid: false,
      warnings,
      stats: {
        inputBytes,
        outputBytes: Buffer.byteLength(working.trim(), "utf-8"),
        elapsedMs,
      },
    }
  }
}
