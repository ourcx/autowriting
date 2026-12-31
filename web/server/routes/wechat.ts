/**
 * 微信公众号路由
 * 凭据（appId/appSecret）由前端存在浏览器 localStorage，
 * 每次请求通过 Header 传入：X-Wx-AppId / X-Wx-AppSecret。
 * 服务端不持久化凭据，只做 access_token 内存缓存（按 appId 隔离）。
 *
 * GET  /api/wechat/status       → 验证 Header 中的凭据是否有效
 * GET  /api/wechat/account      → 账号基础信息
 * GET  /api/wechat/token        → 返回当前有效 token（内部调试用）
 * GET  /api/wechat/drafts       → 获取草稿箱列表（分页，?offset=0&count=10）
 * POST /api/wechat/draft        → 新增草稿
 * POST /api/wechat/upload-thumb → 从 URL 下载图片并上传为微信永久素材
 */
import { Router } from 'express'
import axios from 'axios'
import FormData from 'form-data'
import multer from 'multer'
import sharp from 'sharp'
import zlib from 'zlib'
import { logger } from '../logger.js'
import { authMiddleware } from '../authMiddleware.ts'
import { hasSavedArticleTitle, readArticleContent, readArticleWorkflow, resolveArticleFiles, saveArticleWorkflow, recordArticleWorkflowEvent } from '../articleStorage.ts'
import { markArticleCalendarPublished } from '../editorialCalendarStore.ts'
import { draftFingerprint } from '../productionJournal.ts'
import { getSetting, setSetting } from '../db.ts'
import {
  fetchWechatPublishedViaHostedSession,
  importHistoryArticlesForUser,
  wechatHtmlToMarkdown,
  type HistoryArticleInput,
} from '../historyImportService.ts'
import { getDecryptedWechatSessionCookies } from '../wechatSessionStore.ts'
import { triggerBuildIndex } from './rag.ts'
import { resolveEffectiveAIConfig } from '../aiPlatformConfig.ts'
import { hasArticleApiKey } from '../utils/providerKeys.ts'
import { createArticleModel } from '../utils/index.ts'
import { retrieveRelevant } from '../rag.ts'
import {
  DEFAULT_WECHAT_PUBLISH_CONFIG,
  wechatPublishConfigSchema,
} from '../../shared/wechatPublish.ts'
import {
  publishWechatDraftInBrowser,
  WechatPublishOutcomeUnknownError,
} from '../utils/wechatPublishBrowser.ts'
import { parseWechatCookieJson } from '../utils/platformCookies.ts'
import {
  getDecryptedWechatSessionCookies,
  markWechatSessionExpired,
  mergeRefreshedWechatCookies,
} from '../wechatSessionStore.ts'
import {
  createWechatImageCache,
  parseWechatImageUrl,
  WechatImageResourceError,
  WechatImageUrlError,
} from '../utils/wechatImageCache.ts'
import {
  WECHAT_IMAGE_PROXY_BREAKER_COOLDOWN_MS,
  WECHAT_IMAGE_PROXY_MAX_CONCURRENT,
  WECHAT_IMAGE_PROXY_MAX_RSS_BYTES,
  WECHAT_IMAGE_CACHE_DIR,
  WECHAT_IMAGE_CACHE_MAX_MEMORY_BYTES,
  WECHAT_IMAGE_CACHE_MAX_BYTES,
} from '../config.ts'

const router = Router()
const WECHAT = 'WECHAT'
const wechatUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } })
const WECHAT_MATERIAL_TYPES = new Set(['image', 'voice', 'video', 'news'])
const WECHAT_UPLOAD_MATERIAL_TYPES = new Set(['image', 'voice', 'video', 'thumb'])
const activeDrafts = new Set<string>()
const activeWechatPublishes = new Set<string>()
const wechatImageCache = createWechatImageCache({
  cacheDir: WECHAT_IMAGE_CACHE_DIR,
  maxMemoryBytes: WECHAT_IMAGE_CACHE_MAX_MEMORY_BYTES,
  maxDiskBytes: WECHAT_IMAGE_CACHE_MAX_BYTES,
  maxConcurrentLoads: WECHAT_IMAGE_PROXY_MAX_CONCURRENT,
  maxRssBytes: WECHAT_IMAGE_PROXY_MAX_RSS_BYTES,
  breakerCooldownMs: WECHAT_IMAGE_PROXY_BREAKER_COOLDOWN_MS,
  onCacheError: (operation, error, cacheKey) => {
    const action = operation === 'read' ? '读取' : operation === 'write' ? '写入' : '清理'
    logger.warn(WECHAT, `${action}微信图片磁盘缓存失败`, {
      cacheKey: cacheKey.slice(0, 12),
      error: error instanceof Error ? error.message : 'unknown error',
    })
  },
})

// 图片标签无法携带前端 API helper 注入的登录头，因此代理必须位于鉴权中间件之前。
// 该入口只允许固定的微信图片 CDN 域名，避免将公开入口变成任意 URL 代理。
router.get('/proxy-img', async (req, res) => {
  let parsed
  try {
    parsed = parseWechatImageUrl(req.query.url)
  } catch (error) {
    if (error instanceof WechatImageUrlError) {
      logger.warn(WECHAT, '图片代理地址被拒', { status: error.status, error: error.message })
      return res.status(error.status).json({ error: error.message })
    }
    return res.status(400).json({ error: 'Invalid url' })
  }

  try {
    logger.debug(WECHAT, '代理图片请求', { hostname: parsed.hostname })
    const image = await wechatImageCache.load(parsed.toString())
    res.setHeader('Content-Type', image.contentType)
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Image-Cache', image.cacheStatus)
    return res.send(image.data)
  } catch (error) {
    if (error instanceof WechatImageResourceError) {
      logger.warn(WECHAT, '图片代理触发资源保护', {
        hostname: parsed.hostname,
        reason: error.reason,
        retryAfterSeconds: error.retryAfterSeconds,
      })
      res.setHeader('Retry-After', String(error.retryAfterSeconds))
      res.setHeader('Cache-Control', 'no-store')
      return res.status(503).json({ error: '图片服务繁忙，请稍后重试' })
    }
    const message = error instanceof Error ? error.message : 'unknown error'
    logger.error(WECHAT, '图片代理失败', { hostname: parsed.hostname, error: message })
    return res.status(502).json({ error: '图片代理失败' })
  }
})

router.use(authMiddleware)
// ── Token 缓存（按 appId 隔离，进程重启后重新获取）──────────────────────────
// Map<appId, { token: string, exp: number }>
const _tokenCache = new Map()

/**
 * 从请求 Header 中提取凭据
 * 返回 { appId, appSecret } 或 null
 */
function getCredentials(req) {
  const appId = (req.headers['x-wx-appid'] || '').trim()
  const appSecret = (req.headers['x-wx-appsecret'] || '').trim()
  if (!appId || !appSecret) {
    logger.warn(WECHAT, '缺少公众号凭据', { hasAppId: !!appId, hasAppSecret: !!appSecret })
    return null
  }
  return { appId, appSecret }
}

/**
 * 向微信拉取新 token，写入内存缓存后返回。
 */
