import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-image-gen-test-"))
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")
process.env.PLATFORM_CONFIG_SECRET = "unit-test-image-gen-secret"

const {
  ImageGenerationError,
  buildDashScopeImagePayload,
  generateUnifiedImage,
  imageResultToBuffer,
  resolveBestInlineImageProvider,
  resolveSiliconFlowImageParams,
  resolveZhipuImagePayload,
} = await import("../server/imageGeneration.ts")

const { db } = await import("../server/db.ts")

try {
  // 1. DashScope payload sizing (cover vs inline) and prompt truncation
  const coverPayload = buildDashScopeImagePayload("水墨山峦与现代极简建筑", "wan2.6-t2i", "cover")
  assert.equal(coverPayload.model, "wan2.6-t2i")
  assert.equal(coverPayload.parameters.size, "1440*640")
  assert.equal(coverPayload.parameters.watermark, false)

  const inlinePayload = buildDashScopeImagePayload("A".repeat(1200), "", "article_inline")
  assert.equal(inlinePayload.model, "wanx2.1-t2i-turbo")
  assert.equal(inlinePayload.parameters.size, "1280*720")
  assert.equal(inlinePayload.input.prompt.length, 800)

  // 2. Zhipu payload for glm-image vs cogview-4 / cogview-3-flash
  const glmPayload = resolveZhipuImagePayload("信息图风格插画", "glm-image", "cover")
  assert.equal(glmPayload.size, "1728x960")
  const cogCover = resolveZhipuImagePayload("信息图风格插画", "cogview-4-250304", "cover")
  assert.equal(cogCover.size, "1440x720")
  const cogInline = resolveZhipuImagePayload("信息图风格插画", "cogview-3-flash", "article_inline")
  assert.equal(cogInline.size, "1344x768")

  // 3. SiliconFlow FLUX.1-schnell uses 4 steps vs Kolors/FLUX-dev 28 steps
  const schnell = resolveSiliconFlowImageParams("flux-schnell", {})
  assert.equal(schnell.model, "black-forest-labs/FLUX.1-schnell")
  assert.equal(schnell.steps, 4)
  assert.equal(schnell.guidanceScale, 3.5)

  const dev = resolveSiliconFlowImageParams("flux-dev", {})
  assert.equal(dev.model, "black-forest-labs/FLUX.1-dev")
  assert.equal(dev.steps, 28)

  const kolors = resolveSiliconFlowImageParams("siliconflow", { siliconflowModel: "Kwai-Kolors/Kolors" })
  assert.equal(kolors.model, "Kwai-Kolors/Kolors")
  assert.equal(kolors.steps, 28)

  // 4. resolveBestInlineImageProvider respects explicit -> inlineImageProvider -> coverProvider -> domestic first
  assert.equal(resolveBestInlineImageProvider({}), null)
  assert.equal(
    resolveBestInlineImageProvider({
      inlineImageProvider: "zhipu",
      zhipuApiKey: "zp-key-123",
      dashscopeApiKey: "ds-key-456",
    }),
    "zhipu",
  )
  assert.equal(
    resolveBestInlineImageProvider({
      coverProvider: "local",
      dashscopeApiKey: "ds-key-456",
      siliconflowApiKey: "sf-key-789",
    }),
    "dashscope",
  )
  // qwen-edit & local cannot be chosen for inline auto-generation
  assert.equal(
    resolveBestInlineImageProvider({
      inlineImageProvider: "qwen-edit",
      siliconflowApiKey: "sf-key-789",
    }),
    "siliconflow",
  )

  // 5. Local SVG placeholder generation works without external network calls
  const svgRes = await generateUnifiedImage({
    prompt: "测试封面",
    purpose: "cover",
    provider: "local",
    title: "为什么说人话这么难",
    config: {},
  })
  assert.equal(svgRes.provider, "local")
  assert.equal(svgRes.mimeType, "image/svg+xml")
  assert.ok(svgRes.imageUrl.startsWith("data:image/svg+xml;base64,"))
  const decoded = await imageResultToBuffer(svgRes)
  assert.ok(decoded.toString("utf8").includes("<svg"))

  // 6. Missing credential throws ImageGenerationError(400) rather than crashing
  await assert.rejects(
    () => generateUnifiedImage({
      prompt: "test prompt",
      purpose: "cover",
      provider: "dashscope",
      config: {},
    }),
    (err: unknown) => err instanceof ImageGenerationError && err.status === 400,
  )

  await assert.rejects(
    () => generateUnifiedImage({
      prompt: "test prompt",
      purpose: "article_inline",
      provider: "openai-compat",
      config: { customImageBaseUrl: "https://example.com/v1" },
    }),
    (err: unknown) => err instanceof ImageGenerationError && err.status === 400,
  )

  const { attachClosingComic, withoutClosingComic, comicArticleExcerpt, comicOpenAiImageKey } = await import("../shared/closingComic.ts")
  const { parseComicStoryboard } = await import("../server/closingComic.ts")
  const original = "原文与原图\n\n![作者的画](/api/images/uploads/author.png)"
  const line = "![篇末三格｜示例](/api/images/uploads/old.png)"
  const sample = `${original}\n\n~~~md\n${line}\n~~~`
  const first = attachClosingComic(sample, "/api/images/uploads/one.png", ["第一格", "第二格", "第三格", "第四格"])
  const replaced = attachClosingComic(first + "\n后记", "/api/images/uploads/two.png", ["甲", "乙", "丙", "丁"])
  assert.ok(replaced.startsWith(sample))
  assert.ok(replaced.includes("后记")); assert.ok(!replaced.includes("one.png"))
  assert.equal(withoutClosingComic(first).trimEnd(), sample)
  const excerpt = comicArticleExcerpt("开头" + "一".repeat(14000) + "中段" + "二".repeat(14000) + "结局")
  assert.ok(excerpt.length <= 18000 && excerpt.startsWith("开头") && excerpt.includes("中段") && excerpt.endsWith("结局"))
  assert.equal(withoutClosingComic(original + "\n\n" + line).trimEnd(), original)
  assert.ok(replaced.includes("篇末四格｜"))
  const panels = ["开头", "一一", "中段", "结局"].map(source => ({ caption: source, scene: source, source }))
  assert.equal(parseComicStoryboard(JSON.stringify({ title: "短篇", panels }), excerpt).panels.length, 4)
  assert.throws(() => parseComicStoryboard(JSON.stringify({ title: "旧版", panels: panels.slice(0, 3) }), excerpt))
  assert.throws(() => parseComicStoryboard(JSON.stringify({ title: "短篇", panels }), "只有开头与中段"))
  assert.equal(comicOpenAiImageKey({ articleProvider: "openai-compat", articleBaseUrl: "https://example.org/v1", articleApiKey: "fixture" }), "")

  console.log("test-image-generation: all assertions passed")
} finally {
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
