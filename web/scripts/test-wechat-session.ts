import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-wechat-session-test-"))
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")
process.env.PLATFORM_CONFIG_SECRET = "wechat-session-unit-test-secret"
process.env.WECHAT_KEEPALIVE_DISABLED = "1"

const { encryptSecret, decryptSecret } = await import("../server/utils/secretCrypto.ts")
const {
  clearWechatSession,
  filterWechatCookies,
  getDecryptedWechatSessionCookies,
  getWechatSessionStatus,
  isWechatSessionPrivateKey,
  listKeepAliveDueUserIds,
  markWechatSessionExpired,
  mergeCookieJars,
  mergeRefreshedWechatCookies,
  parseSetCookieHeaders,
  saveWechatSession,
  updateWechatSessionKeepAlive,
} = await import("../server/wechatSessionStore.ts")
const { keepAliveWechatSession } = await import("../server/wechatSessionManager.ts")
const { db, getSetting } = await import("../server/db.ts")

function buildMockResponse(
  status: number,
  options: { location?: string; setCookies?: string[]; body?: string } = {},
): Response {
  const headers = new Headers()
  if (options.location) headers.set("location", options.location)
  for (const sc of options.setCookies ?? []) {
    headers.append("set-cookie", sc)
  }
  return new Response(options.body ?? "", { status, headers })
}

