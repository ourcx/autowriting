import assert from "node:assert/strict"
import { chromium } from "playwright"

const baseUrl = process.env.WORKBENCH_URL || "http://127.0.0.1:5173"
const browser = await chromium.launch({ headless: true })
const harness = [
  '<html><body><div id="root"></div><script type="module">',
  'import React from "/node_modules/.vite/deps/react.js";',
  'import ReactDOM from "/node_modules/.vite/deps/react-dom_client.js";',
  'import RefreshRuntime from "/@react-refresh";',
  'RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;',
  'const { default: CoverGenerator } = await import("/src/components/CoverGenerator/CoverGenerator.tsx");',
  'const { default: ToastProvider } = await import("/src/components/Toast/Toast.tsx");',
  'window.coverEvents = [];',
  'function Harness() {',
  'const [articleId, setArticleId] = React.useState("cover-fixture");',
  'const [visible, setVisible] = React.useState(true);',
  'window.switchArticle = () => setArticleId("other-fixture");',
  'window.hideCover = () => setVisible(false);',
  'return React.createElement(React.Fragment, null, React.createElement(ToastProvider), visible && React.createElement(CoverGenerator, { title: "封面保存回归", content: "测试正文", articleId, onCoverGenerated: url => window.coverEvents.push(url) }));',
  '}',
  'ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(Harness));',
  '</script></body></html>',
].join("\n")

async function setup({ uploadFails = false, quotaFails = false, holdUpload = false } = {}) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const uploads = []
  const errors = []
  const diagnostics = []
  const pending = []
  const requests = []
  page.on("request", request => requests.push(`START ${request.url()}`))
  page.on("requestfinished", request => requests.push(`DONE ${request.url()}`))
  page.on("requestfailed", request => requests.push(`FAIL ${request.url()} ${request.failure()?.errorText}`))
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => { if (message.type() === "error") diagnostics.push(message.text()) })
  page.on("response", response => { if (response.status() >= 400) diagnostics.push(`${response.status()} ${response.url()}`) })
  // 此回归不测试 HMR；拦截开发服务器 socket，避免依赖本机网络权限。
  await page.routeWebSocket("ws://127.0.0.1:5173/**", () => {})
  await page.addInitScript(({ quotaFails }) => {
    localStorage.setItem("auth_token", "cover-fixture-token")
    localStorage.setItem("dashy-gencli-pairing", "fixture-pairing")
    if (quotaFails) {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("cover_image_")) throw new DOMException("Fixture quota exceeded", "QuotaExceededError")
        return original.call(this, key, value)
      }
    }
  }, { quotaFails })
  await page.route("**/cover-regression", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: harness }))
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname
    if (path === "/api/images/providers") return route.fulfill({ json: { defaultCoverProvider: "gencli", providers: [{ id: "gencli", name: "Gen CLI", vendor: "本机", desc: "回归测试", ready: true, models: [] }] } })
    if (path === "/api/images/upload-base64") {
      const payload = route.request().postDataJSON()
      uploads.push(payload)
      if (holdUpload) await new Promise(resolve => pending.push(resolve))
      return route.fulfill(uploadFails ? { status: 500, json: { error: "fixture upload failed" } } : { json: { id: "fixture", url: `/api/images/uploads/cover-${uploads.indexOf(payload)}.jpg` } })
    }
    if (path.startsWith("/api/images/uploads/")) return route.fulfill({ contentType: "image/png", body: Buffer.from(await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 2; canvas.height = 2; return canvas.toDataURL().split(",")[1] }), "base64") })
    throw new Error(`Unexpected API request: ${path}`)
  })
  await page.route("http://127.0.0.1:18472/generate", async route => {
    assert.equal(route.request().headers()["authorization"], undefined)
    assert.equal(route.request().headers()["x-dashy-pairing"], "fixture-pairing")
    const data = await page.evaluate(() => {
      const canvas = document.createElement("canvas")
      canvas.width = 20; canvas.height = 10
      canvas.getContext("2d").fillRect(0, 0, 20, 10)
      return canvas.toDataURL().split(",")[1]
    })
    await route.fulfill({ contentType: "image/png", body: Buffer.from(data, "base64") })
  })
  await page.goto(`${baseUrl}/cover-regression`)
  await page.locator(".cg-generate-btn:not([disabled])").waitFor().catch(async error => {
    console.error({ errors, diagnostics, requests, html: await page.content() })
    throw error
  })
  return { context, page, uploads, errors, pending }
}

