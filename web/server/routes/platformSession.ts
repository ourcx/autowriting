import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import {
  clearPlatformSession,
  getPlatformSessionStatus,
} from "../platformSessionStore.ts"
import {
  cancelPlatformLogin,
  getPlatformQrLoginStatus,
  startPlatformQrLogin,
  startPlatformSmsLogin,
  verifyPlatformSmsCode,
} from "../platformSessionManager.ts"
import type { HostedPlatform } from "../../shared/platformSession.ts"

const router = Router()
router.use(authMiddleware)

function parsePlatform(raw: string): HostedPlatform | null {
  if (raw === "xiaohongshu" || raw === "toutiao") return raw
  return null
}

const smsSendSchema = z.object({
  phone: z.string().trim().regex(/^1[3-9]\d{9}$/, "请输入正确的 11 位中国大陆手机号"),
})

const smsVerifySchema = z.object({
  loginId: z.string().trim().regex(/^[a-f0-9]{16,64}$/i, "无效的验证码会话 ID"),
  code: z.string().trim().regex(/^\d{4,8}$/, "请输入 4-8 位短信验证码"),
})

router.get("/:platform", (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  if (!platform) {
    res.status(400).json({ error: "不支持的平台类型" })
    return
  }
  res.json({ session: getPlatformSessionStatus(req.user.id, platform) })
})

router.post("/:platform/qr/start", async (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  if (!platform) {
    res.status(400).json({ error: "不支持的平台类型" })
    return
  }
  try {
    const result = await startPlatformQrLogin(req.user.id, platform)
    res.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : "获取扫码二维码失败"
    res.status(message.includes("人数较多") ? 429 : 503).json({ error: message })
  }
})

router.get("/:platform/qr/:loginId", (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  const loginId = String(req.params.loginId || "").trim()
  if (!platform || !/^[a-f0-9]{16,64}$/i.test(loginId)) {
    res.status(400).json({ error: "无效的扫码会话参数" })
    return
  }
  res.json(getPlatformQrLoginStatus(req.user.id, platform, loginId))
})

router.post("/:platform/qr/:loginId/cancel", async (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  const loginId = String(req.params.loginId || "").trim()
  if (!platform || !/^[a-f0-9]{16,64}$/i.test(loginId)) {
    res.status(400).json({ error: "无效的扫码会话参数" })
    return
  }
  await cancelPlatformLogin(req.user.id, platform, loginId)
  res.json({ ok: true })
})

router.post("/:platform/sms/send", async (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  if (!platform) {
    res.status(400).json({ error: "不支持的平台类型" })
    return
  }
  const parsed = smsSendSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "手机号格式不正确" })
    return
  }
  const result = await startPlatformSmsLogin(req.user.id, platform, parsed.data.phone)
  res.status(result.status === "error" ? 400 : 200).json(result)
})

router.post("/:platform/sms/verify", async (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  if (!platform) {
    res.status(400).json({ error: "不支持的平台类型" })
    return
  }
  const parsed = smsVerifySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "验证码参数不正确" })
    return
  }
  const result = await verifyPlatformSmsCode(req.user.id, platform, parsed.data.loginId, parsed.data.code)
  res.status(result.status === "connected" ? 200 : 400).json(result)
})

router.delete("/:platform", async (req, res) => {
  const platform = parsePlatform(String(req.params.platform || ""))
  if (!platform) {
    res.status(400).json({ error: "不支持的平台类型" })
    return
  }
  await cancelPlatformLogin(req.user.id, platform)
  const session = clearPlatformSession(req.user.id, platform)
  res.json({ session })
})

export default router
