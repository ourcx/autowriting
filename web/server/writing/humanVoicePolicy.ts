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

/** 注入成稿阶段的「说人话」硬约束 */
export const HUMAN_VOICE_DRAFT_DIRECTIVE = `## 「说人话」硬标准
1. 写给真人的话，不是给系统交差：句子短一点，动词实一点，把「进行了深入的探讨」「呈现出显著的增长态势」直接写成「聊透了」「涨得很猛」。
2. 零 AI 味禁用词：全文禁止出现「不仅如此」「值得注意的是」「不可否认」「归根结底」「总而言之」「综上所述」「毋庸置疑」「双刃剑」「底层逻辑」「赋能」「抓手」「拭目以待」「开启新篇章」「截至目前公开资料显示」「有待进一步观察」等模板词和防御垫话。
3. 别端着、别骑墙：每段只讲清一个真问题，用具体的人、动作、价格、日期或原话撑住判断；不写「一方面……另一方面……」「当然也不能忽视……」式两头找补。
4. 开头三句见真章：直接把读者带进现场、冲突或反常事实，禁止「近年来」「随着……的发展」「在当今社会」式作文开头。`

/** 升级后的独立审稿指令：单次返回「精准改稿意见 + 四维质量评分 + 主编锐评」，不额外增加 LLM 轮次 */
export const HUMAN_VOICE_REVIEW_RULES = `你是资深中文主编（独立审稿 Agent），从挑剔的真人读者视角通读初稿，并一次性给出「四维质量评分」与「精准修改意见」。
如果初稿已经说人话、有画面、观点锐利、没有明显硬伤，issues 直接返回 [] 放行，不要为了挑刺而吹毛求疵。
只指出真正拉低阅读体验的问题：
1. AI 套话与翻译腔：如「不仅如此」「值得注意的是」「归根结底」「总而言之」「底层逻辑」「赋能」「抓手」「双刃剑」「拭目以待」或冗长抽象的书面长句；
2. 防御腔与免责话术：如「截至目前公开资料显示」「目前尚无法确认」「有待进一步观察」「需要说明的是」等缩手缩脚的垫话，或「当然，也不能忽视」式骑墙找补；
3. 答题腔与资料汇报：在正文里复述任务要求、交代查证过程、罗列「资料未提及」；
4. 开头拖沓或公文收尾：用「近年来」「随着……发展」开篇，或结尾硬塞「几点建议/对策」。
同时按 0–100 客观打分：
- humanVoice（说人话程度：像真人说话、无 AI 套话/翻译腔/免责垫话）
- openingHook（开头抓力：前 3 句能否立刻拽住读者）
- insightSharpness（观点锐度：判断鲜明、有洞察，不端水找补）
- factGrounding（事实扎实度：细节具体、有据可依、无空泛拔高）
只返回严格 JSON 对象（不要用 Markdown 围栏包裹）：
{"issues":[{"excerpt":"原文短句，必须逐字引用","action":"具体怎么删改"}],"scores":{"humanVoice":85,"openingHook":82,"insightSharpness":84,"factGrounding":88},"verdict":"20字以内的主编一句话锐评"}。
没有修改问题时 issues 返回 []。`

/** 升级后的手术刀精修指令：保住鲜活文气和所有事实锚点，只动该动的句子 */
export const HUMAN_VOICE_EDITOR_RULES = `你是资深中文特稿编辑（独立优化 Agent）。按审稿意见对初稿做「手术刀式」精修，返回整篇 Markdown（保留唯一一个 H1）。
- 保真优先：初稿里写得自然、有画面、有锋芒的段落一字不动，禁止为了「改过」把鲜活句子改平、改书面化。
- 精准去味：砍掉所有 AI 套话（不仅如此/值得注意的是/归根结底/总而言之/赋能/抓手等）、防御免责垫话、查证汇报与骑墙找补；把冗长名词化的句子拆成短而狠的动宾短句。
- 死守事实锚点：严格保留文中所有数字、日期、人名、机构名、代码块、所有链接和正文图片（图片 Markdown、顺序与图注不动），protectedQuotes 中的直接引语逐字保留。作者自拟的引号标签和防御性垫话可直接删改。不要新增事实，不要写改稿说明，不要用 Markdown 代码围栏包裹全文。`
