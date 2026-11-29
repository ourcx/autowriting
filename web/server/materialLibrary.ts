import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { resolveArticleFiles } from "./articleStorage.ts"

export interface MaterialSection {
  id: string
  title: string
  filename: string
  characters: number
  preview: string
  content: string
}

export interface MaterialLibrary {
  id: string
  originalLength: number
  index: string
  sections: MaterialSection[]
}

interface RawMaterialChunk {
  id: string
  content: string
  preview: string
}

interface ClassifiedGroup {
  name: string
  description: string
  chunkIds: string[]
}

const classificationLocks = new Map<string, Promise<MaterialLibrary>>()

function materialChunks(materials: string): RawMaterialChunk[] {
  const normalized = materials.replace(/\r\n?/g, "\n").trim()
  if (!normalized) return []
  // 分类模型只看每个片段的摘要；素材越大，原始片段同步变大，目录总长度保持有界。
  const targetSize = Math.max(6000, Math.ceil(normalized.length / 100))
  const rawBlocks = normalized.split(/\n(?=#{1,6}\s)|\n\s*\n/)
  const chunks: string[] = []
  let current = ""
  const flush = () => {
    if (current.trim()) chunks.push(current.trim())
    current = ""
  }
  for (const rawBlock of rawBlocks) {
    const block = rawBlock.trim()
    if (!block) continue
    if (current && current.length + block.length + 2 > targetSize) flush()
    if (block.length <= targetSize) {
      current = current ? `${current}\n\n${block}` : block
      continue
    }
    flush()
    for (const piece of block.match(new RegExp(`[\\s\\S]{1,${targetSize}}`, "g")) || []) chunks.push(piece.trim())
  }
  flush()
  return chunks.map((content, index) => {
    const heading = content.match(/^#{1,6}\s+([^\n]+)/)?.[1]
    const compact = content.replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ")
    const tail = compact.length > 260 ? ` … ${compact.slice(-100)}` : ""
    return { id: `C${index + 1}`, content, preview: `${heading ? `${heading}：` : ""}${compact.slice(0, 260)}${tail}` }
  })
}

function safeFilename(index: number, name: string): string {
  const slug = name.trim().replace(/[\\/:*?"<>|\0]/g, "-").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 48)
  return `${String(index + 1).padStart(2, "0")}-${slug || `场景-${index + 1}`}.md`
}

function libraryRoot(userId: string, articleId: string): string {
  const materialsPath = resolveArticleFiles(userId, articleId).materials
  return path.join(path.dirname(materialsPath), ".materials-library", path.basename(materialsPath, ".md"))
}

function libraryDirectory(userId: string, articleId: string, id: string): string | undefined {
  return /^[a-f0-9]{32}$/.test(id) ? path.join(libraryRoot(userId, articleId), id) : undefined
}

function readSource(userId: string, articleId: string, id: string): string | undefined {
  const directory = libraryDirectory(userId, articleId, id)
  const source = directory && path.join(directory, "source.md")
  return source && fs.existsSync(source) ? fs.readFileSync(source, "utf8") : undefined
}

function readClassified(userId: string, articleId: string, id: string): MaterialLibrary | undefined {
  const directory = libraryDirectory(userId, articleId, id)
  const classified = directory && path.join(directory, "classified")
  const manifestPath = classified && path.join(classified, "manifest.json")
  const indexPath = classified && path.join(classified, "index.md")
  if (!classified || !manifestPath || !indexPath || !fs.existsSync(manifestPath) || !fs.existsSync(indexPath)) return undefined
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { originalLength?: unknown, sections?: unknown }
    if (!Array.isArray(manifest.sections)) return undefined
    const sections = manifest.sections.flatMap((entry): MaterialSection[] => {
      if (!entry || typeof entry !== "object") return []
      const row = entry as Record<string, unknown>
      if (typeof row.id !== "string" || !/^M\d{1,2}$/.test(row.id)
        || typeof row.title !== "string" || typeof row.filename !== "string" || !/^\d{2}-[^/\\]+\.md$/.test(row.filename)) return []
      const file = path.join(classified, row.filename)
      if (!fs.existsSync(file)) return []
      const content = fs.readFileSync(file, "utf8")
      return [{
        id: row.id, title: row.title, filename: row.filename, characters: content.length,
        preview: typeof row.preview === "string" ? row.preview : content.replace(/\s+/g, " ").slice(0, 240), content,
      }]
    })
    if (!sections.length) return undefined
    return {
      id,
      originalLength: typeof manifest.originalLength === "number" ? manifest.originalLength : sections.reduce((sum, row) => sum + row.characters, 0),
      index: fs.readFileSync(indexPath, "utf8"), sections,
    }
  } catch { return undefined }
}

export function createMaterialLibrary(userId: string, articleId: string, materials: string): MaterialLibrary {
  const normalized = materials.replace(/\r\n?/g, "\n").trim()
  const id = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 32)
  const root = libraryRoot(userId, articleId)
  const target = path.join(root, id)
  const source = path.join(target, "source.md")
  if (!fs.existsSync(source)) {
    fs.mkdirSync(root, { recursive: true })
    const temporary = path.join(root, `.${id}.${crypto.randomUUID()}.tmp`)
    fs.mkdirSync(temporary, { mode: 0o700 })
    try {
      fs.writeFileSync(path.join(temporary, "source.md"), normalized, { encoding: "utf8", mode: 0o600 })
      try { fs.renameSync(temporary, target) } catch (error) {
        // 同一篇文章并发创建相同内容版本时，先落盘的一方胜出；另一方复用完整版本。
        if (!fs.existsSync(source)) throw error
      }
    } finally {
      if (fs.existsSync(temporary)) fs.rmSync(temporary, { recursive: true, force: true })
    }
  }
  const classified = readClassified(userId, articleId, id)
  if (classified) return classified
  const chunks = materialChunks(normalized)
  return {
    id, originalLength: normalized.length,
    index: `# 待分类素材\n\n原素材 ${normalized.length.toLocaleString("zh-CN")} 字，将在生成开始时由 AI 按实际内容场景分类。`,
    sections: chunks.map((chunk, index) => ({
      id: `M${index + 1}`, title: `待分类素材 ${index + 1}`, filename: `chunk-${index + 1}.md`,
      characters: chunk.content.length, preview: chunk.preview, content: chunk.content,
    })),
  }
}

export function materialClassificationCatalog(userId: string, articleId: string, id: string): string | undefined {
  const source = readSource(userId, articleId, id)
  if (source === undefined) return undefined
  const chunks = materialChunks(source)
  return [
    `这批素材共 ${source.length.toLocaleString("zh-CN")} 字，已切成 ${chunks.length} 个原始片段。`,
    "请按素材实际出现的内容场景动态分类，不使用预设栏目。分类名会直接成为 Markdown 文件名，必须具体、自然、能说明内容。比如素材确实包含相应内容时可以叫“是谁的例子”“背景故事”“相关广州大学原话素材”；不要照抄示例，也不要机械分成事实、数据、来源。",
    "每个片段必须且只能分到一个场景。相近场景合并，最多 12 类。只返回 JSON：",
    '{"groups":[{"name":"具体场景名","description":"这类素材写什么、适合文章哪个部分","chunk_ids":["C1","C2"]}]}',
    "", ...chunks.map(chunk => `${chunk.id} · ${chunk.preview}`),
  ].join("\n")
}

function parseGroups(raw: string, chunks: RawMaterialChunk[]): ClassifiedGroup[] {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  const parsed = JSON.parse(cleaned) as { groups?: unknown }
  if (!Array.isArray(parsed.groups)) throw new Error("素材分类结果不完整")
  const validIds = new Set(chunks.map(chunk => chunk.id))
  const assigned = new Set<string>()
  const groups = parsed.groups.slice(0, 12).flatMap((entry): ClassifiedGroup[] => {
    if (!entry || typeof entry !== "object") return []
    const row = entry as Record<string, unknown>
    if (typeof row.name !== "string" || !row.name.trim() || typeof row.description !== "string" || !Array.isArray(row.chunk_ids)) return []
    const chunkIds = row.chunk_ids.flatMap(id => typeof id === "string" && validIds.has(id) && !assigned.has(id) ? [id] : [])
    for (const chunkId of chunkIds) assigned.add(chunkId)
    return chunkIds.length ? [{ name: row.name.trim().slice(0, 60), description: row.description.trim().slice(0, 240), chunkIds }] : []
  })
  const remaining = chunks.filter(chunk => !assigned.has(chunk.id)).map(chunk => chunk.id)
  if (remaining.length && groups.length < 12) {
    groups.push({ name: "其他相关素材", description: "AI 分类时未归入其他场景的原始素材。", chunkIds: remaining })
  } else if (remaining.length) {
    // read_material 的公开 ID 只到 M12。模型已用满 12 类时，把遗漏片段并入末类，不能生成不可读取的 M13。
    groups[groups.length - 1].chunkIds.push(...remaining)
  }
  if (!groups.length) throw new Error("素材分类结果没有可用分组")
  return groups
}

function fallbackGroups(chunks: RawMaterialChunk[]): ClassifiedGroup[] {
  const first = chunks.slice(0, 11).map((chunk, index) => ({
    name: chunk.content.match(/^#{1,6}\s+([^\n]+)/)?.[1]?.slice(0, 60) || `素材场景 ${index + 1}`,
    description: chunk.preview.slice(0, 180), chunkIds: [chunk.id],
  }))
  return chunks.length <= 11 ? first : [...first, {
    name: "其他相关素材", description: "按原始顺序保留的其余素材。", chunkIds: chunks.slice(11).map(chunk => chunk.id),
  }]
}

function writeClassification(userId: string, articleId: string, id: string, groups: ClassifiedGroup[]): MaterialLibrary {
  const source = readSource(userId, articleId, id)
  const directory = libraryDirectory(userId, articleId, id)
  if (source === undefined || !directory) throw new Error("素材分类版本不存在")
  const existing = readClassified(userId, articleId, id)
  if (existing) return existing
  const chunks = materialChunks(source)
  const byId = new Map(chunks.map(chunk => [chunk.id, chunk]))
  const temporary = path.join(directory, `.classified.${crypto.randomUUID()}.tmp`)
  const target = path.join(directory, "classified")
  fs.mkdirSync(temporary, { mode: 0o700 })
  try {
    const sections = groups.map((group, index): MaterialSection => {
      const content = group.chunkIds.flatMap(chunkId => byId.get(chunkId)?.content || []).join("\n\n").trim()
      return {
        id: `M${index + 1}`, title: group.name, filename: safeFilename(index, group.name), characters: content.length,
        preview: group.description || content.replace(/\s+/g, " ").slice(0, 240), content,
      }
    }).filter(section => section.content)
    const index = [
      "# 素材场景目录", "",
      `原素材 ${source.length.toLocaleString("zh-CN")} 字，由 AI 按实际内容分成 ${sections.length} 个场景。写作时只读取与任务相关的文件。`, "",
      ...sections.map(section => `- ${section.id} · ${section.filename} · ${section.characters.toLocaleString("zh-CN")} 字 · ${section.preview}`),
    ].join("\n")
    fs.writeFileSync(path.join(temporary, "index.md"), index, { encoding: "utf8", mode: 0o600 })
    for (const section of sections) fs.writeFileSync(path.join(temporary, section.filename), section.content, { encoding: "utf8", mode: 0o600 })
    fs.writeFileSync(path.join(temporary, "manifest.json"), JSON.stringify({
      originalLength: source.length,
      sections: sections.map(({ id: sectionId, title, filename, preview }) => ({ id: sectionId, title, filename, preview })),
    }, null, 2), { encoding: "utf8", mode: 0o600 })
    try { fs.renameSync(temporary, target) } catch (error) { if (!fs.existsSync(target)) throw error }
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { recursive: true, force: true })
  }
  const result = readClassified(userId, articleId, id)
  if (!result) throw new Error("素材分类文件写入失败")
  return result
}

export async function ensureMaterialLibraryClassified(
  userId: string, articleId: string, id: string, classify: (_catalog: string) => Promise<string>,
): Promise<MaterialLibrary> {
  const existing = readClassified(userId, articleId, id)
  if (existing) return existing
  const key = `${userId}:${articleId}:${id}`
  const active = classificationLocks.get(key)
  if (active) return active
  const promise = (async () => {
    const source = readSource(userId, articleId, id)
    const catalog = materialClassificationCatalog(userId, articleId, id)
    if (source === undefined || !catalog) throw new Error("素材分类版本不存在")
    return writeClassification(userId, articleId, id, parseGroups(await classify(catalog), materialChunks(source)))
  })()
  classificationLocks.set(key, promise)
  try { return await promise } finally { classificationLocks.delete(key) }
}

export function ensureFallbackMaterialLibrary(userId: string, articleId: string, id: string): MaterialLibrary {
  const existing = readClassified(userId, articleId, id)
  if (existing) return existing
  const source = readSource(userId, articleId, id)
  if (source === undefined) throw new Error("素材分类版本不存在")
  return writeClassification(userId, articleId, id, fallbackGroups(materialChunks(source)))
}

export function readMaterialLibrary(userId: string, articleId: string, id: string): MaterialLibrary | undefined {
  return readClassified(userId, articleId, id)
}
