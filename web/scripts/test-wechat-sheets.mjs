// 隔离数据库和真实上传、草稿路由，只模拟微信上游。先运行 pnpm build。
import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import axios from "axios"
import express from "express"
import JSZip from "jszip"
import { chromium } from "playwright"
import sharp from "sharp"

const tmp = await mkdtemp(join(tmpdir(), "wechat-sheet-test-"))
Object.assign(process.env, { DATA_DIR: join(tmp, "data"), DRAFTS_DIR: join(tmp, "drafts"), LOG_DIR: join(tmp, "logs") })
const app = express()
app.use(express.json())
for (const name of ["auth", "images", "articles", "wechat", "templates"]) {
  const { default: router } = await import(`../server/routes/${name}.ts`)
  app.use(`/api/${name}`, router)
}
app.use("/api", (_req, res) => res.json({}))
const dist = fileURLToPath(new URL("../dist/", import.meta.url))
app.use(express.static(dist))
app.use((_req, res) => res.sendFile(join(dist, "index.html")))
const server = app.listen(0, "127.0.0.1")
await once(server, "listening")
const origin = `http://127.0.0.1:${server.address().port}`
const adapter = axios.getAdapter(axios.defaults.adapter)
const drafts = []
const transferred = []
let failAt = 2
axios.defaults.adapter = async config => {
  const url = new URL(config.url)
  if (url.origin === origin) return adapter(config)
  assert.equal(url.origin, "https://api.weixin.qq.com")
  let data
  switch (url.pathname) {
    case "/cgi-bin/token": data = { access_token: "fixture", expires_in: 7200 }; break
    case "/cgi-bin/account/getaccountbasicinfo": data = { nickname: "本地测试" }; break
    case "/cgi-bin/material/add_material": data = { media_id: "fixture-cover" }; break
    case "/cgi-bin/media/uploadimg": {
      assert.ok(config.data.getBuffer().length < 1024 * 1024 + 1024)
      const path = `https://mmbiz.qpic.cn/fixture-${transferred.length + 1}`
      transferred.push(path)
      data = transferred.length === failAt ? { errcode: 40005, errmsg: "fixture rejection" } : { url: path }
      break
    }
    case "/cgi-bin/draft/add":
      drafts.push(JSON.parse(config.data).articles[0])
      data = { media_id: "fixture-draft" }
      break
    default: throw new Error(`非预期微信接口 ${url.pathname}`)
  }
  return { status: 200, statusText: "OK", data, headers: {}, config }
}
let browser
try {
  const login = await fetch(origin + "/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "admin123" }),
  })
  const { token } = await login.json()
  assert.ok(token)
  const auth = { authorization: "Bearer " + token }
  const form = new FormData()
  const marker = await sharp({ create: { width: 36, height: 36, channels: 3, background: "#168561" } }).png().toBuffer()
  form.append("image", new Blob([marker], { type: "image/png" }), "comic.png")
  const pic = await (await fetch(origin + "/api/images/upload", { method: "POST", headers: auth, body: form })).json()
  assert.ok(pic.url)
  const title = "周末的校园"
  const article = `# ${title}\n\n这一篇记录校园里的小店，以及同学们记得的老地方。\n\n## 走到校门口\n\n${"走过书店，沿街看见了三家刚开门的小店。".repeat(108)}\n\n## 旧店搬到了哪里\n\n[以前的报道](https://mp.weixin.qq.com/s/example)记录了它的老地址。\n\n![篇末四格｜同学们的校园记忆](${pic.url})`
  const id = "20261231-wechat-slices"
  const saved = await fetch(origin + "/api/articles/" + id, {
    method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ title, article }),
  })
  assert.ok(saved.ok)
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.addInitScript(token => {
    if (top !== self || location.protocol !== "http:") return
    localStorage.setItem("auth_token", token)
    localStorage.setItem("wechat_credentials", JSON.stringify({ appId: "test-app", appSecret: "test-secret" }))
  }, token)
  await page.goto(origin + "/m/articles/" + id + "/publish")
  const button = name => page.getByRole("button", { name, exact: true })
  await button("H5 排版").click()
  await button("独立 HTML 图版").click()
  const reader = page.frameLocator('iframe[title="H5 读者预览"]')
  const picker = page.getByRole("complementary", { name: "H5 模板" })
  for (const [name, opener] of [["田野手记", ".field-book"], ["光影画册", ".film-open"], ["研究简报", ".brief-orbit"], ["行动清单", ".guide-entry"], ["一封来信", ".letter-seal"], ["城市副刊", ".press-front"]]) {
    await picker.getByRole("button", { name: new RegExp(name) }).click()
    await reader.locator(opener).first().waitFor()
    assert.equal(await reader.locator("#wemd").count(), 0)
  }
  await reader.locator(".sheet-comic").waitFor()
  assert.equal(await reader.locator("h1").count(), 0)
  const download = page.waitForEvent("download")
  await button("下载微信切片").click()
  const file = await download
  const zip = await JSZip.loadAsync(await readFile(await file.path()))
  const pieces = Object.keys(zip.files)
  assert.ok(pieces.length >= 4, "长段落应继续分片")
  for (const [i, key] of pieces.entries()) {
    assert.match(key, new RegExp("^微信切片-" + String(i + 1).padStart(3, "0") + "\\.(png|jpg)$"))
    const bytes = await zip.file(key).async("nodebuffer")
    assert.ok(bytes.length < 1_000_000)
    const meta = await sharp(bytes).metadata()
    assert.equal(meta.width, 1080)
    assert.ok(meta.height > 0 && meta.height <= 2600)
    assert.ok((await sharp(bytes).stats()).channels.some(channel => channel.stdev > 8))
    if (i > 0 && i < pieces.length - 2) {
      const seam = await sharp(bytes).extract({ left: 160, top: 0, width: 750, height: 2 }).removeAlpha().raw().toBuffer()
      assert.ok(seam.every((value, j) => Math.abs(value - seam[j % 3]) < 12), "长段落的接缝不应穿过文字")
    }
  }
  const response = () => page.waitForResponse(r => new URL(r.url()).pathname === "/api/wechat/draft" && r.request().method() === "POST")
  const failed = response()
  await button("切片存入微信草稿").click()
  assert.equal((await failed).status(), 500)
  await page.getByRole("dialog").getByRole("alert").filter({ hasText: "重试" }).waitFor()
  assert.equal(drafts.length, 0, "缺图时不得调用草稿新增")
  const uploads = await readdir(join(tmp, "data", "uploads"))
  failAt = 0
  const retry = response()
  await button("切片存入微信草稿").click()
  assert.ok((await retry).ok())
  assert.deepEqual(await readdir(join(tmp, "data", "uploads")), uploads, "重试应复用已上传的切片")
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].title, title)
  assert.deepEqual([...drafts[0].content.matchAll(/<img[^>]*src="([^"]+)"/g)].map(m => m[1]), transferred.slice(-pieces.length))
  assert.ok(drafts[0].content.includes('href="https://mp.weixin.qq.com/s/example"'))
  const stored = await (await fetch(origin + "/api/articles/" + id, { headers: auth })).json()
  assert.equal(stored.article, article)

  await button("H5 排版").click()
  const vector = color => `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="80" viewBox="0 0 90 80"><rect width="90" height="80" fill="${color}"/></svg>`
  const artwork = '<!doctype html><html id="book" lang="zh-CN"><head><style>#book body{margin:0}.poster{width:360px;height:120px;position:relative;background:#193831}.poster img,.poster svg{position:absolute;left:15px;top:15px}.poster span{position:absolute;right:10px;bottom:5px;color:white}</style></head><body>' +
    '<section data-wechat-slice class="poster"><img src="data:image/svg+xml;base64,' + Buffer.from(vector("#e45e34")).toString("base64") + '"><span>初稿</span></section>' +
    '<section data-wechat-slice class="poster">' + vector("#3549cc") + '</section></body></html>'
  await page.getByLabel("选择 HTML 文件").setInputFiles({ name: "插画.html", mimeType: "text/html", buffer: Buffer.from(artwork) })
  await reader.getByText("初稿").waitFor()
  await button("编辑源码").click()
  const editor = page.getByLabel("HTML 源码", { exact: true })
  await editor.fill((await editor.inputValue()).replace("初稿", "成稿"))
  await button("应用源码").click()
  await reader.getByText("成稿").waitFor()
  assert.equal(await reader.locator(".poster").count(), 2)
  assert.ok(!(await reader.locator("body").innerText()).includes(title))
  const sourceDownload = page.waitForEvent("download")
  await button("下载源稿").click()
  const source = await readFile(await (await sourceDownload).path(), "utf8")
  assert.match(source, /id="book"/)
  assert.match(source, /成稿/)
  assert.match(source, /data:image\/svg\+xml;base64,/)
  const imageDownload = page.waitForEvent("download")
  await button("下载微信切片").click()
  const artZip = await JSZip.loadAsync(await readFile(await (await imageDownload).path()))
  assert.equal(Object.keys(artZip.files).length, 2)
  for (const [i, color] of [[1, [228, 94, 52]], [2, [53, 73, 204]]]) {
    const png = await artZip.file(`微信切片-00${i}.png`).async("nodebuffer")
    const meta = await sharp(png).metadata()
    assert.deepEqual([meta.width, meta.height], [1080, 360])
    const pixel = await sharp(png).extract({ left: 120, top: 120, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    assert.deepEqual([...pixel], color, "导出的 PNG 中必须真的画出插画")
  }
  const blankId = "20261231-html-only"
  const blankTitle = "独立海报"
  assert.ok((await fetch(origin + "/api/articles/" + blankId, {
    method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ title: blankTitle }),
  })).ok)
  await page.goto(origin + "/m/articles/" + blankId + "/publish")
  await button("H5 排版").click()
  await page.getByLabel("选择 HTML 文件").setInputFiles({ name: "成稿.html", mimeType: "text/html", buffer: Buffer.from(source) })
  await reader.getByText("成稿").waitFor()
  const standaloneDraft = response()
  await button("切片存入微信草稿").click()
  assert.ok((await standaloneDraft).ok())
  assert.equal(drafts.at(-1).title, blankTitle)
  assert.equal([...drafts.at(-1).content.matchAll(/<img /g)].length, 2)
  console.log(`${pieces.length} article slices; six compositions, freeform HTML import/edit, SVG pixels, HTML-only draft, ordered transfer, failure and retry passed`)
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(tmp, { recursive: true, force: true })
}
