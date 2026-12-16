import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { logger } from "../logger.ts"
import {
  clearWechatSession,
  getWechatSessionStatus,
  saveWechatSession,
  updateWechatSessionKeepAlive,
} from "../wechatSessionStore.ts"
import {
  cancelWechatQrLogin,
  getWechatQrLoginStatus,
  keepAliveWechatSession,
  startWechatQrLogin,
} from "../wechatSessionManager.ts"

const router = Router()
router.use(authMiddleware)

const settingsSchema = z.object({
  keepAliveEnabled: z.boolean().optional(),
  keepAliveIntervalHours: z.union([
    z.literal(5),
    z.literal(8),
    z.literal(12),
    z.literal(24),
  ]).optional(),
}).strict()

router.get("/", (req, res) => {
  res.json({ session: getWechatSessionStatus(req.user.id) })
})

router.post("/qr/start", async (req, res) => {
  try {
    const result = await startWechatQrLogin(req.user.id)
    res.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : "启动微信扫码登录失败"
    const isBusy = message.includes("人数较多")
    res.status(isBusy ? 429 : 503).json({ error: message })
  }
})

router.get("/qr/:loginId", (req, res) => {
  const loginId = String(req.params.loginId || "").trim()
  if (!/^[a-f0-9]{16,64}$/i.test(loginId)) {
    res.status(400).json({ error: "无效的扫码会话 ID" })
    return
  }
  res.json(getWechatQrLoginStatus(req.user.id, loginId))
})

router.post("/qr/:loginId/cancel", async (req, res) => {
  const loginId = String(req.params.loginId || "").trim()
  if (!/^[a-f0-9]{16,64}$/i.test(loginId)) {
    res.status(400).json({ error: "无效的扫码会话 ID" })
    return
  }
  await cancelWechatQrLogin(req.user.id, loginId)
  res.json({ ok: true })
})

router.post("/import", async (req, res) => {
  try {
    const accountName = typeof req.body?.accountName === "string" ? req.body.accountName : undefined
    const verify = req.body?.verify === true
    let session = saveWechatSession(req.user.id, {
      cookies: req.body?.cookies,
      source: "cookie_import",
      accountName,
    })

    if (verify) {
      const check = await keepAliveWechatSession(req.user.id)
      session = check.session
      if (!check.ok && check.status === "expired") {
        res.status(400).json({ error: "导入的 Cookie 已失效，请重新扫码或导出最新 Cookie", session })
        return
      }
    }

    logger.info("WECHAT-SESSION", "用户导入微信后台 Cookie 并启用服务端加密托管", {
      userId: req.user.id,
      cookieCount: session.cookieCount,
      verified: verify,
    })
    res.json({ session })
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : "Cookie JSON 格式不正确",
    })
  }
})

router.post("/keepalive", async (req, res) => {
  const result = await keepAliveWechatSession(req.user.id)
  if (!result.ok && result.status === "none") {
    res.status(400).json({ error: result.message, session: result.session })
    return
  }
  res.json(result)
})

router.patch("/settings", (req, res) => {
  const parsed = settingsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "保活设置参数无效（支持 5 / 8 / 12 / 24 小时，均自带随机波动）" })
    return
  }
  try {
    const session = updateWechatSessionKeepAlive(req.user.id, parsed.data)
    res.json({ session })
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "更新保活设置失败" })
  }
})

router.delete("/", async (req, res) => {
  await cancelWechatQrLogin(req.user.id)
  const session = clearWechatSession(req.user.id)
  logger.info("WECHAT-SESSION", "用户已断开服务端托管微信会话", { userId: req.user.id })
  res.json({ session })
})

export default router
