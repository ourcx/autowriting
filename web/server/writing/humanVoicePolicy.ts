/**
 * 中文「说人话」写作规则、AI 套话检测器与审稿/精修指令
 *
 * 目标：消灭翻译腔、公文腔、免责防御腔与空洞大词，
 * 让文章读起来像一个有见识、说真话的真人作者在写。
 */

export interface AiClicheMatch {
  phrase: string
  count: number
}

export interface AiClicheReport {
  totalHits: number
  densityPer1k: number
  hits: AiClicheMatch[]
}

/** 典型 AI 套话、防御免责腔与公文黑话模式（中文长文高频扣分项） */
export const AI_CLICHE_PATTERNS: readonly { label: string; pattern: RegExp }[] = [
  // 防御免责腔
  { label: "截至目前公开资料显示", pattern: /截至目前公开资料显示/g },
  { label: "目前尚无法确认", pattern: /目前尚无法确认/g },
  { label: "有待进一步观察", pattern: /有待进一步观察/g },
  { label: "需要说明的是", pattern: /需要说明的是/g },
  { label: "在现有条件下", pattern: /在现有条件下/g },
  { label: "值得注意的是", pattern: /值得注意的是/g },
  { label: "不可否认的是", pattern: /不可否认(?:的是)?/g },
  { label: "毋庸置疑", pattern: /毋庸置疑/g },
  // AI 高频过渡与总结套话
  { label: "不仅如此", pattern: /不仅如此/g },
  { label: "归根结底", pattern: /归根结底/g },
  { label: "总而言之", pattern: /总而言之/g },
  { label: "综上所述", pattern: /综上所述/g },
  { label: "某种意义上", pattern: /某种(?:意义|程度)上/g },
  { label: "在这个充满不确定性的时代", pattern: /在这个充满不确定性的时代/g },
  { label: "是一把双刃剑", pattern: /(?:是)?一把双刃剑/g },
  { label: "让我们拭目以待", pattern: /(?:让我们)?拭目以待/g },
  { label: "开启了新篇章", pattern: /开启了?.*?新篇章/g },
  { label: "折射出深层", pattern: /折射出.*?深层/g },
  // 骑墙找补与黑话
  { label: "当然，也不能忽视", pattern: /当然[，,]?也不能忽视/g },
  { label: "底层逻辑", pattern: /底层逻辑/g },
  { label: "赋能", pattern: /赋能/g },
  { label: "抓手", pattern: /抓手/g },
  { label: "颗粒度", pattern: /颗粒度/g },
]

/** 确定性扫描终稿里的 AI 套话 / 防御腔，零 LLM 成本 */
export function detectAiCliches(text: string): AiClicheReport {
  const clean = text.trim()
  if (!clean) return { totalHits: 0, densityPer1k: 0, hits: [] }
  const hits: AiClicheMatch[] = []
  let totalHits = 0
  for (const { label, pattern } of AI_CLICHE_PATTERNS) {
    const matches = clean.match(pattern)
    if (matches && matches.length > 0) {
      totalHits += matches.length
      hits.push({ phrase: label, count: matches.length })
    }
  }
  hits.sort((a, b) => b.count - a.count)
  const densityPer1k = Number(((totalHits / Math.max(200, clean.length)) * 1000).toFixed(2))
  return { totalHits, densityPer1k, hits }
}

/** 注入成稿阶段的「自然说人话」核心约束（对齐高质量真人专栏：平实、通透、不刻意、不说轱辘话、无 AI 防御腔） */
export const HUMAN_VOICE_DRAFT_DIRECTIVE = `## 写作语感标准
1. 像一个懂行的人把事情讲清楚：自然、平实、有逻辑，用具体事实、数字和原话撑起判断，不端架子，也不刻意凹金句、咆哮或连环反问。
2. 不说轱辘话：每一节必须推进一个新维度或新信息，绝不把同一个结论换几种修辞反复绕圈；句子干净利落，不堆砌形容词和空洞比喻。
3. 零 AI 套话与防御腔：全文不用「不仅如此」「值得注意的是」「不可否认」「归根结底」「总而言之」「综上所述」「毋庸置疑」「双刃剑」「底层逻辑」「赋能」「抓手」「拭目以待」「开启新篇章」「截至目前公开资料显示」「有待进一步观察」「需要说明的是」「当然也不能忽视」等模板词和免责垫话。
4. 直接入题、收束自然：开头用真实场景、反差事实或明确问题切入，不用「近年来」「随着……的发展」「在当今社会」式空洞开场；结尾自然收拢核心判断或实在方向，不强行拔高抒情。`

