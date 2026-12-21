import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { chromium } from "playwright"

const base = new URL(process.env.WORKBENCH_URL || "http://127.0.0.1:5173")
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "仅对本地测试环境运行")
const screenshots = process.env.DESIGN_SCREENSHOTS
const browser = await chromium.launch()

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  if (screenshots) await mkdir(screenshots, { recursive: true })
  const capture = async name => {
    if (screenshots) await page.screenshot({ path: join(screenshots, `${name}.png`), animations: "disabled" })
  }
  const css = (selector, property) => page.locator(selector).first().evaluate((element, key) => getComputedStyle(element)[key], property)
  const checkProfile = profile => page.waitForFunction(expected => document.documentElement.dataset.uiProfile === expected, profile)
  const checkWidth = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await page.goto(base.href)
  await page.locator(".ph-root").waitFor()
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ui-page-inset")), "")

  await page.goto(new URL("/login", base).href)
  await checkProfile("desktop")
  assert.equal(await css("#login-heading", "fontSize"), "28px")
  await page.getByRole("link", { name: "Dashy 首页" }).click()
  await page.locator(".ph-root").waitFor()
  assert.equal(await page.locator("html").getAttribute("data-ui-profile"), null)
  await page.goto(new URL("/login", base).href)
  await page.setViewportSize({ width: 768, height: 900 })
  await checkProfile("mobile")
  assert.equal(await css(".m-login-title", "fontSize"), "22px")
  await page.setViewportSize({ width: 769, height: 900 })
  await checkProfile("desktop")
  await page.setViewportSize({ width: 1440, height: 960 })

  const credentials = { username: process.env.DESIGN_TEST_USER, password: process.env.DESIGN_TEST_PASSWORD }
  assert.ok(credentials.username && credentials.password, "请提供隔离测试账号")
  await page.locator("#username").fill(credentials.username)
  await page.locator("#password").fill(credentials.password)
  const response = page.waitForResponse(res => new URL(res.url()).pathname === "/api/auth/login")
  await page.locator(".auth-submit").click()
  const login = await response
  assert.ok(login.ok(), "本地测试账号登录失败")
  const { user } = await login.json()
  await page.locator(".dash-container").waitFor()
  await page.evaluate(userId => localStorage.setItem(`dashy:guide:${userId}:v2:dashboard`, "complete"), user.id)
  await page.reload()
  await page.locator(".dash-new-trigger").waitFor()
  assert.equal(await css(".dash-container", "paddingLeft"), "32px")
  assert.equal(await css(".dash-container", "rowGap"), "32px")
  assert.equal(await css(".dash-header-copy h1", "fontSize"), "28px")
  const draftTools = [".dash-list-head h2", ".dash-filters", ".dash-search", ".dash-sort-select"]
  const centers = await Promise.all(draftTools.map(selector => page.locator(selector).evaluate(element => {
    const rect = element.getBoundingClientRect()
    return rect.top + rect.height / 2
  })))
  assert.ok(Math.max(...centers) - Math.min(...centers) <= 1, "桌面稿件标题、筛选、搜索和排序保持同排")
  assert.equal(await page.locator(".dash-filters").evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  assert.equal(await css(".dash-new-trigger", "backgroundColor"), "rgb(6, 95, 70)")
  await page.locator(".dash-new-trigger").click()
  assert.equal(await css(".dash-create-card", "paddingLeft"), "24px")
  const desktopShadow = await css(".dash-create-card", "boxShadow")
  assert.match(desktopShadow, /0px 1px 2px/)
  assert.match(desktopShadow, /0px 6px 14px/)
  assert.match(await css(".dash-input", "boxShadow"), /inset/)
  await page.locator(".dash-input").first().fill("把采访笔记写成一篇人物稿")
  assert.match(await css(".dash-input", "boxShadow"), /0px 0px 0px 3px/)
  await checkWidth()
  await capture("desktop-workspace")

  await page.setViewportSize({ width: 390, height: 844 })
  await checkProfile("mobile")
  await page.locator(".ms-tabbar").waitFor()
  assert.equal(await css(".md-page", "paddingLeft"), "16px")
  assert.equal(await css(".md-page", "rowGap"), "24px")
  assert.equal(await css(".md-new-btn", "height"), "44px")
  assert.equal(await css(".md-new-btn", "backgroundColor"), "rgb(4, 120, 87)")
  await page.locator(".md-new-btn").click()
  assert.equal(await css(".md-create-card", "paddingLeft"), "16px")
  assert.match(await css(".md-create-card", "boxShadow"), /0px 3px 8px/)
  assert.equal(await css(".md-chip--active", "backgroundColor"), "rgb(242, 242, 239)")
  assert.equal(await css(".md-chip--active", "color"), "rgb(22, 22, 20)")
  assert.equal(await css(".md-input", "fontSize"), "16px")
  await page.locator(".md-input").first().fill("把采访笔记写成一篇人物稿")
  await checkWidth()
  await capture("mobile-workspace")
  await page.getByRole("button", { name: "关闭新建卡片" }).click()
  await page.locator(".md-create-card").waitFor({ state: "detached" })
  await page.setViewportSize({ width: 320, height: 740 })
  await checkWidth()
  await page.getByRole("button", { name: "个人账号与设置" }).click()
  await page.locator(".m-acc-page").waitFor()
  assert.equal(await css(".m-acc-page", "paddingLeft"), "16px")

  await page.goto(new URL("/login?view=desktop", base).href)
  await checkProfile("desktop")
  assert.equal(await css("#login-heading", "fontSize"), "28px")
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto(new URL("/login?view=mobile", base).href)
  await checkProfile("mobile")
  assert.equal(await css(".m-login-title", "fontSize"), "22px")
  await page.goto(new URL("/login?view=auto", base).href)
  await checkProfile("desktop")
  assert.deepEqual(errors, [])
  console.log("双端登录和工作台、断点、手动端型、触控与主页隔离通过")
} finally {
  await browser.close()
}