async function fetchFreshToken(appId, appSecret) {
  const resp = await axios.get('https://api.weixin.qq.com/cgi-bin/token', {
    params: { grant_type: 'client_credential', appid: appId, secret: appSecret },
    timeout: 8000,
  })

  if (resp.data.errcode) {
    logger.error(WECHAT, '微信 Token 获取失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
    throw new Error(`微信 Token 获取失败: [${resp.data.errcode}] ${resp.data.errmsg}`)
  }

  const now = Math.floor(Date.now() / 1000)
  const token = resp.data.access_token
  const expiresIn = resp.data.expires_in || 7200
  const exp = now + expiresIn

  _tokenCache.set(appId, { token, exp })
  logger.info(WECHAT, '获取新 access_token 成功', { appId, expiresIn })
  return token
}

export async function getWechatAccessToken(appId, appSecret, { forceRefresh = false } = {}) {
  return getAccessToken(appId, appSecret, { forceRefresh })
}

/**
 * 获取有效的 access_token（内存缓存，剩余 < 5 分钟时强制刷新）
 */
async function getAccessToken(appId, appSecret, { forceRefresh = false } = {}) {
  const now = Math.floor(Date.now() / 1000)

  if (!forceRefresh) {
    const cached = _tokenCache.get(appId)
    if (cached && cached.exp - now > 300) {
      return cached.token
    }
  }

  return fetchFreshToken(appId, appSecret)
}

/**
 * 清除指定 appId 的 token 缓存
 */
function invalidateToken(appId) {
  _tokenCache.delete(appId)
}

function truncateWechatText(value, maxChars) {
  if (typeof value !== 'string') return ''
  return Array.from(value.trim()).slice(0, maxChars).join('')
}

/**
 * 微信草稿 author 字段限制：最多 8 个汉字或 16 个英文字符（否则返回 45110 author size out of limit）
 */
function truncateWechatAuthor(value, maxWeight = 16) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  let weight = 0
  let out = ''
  for (const ch of Array.from(trimmed)) {
    const w = ch.charCodeAt(0) > 127 ? 2 : 1
    if (weight + w > maxWeight) break
    out += ch
    weight += w
  }
  return out
}

function normalizeWechatFlag(value, defaultValue) {
  if (value === undefined || value === null || value === '') return defaultValue
  if (value === true || value === 'true') return 1
  if (value === false || value === 'false') return 0
  const num = Number(value)
  return num === 1 ? 1 : 0
}

function normalizeWechatArticleType(value) {
  return value === 'newspic' ? 'newspic' : 'news'
}

function normalizeWechatMaterialType(value, { allowThumb = false } = {}) {
  const allowed = allowThumb ? WECHAT_UPLOAD_MATERIAL_TYPES : WECHAT_MATERIAL_TYPES
  return allowed.has(value) ? value : 'image'
}

function pickWechatAuthorName(basicInfo, fallback) {
  const candidate = basicInfo?.nick_name || basicInfo?.nickname || basicInfo?.user_name || ''
  if (candidate) return truncateWechatAuthor(candidate, 16)
  // 若接口受限只剩 wx... AppID，不把 AppID 塞进作者名（既超长又难看）
  if (typeof fallback === 'string' && /^wx[a-z0-9]{10,}$/i.test(fallback.trim())) return ''
  return truncateWechatAuthor(fallback || '', 16)
}

async function fetchWechatAccountBasicInfo(token) {
  const basicResp = await axios.get('https://api.weixin.qq.com/cgi-bin/account/getaccountbasicinfo', {
    params: { access_token: token },
    timeout: 8000,
  })

  if (basicResp.data.errcode && basicResp.data.errcode !== 0) {
    if (basicResp.data.errcode === 48001) {
      return { basicInfo: null, limited: true }
    }
    logger.error(WECHAT, '账户基础信息获取失败', { errcode: basicResp.data.errcode, errmsg: basicResp.data.errmsg })
    throw new Error(`[${basicResp.data.errcode}] ${basicResp.data.errmsg}`)
  }

  return { basicInfo: basicResp.data, limited: false }
}

function isWechatHostedImage(url) {
  try {
    const hostname = new URL(url).hostname
    return ['mmbiz.qpic.cn', 'mmbiz.qlogo.cn', 'wx.qlogo.cn'].some(h => hostname === h || hostname.endsWith(`.${h}`))
  } catch {
    return false
  }
}

async function fetchRemoteBuffer(url, { maxBytes = 10 * 1024 * 1024 } = {}) {
  const resp = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxContentLength: maxBytes,
  })
  return {
    buffer: Buffer.from(resp.data),
    contentType: resp.headers['content-type'] || 'application/octet-stream',
  }
}

function getRequestOrigin(req) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
  const protocol = forwardedProto || req.protocol || 'http'
  const host = req.get('host')
  return host ? `${protocol}://${host}` : ''
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+)?(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i.exec(String(dataUrl || ''))
  if (!match) throw new Error('不支持的 data URL 格式')
  const contentType = match[1] || 'application/octet-stream'
  const isBase64 = !!match[2]
  const payload = match[3] || ''
  return {
    buffer: Buffer.from(decodeURIComponent(payload), isBase64 ? 'base64' : 'utf8'),
    contentType,
  }
}

