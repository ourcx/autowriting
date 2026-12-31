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
> - 检查地名，复核[原文](https://mp.weixin.qq.com/s/example)。

> [!FOLD] 点击展开：补充材料
>
> 已核实的补充材料。

- [ ] 已检查画格
- [x] 已选择素材

## 采用后查看排版

将漫画放到文末，预览四格和旁白。

![篇末四格｜推文的四个镜头](${pic})`
const editions = [
  ["城市副刊", "press", "#794137"], ["田野手记", "field", "#496351"], ["光影画册", "gallery", "#6b5241"],
  ["研究简报", "brief", "#325970"], ["行动清单", "guide", "#795b2c"], ["一封来信", "letter", "#805653"],
]
const rejected = /约\s*\d+\s*分钟|文章目录|大字阅读|点击展开|城市副刊|田野手记|光影画册|研究简报|行动清单|一封来信/
const controls = "nav,button,input,details,summary,[popover],.wx-question-icon,.wx-edition-mast"

async function checkArticle(scope) {
  assert.equal(await scope.locator(controls).count(), 0)
  const text = await scope.innerText()
  assert.doesNotMatch(text, rejected)
  assert.ok(text.includes("怎样保留正文依据") && text.includes("检查地名") && text.includes("已核实的补充材料"))
  assert.equal(await scope.locator(".wx-fold").count(), 2)
  assert.deepEqual(await scope.locator(".task-list-status").allTextContents(), ["○", "✓"])
  assert.equal(await scope.getByRole("link", { name: "原文" }).getAttribute("href"), "https://mp.weixin.qq.com/s/example")
  assert.ok(text.includes("https://example.org/source"))
  assert.equal(await scope.locator(".wx-closing-comic img").count(), 1)
}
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
  const frame = page.frameLocator('iframe[title="H5 读者预览"]')
  const picker = page.getByRole("complementary", { name: "H5 模板" })
  for (const [name, id, ink] of editions) {
    await button("H5 排版").click()
    await button("公众号图文").click()
    await picker.getByRole("button", { name: new RegExp(name) }).click()
    await frame.locator(`xpath=//style[contains(., "${ink}")]`).waitFor({ state: "attached" })
    const pageHeading = frame.getByRole("heading", { name: title, exact: true })
    await pageHeading.waitFor()
    assert.equal(await pageHeading.count(), 1)
    await checkArticle(frame.locator("main"))
    const readerBody = await frame.locator("#wemd").textContent()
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
    await standalone.getByRole("heading", { name: title, exact: true }).waitFor()
    await checkArticle(standalone.locator("main"))
    const comic = standalone.locator(".wx-closing-comic img")
    assert.ok(await comic.evaluate(img => img.complete && img.naturalWidth > 0))
    for (const width of [320, 375, 414, 677, 1024]) {
      await standalone.setViewportSize({ width, height: 800 })
      assert.ok(await standalone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await standalone.close()
    await file.delete()
    await button("使用配套公众号样式").click()
    const preview = page.locator("#mp-wemd-preview")
    await checkArticle(preview)
    assert.equal(await preview.textContent(), readerBody)
    assert.equal(await preview.locator("h1").count(), 0)
    await button("复制微信排版").click()
    const copied = await page.evaluate(async () => (await (await (await navigator.clipboard.read())[0].getType("text/html")).text()))
    const pushed = page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === "/api/wechat/draft")
    await page.getByRole("button", { name: /推送到微信草稿箱|再次推送草稿箱/ }).click()
    await pushed
    await button("再次推送草稿箱").waitFor()
    assert.equal(draft.templateId, "h5-" + id)
    assert.equal(draft.title, title)
    assert.equal(draft.sourceArticle, article)
    for (const markup of [copied, draft.content]) {
      const exported = await page.evaluate(({ markup, controls }) => {
        const body = new DOMParser().parseFromString(markup, "text/html").body
        return { text: body.textContent, controls: body.querySelectorAll(controls).length, images: body.querySelectorAll("img").length }
      }, { markup, controls })
      assert.equal(exported.controls, 0)
      assert.equal(exported.images, 1)
      assert.doesNotMatch(exported.text, rejected)
      assert.ok(!exported.text.includes(title))
      assert.ok(exported.text.includes("怎样保留正文依据") && exported.text.includes("已核实的补充材料"))
      assert.ok(markup.includes("https://mp.weixin.qq.com/s/example") && markup.includes("https://example.org/source"))
    }
  }
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.goto(base + "/previews/" + articleId + "/layout")
  await button("H5 排版").click()
  await button("公众号图文").click()
  await frame.getByRole("heading", { name: title, exact: true }).waitFor()
  await checkArticle(frame.locator("main"))
  assert.deepEqual(errors, [])
  console.log("Six WeChat layouts passed in H5, mobile preview, clipboard and draft payload; desktop preview passed")
} finally {
  await browser.close()
  await rm(saved, { recursive: true, force: true })
}