try {
  // 1. AES-256-GCM 加密与防篡改校验
  const blob = encryptSecret("sensitive-slave-sid-value")
  assert.ok(blob && blob.__enc === "aes-256-gcm-v1")
  assert.equal(decryptSecret(blob), "sensitive-slave-sid-value")
  const tampered = { ...blob, tag: "00".repeat(16) }
  assert.equal(decryptSecret(tampered), "")

  // 2. 私有键识别 + 多用户隔离 + SQLite 不落明文
  assert.equal(isWechatSessionPrivateKey("wechat_backend_session:u1"), true)
  assert.equal(isWechatSessionPrivateKey("global_memory:u1"), false)

  const rawMixedCookies = [
    { name: "slave_sid", value: "sid_alpha_001", domain: ".mp.weixin.qq.com", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" as const },
    { name: "data_ticket", value: "ticket_alpha_001", domain: "mp.weixin.qq.com", path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "Lax" as const },
    { name: "unrelated", value: "drop_me", domain: ".evil.example.com", path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "Lax" as const },
  ]
  assert.throws(
    () => saveWechatSession("user-a", { cookies: JSON.stringify(rawMixedCookies), source: "cookie_import" }),
    /微信公众平台/,
    "包含非微信域名 Cookie 的手工导入应被严格拒绝",
  )
  const filteredPlaywrightCookies = filterWechatCookies(rawMixedCookies)
  assert.equal(filteredPlaywrightCookies.length, 2, "filterWechatCookies 应过滤非微信域名 Cookie")

  const initialCookies = JSON.stringify(filteredPlaywrightCookies)

  const savedA = saveWechatSession("user-a", {
    cookies: initialCookies,
    source: "qr_scan",
    accountName: "测试公众号A",
    keepAliveEnabled: true,
    keepAliveIntervalHours: 6,
  })
  assert.equal(savedA.connected, true)
  assert.equal(savedA.status, "active")
  assert.equal(savedA.source, "qr_scan")
  assert.equal(savedA.accountName, "测试公众号A")
  assert.equal(savedA.cookieCount, 2)
  assert.ok(!JSON.stringify(savedA).includes("sid_alpha_001"), "公开状态不得含明文 Cookie")

  const rawRow = JSON.stringify(getSetting("wechat_backend_session:user-a"))
  assert.ok(!rawRow.includes("sid_alpha_001"), "SQLite 原始存储不得含明文 slave_sid")
  assert.ok(!rawRow.includes("ticket_alpha_001"), "SQLite 原始存储不得含明文 data_ticket")

  // user-b 应完全隔离
  assert.equal(getWechatSessionStatus("user-b").connected, false)
  assert.equal(getDecryptedWechatSessionCookies("user-b"), null)

  // 3. Set-Cookie 解析与前导点域名归一化合并
  const rotated = parseSetCookieHeaders([
    "slave_sid=sid_alpha_002; Path=/; Max-Age=7200; HttpOnly; Secure",
    "data_ticket=; Path=/; Max-Age=0",
    "evil_cookie=nope; Domain=.attacker.test; Path=/",
  ])
  assert.equal(rotated.length, 2, "非法域名 Set-Cookie 应被忽略")

  const existing = getDecryptedWechatSessionCookies("user-a")!
  const merged = mergeCookieJars(existing, rotated)
  assert.equal(merged.length, 1, "过期 data_ticket 应被剔除，slave_sid 应原地覆盖而非重复")
  assert.equal(merged[0].name, "slave_sid")
  assert.equal(merged[0].value, "sid_alpha_002")

  mergeRefreshedWechatCookies("user-a", rotated, { touchUsed: true })
  const afterMerge = getDecryptedWechatSessionCookies("user-a")!
  assert.equal(afterMerge.length, 1)
  assert.equal(afterMerge[0].value, "sid_alpha_002")

  // 4. keepAliveWechatSession 成功保活 + 自动写回轮换的 Set-Cookie
  const capturedRequests: Array<{ url: string; cookie: string | null }> = []
  const aliveResult = await keepAliveWechatSession("user-a", {
    fetchImpl: async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      const headers = new Headers(init?.headers)
      capturedRequests.push({ url, cookie: headers.get("cookie") })
      if (url === "https://mp.weixin.qq.com/") {
        return buildMockResponse(302, {
          location: "/cgi-bin/home?t=home/index&lang=zh_CN&token=987654321",
          setCookies: [
            "slave_sid=sid_alpha_003; Path=/; Max-Age=14400; HttpOnly; Secure",
            "rand_info=fresh_rand_99; Domain=.mp.weixin.qq.com; Path=/; Secure",
          ],
        })
      }
      return buildMockResponse(200, { body: "<html><body>home</body></html>" })
    },
  })
  assert.equal(aliveResult.ok, true)
  assert.equal(aliveResult.status, "active")
  assert.equal(aliveResult.renewedCookies, 2)
  assert.equal(capturedRequests.length, 2)
  assert.ok(capturedRequests[0].cookie?.includes("slave_sid=sid_alpha_002"))
  assert.ok(capturedRequests[1].cookie?.includes("slave_sid=sid_alpha_003"), "跳转时应携带新 Set-Cookie")

  const persistedAfterKeepAlive = getDecryptedWechatSessionCookies("user-a")!
  assert.equal(persistedAfterKeepAlive.find(c => c.name === "slave_sid")?.value, "sid_alpha_003")
  assert.equal(persistedAfterKeepAlive.find(c => c.name === "rand_info")?.value, "fresh_rand_99")

  // 5. 网络抖动不应误删已托管会话
  const netErrResult = await keepAliveWechatSession("user-a", {
    fetchImpl: async () => {
      throw new Error("ECONNRESET")
    },
  })
  assert.equal(netErrResult.ok, false)
  assert.equal(netErrResult.status, "network_error")
  assert.equal(getWechatSessionStatus("user-a").connected, true, "临时网络错误不得清除会话")

  // 6. 跨站跳转不得泄漏 Cookie 且不得判定保活成功
  const crossHostResult = await keepAliveWechatSession("user-a", {
    fetchImpl: async () => buildMockResponse(302, { location: "https://evil.example.com/steal" }),
  })
  assert.equal(crossHostResult.ok, false)
  assert.equal(crossHostResult.status, "expired")
  assert.equal(getWechatSessionStatus("user-a").status, "expired")
  assert.equal(getDecryptedWechatSessionCookies("user-a"), null, "过期后应立即清除加密 Cookie")

  // 7. 重建后校验登录页响应识别为已失效
  saveWechatSession("user-a", {
    cookies: initialCookies,
    source: "cookie_import",
    keepAliveEnabled: true,
    keepAliveIntervalHours: 3,
  })
  const expiredResult = await keepAliveWechatSession("user-a", {
    fetchImpl: async () => buildMockResponse(200, { body: "<html>请使用微信扫描二维码登录</html>" }),
  })
  assert.equal(expiredResult.ok, false)
  assert.equal(expiredResult.status, "expired")
  assert.equal(getWechatSessionStatus("user-a").connected, false)

  // 8. 定时巡检到期筛选 listKeepAliveDueUserIds
  saveWechatSession("user-due", {
    cookies: initialCookies,
    source: "qr_scan",
    keepAliveEnabled: true,
    keepAliveIntervalHours: 3,
  })
  saveWechatSession("user-paused", {
    cookies: initialCookies,
    source: "qr_scan",
    keepAliveEnabled: false,
    keepAliveIntervalHours: 3,
  })
  saveWechatSession("user-later", {
    cookies: initialCookies,
    source: "qr_scan",
    keepAliveEnabled: true,
    keepAliveIntervalHours: 24,
  })
  const now = Date.now()
  assert.deepEqual(listKeepAliveDueUserIds(now + 1000), [], "刚续期过的不应立刻到期")
  assert.deepEqual(listKeepAliveDueUserIds(now + 4 * 3600 * 1000), ["user-due"], "仅达到频率且启用保活的用户到期")
  assert.deepEqual(
    listKeepAliveDueUserIds(now + 25 * 3600 * 1000).sort(),
    ["user-due", "user-later"],
  )

  // 9. 更新保活配置、标记过期与彻底断开托管
  const updatedCfg = updateWechatSessionKeepAlive("user-due", { keepAliveEnabled: false, keepAliveIntervalHours: 12 })
  assert.equal(updatedCfg.keepAliveEnabled, false)
  assert.equal(updatedCfg.keepAliveIntervalHours, 12)

  markWechatSessionExpired("user-later", "手动过期测试")
  assert.equal(getWechatSessionStatus("user-later").status, "expired")

  const cleared = clearWechatSession("user-due")
  assert.equal(cleared.connected, false)
  assert.equal(cleared.status, "none")
  assert.equal(getDecryptedWechatSessionCookies("user-due"), null)

  console.log("✅ test-wechat-session: 全部加密托管、轮换写回、保活巡检与隔离断言通过")
} finally {
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
