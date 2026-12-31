import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { ARTICLE_BACKUP_DIR, DRAFTS_DIR } from "./config.ts"
import {
  normalizeArticleWorkflow,
  type ArticleWorkflow,
  type ArticleWorkflowContent,
  type ArticleWorkflowEvent,
} from "../shared/articleWorkflow.ts"
import type { UserArticleDigest } from "../shared/growthEngine.ts"

export class ArticleContentConflictError extends Error {
  readonly statusCode = 409
}

// All production metadata uses the same user-owned draft directory as the text.
export function resolveArticleFiles(userId: string, articleId: string) {
  for (const part of [userId, articleId]) {
    if (typeof part !== "string" || !part || part.length > 160 || /[/\\\0]/.test(part) || part.includes("..")) {
      throw new ArticleContentConflictError("文章标识不正确")
    }
  }
  const base = path.join(DRAFTS_DIR, userId)
  const direct = path.join(base, articleId)
  const [date, ...parts] = articleId.split("-")
  const suffix = parts.length ? `-${parts.join("-")}` : ""
  const dir = fs.existsSync(direct) ? direct : path.join(base, date)
  const fileSuffix = fs.existsSync(direct) ? "" : suffix
  const files = {
    task: path.join(dir, "prompt", `task${fileSuffix}.md`),
    materials: path.join(dir, "prompt", `materials${fileSuffix}.md`),
    article: path.join(dir, "raw", `article_raw${fileSuffix}.md`),
    title: path.join(dir, `title${fileSuffix}.txt`),
  }
  // Reject symlink escapes, including existing leaf files, before any write.
  for (const file of Object.values(files)) {
    let existing = file
    while (!fs.existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing)
    const real = fs.realpathSync(existing)
    let root = DRAFTS_DIR
    while (!fs.existsSync(root) && root !== path.dirname(root)) root = path.dirname(root)
    const expected = path.resolve(fs.realpathSync(root), path.relative(root, existing))
    if (real !== expected) throw new ArticleContentConflictError("文章路径不正确")
  }
  return files
}

export function readArticleContent(articlePath: string): ArticleWorkflowContent {
  const rawName = path.basename(articlePath)
  const directory = path.dirname(path.dirname(articlePath))
  const read = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""
  return {
    article: read(articlePath),
    task: read(path.join(directory, "prompt", rawName.replace("article_raw", "task"))),
    materials: read(path.join(directory, "prompt", rawName.replace("article_raw", "materials"))),
  }
}

export function hasSavedArticleTitle(titlePath: string): boolean {
  return fs.existsSync(titlePath) && Boolean(fs.readFileSync(titlePath, "utf8").trim())
}

