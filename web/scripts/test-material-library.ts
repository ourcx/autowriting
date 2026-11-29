import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const directory = mkdtempSync(join(tmpdir(), "material-library-"))
process.env.DATA_DIR = join(directory, "data")
process.env.DRAFTS_DIR = join(directory, "drafts")
process.env.LOG_DIR = join(directory, "logs")

try {
  const {
    createMaterialLibrary,
    ensureFallbackMaterialLibrary,
    ensureMaterialLibraryClassified,
    materialClassificationCatalog,
    readMaterialLibrary,
  } = await import("../server/materialLibrary.ts")
  const { createCandidates, parseCandidateInput, readCandidate } = await import("../server/generationCandidates.ts")
  const { resolveArticleFiles } = await import("../server/articleStorage.ts")

  const materials = [
    `# 谁是这个例子\n${"人物经历和现场细节。".repeat(6000)}`,
    `# 背景故事\n${"项目从旧校区改造开始。".repeat(6000)}`,
    `# 广州大学原话\n${"广州大学公告原话与适用范围。".repeat(6000)}`,
  ].join("\n\n")
  assert.ok(materials.length > 150_000)
  const parsed = parseCandidateInput({
    task: "围绕广州大学原话写作", materials, sourceArticle: "", selectedRagContext: "",
    referenceArticleIds: [], platform: "wechat", count: 1, writingAgent: true,
  })
  assert.equal(parsed.materials, materials)

  const initial = createMaterialLibrary("author", "20261129-scenes", materials)
  assert.equal(initial.originalLength, materials.length)
  const catalog = materialClassificationCatalog("author", "20261129-scenes", initial.id) || ""
  assert.match(catalog, /文件名/)
  assert.match(catalog, /相关广州大学原话素材/)
  const chunkIds = [...catalog.matchAll(/^(C\d+) ·/gm)].map(match => match[1])
  assert.ok(chunkIds.length >= 3)
  let calls = 0
  const classify = async () => {
    calls++
    return JSON.stringify({ groups: [
      { name: "是谁的例子", description: "人物和现场案例", chunk_ids: [chunkIds[0]] },
      { name: "背景故事", description: "事件发生前的背景", chunk_ids: [chunkIds[1]] },
      { name: "相关广州大学原话素材", description: "可直接核对的学校原话", chunk_ids: chunkIds.slice(2) },
    ] })
  }
  const [classified, shared] = await Promise.all([
    ensureMaterialLibraryClassified("author", "20261129-scenes", initial.id, classify),
    ensureMaterialLibraryClassified("author", "20261129-scenes", initial.id, classify),
  ])
  assert.equal(calls, 1)
  assert.deepEqual(classified.sections.map(section => section.title), ["是谁的例子", "背景故事", "相关广州大学原话素材"])
  assert.deepEqual(shared.sections.map(section => section.filename), classified.sections.map(section => section.filename))
  const promptDirectory = join(directory, "drafts", "author", "20261129", "prompt")
  const classifiedDirectory = join(promptDirectory, ".materials-library", "materials-scenes", initial.id, "classified")
  for (const filename of ["index.md", ...classified.sections.map(section => section.filename)]) {
    assert.equal(existsSync(join(classifiedDirectory, filename)), true, `${filename} 应落盘`)
  }
  assert.deepEqual(readMaterialLibrary("author", "20261129-scenes", initial.id)?.sections.map(section => section.title), classified.sections.map(section => section.title))
  assert.deepEqual(ensureFallbackMaterialLibrary("author", "20261129-scenes", initial.id).sections.map(section => section.title), classified.sections.map(section => section.title))

  const crowdedMaterials = Array.from({ length: 13 }, (_, index) => `# 场景 ${index + 1}\n${`第 ${index + 1} 类素材。`.repeat(800)}`).join("\n\n")
  const [crowdedInitial] = await Promise.all([
    Promise.resolve().then(() => createMaterialLibrary("author", "20261129-crowded", crowdedMaterials)),
    Promise.resolve().then(() => createMaterialLibrary("author", "20261129-crowded", crowdedMaterials)),
  ])
  const crowdedCatalog = materialClassificationCatalog("author", "20261129-crowded", crowdedInitial.id) || ""
  const crowdedIds = [...crowdedCatalog.matchAll(/^(C\d+) ·/gm)].map(match => match[1])
  assert.ok(crowdedIds.length >= 13)
  const crowded = await ensureMaterialLibraryClassified("author", "20261129-crowded", crowdedInitial.id, async () => JSON.stringify({
    groups: crowdedIds.slice(0, 12).map((chunkId, index) => ({ name: `AI 场景 ${index + 1}`, description: "测试场景", chunk_ids: [chunkId] })),
  }))
  assert.equal(crowded.sections.length, 12)
  assert.match(crowded.sections.at(-1)?.content || "", /第 13 类素材/)

  assert.equal(resolveArticleFiles("author", "20261129-scenes").materials.endsWith("materials-scenes.md"), true)
  const [candidate] = createCandidates("author", "20261129-scenes", parsed)
  const stored = readCandidate("author", "20261129-scenes", candidate.id)
  assert.equal(stored.input.materialLibraryId, initial.id)
  assert.ok(stored.input.materials.length < materials.length / 10)
  assert.match(stored.input.materials, /是谁的例子\.md/)
  process.stdout.write("AI 素材场景目录测试通过\n")
} finally {
  rmSync(directory, { recursive: true, force: true })
}