function normalizeImageSourceUrl(req, rawUrl) {
  const url = String(rawUrl || '').replace(/&amp;/g, '&').trim()
  if (!url) throw new Error('图片地址为空')
  if (url.startsWith('data:')) return url
  if (url.startsWith('//')) {
    const protocol = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() || 'https'
    return `${protocol}:${url}`
  }
  if (/^https?:\/\//i.test(url)) return url
  if (url.startsWith('/')) {
    const origin = getRequestOrigin(req)
    if (!origin) throw new Error('无法解析站内图片地址')
    return new URL(url, origin).toString()
  }
  if (/^[\w.-]+\//.test(url)) {
    const origin = getRequestOrigin(req)
    if (!origin) throw new Error('无法解析相对图片地址')
    return new URL(`/${url}`, origin).toString()
  }
  throw new Error(`暂不支持的图片地址: ${url.slice(0, 64)}`)
}

async function resolveImageSource(req, imageUrl, options = {}) {
  const normalizedUrl = normalizeImageSourceUrl(req, imageUrl)
  if (normalizedUrl.startsWith('data:')) {
    return decodeDataUrl(normalizedUrl)
  }
  return fetchRemoteBuffer(normalizedUrl, options)
}

function buildSafeWechatFilename(originalName, fallbackBase, ext = '') {
  const safeBase = String(originalName || fallbackBase || 'wechat')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || fallbackBase
  return safeBase.includes('.') ? safeBase : `${safeBase}${ext}`
}

async function prepareWechatArticleImage(buf, contentType = 'image/jpeg') {
  const normalizedType = String(contentType).toLowerCase()
  const preserveTransparency = normalizedType.includes('png') || normalizedType.includes('svg')
  const fallbackName = preserveTransparency ? 'content.png' : 'content.jpg'

  try {
    let width = 1600
    let quality = 82
    let outBuf = Buffer.alloc(0)

    for (let i = 0; i < 4; i++) {
      let pipeline = sharp(buf, { animated: false }).rotate()
      pipeline = pipeline.resize({ width, withoutEnlargement: true })
      outBuf = preserveTransparency
        ? await pipeline.png({ compressionLevel: 9, palette: true }).toBuffer()
        : await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer()
      if (outBuf.length <= 1024 * 1024) {
        return {
          buffer: outBuf,
          contentType: preserveTransparency ? 'image/png' : 'image/jpeg',
          filename: fallbackName,
        }
      }
      width = Math.max(960, width - 240)
      quality = Math.max(56, quality - 10)
    }

    const jpegBuf = await sharp(buf, { animated: false })
      .rotate()
      .resize({ width: 960, withoutEnlargement: true })
      .jpeg({ quality: 52, mozjpeg: true })
      .toBuffer()

    return {
      buffer: jpegBuf,
      contentType: 'image/jpeg',
      filename: 'content.jpg',
    }
  } catch (err) {
    if (buf.length <= 1024 * 1024 && /image\/(png|jpe?g)/i.test(contentType)) {
      return {
        buffer: buf,
        contentType,
        filename: fallbackName,
      }
    }
    throw new Error(`正文图片处理失败: ${err.message}`)
  }
}

async function uploadBufferToWechatContentImage(token, buf, filename, contentType) {
  const form = new FormData()
  form.append('media', buf, { filename, contentType })

  const resp = await axios.post(
    'https://api.weixin.qq.com/cgi-bin/media/uploadimg',
    form,
    {
      params: { access_token: token },
      headers: form.getHeaders(),
      timeout: 15000,
    },
  )

  if (resp.data.errcode && resp.data.errcode !== 0) {
    logger.error(WECHAT, '上传正文图片失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
    throw new Error(`[${resp.data.errcode}] ${resp.data.errmsg}`)
  }
  if (!resp.data.url) throw new Error('微信未返回正文图片 URL')
  return resp.data.url
}

async function rewriteWechatContentImages(req, token, html) {
  if (typeof html !== 'string') return { html, rewritten: 0, failed: [] }

  const matches = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)]
  const miniProgramImageMatches = [...html.matchAll(/data-miniprogram-imageurl=["']([^"']+)["']/gi)]
  const generatedBackgroundMatches = html.match(
    /https:\/\/copilot-cn\.bytedance\.net\/api\/ide\/v1\/text_to_image\?prompt=[^&"'()\s<>]+(?:&amp;|&)image_size=(?:square_hd|square|portrait_4_3|portrait_16_9|landscape_4_3|landscape_16_9)/gi,
  ) || []
  const uniqueUrls = [...new Set([
    ...matches.map(match => match[1]),
    ...miniProgramImageMatches.map(match => match[1]),
    ...generatedBackgroundMatches,
    // 秀米的背景图、SVG 图片也已转存到本地，推送时一并上传至微信。
    ...(html.match(/(?:https?:\/\/[^/"'<>\s]+)?\/api\/images\/uploads\/[\w.-]+/gi) || []),
  ].filter(Boolean))]
  if (uniqueUrls.length === 0) return { html, rewritten: 0, failed: [] }

  let nextHtml = html
  let rewritten = 0
  const failed = []

  for (const imageUrl of uniqueUrls) {
    try {
      const normalizedUrl = normalizeImageSourceUrl(req, imageUrl)
      if (!normalizedUrl.startsWith('data:') && isWechatHostedImage(normalizedUrl)) continue
      const remote = await resolveImageSource(req, imageUrl)
      const prepared = await prepareWechatArticleImage(remote.buffer, remote.contentType)
      const wechatUrl = await uploadBufferToWechatContentImage(token, prepared.buffer, prepared.filename, prepared.contentType)
      nextHtml = nextHtml.split(imageUrl).join(wechatUrl)
      rewritten += 1
    } catch (err) {
      failed.push({ url: imageUrl, error: err.message })
      logger.warn(WECHAT, '正文图片上传失败，保留原始 URL', { url: imageUrl.slice(0, 120), error: err.message })
    }
  }

  return { html: nextHtml, rewritten, failed }
}

// ── GET /api/wechat/status ───────────────────────────────────────────────────
// 检查 Header 中的凭据是否已提供（不主动向微信验证，避免消耗调用次数）
router.get('/status', (req, res) => {
  const creds = getCredentials(req)
  const bound = !!creds
  logger.info(WECHAT, '状态查询', { bound, appId: creds?.appId || null })
  res.json({
    bound,
    appId: creds?.appId || null,
  })
})

// ── GET /api/wechat/account ──────────────────────────────────────────────────
router.get('/account', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据（X-Wx-AppId / X-Wx-AppSecret）' })

  try {
    logger.info(WECHAT, '获取账户信息', { appId: creds.appId })
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const { basicInfo, limited } = await fetchWechatAccountBasicInfo(token)
    if (limited) logger.warn(WECHAT, '账户接口权限不足 (48001)，标记为 limited', { appId: creds.appId })

    let fansCount = null
    let fansLimited = false
    try {
      const uResp = await axios.get('https://api.weixin.qq.com/cgi-bin/user/get', {
        params: { access_token: token, next_openid: '' },
        timeout: 8000,
      })
      if (uResp.data.errcode === 48001) {
        fansLimited = true
        logger.warn(WECHAT, '粉丝接口权限不足 (48001)', { appId: creds.appId })
      } else if (!uResp.data.errcode || uResp.data.errcode === 0) {
        fansCount = uResp.data.total ?? uResp.data.count ?? 0
      }
    } catch (error) {
      logger.warn(WECHAT, '获取粉丝数失败（不影响主流程）', { error: error.message })
    }

    const headImg = basicInfo?.head_img || basicInfo?.headimgurl || null
    const cleanHeadImg = headImg && headImg.trim() !== '' ? headImg : null

    logger.info(WECHAT, '账户信息获取成功', { appId: creds.appId, fansCount, limited })

    res.json({
      nickname: basicInfo?.nick_name || basicInfo?.nickname || creds.appId,
      headimgurl: cleanHeadImg,
      fans_count: fansCount,
      fans_limited: fansLimited,
      account_type: basicInfo?.service_type_info?.id === 2 ? 'service' : 'subscription',
      verify_type: basicInfo?.verify_type_info?.id ?? -1,
      qrcode_url: basicInfo?.qrcode_url || null,
      principal: basicInfo?.principal_name || null,
      limited,
    })
  } catch (err) {
    logger.error(WECHAT, '获取账户信息失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/drafts ───────────────────────────────────────────────────
router.get('/drafts', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const offset = parseInt(req.query.offset ?? '0', 10)
    const count = Math.min(parseInt(req.query.count ?? '10', 10), 20)

    logger.info(WECHAT, '获取草稿列表', { appId: creds.appId, offset, count })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/batchget',
      { offset, count, no_content: 0 },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '微信草稿列表接口返回错误', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    const items = (resp.data.item ?? []).map(item => {
      const first = item.content?.news_item?.[0] ?? {}
      return {
        media_id: item.media_id,
        update_time: item.update_time,
        title: first.title ?? '（无标题）',
        digest: first.digest ?? '',
        thumb_url: first.thumb_url ?? null,
        url: first.url ?? null,
        count: item.content?.news_item?.length ?? 1,
      }
    })

    logger.info(WECHAT, '草稿列表获取成功', { total: resp.data.total_count ?? 0, returned: items.length })
    res.json({
      total_count: resp.data.total_count ?? 0,
      item_count: resp.data.item_count ?? items.length,
      items,
    })
  } catch (err) {
    logger.error(WECHAT, '获取草稿列表失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── 运行时生成白色 PNG（无外部依赖）────────────────────────────────────────────
function createWhitePng(width = 900, height = 383) {
  const crcTable = (() => {
    const t = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
      t[i] = c >>> 0
    }
    return t
  })()
  const crc32 = (buf) => {
    let c = 0xFFFFFFFF
    for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8)
    return (c ^ 0xFFFFFFFF) >>> 0
  }
  const chunk = (type, data) => {
    const tBuf = Buffer.from(type, 'ascii')
    const tData = Buffer.concat([tBuf, data])
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tData))
    return Buffer.concat([len, tData, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.alloc(1 + width * 3, 0xFF)
  row[0] = 0x00
  const rawData = Buffer.concat(Array.from({ length: height }, () => row))
  const idat = zlib.deflateSync(rawData)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * 把图片 Buffer 上传为微信永久素材，返回 media_id。
 */
async function uploadBufferToWechat(token, buf, filename, contentType) {
  const form = new FormData()
  form.append('media', buf, { filename, contentType })

  const upResp = await axios.post(
    'https://api.weixin.qq.com/cgi-bin/material/add_material',
    form,
    {
      params: { access_token: token, type: 'image' },
      headers: form.getHeaders(),
      timeout: 15000,
    },
  )

  if (upResp.data.errcode && upResp.data.errcode !== 0) {
    logger.error(WECHAT, '上传永久素材失败', { errcode: upResp.data.errcode, errmsg: upResp.data.errmsg })
    throw new Error(`[${upResp.data.errcode}] ${upResp.data.errmsg}`)
  }
  logger.debug(WECHAT, '永久素材上传成功', { filename, mediaId: upResp.data.media_id })
  return upResp.data.media_id
}

/**
 * 获取默认封面 media_id（按 appId 内存缓存，服务重启后重新上传）
 */
const _defaultThumbCache = new Map()  // Map<appId, media_id>

async function getDefaultThumbMediaId(appId, token) {
  const cached = _defaultThumbCache.get(appId)
  if (cached) return cached

  logger.info(WECHAT, '上传默认封面素材', { appId })
  const buf = createWhitePng()
  const mediaId = await uploadBufferToWechat(token, buf, 'blank_thumb.png', 'image/png')
  _defaultThumbCache.set(appId, mediaId)
  logger.info(WECHAT, '默认封面素材已上传', { appId, mediaId })
  return mediaId
}

async function prepareWechatCoverImage(buf, contentType = 'image/jpeg') {
  try {
    let width = 1440
    let quality = 86
    for (let i = 0; i < 4; i++) {
      const outBuf = await sharp(buf, { animated: false, limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer()
      if (outBuf.length <= 1024 * 1024) {
        return { buffer: outBuf, contentType: 'image/jpeg', filename: 'thumb.jpg' }
      }
      width = Math.max(900, width - 180)
      quality = Math.max(56, quality - 10)
    }
    const fallbackBuf = await sharp(buf, { animated: false, limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 900, withoutEnlargement: true })
      .jpeg({ quality: 52, mozjpeg: true })
      .toBuffer()
    return { buffer: fallbackBuf, contentType: 'image/jpeg', filename: 'thumb.jpg' }
  } catch (err) {
    const ext = contentType.includes('png') ? 'png'
      : contentType.includes('gif') ? 'gif'
        : 'jpg'
    if (buf.length <= 2 * 1024 * 1024 && /image\/(png|jpe?g|gif)/i.test(contentType)) {
      return { buffer: buf, contentType, filename: `thumb.${ext}` }
    }
    throw new Error(`封面图片处理失败: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// ── POST /api/wechat/upload-thumb ───────────────────────────────────────────
router.post('/upload-thumb', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  const { url } = req.body
  if (!url) return res.status(400).json({ error: '缺少 url 参数' })

  try {
    logger.info(WECHAT, '上传封面图', { appId: creds.appId, url: url.slice(0, 80) })
    const token = await getAccessToken(creds.appId, creds.appSecret)

    const imgResp = await resolveImageSource(req, url, { maxBytes: 15 * 1024 * 1024 })
    const prepared = await prepareWechatCoverImage(imgResp.buffer, imgResp.contentType || 'image/jpeg')

    const mediaId = await uploadBufferToWechat(
      token,
      prepared.buffer,
      prepared.filename,
      prepared.contentType,
    )

    logger.info(WECHAT, '封面图上传成功', { mediaId, contentType: prepared.contentType, bytes: prepared.buffer.length })
    res.json({ media_id: mediaId })
  } catch (err) {
    logger.error(WECHAT, '封面图上传失败', { error: err.message })
    res.status(500).json({ error: `封面图片上传失败: ${err.message}` })
  }
})

// ── POST /api/wechat/draft ───────────────────────────────────────────────────
router.post('/draft', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  const {
    article_type,
    title,
    author,
    digest,
    content,
    content_source_url,
    thumb_media_id,
    need_open_comment = 1,
    only_fans_can_comment = 0,
    pic_crop_235_1,
    pic_crop_1_1,
    image_info,
    cover_info,
    product_info,
  } = req.body ?? {}

  const normalizedArticleType = normalizeWechatArticleType(article_type)
  const normalizedTitle = truncateWechatText(title, 32)
  const rawContent = typeof content === 'string' ? content : ''
  const normalizedContent = rawContent.trim()
  const isSheetDraft = rawContent.startsWith('<section class="wx-sheet-draft"><img ')
  const normalizedDigest = truncateWechatText(digest || normalizedTitle, 120)
  const normalizedSourceUrl = truncateWechatText(content_source_url, 1024)
  const normalizedNeedOpenComment = normalizeWechatFlag(need_open_comment, 1)
  const normalizedOnlyFansCanComment = normalizedNeedOpenComment
    ? normalizeWechatFlag(only_fans_can_comment, 0)
    : 0
  const normalizedCrop235 = truncateWechatText(pic_crop_235_1, 64)
  const normalizedCrop11 = truncateWechatText(pic_crop_1_1, 64)

  if (!normalizedTitle || !normalizedContent) {
    logger.warn(WECHAT, '新增草稿参数缺失', { hasTitle: !!normalizedTitle, hasContent: !!normalizedContent })
    return res.status(400).json({ error: '标题和内容不能为空' })
  }

  let articlePath
  let receipt
  let submitted = false
  if (req.body.articleId !== undefined) {
    try {
      const files = resolveArticleFiles(req.user.id, req.body.articleId)
      articlePath = files.article
      const saved = readArticleContent(articlePath)
      // 独立 HTML 可以是唯一正文。仅对本账号已经保存标题的文章放行，并继续校对原稿版本。
      const hasSource = saved.article.trim() || (isSheetDraft && req.body.templateId === 'h5-custom' && hasSavedArticleTitle(files.title))
      if (!hasSource || saved.article !== req.body.sourceArticle) return res.status(409).json({ error: '正文已变化或尚未保存，请返回编辑器保存后再推送' })
      if (activeDrafts.has(articlePath)) return res.status(409).json({ error: '正在推送，请稍候再查看结果' })
      const workflow = readArticleWorkflow(articlePath, saved)
      receipt = {
        status: 'sending', at: new Date().toISOString(), accountId: creds.appId,
        title: normalizedTitle, sourceHash: draftFingerprint(creds.appId, saved.article),
        fingerprint: draftFingerprint(creds.appId, {
          title: normalizedTitle, content: rawContent, digest: normalizedDigest,
          templateId: req.body.templateId, coverImageUrl: req.body.coverImageUrl,
        }),
      }
      const previous = workflow.draftReceipt
      if (previous && ['sending', 'unknown'].includes(previous.status)) {
        return res.status(409).json({ error: '上次推送结果尚未确认，请先在微信草稿箱核对，再填写草稿 media_id 确认结果' })
      }
      if (previous?.status === 'succeeded' && previous.fingerprint === receipt.fingerprint) {
        recordArticleWorkflowEvent({ articlePath, content: saved, event: 'wechat_draft_pushed', at: previous.at, metadata: { templateId: req.body.templateId } })
        try {
          markArticleCalendarPublished({ userId: req.user.id, articleId: req.body.articleId, title: normalizedTitle, date: previous.at, platform: 'wechat', note: '已推送至微信草稿箱' })
        } catch { /* 日历同步失败不影响推送结果 */ }
        return res.json({ success: true, media_id: previous.mediaId, reused: true })
      }
      workflow.draftReceipt = receipt
      saveArticleWorkflow(articlePath, workflow)
      activeDrafts.add(articlePath)
    } catch {
      return res.status(400).json({ error: '无法读取文章或保存推送记录，请先保存正文' })
    }
  }
  const persistReceipt = (status, mediaId, message) => {
    if (!articlePath || !receipt) return
    const saved = readArticleContent(articlePath)
    const workflow = readArticleWorkflow(articlePath, saved)
    workflow.draftReceipt = { ...receipt, status, ...(mediaId ? { mediaId } : {}), ...(message ? { message } : {}) }
    saveArticleWorkflow(articlePath, workflow)
    if (status === 'succeeded') {
      const next = recordArticleWorkflowEvent({ articlePath, content: saved, event: 'wechat_draft_pushed', metadata: { templateId: req.body.templateId } })
      if (receipt.sourceHash !== draftFingerprint(creds.appId, saved.article)) {
        delete next.wechatDraftAt
        next.currentStage = next.lastReviewedAt ? 'ready' : 'review'
        saveArticleWorkflow(articlePath, next)
      }
      try {
        markArticleCalendarPublished({ userId: req.user.id, articleId: req.body.articleId, title: normalizedTitle, platform: 'wechat', note: '已推送至微信草稿箱' })
      } catch { /* 日历同步失败不影响推送结果 */ }
    }
  }
  const submitDraft = async (token) => {
    let finalThumbId = thumb_media_id
    if (normalizedArticleType === 'news' && !finalThumbId) {
      try {
        finalThumbId = await getDefaultThumbMediaId(creds.appId, token)
      } catch (thumbErr) {
        logger.warn(WECHAT, '默认封面上传失败，尝试无封面推送', { error: thumbErr.message })
      }
    }

    let currentAccountName = truncateWechatAuthor(author, 16)
    if (!currentAccountName) {
      try {
        const { basicInfo, limited } = await fetchWechatAccountBasicInfo(token)
        currentAccountName = pickWechatAuthorName(basicInfo, creds.appId)
        if (limited) {
          logger.warn(WECHAT, '草稿默认作者回退为 appId，账户信息接口权限不足', { appId: creds.appId })
        }
      } catch (accountErr) {
        currentAccountName = pickWechatAuthorName(null, creds.appId)
        logger.warn(WECHAT, '获取公众号昵称失败，草稿作者回退为 appId', { appId: creds.appId, error: accountErr.message })
      }
    }

    const rewrittenContent = normalizedArticleType === 'news'
      ? await rewriteWechatContentImages(req, token, rawContent)
      : { html: rawContent, rewritten: 0, failed: [] }

    // 切片承载整段正文，缺一张就会缺内容。转存失败时保留重试机会，不提交残缺的草稿。
    if (rewrittenContent.failed.length && isSheetDraft) {
      throw new Error(`有 ${rewrittenContent.failed.length} 张正文切片未转存成功，请重试`)
    }

    const article = {
      article_type: normalizedArticleType,
      title: normalizedTitle,
      author: currentAccountName,
      content: rewrittenContent.html,
      need_open_comment: normalizedNeedOpenComment,
      only_fans_can_comment: normalizedOnlyFansCanComment,
    }

    if (normalizedArticleType === 'news') {
      article.digest = normalizedDigest
      if (normalizedSourceUrl) article.content_source_url = normalizedSourceUrl
      if (finalThumbId) article.thumb_media_id = finalThumbId
      if (normalizedCrop235) article.pic_crop_235_1 = normalizedCrop235
      if (normalizedCrop11) article.pic_crop_1_1 = normalizedCrop11
    }

    if (normalizedArticleType === 'newspic') {
      article.image_info = image_info
      if (cover_info) article.cover_info = cover_info
      if (product_info) article.product_info = product_info
    }

    submitted = true
    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      { articles: [article] },
      { params: { access_token: token }, timeout: 15000 },
    )
    return { resp, rewrittenContent }
  }

  try {
    logger.info(WECHAT, '新增草稿', {
      appId: creds.appId,
      articleType: normalizedArticleType,
      title: normalizedTitle.slice(0, 20),
      digest: normalizedDigest.slice(0, 20),
      hasThumb: !!thumb_media_id,
      openComment: !!normalizedNeedOpenComment,
      fansOnlyComment: !!normalizedOnlyFansCanComment,
    })
    let token = await getAccessToken(creds.appId, creds.appSecret)
    let { resp, rewrittenContent } = await submitDraft(token)

    if (resp.data.errcode === 40001) {
      submitted = false
      logger.warn(WECHAT, '收到 40001，强制刷新 token 后重试', { appId: creds.appId })
      invalidateToken(creds.appId)
      token = await getAccessToken(creds.appId, creds.appSecret, { forceRefresh: true })
      ;({ resp, rewrittenContent } = await submitDraft(token))
    }

    if (resp.data.errcode && resp.data.errcode !== 0) {
      submitted = false
      persistReceipt('failed', undefined, `微信拒绝请求：${resp.data.errcode}`)
      logger.error(WECHAT, '推送草稿失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `推送失败: [${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    if (typeof resp.data.media_id !== 'string' || !resp.data.media_id) throw new Error('微信未返回草稿回执，请核对草稿箱')
    persistReceipt('succeeded', resp.data.media_id)
    if (!articlePath) {
      try {
        markArticleCalendarPublished({
          userId: req.user.id,
          title: normalizedTitle,
          platform: 'wechat',
          note: '已推送至微信草稿箱',
        })
      } catch { /* 日历同步失败不影响推送结果 */ }
    }
    logger.info(WECHAT, '草稿新增成功', { mediaId: resp.data.media_id })
    res.json({
      success: true,
      media_id: resp.data.media_id,
      rewritten_images: rewrittenContent.rewritten,
      failed_images: rewrittenContent.failed,
    })
  } catch (err) {
    try { persistReceipt(submitted ? 'unknown' : 'failed', undefined, submitted ? '请求已发出，结果未确认，请核对微信草稿箱' : '准备推送失败，可重试') }
    catch { logger.error(WECHAT, '推送回执保存失败', { articleId: req.body.articleId }) }
    logger.error(WECHAT, '新增草稿失败', { error: err.message })
    res.status(500).json({ error: submitted ? '推送结果未确认，请先核对微信草稿箱，避免重复推送' : err.message })
  } finally {
    if (articlePath) activeDrafts.delete(articlePath)
  }
})

// A recovery confirmation performs only draft/get; it never creates a new draft.
router.post('/draft/confirm', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(400).json({ error: '请先绑定公众号' })
  try {
    const articlePath = resolveArticleFiles(req.user.id, req.body?.articleId).article
    if (activeDrafts.has(articlePath)) return res.status(409).json({ error: '推送仍在进行，请稍后核对' })
    const content = readArticleContent(articlePath)
    const workflow = readArticleWorkflow(articlePath, content)
    const receipt = workflow.draftReceipt
    if (!receipt || receipt.accountId !== creds.appId || !['unknown', 'sending'].includes(receipt.status)) return res.status(409).json({ error: '当前没有待确认的推送' })
    if (req.body.confirmedAbsent === true) {
      workflow.draftReceipt = { ...receipt, status: 'failed', message: '用户已在微信草稿箱核对，确认未生成草稿' }
      saveArticleWorkflow(articlePath, workflow)
      return res.json(workflow)
    }
    const mediaId = req.body.mediaId
    if (typeof mediaId !== 'string' || !mediaId || mediaId.length > 256) return res.status(400).json({ error: '请填写微信草稿的 media_id' })
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const result = await axios.post('https://api.weixin.qq.com/cgi-bin/draft/get', { media_id: mediaId }, { params: { access_token: token }, timeout: 10000 })
    if (result.data.errcode || !result.data.news_item?.some(item => item.title === receipt.title)) return res.status(400).json({ error: '该公众号未找到同标题草稿，请重新核对' })
    workflow.draftReceipt = { ...receipt, status: 'succeeded', mediaId }
    saveArticleWorkflow(articlePath, workflow)
    const confirmed = recordArticleWorkflowEvent({ articlePath, content, event: 'wechat_draft_pushed', at: receipt.at })
    if (receipt.sourceHash !== draftFingerprint(creds.appId, content.article)) {
      delete confirmed.wechatDraftAt
      confirmed.currentStage = confirmed.lastReviewedAt ? 'ready' : 'review'
      saveArticleWorkflow(articlePath, confirmed)
    }
    try {
      markArticleCalendarPublished({
        userId: req.user.id,
        articleId: typeof req.body?.articleId === 'string' ? req.body.articleId : undefined,
        title: receipt.title,
        date: receipt.at,
        platform: 'wechat',
        note: '已推送至微信草稿箱',
      })
    } catch { /* 日历同步失败不影响核对结果 */ }
    res.json(confirmed)
  } catch {
    res.status(400).json({ error: '草稿核对失败，保留待确认状态，请稍后重试' })
  }
})

// ── GET /api/wechat/token（调试用）───────────────────────────────────────────
router.get('/token', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const now = Math.floor(Date.now() / 1000)
    const cached = _tokenCache.get(creds.appId)
    logger.debug(WECHAT, '调试 token 查询', { appId: creds.appId, expiresIn: (cached?.exp ?? 0) - now })
    res.json({ token: token.slice(0, 16) + '...', expires_in: (cached?.exp ?? 0) - now })
  } catch (err) {
    logger.error(WECHAT, '调试 token 查询失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/draft/:mediaId ───────────────────────────────────────────
router.get('/draft/:mediaId', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const { mediaId } = req.params

    logger.info(WECHAT, '获取草稿详情', { appId: creds.appId, mediaId })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/get',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '获取草稿详情失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    const first = resp.data.news_item?.[0] ?? {}
    logger.info(WECHAT, '草稿详情获取成功', { mediaId, title: first.title ?? '' })
    res.json({
      title: first.title ?? '',
      content: first.content ?? '',
      digest: first.digest ?? '',
      thumb_url: first.thumb_url ?? null,
    })
  } catch (err) {
    logger.error(WECHAT, '获取草稿详情失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── DELETE /api/wechat/draft/:mediaId ────────────────────────────────────────
router.delete('/draft/:mediaId', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const { mediaId } = req.params

    logger.info(WECHAT, '删除草稿', { appId: creds.appId, mediaId })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/delete',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '删除草稿失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    logger.info(WECHAT, '草稿删除成功', { mediaId })
    res.json({ success: true })
  } catch (err) {
    logger.error(WECHAT, '删除草稿失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── POST /api/wechat/draft/:mediaId/publish ──────────────────────────────────
router.post('/draft/:mediaId/publish', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  const rawCookies = req.body?.cookies
  const useServerSession = req.body?.useServerSession === true
  if (rawCookies !== undefined || useServerSession) {
    let browserCookies
    let usingHostedSession = false
    if (rawCookies !== undefined) {
      try {
        browserCookies = parseWechatCookieJson(rawCookies)
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Cookie JSON 格式不正确' })
      }
    } else {
      const hosted = getDecryptedWechatSessionCookies(req.user.id)
      if (!hosted || hosted.length === 0) {
        return res.status(400).json({ error: '尚未连接微信后台会话，请前往账号页微信扫码连接' })
      }
      browserCookies = hosted
      usingHostedSession = true
    }
    const index = Number(req.body?.index)
    if (!Number.isSafeInteger(index) || index < 0 || index > 499) {
      return res.status(400).json({ error: '草稿位置无效，请刷新草稿箱后重试' })
    }
    const publishKey = `${req.user.id}:${creds.appId}`
    if (activeWechatPublishes.has(publishKey)) {
      return res.status(409).json({ error: '该公众号正在执行发布，请等待当前操作完成' })
    }
    activeWechatPublishes.add(publishKey)
    try {
      const token = await getAccessToken(creds.appId, creds.appSecret)
      const targetResponse = await axios.post(
        'https://api.weixin.qq.com/cgi-bin/draft/batchget',
        { offset: index, count: 1, no_content: 1 },
        { params: { access_token: token }, timeout: 10000 },
      )
      if (targetResponse.data.errcode && targetResponse.data.errcode !== 0) {
        return res.status(400).json({
          error: `[${targetResponse.data.errcode}] ${targetResponse.data.errmsg}`,
          errcode: targetResponse.data.errcode,
        })
      }
      const target = targetResponse.data.item?.[0]
      const first = target?.content?.news_item?.[0]
      if (!target || target.media_id !== req.params.mediaId || !first?.title) {
        return res.status(409).json({ error: '草稿列表已经变化，请刷新后重新选择' })
      }
      const result = await publishWechatDraftInBrowser({
        cookies: browserCookies,
        target: { title: first.title, index },
        options: req.body?.options,
        accountKey: req.user.id,
        onRefreshedCookies: usingHostedSession
          ? freshCookies => {
            mergeRefreshedWechatCookies(req.user.id, freshCookies, {
              touchKeepAlive: true,
              touchUsed: true,
            })
          }
          : undefined,
      })
      logger.info(WECHAT, '浏览器发布草稿已确认', {
        appId: creds.appId,
        mediaId: req.params.mediaId,
        status: result.status,
        evidenceCount: result.evidence.length,
      })
      try {
        markArticleCalendarPublished({ userId: req.user.id, title: result.title || first.title, platform: 'wechat', note: '已通过公众号发布' })
      } catch { /* 日历同步失败不影响发布结果 */ }
      return res.json({
        success: true,
        status: result.status,
        title: result.title,
        evidence_count: result.evidence.length,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : '微信后台自动发布失败'
      const unknown = err instanceof WechatPublishOutcomeUnknownError
      if (usingHostedSession && /Cookie 已失效|登录态取得 token|未登录/.test(message)) {
        markWechatSessionExpired(req.user.id, '微信后台会话已过期，请前往账号页重新扫码连接')
      }
      logger.error(WECHAT, '浏览器发布草稿失败', {
        mediaId: req.params.mediaId,
        outcomeUnknown: unknown,
        error: message,
      })
      return res.status(unknown ? 409 : 500).json({ error: message, outcome_unknown: unknown })
    } finally {
      activeWechatPublishes.delete(publishKey)
    }
  }

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const { mediaId } = req.params

    logger.info(WECHAT, '发布草稿', { appId: creds.appId, mediaId })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/freepublish/submit',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 15000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.error(WECHAT, '发布草稿失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    logger.info(WECHAT, '草稿发布成功', { mediaId, publishId: resp.data.publish_id })
    try {
      markArticleCalendarPublished({ userId: req.user.id, articleId: req.body?.articleId, title: req.body?.title, platform: 'wechat', note: '已通过公众号发布' })
    } catch { /* 日历同步失败不影响发布结果 */ }
    res.json({ success: true, publish_id: resp.data.publish_id })
  } catch (err) {
    logger.error(WECHAT, '发布草稿失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/published ─────────────────────────────────────────────────
router.get('/published', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const offset = parseInt(req.query.offset ?? '0', 10)
    const count = Math.min(parseInt(req.query.count ?? '10', 10), 20)

    logger.info(WECHAT, '获取已发布列表', { appId: creds.appId, offset, count })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/freepublish/batchget',
      { offset, count, no_content: 1 },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '获取已发布列表失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    const items = (resp.data.item ?? []).map(item => {
      const first = item.content?.news_item?.[0] ?? {}
      return {
        article_id: item.article_id,
        update_time: item.update_time,
        title: first.title ?? '（无标题）',
        digest: first.digest ?? '',
        thumb_url: first.thumb_url ?? null,
        url: first.url ?? null,
        count: item.content?.news_item?.length ?? 1,
      }
    })

    logger.info(WECHAT, '已发布列表获取成功', { total: resp.data.total_count ?? 0, returned: items.length })
    res.json({
      total_count: resp.data.total_count ?? 0,
      item_count: resp.data.item_count ?? items.length,
      items,
    })
  } catch (err) {
    logger.error(WECHAT, '获取已发布列表失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/materials ─────────────────────────────────────────────────
router.get('/materials', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const type = normalizeWechatMaterialType(req.query.type)
    const offset = parseInt(req.query.offset ?? '0', 10)
    const count = Math.min(parseInt(req.query.count ?? '20', 10), 20)

    logger.info(WECHAT, '获取素材列表', { appId: creds.appId, type, offset, count })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/material/batchget_material',
      { type, offset, count },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '获取素材列表失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    logger.info(WECHAT, '素材列表获取成功', { type, total: resp.data.total_count ?? 0, returned: resp.data.item_count ?? 0 })
    res.json({
      total_count: resp.data.total_count ?? 0,
      item_count: resp.data.item_count ?? 0,
      items: resp.data.item ?? [],
    })
  } catch (err) {
    logger.error(WECHAT, '获取素材列表失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/material/:mediaId ─────────────────────────────────────────
router.get('/material/:mediaId', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const type = normalizeWechatMaterialType(req.query.type)
    const { mediaId } = req.params

    logger.info(WECHAT, '获取素材详情', { appId: creds.appId, mediaId, type })

    const responseType = type === 'image' || type === 'voice' ? 'arraybuffer' : 'json'
    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/material/get_material',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 15000, responseType },
    )

    if (responseType === 'json') {
      if (resp.data.errcode && resp.data.errcode !== 0) {
        logger.warn(WECHAT, '获取素材详情失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg, mediaId, type })
        return res.status(400).json({
          error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
          errcode: resp.data.errcode,
        })
      }

      return res.json({
        media_id: mediaId,
        type,
        ...resp.data,
      })
    }

    const contentType = resp.headers['content-type'] || (type === 'voice' ? 'audio/mpeg' : 'image/jpeg')
    return res.json({
      media_id: mediaId,
      type,
      content_type: contentType,
      size: Buffer.byteLength(resp.data),
      file_url: `/api/wechat/material/${mediaId}/file?type=${type}`,
    })
  } catch (err) {
    logger.error(WECHAT, '获取素材详情失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/material/:mediaId/file ────────────────────────────────────
router.get('/material/:mediaId/file', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const type = normalizeWechatMaterialType(req.query.type)
    const { mediaId } = req.params

    if (type !== 'image' && type !== 'voice') {
      return res.status(400).json({ error: '仅图片和音频素材支持文件直出' })
    }

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/material/get_material',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 15000, responseType: 'arraybuffer' },
    )

    res.setHeader('Content-Type', resp.headers['content-type'] || (type === 'voice' ? 'audio/mpeg' : 'image/jpeg'))
    res.setHeader('Cache-Control', 'private, max-age=300')
    res.send(resp.data)
  } catch (err) {
    logger.error(WECHAT, '素材文件直出失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── POST /api/wechat/material/upload ──────────────────────────────────────────
router.post('/material/upload', wechatUpload.single('media'), async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })
  if (!req.file) return res.status(400).json({ error: '未收到素材文件' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const type = normalizeWechatMaterialType(req.body?.type, { allowThumb: true })
    const title = truncateWechatText(req.body?.title, 64)
    const introduction = truncateWechatText(req.body?.introduction, 120)

    const form = new FormData()
    form.append('media', req.file.buffer, {
      filename: buildSafeWechatFilename(req.file.originalname, `wechat_${type}`),
      contentType: req.file.mimetype || 'application/octet-stream',
    })
    if (type === 'video' && (title || introduction)) {
      form.append('description', JSON.stringify({ title, introduction }))
    }

    logger.info(WECHAT, '上传永久素材', { appId: creds.appId, type, filename: req.file.originalname, size: req.file.size })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/material/add_material',
      form,
      {
        params: { access_token: token, type },
        headers: form.getHeaders(),
        timeout: 20000,
      },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '上传永久素材失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    res.json({
      success: true,
      type,
      media_id: resp.data.media_id,
      url: resp.data.url || null,
      name: req.file.originalname,
    })
  } catch (err) {
    logger.error(WECHAT, '上传永久素材失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── POST /api/wechat/content-image/upload ─────────────────────────────────────
router.post('/content-image/upload', wechatUpload.single('media'), async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })
  if (!req.file) return res.status(400).json({ error: '未收到图片文件' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const prepared = await prepareWechatArticleImage(req.file.buffer, req.file.mimetype)
    const imageUrl = await uploadBufferToWechatContentImage(
      token,
      prepared.buffer,
      buildSafeWechatFilename(req.file.originalname, 'content_image', prepared.filename.endsWith('.png') ? '.png' : '.jpg'),
      prepared.contentType,
    )

    res.json({
      success: true,
      url: imageUrl,
    })
  } catch (err) {
    logger.error(WECHAT, '上传正文图片失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── DELETE /api/wechat/material/:mediaId ─────────────────────────────────────
router.delete('/material/:mediaId', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const { mediaId } = req.params

    logger.info(WECHAT, '删除素材', { appId: creds.appId, mediaId })

    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/material/del_material',
      { media_id: mediaId },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '删除素材失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    logger.info(WECHAT, '素材删除成功', { mediaId })
    res.json({ success: true })
  } catch (err) {
    logger.error(WECHAT, '删除素材失败', { mediaId: req.params.mediaId, error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET /api/wechat/article-stats ────────────────────────────────────────────
router.get('/article-stats', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)

    const now = new Date()
    const endD = req.query.end_date ?? now.toISOString().slice(0, 10)
    const startD = req.query.begin_date ?? (() => {
      const d = new Date(now); d.setDate(d.getDate() - 6); return d.toISOString().slice(0, 10)
    })()

    logger.info(WECHAT, '获取文章阅读统计', { appId: creds.appId, beginDate: startD, endDate: endD })

    const resp = await axios.post(
      'https://api.weixin.qq.com/datacube/getarticleread',
      { begin_date: startD, end_date: endD },
      { params: { access_token: token }, timeout: 10000 },
    )

    if (resp.data.errcode && resp.data.errcode !== 0) {
      logger.warn(WECHAT, '获取文章统计失败', { errcode: resp.data.errcode, errmsg: resp.data.errmsg })
      return res.status(400).json({
        error: `[${resp.data.errcode}] ${resp.data.errmsg}`,
        errcode: resp.data.errcode,
      })
    }

    const byArticle = {}
    for (const row of (resp.data.list ?? [])) {
      const key = row.msgid ?? row.title
      if (!byArticle[key]) {
        byArticle[key] = {
          title: row.title ?? '',
          url: row.ori_url ?? null,
          read_num: 0,
          share_num: 0,
          date: row.ref_date ?? '',
        }
      }
      byArticle[key].read_num += row.int_page_read_count ?? 0
      byArticle[key].share_num += row.share_count ?? 0
    }

    const articles = Object.values(byArticle).sort((a, b) => b.read_num - a.read_num)
    logger.info(WECHAT, '文章统计获取成功', { articlesCount: articles.length, beginDate: startD, endDate: endD })

    res.json({
      begin_date: startD,
      end_date: endD,
      list: resp.data.list ?? [],
      articles,
    })
  } catch (err) {
    logger.error(WECHAT, '获取文章统计失败', { error: err.message })
    res.status(500).json({ error: err.message })
  }
})

// ── GET / PUT /api/wechat/publish-config（公众号默认发布与互动配置） ─────────
router.get('/publish-config', (req, res) => {
  const raw = getSetting(`wechat_publish_config:${req.user.id}`)
  const parsed = wechatPublishConfigSchema.safeParse(raw ?? {})
  res.json(parsed.success ? parsed.data : { ...DEFAULT_WECHAT_PUBLISH_CONFIG })
})

router.put('/publish-config', (req, res) => {
  const parsed = wechatPublishConfigSchema.safeParse(req.body ?? {})
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || '公众号发布配置格式不正确' })
  }
  setSetting(`wechat_publish_config:${req.user.id}`, parsed.data)
  res.json(parsed.data)
})

// ── POST /api/wechat/newspic/compose（RAG + AI 润色小绿书 / 公众号图文文案） ─
router.post('/newspic/compose', async (req, res) => {
  const topic = String(req.body?.topic || '').trim()
  const rawNotes = String(req.body?.rawNotes || '').trim()
  const imageCount = Math.max(1, Math.min(20, Number(req.body?.imageCount) || 3))
  if (!topic && !rawNotes) {
    return res.status(400).json({ error: '请先输入图文主题或素材要点' })
  }
  const cfg = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: req.body?.aiConfig })
  let ragContext = ''
  let ragUsedCount = 0
  try {
    const hits = await retrieveRelevant(`${topic} ${rawNotes}`.slice(0, 260), {
      topK: 3,
      aiConfig: cfg,
      userId: req.user.id,
      scoreThreshold: 0.32,
    })
    ragUsedCount = hits.length
    if (hits.length > 0) {
      ragContext = hits.map((h, i) => `${i + 1}. 《${h.articleTitle || h.articleId}》：${h.content.slice(0, 140)}`).join('\n')
    }
  } catch {
    // RAG 降级跳过
  }

  if (!hasArticleApiKey(cfg)) {
    return res.json({
      title: (topic || rawNotes.slice(0, 24)).slice(0, 32),
      content: rawNotes || `围绕「${topic}」整理了 ${imageCount} 张实拍/图解，欢迎在评论区交流你的看法。`,
      tags: topic ? [topic.slice(0, 12)] : ['图文分享'],
      ragUsedCount,
    })
  }

  try {
    const { complete } = createArticleModel(cfg)
    const prompt = [
      '你是公众号「小绿书 / 图片消息」编辑，请写一段真诚、有信息量、适合配图滑动阅读的短图文。',
      `配图数量：${imageCount} 张`,
      topic ? `主题：${topic}` : '',
      rawNotes ? `用户素材：${rawNotes}` : '',
      ragContext ? `创作者 RAG 知识库参考（保持同一口吻与观点连续性）：\n${ragContext}` : '',
      '严格输出 JSON（不要代码块）：{ "title": "<=30字标题", "content": "200-450字纯文本短正文（分段清晰，可用 #话题标签）", "tags": ["标签1","标签2"] }',
    ].filter(Boolean).join('\n')
    const reply = await complete({
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.6,
      stream: false,
    })
    const rawText = String(reply.data.choices?.[0]?.message?.content || '')
    const match = rawText.match(/\{[\s\S]*\}/)
    if (match) {
      const parsed = JSON.parse(match[0]) as Record<string, unknown>
      return res.json({
        title: String(parsed.title || topic || '图文分享').slice(0, 64),
        content: String(parsed.content || rawNotes).slice(0, 2000),
        tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).slice(0, 5) : [],
        ragUsedCount,
      })
    }
    res.json({ title: topic || '图文分享', content: rawText.trim() || rawNotes, tags: [], ragUsedCount })
  } catch (err) {
    logger.warn(WECHAT, 'RAG 图文文案润色失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: '图文文案润色失败，请稍后重试' })
  }
})

// ── POST /api/wechat/newspic/draft（推送公众号「发图文 / 小绿书」草稿） ───────
router.post('/newspic/draft', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '请先在「账号与资产」中配置公众号 AppID 和 AppSecret' })
  const title = String(req.body?.title || '').trim()
  const content = String(req.body?.content || '').trim()
  const imageMediaIds = Array.isArray(req.body?.imageMediaIds)
    ? req.body.imageMediaIds.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 20)
    : []
  if (!title) return res.status(400).json({ error: '请填写图文标题' })
  if (imageMediaIds.length === 0) return res.status(400).json({ error: '请至少选择或上传 1 张图片素材' })

  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const article = {
      article_type: 'newspic',
      title: title.slice(0, 64),
      content: content.slice(0, 2000),
      need_open_comment: req.body?.needOpenComment === false ? 0 : 1,
      only_fans_can_comment: req.body?.onlyFansCanComment ? 1 : 0,
      image_info: {
        image_list: imageMediaIds.map((id: string) => ({ image_media_id: id })),
      },
    }
    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      { articles: [article] },
      { params: { access_token: token }, timeout: 20000 },
    )
    if (resp.data.errcode && resp.data.errcode !== 0) {
      return res.status(400).json({ error: `[${resp.data.errcode}] ${resp.data.errmsg}` })
    }
    logger.info(WECHAT, '小绿书/图文草稿推送成功', { mediaId: resp.data.media_id, imageCount: imageMediaIds.length })
    res.json({ mediaId: resp.data.media_id, imageCount: imageMediaIds.length })
  } catch (err) {
    logger.error(WECHAT, '推送小绿书/图文草稿失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: err instanceof Error ? err.message : '推送图文草稿失败' })
  }
})

// ── PUT /api/wechat/draft/:mediaId（原地更新已有微信草稿） ────────────────────
router.put('/draft/:mediaId', async (req, res) => {
  const creds = getCredentials(req)
  if (!creds) return res.status(401).json({ error: '未提供公众号凭据' })
  const mediaId = String(req.params.mediaId || '').trim()
  if (!mediaId) return res.status(400).json({ error: '缺少草稿 media_id' })
  try {
    const token = await getAccessToken(creds.appId, creds.appSecret)
    const resp = await axios.post(
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: mediaId,
        index: Number(req.body?.index) || 0,
        articles: req.body?.article ?? {},
      },
      { params: { access_token: token }, timeout: 20000 },
    )
    if (resp.data.errcode && resp.data.errcode !== 0) {
      return res.status(400).json({ error: `[${resp.data.errcode}] ${resp.data.errmsg}` })
    }
    res.json({ success: true, mediaId })
  } catch (err) {
    logger.error(WECHAT, '更新微信草稿失败', { mediaId, error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: err instanceof Error ? err.message : '更新草稿失败' })
  }
})

// ── POST /api/wechat/sync-history（一键拉取公众号已发布文章与草稿到本地文章库；无开发者权限时自动回退走扫码托管会话） ──
router.post('/sync-history', async (req, res) => {
  const creds = getCredentials(req)
  const hasHostedSession = Boolean(getDecryptedWechatSessionCookies(req.user.id)?.length)
  if (!creds && !hasHostedSession) {
    return res.status(401).json({ error: '请先在「账号与资产」中扫码托管微信公众号，或绑定 AppID / AppSecret' })
  }

  const includePublished = req.body?.includePublished !== false
  const includeDrafts = req.body?.includeDrafts !== false
  const perTypeLimit = Math.min(Math.max(1, Number(req.body?.limit) || 20), 40)

  try {
    const collected: HistoryArticleInput[] = []
    let fetchedPublished = 0
    let fetchedDrafts = 0
    const warnings: string[] = []
    let publishedFailedByApi = false

    let token: string | null = null
    if (creds) {
      try {
        token = await getAccessToken(creds.appId, creds.appSecret)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (hasHostedSession) {
          warnings.push(`开发者 API 受限（${msg}），已自动切换扫码托管会话拉取已发布文章`)
          publishedFailedByApi = true
        } else {
          return res.status(400).json({ error: msg })
        }
      }
    }

    const fetchBatch = async (
      endpoint: string,
      source: 'wechat_published' | 'wechat_draft',
      idField: 'article_id' | 'media_id',
    ): Promise<number> => {
      if (!token) return 0
      let fetched = 0
      let offset = 0
      while (fetched < perTypeLimit) {
        const count = Math.min(20, perTypeLimit - fetched)
        const resp = await axios.post(
          endpoint,
          { offset, count, no_content: 0 },
          { params: { access_token: token }, timeout: 15000 },
        )
        if (resp.data?.errcode && resp.data.errcode !== 0) {
          if (source === 'wechat_published') {
            publishedFailedByApi = true
          } else {
            warnings.push(`草稿箱接口返回 [${resp.data.errcode}] ${resp.data.errmsg || ''}`.trim())
          }
          break
        }
        const batch = Array.isArray(resp.data?.item) ? resp.data.item : []
        if (batch.length === 0) break

        for (const item of batch) {
          const newsItems = Array.isArray(item?.content?.news_item) ? item.content.news_item : []
          const baseId = String(item?.[idField] || '')
          newsItems.forEach((news: Record<string, unknown>, idx: number) => {
            const title = String(news?.title || '').trim()
            const html = String(news?.content || '')
            const md = wechatHtmlToMarkdown(html)
            if (!md) return
            collected.push({
              title,
              content: md,
              digest: String(news?.digest || ''),
              source,
              sourceId: baseId ? `${source}:${baseId}:${idx}` : undefined,
              publishedAt: typeof item?.update_time === 'number' ? item.update_time : undefined,
            })
            fetched += 1
          })
          if (fetched >= perTypeLimit) break
        }
        offset += batch.length
        if (batch.length < count) break
      }
      return fetched
    }

    if (includePublished && token) {
      fetchedPublished = await fetchBatch('https://api.weixin.qq.com/cgi-bin/freepublish/batchget', 'wechat_published', 'article_id')
    }
    if (includeDrafts && token) {
      fetchedDrafts = await fetchBatch('https://api.weixin.qq.com/cgi-bin/draft/batchget', 'wechat_draft', 'media_id')
    }

    // 个人号未认证导致 freepublish/batchget 返回 48001，或未配置 AppID/AppSecret 时，自动走已扫码托管的微信后台会话拉取已发布文章
    if (includePublished && fetchedPublished === 0 && (publishedFailedByApi || !token)) {
      if (hasHostedSession) {
        const hostedRes = await fetchWechatPublishedViaHostedSession(req.user.id, perTypeLimit)
        if (hostedRes.articles.length > 0) {
          collected.push(...hostedRes.articles)
          fetchedPublished = hostedRes.articles.length
        } else if (hostedRes.warning) {
          warnings.push(hostedRes.warning)
        }
      } else if (publishedFailedByApi) {
        warnings.push('个人未认证公众号无法使用官方已发布接口（48001），请在「账号与资产」扫码托管微信公众号后自动拉取已发布文章')
      }
    }

    const result = importHistoryArticlesForUser(req.user.id, collected)
    if (result.imported > 0) {
      const effectiveAi = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id })
      void triggerBuildIndex(effectiveAi, req.user.id).catch(() => {})
    }

    logger.info(WECHAT, '一键同步公众号历史文章与草稿完成', {
      userId: req.user.id,
      fetchedPublished,
      fetchedDrafts,
      imported: result.imported,
      skipped: result.skipped,
      usedHostedFallback: publishedFailedByApi || !token,
    })

    res.json({
      success: true,
      fetchedPublished,
      fetchedDrafts,
      warnings,
      ...result,
    })
  } catch (err) {
    logger.error(WECHAT, '一键同步公众号历史文章失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: err instanceof Error ? err.message : '同步公众号历史文章失败' })
  }
})

export default router
