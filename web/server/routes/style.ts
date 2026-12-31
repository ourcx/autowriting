import { DEEPSEEK_KEY_HEADER } from "../../shared/aiPreferences.ts"
/**
 * AI 样式生成路由
 * POST /api/generate-style
 */
import { Router } from 'express'
import { resolveEffectiveAIConfig } from '../aiPlatformConfig.ts'
import { createArticleModel } from '../utils'
import { recordTokenUsage, getEffectivePrompt } from '../db.js'
import { authMiddleware } from '../authMiddleware.ts'
import { hasArticleApiKey } from '../utils/providerKeys.ts'
import { logger } from '../logger.ts'
import { retrieveRelevant } from '../rag.ts'
import { BUILTIN_TEMPLATES_DATA } from '../builtinTemplates.ts'
import { sanitizeWechatCss } from '../utils/wechatCssEngine.ts'
import { ARTICLE_HEADLINE_GUIDE, titleBodyExcerpt } from '../../shared/titleSuggestions.ts'
import { formatWechatAudienceEvidence } from '../wechatAnalyticsStore.ts'
import type { AuthedRequest } from '../types.ts'

const router = Router()
router.use('/generate-style', authMiddleware)
router.use('/enhance-layout', authMiddleware)
router.use('/title-lab', authMiddleware)
router.use('/recommend-style', authMiddleware)
router.use('/style/optimize-css', authMiddleware)

// 内置 system prompt（当数据库中没有自定义版本时使用）
const BUILTIN_STYLE_SYSTEM_PROMPT = `你是一名专业的微信公众号 CSS 设计师，专门为微信公众号文章设计高质量排版样式。

## 微信渲染器兼容约束（必须严格遵守）

**禁止使用**（微信不支持或会被处理掉）：
- CSS 变量（--color-xxx 等）：微信渲染器不支持，不要使用
- 外部字体（@import、@font-face）：只用系统字体
- rgba() 透明色：用实色代替，微信会按阈值忽略低透明度颜色
- linear-gradient() 渐变背景：微信会将渐变色混合为纯色，用实色背景代替
- CSS Grid：兼容性差，用 Flexbox 或传统布局

**可以使用**：
- ::before 和 ::after 伪元素（微信支持，可用于标题装饰、装饰线、图标等）
- position: relative / absolute（配合伪元素做装饰）
- border、border-radius、box-shadow（谨慎用 shadow，不影响主体就行）
- 实色 hex 颜色（#rrggbb 格式）

## CSS 选择器规范

所有选择器必须以 \`#wemd\` 开头，覆盖以下所有元素：

\`\`\`
#wemd             根容器
#wemd p           段落
#wemd h1~h4       四级标题
#wemd ul/ol/li    列表
#wemd blockquote  引用块
#wemd blockquote p 引用内段落
#wemd strong/em   加粗斜体
#wemd code        行内代码
#wemd pre         代码块容器
#wemd pre code    代码块文字
#wemd a           链接
#wemd hr          分割线
#wemd img         图片
#wemd table/th/td 表格
#wemd tr:nth-child(even) td  表格斑马纹
\`\`\`

伪元素写法示例：
\`\`\`css
#wemd h2 { position: relative; padding-left: 16px; }
#wemd h2::before { content: ""; display: block; position: absolute; left: 0; top: 4px; bottom: 4px; width: 4px; background: #accent; border-radius: 2px; }
\`\`\`

## 设计原则

1. **可读性**：正文字号 15px，行高 1.75~2.0，text-align: justify
2. **层级感**：h1 居中+底部装饰线，h2 左侧色块或带背景，h3 小图标前缀
3. **视觉统一**：整套颜色体系由 1~2 个主色衍生，深色/中色/浅色三档
4. **伪元素装饰**：h1::after 做底部横线，h2::before 做左侧竖线，h3::before 做小图标
5. **代码块**：深色背景（#1a1a2e 或类似），浅色代码文字，pre 内 code 无背景无内边距

## 输出要求

只输出纯 CSS 代码，无任何解释、无 markdown 代码块标记、无注释，直接以 \`#wemd {\` 开头，以最后一个 \`}\` 结尾。`

