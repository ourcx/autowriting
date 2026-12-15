import crypto from "crypto"
import fs from "fs"
import path from "path"
import { DATA_DIR } from "../config.ts"
import { logger } from "../logger.ts"

export interface EncryptedBlob {
  __enc: "aes-256-gcm-v1"
  iv: string
  tag: string
  data: string
}

let cachedMasterKey: Buffer | null = null
let cachedKeySeed = ""

function getMasterKey(): Buffer {
  const envSeed = process.env.PLATFORM_CONFIG_SECRET || process.env.JWT_SECRET || ""
  const seedMarker = `${DATA_DIR}::${envSeed}`
  if (cachedMasterKey && cachedKeySeed === seedMarker) return cachedMasterKey

  const keyFile = path.join(DATA_DIR, ".platform-config.key")
  let fileSeed = ""
  try {
    if (fs.existsSync(keyFile)) {
      fileSeed = fs.readFileSync(keyFile, "utf8").trim()
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      fileSeed = crypto.randomBytes(32).toString("hex")
      fs.writeFileSync(keyFile, fileSeed, { encoding: "utf8", mode: 0o600 })
    }
  } catch (error) {
    logger.warn("SECRET-CRYPTO", "读取或初始化本机加密密钥文件失败，回退环境变量派生", {
      error: error instanceof Error ? error.message : String(error),
    })
  }
  const material = `${envSeed}:${fileSeed || "autowriting-platform-fallback"}`
  cachedMasterKey = crypto.scryptSync(material, "dashy-platform-ai-config-v1", 32)
  cachedKeySeed = seedMarker
  return cachedMasterKey
}

export function encryptSecret(plaintext: string): EncryptedBlob {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", getMasterKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    __enc: "aes-256-gcm-v1",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  }
}

export function decryptSecret(blob: unknown): string {
  if (!blob || typeof blob !== "object") return ""
  const candidate = blob as Partial<EncryptedBlob>
  if (candidate.__enc !== "aes-256-gcm-v1" || !candidate.iv || !candidate.tag || !candidate.data) return ""
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getMasterKey(),
      Buffer.from(candidate.iv, "base64"),
    )
    decipher.setAuthTag(Buffer.from(candidate.tag, "base64"))
    const plain = Buffer.concat([
      decipher.update(Buffer.from(candidate.data, "base64")),
      decipher.final(),
    ])
    return plain.toString("utf8")
  } catch {
    return ""
  }
}
