// Against a local running workbench. All article, account and publishing requests are isolated fixtures.
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { chromium } from "playwright"

const base = process.env.WORKBENCH_URL || "http://127.0.0.1:5173"
const articleId = "20261231-h5-test"
const title = "把一篇推文画成四格"
const pic = "/api/images/uploads/four.png"
const imageBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW6sAAAAASUVORK5CYII=", "base64")
const article = `# ${title}

## 从正文提炼分镜

打开篇末漫画，从这篇推文中提炼起因、问题、变化与结果。

> [!FAQ] 怎样保留正文依据？
>
> 查看每格的对应素材。
>
> - 核对结尾和[来源](https://example.org/source)。
> - 检查地名。

- [ ] 已检查画格
- [x] 已选择素材

## 采用后查看排版

将漫画放到文末，预览四格和旁白。

![篇末四格｜推文的四个镜头](${pic})`
const names = ["城市副刊", "田野手记", "光影画册", "研究简报", "行动清单", "一封来信"]
const browser = await chromium.launch({ headless: true })
const saved = await mkdtemp(join(tmpdir(), "dashy-h5-export-"))
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] })
  const page = await context.newPage()
  const errors = []
  let draft
  page.on("pageerror", err => errors.push(err.message))
  await context.addInitScript(() => { if (window.top === window && /^https?:$/.test(location.protocol)) localStorage.setItem("auth_token", "local-h5-test") })
  await context.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname
    if (path === "/api/auth/me") return route.fulfill({ json: { user: { id: "h5-test", username: "local", role: "admin" } } })
    if (path === "/api/articles/" + articleId) return route.fulfill({ json: { article, title } })
    if (path === pic) return route.fulfill({ contentType: "image/png", body: imageBytes })
    if (path === "/api/wechat/status") return route.fulfill({ json: { bound: true, appId: "fixture" } })
    if (path === "/api/wechat/draft") { draft = route.request().postDataJSON(); return route.fulfill({ json: { media_id: "fixture" } }) }
    return route.fulfill({ json: {} })
  })
  await page.goto(base + "/m/articles/" + articleId + "/publish")
  const button = name => page.getByRole("button", { name, exact: true })
  await button("H5 排版").click()
  const frame = page.frameLocator('iframe[title="H5 读者预览"]')
  const picker = page.getByRole("complementary", { name: "H5 模板" })
  for (const name of names) {
    await picker.getByRole("button", { name: new RegExp(name) }).click()
    await frame.getByText(name, { exact: true }).waitFor()
    assert.equal(await frame.getByRole("heading", { name: title, exact: true }).count(), 1)
    const size = frame.getByLabel("大字阅读")
    const bodySize = () => frame.locator("article.reading").evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    const original = await bodySize()
    await size.check()
    assert.ok(await bodySize() > original)
    await frame.getByText("文章目录", { exact: true }).click()
    await frame.getByRole("link", { name: "采用后查看排版" }).click()
    const reader = page.frames().find(f => f.url().startsWith("blob:"))
    assert.ok(reader)
    await reader.waitForFunction(() => location.hash === "#chapter-2", null, { timeout: 3000 })
    await frame.locator("summary.wx-fold-summary").click()
    await frame.getByRole("link", { name: "来源" }).waitFor()
    const task = frame.getByRole("checkbox", { name: "已检查画格" })
    await task.check()
    await frame.getByRole("button", { name: /放大图片/ }).click()
    await frame.getByRole("button", { name: "关闭大图" }).click()
    const downloaded = page.waitForEvent("download")
    await button("下载 H5").click()
    const file = await downloaded
    const html = await readFile(await file.path(), "utf8")
    assert.ok(html.includes("data:image/png;base64,") && !html.includes(pic))
    assert.ok(html.includes("<!doctype html>") && !html.includes("<script"))
    const standalone = await context.newPage()
    const exported = join(saved, name + ".html")
    await file.saveAs(exported)
    await standalone.goto(pathToFileURL(exported).href)
    await standalone.getByText(name, { exact: true }).waitFor()
    const comic = standalone.locator(".reading .wx-closing-comic img").first()
    assert.ok(await comic.evaluate(img => img.complete && img.naturalWidth > 0))
    for (const width of [320, 390, 1024]) {
      await standalone.setViewportSize({ width, height: 800 })
      assert.ok(await standalone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await standalone.close()
    await file.delete()
  }
  await button("使用配套公众号样式").click()
  await page.locator("#mp-wemd-preview .wx-edition-mast").getByText("一封来信", { exact: false }).waitFor()
  await button("复制微信排版").click()
  const copied = await page.evaluate(async () => (await (await (await navigator.clipboard.read())[0].getType("text/html")).text()))
  assert.ok(copied.includes("怎样保留正文依据") && copied.includes("检查地名") && !copied.includes("<details"))
  await button("推送到微信草稿箱").click()
  await button("再次推送草稿箱").waitFor()
  assert.equal(draft.templateId, "h5-letter")
  assert.ok(draft.content.includes("检查地名") && !draft.content.includes("<details") && draft.sourceArticle === article)
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.goto(base + "/previews/" + articleId + "/layout")
  await button("H5 排版").click()
  await frame.getByRole("heading", { name: title, exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log("Six H5 templates, standalone downloads, reading controls, desktop/mobile and WeChat export passed")
} finally {
  await browser.close()
  await rm(saved, { recursive: true, force: true })
}