router.post('/generate-style', async (req, res) => {
  try {
    const { prompt, baseCSS, aiConfig: clientAiConfig } = req.body
    if (!prompt) return res.status(400).json({ error: '缺少 prompt 参数' })

    const aiConfig = resolveEffectiveAIConfig({ role: req.user.role, userId: req.user.id, requestConfig: clientAiConfig, requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER) })

    if (!hasArticleApiKey(aiConfig) && aiConfig.articleProvider !== 'maas') {
      return res.status(400).json({ error: '未配置 AI API Key' })
    }
    if (aiConfig.articleProvider === 'maas' && !aiConfig.maasApiKey) {
      return res.status(400).json({ error: '未配置 MaaS API Key' })
    }

    const { model, complete } = createArticleModel(aiConfig)

    // 从数据库读取样式生成提示词（支持用户自定义覆盖）
    const stylePromptData = getEffectivePrompt('prompt-style-generate')
    const systemPrompt = stylePromptData?.content || BUILTIN_STYLE_SYSTEM_PROMPT

    let ragToneHint = ''
    try {
      const hits = await retrieveRelevant(String(prompt).slice(0, 200), {
        topK: 2,
        aiConfig,
        userId: req.user?.id,
        scoreThreshold: 0.3,
      })
      if (hits.length > 0) {
        ragToneHint = `\n\n**创作者 RAG 知识库历史文章调性参考**：\n${hits.map(h => `- 《${h.articleTitle || h.articleId}》：${h.content.slice(0, 100)}`).join('\n')}`
      }
    } catch {
      // RAG 降级跳过
    }

    const userPrompt = `请根据以下风格要求生成微信公众号文章的 CSS 样式：

**风格描述**：${prompt}${ragToneHint}

${baseCSS ? `**参考已有样式**（理解其颜色体系，按新风格重新生成，不要照抄）：
\`\`\`css
${baseCSS.slice(0, 2000)}
\`\`\`` : ''}

生成要求：
1. 颜色方案严格贴合风格描述
2. h1 居中，::after 伪元素做底部短横线装饰
3. h2 左侧竖线（::before 绝对定位）+ 轻度背景色块，color/background 都用实色
4. h3 用 ::before 放小符号（◆ ▎ ✦ ◈ 等）做前缀，padding-left 留位置
5. blockquote 背景色 + 左侧边框，和正文有明显区分
6. code 行内浅色背景，pre 深色背景，pre 内 code 无背景无内边距
7. 表格用斑马纹，th 有背景色
8. 只输出 CSS 代码，从 \`#wemd {\` 开始`

    const response = await complete({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userPrompt },
      ],
      temperature: 0.8,
    })

    const usage = response.data.usage
    if (usage) {
      recordTokenUsage({
        userId: req.user?.id, operation: 'style', model,
        inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    const css = response.data.choices?.[0]?.message?.content?.trim() || ''
    const rawCleanCss = css
      .replace(/^```css\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```\s*$/i, '')
      .trim()
    const optimized = sanitizeWechatCss(rawCleanCss)

    res.json({ css: optimized.css || rawCleanCss, warnings: optimized.warnings, stats: optimized.stats })
  } catch (err) {
    logger.error('STYLE', '样式生成失败', { error: err instanceof Error ? err.message : String(err) })
    const message =
      (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      || (err instanceof Error ? err.message : '生成失败')
    res.status(500).json({ error: message })
  }
})

type EnhanceLayoutMode = 'editorial' | 'deep-read' | 'tutorial' | 'story'

const ENHANCE_MODE_GUIDANCE: Record<EnhanceLayoutMode, string> = {
  editorial: '现代深度专栏风（晚点/Monocle 气质）：克制留白、重点清晰、每段 60~100 字，适度用 ==高亮== 和 1~2 处金句引文、双栏对比卡或提示卡。',
  'deep-read': '商业/行业研究风：突出核心结论与数据指标（已有明确对比数据时优先提炼为 > [!METRICS] 指标条或 > [!COMPARE] 双栏对比卡），每节逻辑利落。',
  tutorial: '少数派实用教程风：善用 > [!TIMELINE] 时间轴/步骤卡、> [!TIP] 实操建议卡、> [!WARNING] 避坑提示卡，长补充说明可用 > [!FOLD] 补充说明，关键参数用行内代码或 ==高亮==。',
  story: '单读人文叙事风：保持叙事流动与克制节奏，不堆砌过多卡片，仅拆长段并在转折处提炼 1~2 处简短金句引文或时间线节点。',
}

const ENHANCE_LAYOUT_SYSTEM_PROMPT = `你是一名资深微信公众号视觉版式主编，负责把一篇 Markdown 长文美化为手机端（375px）极度易读、充满现代刊物呼吸感的 Markdown。

## 铁律（必须 100% 遵守）
1. **严禁改写事实、严禁删减核心论点、严禁杜撰任何数字/案例/人名/链接**。你的任务只做「版式结构编排」，不是重写内容。
2. **保留原文全部图片 \`![alt](url)\`、链接 \`[text](url)\`、代码块与标题语义**，绝不丢图或改坏 URL；原文已有的 \`> [!MINIPROGRAM]\` 等特殊卡片必须原样保留。
3. **手机端黄金段落节奏**：把超过 110 字的密集大段，在自然语义停顿处拆分为 2~3 个 50~95 字的短段。
4. **按原文内容克制选用微信原生卡片语法**（全文所有卡片合计 1~4 张即可，绝不为了凑卡片而编造内容）：
   - 全文挑出 3~6 处最核心的一句话结论或关键词，用 \`==重点词==\` 标出（每段最多 1 处，标题里不加）；
   - 开头若有总起概括，可整理为简洁导语段，或用 \`> [!SUMMARY]\` 导读卡（不超过 60 字）；
   - 若原文存在清晰的**两个对象/方案/观点对照**（如 A vs B、误区 vs 现实），可升级为 \`> [!COMPARE]\` 双栏对比卡：第一行 \`左栏标题 | 右栏标题\`，后续每行 \`左栏内容 | 右栏内容\`；
   - 若原文存在**时间节点、校历或 3~5 步先后流程**，可升级为 \`> [!TIMELINE]\` 时间轴步骤卡：每行 \`时间或序号 | 节点标题 | 简明说明\`；
   - 仅当原文明确包含 **2~4 组并列核心数字指标**时，可提炼一个 \`> [!METRICS]\` 指标条：每行 \`数值 | 指标名 | 可选简注\`；
   - 若原文存在清晰的实用建议、关键提醒或避坑要点，可升级为 \`> [!TIP]\`、\`> [!IMPORTANT]\` 或 \`> [!WARNING]\` 卡片；
   - 若原文包含较长的补充背景、政策原文摘录或延伸清单，可放入 \`> [!FOLD] 简短标题\` 补充说明，内容直接展示；
   - 若原文末尾已有互动/关注引导语，可整理为 \`> [!FOLLOW]\` 文末互动卡（原文没有则不硬加）；
   - 若长文缺少层次且超过 800 字，可补充 2~4 个精准简洁的 \`##\` 小标题；若已有清晰 \`##\` 标题则保留原意。
5. **输出严格 JSON**（不要包裹 markdown 代码块以外的闲聊）：
\`\`\`json
{
  "enhancedMarkdown": "完整美化后的 Markdown 正文",
  "summary": ["简明列出本次执行的 2~5 项版式美化动作"]
}
\`\`\``

function parseEnhanceLayoutPayload(raw: string): { enhancedMarkdown: string; summary: string[] } {
  const trimmed = raw.trim()
  const jsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (jsonMatch?.[1] || trimmed).trim()
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as {
        enhancedMarkdown?: unknown
        summary?: unknown
      }
      if (typeof parsed.enhancedMarkdown === 'string' && parsed.enhancedMarkdown.trim()) {
        const summary = Array.isArray(parsed.summary)
          ? parsed.summary.map(item => String(item).trim()).filter(Boolean).slice(0, 6)
          : ['已优化手机端段落呼吸感与刊物层次']
        return { enhancedMarkdown: parsed.enhancedMarkdown.trim(), summary }
      }
    } catch {
      // 回退到纯 Markdown 提取
    }
  }
  const stripped = trimmed.replace(/^```(?:markdown|md)?\s*/i, '').replace(/\s*```\s*$/i, '').trim()
  return {
    enhancedMarkdown: stripped,
    summary: ['已按手机端阅读节奏完成版式编排'],
  }
}

