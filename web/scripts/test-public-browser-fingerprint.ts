import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { PublicPageBrowserSession } from "../server/utils/publicPageBrowser.ts"

interface CheckResult {
  name: string
  url: string
  finalUrl?: string
  summary?: string
  metrics?: Record<string, string | number | boolean>
  error?: string
}

function metrics(name: string, text: string): CheckResult["metrics"] {
  if (name === "Rebrowser Detector") return {
    passed: (text.match(/🟢/g) || []).length,
    warnings: (text.match(/🟡/g) || []).length,
    failed: (text.match(/🔴/g) || []).length,
  }
  if (name === "Sannysoft") return { failed: (text.match(/failed/gi) || []).length }
  if (name === "BrowserScan") return { normal: /Results:\s*Normal/i.test(text) }
  if (name === "CreepJS") return { likeHeadless: text.match(/\d+% like headless/i)?.[0] || "unknown" }
  if (name === "TLS / HTTP2") return {
    chromiumTls: /BoringSSL|Chrome/i.test(text),
    http2: /Used HTTP HTTP\/2|HTTP\/2 fingerprint/i.test(text),
  }
  if (name === "BrowserLeaks WebRTC") return { noLeak: /WebRTC Leak Test\s*✔ No Leak/i.test(text) }
  if (name === "HTTP 明文站点") return { plainHttp: true }
  return undefined
}

async function inspect(session: PublicPageBrowserSession, name: string, url: string, waitMs: number): Promise<CheckResult> {
  try {
    const page = await session.open(url, 45_000)
    await page.waitForTimeout(waitMs)
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ").trim()
    return { name, url, finalUrl: page.url(), summary: text.slice(0, 2400), metrics: metrics(name, text) }
  } catch (error) {
    return { name, url, error: error instanceof Error ? error.message : "unknown error" }
  }
}

const checks = [
  ["Rebrowser Detector", "https://bot-detector.rebrowser.net/", 6000],
  ["Sannysoft", "https://bot.sannysoft.com/", 6000],
  ["BrowserScan", "https://www.browserscan.net/bot-detection", 8000],
  ["CreepJS", "https://abrahamjuliot.github.io/creepjs/", 12_000],
  ["TLS / HTTP2", "https://tls.peet.ws/", 6000],
  ["BrowserLeaks WebRTC", "https://browserleaks.com/webrtc", 6000],
  ["HTTP 明文站点", "http://http.badssl.com/", 2000],
] as const

const filters = process.argv.slice(2).map(value => value.toLowerCase())
if (!filters.length) {
  let failed = false
  for (const [name] of checks) {
    const child = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), name], {
      cwd: process.cwd(), env: process.env, stdio: "inherit",
    })
    if (child.status !== 0) failed = true
  }
  process.exit(failed ? 1 : 0)
}
const selected = filters.length
  ? checks.filter(([name]) => filters.some(filter => name.toLowerCase().includes(filter)))
  : checks
const results: CheckResult[] = []
const controller = new AbortController()
const session = new PublicPageBrowserSession(controller.signal)
try {
  for (const [name, url, waitMs] of selected) {
    const result = await inspect(session, name, url, waitMs)
    results.push(result)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  }
} finally {
  await session.dispose()
}

const http = results.find(result => result.name === "HTTP 明文站点")
if (http) assert.ok(http.finalUrl?.startsWith("http://"), `HTTP 明文站点未保持 HTTP：${http.error || http.finalUrl || "unknown"}`)
if (selected.some(([name]) => name === "Rebrowser Detector")) {
  assert.ok(results.some(result => result.name === "Rebrowser Detector" && result.summary), "Rebrowser Detector 未完成")
}