export function findArticleIdByTitle(userId: string, title: string): string | undefined {
  const userDir = path.join(DRAFTS_DIR, userId)
  if (!fs.existsSync(userDir)) return undefined
  const normalized = title.replace(/^#+\s*/, "").trim()
  const matches: string[] = []
  for (const directoryName of fs.readdirSync(userDir).filter(name => /^\d{8}/.test(name))) {
    const directory = path.join(userDir, directoryName)
    if (!fs.statSync(directory).isDirectory()) continue
    const titleFiles = fs.readdirSync(directory).filter(name => /^title.*\.txt$/.test(name))
    for (const name of titleFiles) {
      if (fs.readFileSync(path.join(directory, name), "utf8").trim() !== normalized) continue
      const suffix = name.slice("title".length, -".txt".length)
      matches.push(name === "title.txt" ? directoryName : `${directoryName.slice(0, 8)}${suffix}`)
    }
    const rawDirectory = path.join(directory, "raw")
    if (!fs.existsSync(rawDirectory)) continue
    for (const name of fs.readdirSync(rawDirectory).filter(name => /^article_raw.*\.md$/.test(name))) {
      const firstLine = fs.readFileSync(path.join(rawDirectory, name), "utf8").split("\n")[0]?.replace(/^#+\s*/, "").trim()
      if (firstLine !== normalized) continue
      const suffix = name.slice("article_raw".length, -".md".length)
      matches.push(suffix ? `${directoryName.slice(0, 8)}${suffix}` : directoryName)
    }
  }
  return [...new Set(matches)].length === 1 ? matches[0] : undefined
}

export function getArticleSidecarPath(
  articlePath: string,
  targetPrefix: string,
  extension = "md",
): string {
  const filename = path.basename(articlePath)
  if (!filename.startsWith("article_raw") || !filename.endsWith(".md")) {
    throw new Error(`无法从正文路径生成 ${targetPrefix} 路径`)
  }
  const suffix = filename.slice("article_raw".length, -".md".length)
  return path.join(path.dirname(articlePath), `${targetPrefix}${suffix}.${extension}`)
}

export function readArticleWorkflow(
  articlePath: string,
  content: ArticleWorkflowContent,
  createdAt?: string,
): ArticleWorkflow {
  const workflowPath = getArticleSidecarPath(articlePath, "article_workflow", "json")
  let stored: unknown = null
  try {
    if (fs.existsSync(workflowPath)) stored = JSON.parse(fs.readFileSync(workflowPath, "utf8"))
  } catch {
    stored = null
  }
  const rawName = path.basename(articlePath)
  const directory = path.dirname(path.dirname(articlePath))
  const times = [
    articlePath, path.join(directory, "prompt", rawName.replace("article_raw", "task")),
    path.join(directory, "prompt", rawName.replace("article_raw", "materials")),
  ].filter(file => fs.existsSync(file)).map(file => fs.statSync(file).birthtimeMs)
  const initial = times.length ? new Date(Math.min(...times)).toISOString() : createdAt
  return normalizeArticleWorkflow(stored, content, initial)
}

export function recordArticleWorkflowEvent(input: {
  articlePath: string
  content: ArticleWorkflowContent
  event: ArticleWorkflowEvent
  at?: string
  metadata?: {
    platforms?: Array<"wechat" | "toutiao">
    referenceArticleIds?: string[]
    promptIds?: string[]
    templateId?: string
  }
}): ArticleWorkflow {
  const now = input.at || new Date().toISOString()
  const workflow = readArticleWorkflow(input.articlePath, input.content, now)
  if (input.event === "generated" && !workflow.firstGeneratedAt) workflow.firstGeneratedAt = now
  if (input.event === "generated") {
    if (workflow.lastReviewedAt) workflow.reworkCount = (workflow.reworkCount || 0) + 1
    delete workflow.lastReviewedAt
    delete workflow.wechatDraftOpenedAt
    delete workflow.wechatDraftAt
    if (input.metadata) {
      workflow.generationContext = {
        platforms: input.metadata.platforms || workflow.generationContext?.platforms || [],
        referenceArticleIds: input.metadata.referenceArticleIds || workflow.generationContext?.referenceArticleIds || [],
        promptIds: input.metadata.promptIds || workflow.generationContext?.promptIds || [],
      }
    }
  }
  if (input.event === "reviewed") workflow.lastReviewedAt = now
  if (input.event === "wechat_draft_opened") workflow.wechatDraftOpenedAt = now
  if (input.event === "wechat_draft_pushed") {
    workflow.wechatDraftAt = now
    if (!workflow.firstWechatDraftAt) {
      if (workflow.activityTrackedAt) workflow.firstDraftActiveMs = workflow.activeEditingMs || 0
      workflow.firstDraftReworkCount = workflow.reworkCount || 0
    }
    workflow.firstWechatDraftAt ||= now
    if (input.metadata?.templateId) workflow.publishContext = { templateId: input.metadata.templateId }
  }
  workflow.updatedAt = now
  const normalized = normalizeArticleWorkflow(workflow, input.content, workflow.createdAt)

  saveArticleWorkflow(input.articlePath, normalized)
  return normalized
}

export function saveArticleWorkflow(articlePath: string, workflow: ArticleWorkflow): void {
  const workflowPath = getArticleSidecarPath(articlePath, "article_workflow", "json")
  fs.mkdirSync(path.dirname(workflowPath), { recursive: true })
  const tempPath = `${workflowPath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tempPath, JSON.stringify(workflow, null, 2), "utf8")
    fs.renameSync(tempPath, workflowPath)
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
  }
}

export function writeArticleSafely(input: {
  articlePath: string
  articleId: string
  userId: string
  content: string
}): void {
  const existing = fs.existsSync(input.articlePath)
    ? fs.readFileSync(input.articlePath, "utf8")
    : ""
  if (existing.trim() && !input.content.trim()) {
    throw new ArticleContentConflictError("为保护原文，不能用空内容覆盖已有公众号正文")
  }
  if (existing === input.content) return

  if (existing) {
    const backupDir = path.join(ARTICLE_BACKUP_DIR, input.userId, input.articleId)
    fs.mkdirSync(backupDir, { recursive: true })
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
    fs.writeFileSync(
      path.join(backupDir, `${timestamp}-${crypto.randomUUID()}.md`),
      existing,
      "utf8",
    )
  }

  fs.mkdirSync(path.dirname(input.articlePath), { recursive: true })
  const tempPath = `${input.articlePath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tempPath, input.content, "utf8")
    fs.renameSync(tempPath, input.articlePath)
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
  }
}

function extractDigestExcerpt(markdown: string): { excerpt: string; firstParagraph: string } {
  const cleaned = markdown.replace(/```[\s\S]*?```/g, "").trim()
  const blocks = cleaned
    .split(/\n{2,}/)
    .map(b => b.trim())
    .filter(b => b && !/^(#|!\[|---|===|\|)/.test(b))
    .map(b =>
      b
        .replace(/^>\s*(\[![A-Z]+\])?\s*/gim, "")
        .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`~==]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(b => b.length >= 10)
  const firstParagraph = (blocks[0] || "").slice(0, 140)
  const excerpt = blocks.slice(0, 2).join(" ").slice(0, 220)
  return { excerpt, firstParagraph }
}

/** 扫描当前用户草稿目录下所有文章的摘要元数据（供数据反哺、常青翻新与排期日历复用） */
export function listUserArticleDigests(userId: string): UserArticleDigest[] {
  const userDir = path.join(DRAFTS_DIR, userId)
  if (!fs.existsSync(userDir)) return []
  const map = new Map<string, UserArticleDigest>()

  const entries = fs.readdirSync(userDir).filter(name => {
    const full = path.join(userDir, name)
    return fs.statSync(full).isDirectory()
  })

  for (const dirName of entries) {
    const dirPath = path.join(userDir, dirName)
    const promptDir = path.join(dirPath, "prompt")
    const rawDir = path.join(dirPath, "raw")
    if (!fs.existsSync(promptDir) && !fs.existsSync(rawDir)) continue

    const rawFiles = fs.existsSync(rawDir)
      ? fs.readdirSync(rawDir).filter(f => f.startsWith("article_raw") && f.endsWith(".md"))
      : []
    const taskFiles = fs.existsSync(promptDir)
      ? fs.readdirSync(promptDir).filter(f => f.startsWith("task") && f.endsWith(".md"))
      : []

    const suffixes = new Set<string>()
    for (const f of rawFiles) suffixes.add(f.slice("article_raw".length, -".md".length))
    for (const f of taskFiles) suffixes.add(f.slice("task".length, -".md".length))
    if (suffixes.size === 0) suffixes.add("")

    for (const suffix of suffixes) {
      const articleId = suffix ? `${dirName}${suffix}` : dirName
      if (map.has(articleId)) continue
      const articlePath = path.join(rawDir, `article_raw${suffix}.md`)
      const titlePath = path.join(dirPath, `title${suffix}.txt`)
      const taskPath = path.join(promptDir, `task${suffix}.md`)

      const content = fs.existsSync(articlePath) ? fs.readFileSync(articlePath, "utf8") : ""
      let title = fs.existsSync(titlePath) ? fs.readFileSync(titlePath, "utf8").trim() : ""
      if (!title && content) {
        title = content.split("\n")[0]?.replace(/^#+\s*/, "").trim() || ""
      }
      if (!title && fs.existsSync(taskPath)) {
        const match = fs.readFileSync(taskPath, "utf8").match(/文章主题[：:]\s*(.+)/i)
        if (match) title = match[1].trim()
      }
      if (!title) title = `文章 ${articleId}`

      const statSource = fs.existsSync(articlePath)
        ? articlePath
        : fs.existsSync(taskPath)
          ? taskPath
          : dirPath
      const stat = fs.statSync(statSource)
      const wordCount = content.replace(/```[\s\S]*?```/g, "").replace(/\s+/g, "").length
      const h2Count = (content.match(/^##\s+.+$/gm) || []).length
      const { excerpt, firstParagraph } = extractDigestExcerpt(content)

      map.set(articleId, {
        id: articleId,
        title,
        wordCount,
        h2Count,
        updatedAt: stat.mtime.toISOString(),
        createdAt: (stat.birthtimeMs > 0 ? stat.birthtime : stat.mtime).toISOString(),
        excerpt,
        firstParagraph,
      })
    }
  }

  return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