router.post('/enhance-layout', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : ''
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
    const rawMode = typeof req.body?.mode === 'string' ? req.body.mode : 'editorial'
    const mode: EnhanceLayoutMode =
      rawMode === 'deep-read' || rawMode === 'tutorial' || rawMode === 'story' ? rawMode : 'editorial'
    const clientAiConfig = req.body?.aiConfig

    if (!content) return res.status(400).json({ error: '正文内容为空，无法美化排版' })
    if (content.length > 40000) return res.status(400).json({ error: '单次智能排版内容请控制在 40,000 字以内' })

    const aiConfig = resolveEffectiveAIConfig({
      role: req.user.role,
      requestConfig: clientAiConfig,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })

    if (!hasArticleApiKey(aiConfig) && aiConfig.articleProvider !== 'maas') {
      return res.status(400).json({ error: '未配置 AI API Key，请先在「AI 平台配置」中配置写作模型' })
    }
    if (aiConfig.articleProvider === 'maas' && !aiConfig.maasApiKey) {
      return res.status(400).json({ error: '未配置 MaaS API Key' })
    }

    const { model, complete } = createArticleModel(aiConfig)
    const userPrompt = `请为以下微信公众号文章做「智能版式编排」：

- 目标气质：${ENHANCE_MODE_GUIDANCE[mode]}
${title ? `- 文章标题：${title}` : ''}

--- 原文 Markdown 开始 ---
${content}
--- 原文 Markdown 结束 ---

请严格遵守不改事实、不丢图、不丢链接的原则，直接输出 JSON。`

    const response = await complete({
      messages: [
        { role: 'system', content: ENHANCE_LAYOUT_SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.35,
    })

    const usage = response.data.usage
    if (usage) {
      recordTokenUsage({
        userId: req.user?.id,
        operation: 'layout_enhance',
        model,
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    const rawText = response.data.choices?.[0]?.message?.content || ''
    const result = parseEnhanceLayoutPayload(rawText)
    if (!result.enhancedMarkdown) {
      return res.status(502).json({ error: 'AI 未返回有效排版结果，请重试' })
    }

    res.json(result)
  } catch (err) {
    logger.error('STYLE', 'AI 智能排版失败', { error: err instanceof Error ? err.message : String(err) })
    const message =
      (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      || (err instanceof Error ? err.message : '智能排版失败，请稍后重试')
    res.status(500).json({ error: message })
  }
})

interface TitleLabCandidate {
  angle: string
  title: string
  curiosity: number
  value: number
  restraint: number
  clickbaitRisk: 'low' | 'medium' | 'high'
  reason: string
}

const TITLE_LAB_SYSTEM_PROMPT = `你是资深公众号主编，负责为同一篇中文深度文章提供 5 个不同切入角度的备选标题，并对每个标题做三维客观打分（0~100）：
- curiosity：好奇心与打开欲
- value：信息增量与读者明确收益
- restraint：克制度（不标题党、不贩卖焦虑、不被微信判定低质诱导）

要求：
1. ${ARTICLE_HEADLINE_GUIDE} 标题尽量简短，保留辨认主体和事实范围所需的词。
2. 五个标题应有不同的打开理由，把本文最有辨识度的一条排在首位。评语指出正文中兑现该标题的细节。只有原标题时只改写已知信息，不添加新事实。
3. 只输出严格 JSON：
{"candidates":[{"angle":"克制专栏","title":"...","curiosity":82,"value":88,"restraint":92,"clickbaitRisk":"low","reason":"不超过25字的简短评语"}]}`

function parseTitleLabResponse(raw: string): TitleLabCandidate[] {
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (match?.[1] || raw).trim()
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as { candidates?: unknown[] }
    if (!Array.isArray(parsed.candidates)) return []
    return parsed.candidates
      .map(item => {
        const rec = item as Record<string, unknown>
        const title = typeof rec.title === 'string' ? rec.title.trim() : ''
        if (!title) return null
        const clamp = (n: unknown, fb: number) =>
          Math.max(40, Math.min(100, Number.isFinite(Number(n)) ? Math.round(Number(n)) : fb))
        const risk = rec.clickbaitRisk === 'high' || rec.clickbaitRisk === 'medium' ? rec.clickbaitRisk : 'low'
        return {
          angle: typeof rec.angle === 'string' && rec.angle.trim() ? rec.angle.trim() : '深度切入',
          title,
          curiosity: clamp(rec.curiosity, 80),
          value: clamp(rec.value, 84),
          restraint: clamp(rec.restraint, 88),
          clickbaitRisk: risk,
          reason: typeof rec.reason === 'string' ? rec.reason.trim().slice(0, 60) : '',
        } satisfies TitleLabCandidate
      })
      .filter((item): item is TitleLabCandidate => item !== null)
      .slice(0, 6)
  } catch {
    return []
  }
}

router.post('/title-lab', async (req, res) => {
  try {
    const user = (req as AuthedRequest).user!
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : ''
    if (!content && !title) return res.status(400).json({ error: '请先提供文章标题或正文内容' })

    const aiConfig = resolveEffectiveAIConfig({
      role: user.role,
      userId: user.id,
      requestConfig: req.body?.aiConfig,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })

    if (!hasArticleApiKey(aiConfig) && aiConfig.articleProvider !== 'maas') {
      return res.status(400).json({ error: '未配置 AI API Key，请先在「AI 平台配置」中配置写作模型' })
    }
    if (aiConfig.articleProvider === 'maas' && !aiConfig.maasApiKey) {
      return res.status(400).json({ error: '未配置 MaaS API Key' })
    }

    const { model, complete } = createArticleModel(aiConfig)
    const response = await complete({
      messages: [
        { role: 'system', content: TITLE_LAB_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `${formatWechatAudienceEvidence(user.id, 3)}\n当前原标题：${title || '（暂未命名）'}\n\n正文摘录：\n${titleBodyExcerpt(content)}\n\n请输出 5 个高质量备选标题的 JSON。`,
        },
      ],
      temperature: 0.7,
    })

    const usage = response.data.usage
    if (usage) {
      recordTokenUsage({
        userId: user.id,
        operation: 'title_lab',
        model,
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
      })
    }

    const candidates = parseTitleLabResponse(response.data.choices?.[0]?.message?.content || '')
    if (candidates.length === 0) {
      return res.status(502).json({ error: 'AI 未返回有效标题方案，请重试' })
    }
    res.json({ candidates })
  } catch (err) {
    logger.error('STYLE', 'AI 标题实验室生成失败', { error: err instanceof Error ? err.message : String(err) })
    const message =
      (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      || (err instanceof Error ? err.message : '标题生成失败')
    res.status(500).json({ error: message })
  }
})

// ── POST /api/recommend-style（结合 RAG 知识库推荐最匹配的排版样式） ─────────
router.post('/recommend-style', async (req, res) => {
  try {
    const query = String(req.body?.query || '深度专栏 公众号文章 风格').trim()
    const aiConfig = resolveEffectiveAIConfig({
      role: req.user.role,
      userId: req.user.id,
      requestConfig: req.body?.aiConfig,
      requestDeepSeekKey: req.get(DEEPSEEK_KEY_HEADER),
    })

    let ragHits: Array<{ title: string; snippet: string }> = []
    try {
      const hits = await retrieveRelevant(query.slice(0, 220), {
        topK: 4,
        aiConfig,
        userId: req.user?.id,
        scoreThreshold: 0.25,
      })
      ragHits = hits.map(h => ({
        title: h.articleTitle || h.articleId || '历史文章',
        snippet: h.content.replace(/\s+/g, ' ').trim().slice(0, 120),
      }))
    } catch {
      // RAG 降级跳过
    }

    const catalog = BUILTIN_TEMPLATES_DATA.map(t => `${t.id} | ${t.name} | ${t.desc}`).join('\n')
    const fallbackIds = ['editorial-emerald', 'silicon-valley', 'song-dynasty']
    const fallbackRecs = fallbackIds
      .map(id => BUILTIN_TEMPLATES_DATA.find(t => t.id === id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t))
      .map(t => ({ id: t.id, name: t.name, reason: t.desc }))

    if (!hasArticleApiKey(aiConfig) && aiConfig.articleProvider !== 'maas') {
      return res.json({ recommendations: fallbackRecs, ragUsedCount: ragHits.length })
    }

    const { complete } = createArticleModel(aiConfig)
    const response = await complete({
      messages: [
        { role: 'system', content: '你是公众号视觉总监。只输出纯 JSON 数组，不要 Markdown 代码块。' },
        {
          role: 'user',
          content: [
            `请根据用户需求与 RAG 知识库历史内容，从下方样式目录中挑选最契合的 3 款样式：`,
            `用户描述：${query}`,
            ragHits.length > 0 ? `RAG 知识库历史文章调性：\n${ragHits.map((h, i) => `${i + 1}. 《${h.title}》：${h.snippet}`).join('\n')}` : '',
            `可选样式目录（id | 名称 | 简介）：\n${catalog}`,
            `返回 JSON 数组：[{"id":"样式id","name":"样式名","reason":"<=35字推荐理由"}]`,
          ].filter(Boolean).join('\n\n'),
        },
      ],
      temperature: 0.4,
      stream: false,
    })

    const raw = response.data.choices?.[0]?.message?.content || ''
    const match = raw.match(/\[[\s\S]*\]/)
    if (match) {
      const parsed = JSON.parse(match[0]) as Array<Record<string, unknown>>
      const valid = parsed
        .map(item => {
          const found = BUILTIN_TEMPLATES_DATA.find(t => t.id === String(item.id || ''))
          if (!found) return null
          return {
            id: found.id,
            name: found.name,
            reason: String(item.reason || found.desc).slice(0, 80),
          }
        })
        .filter((x): x is { id: string; name: string; reason: string } => Boolean(x))
        .slice(0, 3)
      if (valid.length > 0) {
        return res.json({ recommendations: valid, ragUsedCount: ragHits.length })
      }
    }

    res.json({ recommendations: fallbackRecs, ragUsedCount: ragHits.length })
  } catch (err) {
    logger.warn('STYLE', 'RAG 样式推荐失败', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: '样式推荐失败，请稍后重试' })
  }
})

// ── POST /api/style/optimize-css（Rust lightningcss 微信 CSS 清洗与校验） ────
router.post('/style/optimize-css', (req, res) => {
  const css = typeof req.body?.css === 'string' ? req.body.css : ''
  const minify = req.body?.minify === true
  if (!css.trim()) {
    return res.status(400).json({ error: '缺少 CSS 内容' })
  }
  const result = sanitizeWechatCss(css, { minify })
  res.json(result)
})

export default router