try {
  {
    const { context, page, uploads, errors, pending } = await setup({ holdUpload: true })
    await page.locator(".cg-generate-btn").click()
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.startsWith("data:image/jpeg"))
    assert.equal(uploads.length, 1, "Gen CLI 必须自动上传一次")
    assert.equal(uploads[0].mimeType, "image/jpeg")
    assert.equal(uploads[0].articleId, "cover-fixture")
    assert.match(uploads[0].data, /^data:image[/]jpeg;base64,/)
    pending.shift()()
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.includes("/api/images/uploads/cover-0.jpg"))
    await page.getByText("封面已自动保存到图片库", { exact: true }).waitFor()
    await page.reload()
    await page.locator(".cg-preview-img").waitFor()
    assert.match(await page.locator(".cg-preview-img").getAttribute("src"), /cover-0[.]jpg$/)
    assert.deepEqual(errors, [])
    await context.close()
    console.log("PASS: Gen CLI 自动上传、立即缓存、成功替换及刷新恢复")
  }
  {
    const { context, page, errors } = await setup({ uploadFails: true })
    await page.locator(".cg-generate-btn").click()
    await page.getByText("封面已生成，但自动保存到图片库失败，请下载备份或重试保存", { exact: true }).waitFor()
    assert.match(await page.locator(".cg-preview-img").getAttribute("src"), /^data:image[/]jpeg/)
    assert.equal(await page.getByRole("button", { name: "下载封面", exact: true }).isEnabled(), true)
    assert.deepEqual(errors, [])
    await context.close()
    console.log("PASS: 自动保存失败保留预览和下载，不伪报成功")
  }
  {
    const { context, page, errors } = await setup({ quotaFails: true })
    await page.locator(".cg-generate-btn").click()
    await page.getByText("封面缓存保存失败，刷新后可能丢失，请下载备份或从图片库重新选择", { exact: true }).first().waitFor()
    await page.getByText("封面已自动保存到图片库", { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
    console.log("PASS: 浏览器存储配额异常明确提示，上传仍继续")
  }
  {
    const { context, page, errors, pending, uploads } = await setup({ holdUpload: true })
    await page.locator(".cg-generate-btn").click()
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.startsWith("data:image/jpeg"))
    const secondUpload = page.waitForRequest(request => request.url().endsWith("/api/images/upload-base64") && request.postDataJSON().mimeType === "image/png")
    await page.locator(".cg-paste-zone").evaluate(element => {
      const canvas = document.createElement("canvas")
      canvas.width = 30; canvas.height = 20
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), character => character.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], "new-cover.png", { type: "image/png" }))
      element.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }))
    })
    await secondUpload
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.startsWith("data:image/png"))
    assert.equal(uploads.length, 2)
    pending[1]()
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.includes("cover-1.jpg"))
    const firstResponse = page.waitForResponse(response => response.url().endsWith("/api/images/upload-base64") && response.request().postDataJSON().mimeType === "image/jpeg")
    pending[0]()
    await firstResponse
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.match(await page.locator(".cg-preview-img").getAttribute("src"), /cover-1[.]jpg$/)
    assert.equal(await page.evaluate(() => window.coverEvents.length), 3, "旧生成结果不得覆盖后上传的图片")
    assert.deepEqual(errors, [])
    await context.close()
    console.log("PASS: 新图先上传完成时，旧生成请求不得覆盖新封面")
  }
  for (const action of ["switchArticle", "hideCover"]) {
    const { context, page, errors, pending } = await setup({ holdUpload: true })
    await page.locator(".cg-generate-btn").click()
    await page.waitForFunction(() => localStorage.getItem("cover_image_cover-fixture")?.startsWith("data:image/jpeg"))
    await page.evaluate(action => window[action](), action)
    if (action === "switchArticle") await page.locator(".cg-preview-img").waitFor({ state: "detached" })
    else await page.locator(".cg-root").waitFor({ state: "detached" })
    pending.shift()()
    await page.waitForResponse(response => response.url().endsWith("/api/images/upload-base64"))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.evaluate(() => window.coverEvents.length), 1, "旧上传不得更新新文章或卸载后的父级")
    assert.equal(await page.evaluate(() => localStorage.getItem("cover_image_other-fixture")), null)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS: ${action} 后旧上传不得覆盖当前封面`)
  }
} finally {
  await browser.close()
}