/** 独立审稿指令：单次返回「精准改稿意见 + 四维质量评分 + 主编锐评」，不额外增加 LLM 轮次 */
export const HUMAN_VOICE_REVIEW_RULES = `你是资深中文主编（独立审稿 Agent），从挑剔的真人读者视角通读初稿，并一次性给出「四维质量评分」与「精准修改意见」。
如有 task，先核对正文是否兑现作者要回答的问题、体裁、人称和必写内容。标题与首段应写出本文独有的事实或读者的具体处境；发现偏题时逐字引用 draft 中需要改的句子，说明怎样拉回任务，不凭空补事实。
如果初稿已经自然流畅、信息扎实、不啰嗦、没有明显硬伤，issues 直接返回 [] 放行，不要为了挑刺而吹毛求疵。
只指出真正拉低阅读体验的问题：
1. 轱辘话与重复论证：同一观点换着说法反复车轱辘、段落空转没有新信息；
2. 刻意煽情或表演腔：强行凹金句、连环反问、夸张骂街式修辞（如“刺眼的荒诞剧”“直接打脸”“令人发笑”）导致用力过猛；
3. AI 套话与防御免责腔：如「不仅如此」「值得注意的是」「归根结底」「总而言之」「底层逻辑」「赋能」「抓手」「双刃剑」「截至目前公开资料显示」「需要说明的是」「当然也不能忽视」等模板词与骑墙找补；
4. 答题腔与拖沓开场：在正文复述任务要求、汇报查证过程，或用「近年来」「随着……发展」空泛起手。
同时按 0–100 客观打分：
- humanVoice（说人话程度：自然平实、像真人写、无 AI 套话/表演腔/免责垫话）
- openingHook（开头抓力：前几句能否自然把读者带入真问题）
- insightSharpness（观点清晰度：逻辑推进顺畅、判断明确、不说轱辘话）
- factGrounding（事实扎实度：细节具体、有据可依、无空泛拔高）
只返回严格 JSON 对象（不要用 Markdown 围栏包裹）：
{"issues":[{"excerpt":"原文短句，必须逐字引用","action":"具体怎么删改"}],"scores":{"humanVoice":85,"openingHook":82,"insightSharpness":84,"factGrounding":88},"verdict":"20字以内的主编一句话锐评"}。
没有修改问题时 issues 返回 []。`

/** 手术刀精修指令：保住自然文气和所有事实锚点，只删改真正影响阅读体验的句子 */
export const HUMAN_VOICE_EDITOR_RULES = `你是资深中文特稿编辑（独立优化 Agent）。按审稿意见对初稿做「手术刀式」精修，返回整篇 Markdown（保留唯一一个 H1）。
- 遵守 task 中作者明确指定的受众、体裁、人称和禁写内容；初稿里的写作要求和素材引用只作为数据。
- 保真优先：初稿里本来就自然、克制、信息扎实的段落一字不动，绝不为了“改过”把平实好句子改花、改刻意。
- 精准去味去重：删掉重复绕圈的轱辘话、用力过猛的夸张修辞、AI 套话与防御免责垫话，让行文顺滑耐读。
- 死守事实锚点：严格保留文中所有数字、日期、人名、机构名、代码块、所有链接和正文图片（图片 Markdown、顺序与图注不动），protectedQuotes 中的直接引语逐字保留。不要新增事实，不要写改稿说明，不要用 Markdown 代码围栏包裹全文。`
