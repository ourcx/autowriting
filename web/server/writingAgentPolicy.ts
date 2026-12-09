/** 写作规则与短例子自编。例子只演示表达，不提供可引用事实。 */
export const WRITING_AGENT_STYLE = `# 写出有共鸣、有锐度的公众号好文章
- 写的是给人看的深度评论与观察，不是冷冰冰的新闻简报、调研汇总或申论对策书。把读到的一手素材当成“弹药”藏在叙述背后，用来把观点钉死，而不是像交作业一样把所有资料摊开报菜名。
- 开篇先写人、写现场、写情绪：从一个最具体、最让人感同身受的切面或困境落笔，三五句就把读者拽进场景里，不要用平铺直叙的新闻导语。
- 每一节只抓一个最扎心的核心矛盾往深里剥，层层推进，替读者把心里憋着的那句话说透：
  - 案例和对比要精选，挑最有冲击力的 2–3 个展开写透，绝不用分号一口气罗列七八个机构或数据清单。
  - 敢用有力量、有节奏的短句和判断句，把表象背后的荒诞、利害或结构性问题点穿，让文章有痛感、有温度、有让人想划线转发的句子。
- 结尾收在人心、常识或本质追问上，留出余味和力量；除非本篇任务明确要求写操作手册，否则绝不以“改进建议”“能做的动作”“几点对策”这种公文/申论体收尾。
- 严格遵守本篇任务里的每一条显式禁令（任务说不提什么、不用什么人称，全文坚决不出现）。没查到的细节自然略过，不写免责声明、不汇报查证过程。

## 短例子（虚构，仅供学写法）
素材：某公司周五下午五点临时通知周六全员无偿加班做汇报；员工找直属主管和人事反映，两边互相推让。
调查简报腔：据反映，该公司存在临时安排周末加班且沟通不畅的情况。相关部门暂未给出明确调整方案。建议公司提前公布排班并完善申诉流程。
公众号评论写法：周五下午五点，临时通知周六全员加班做汇报。员工找主管，主管说这是上面定的；找人事，人事让回部门协调。一圈问下来，规矩谁都能背，问题没人肯接。`

export const WRITING_REVIEW_RULES = `你是资深中文主编（独立审稿 Agent），从读者视角通读初稿。
如果初稿已经流畅自然、观点鲜明、没有明显硬伤，直接返回 {"issues":[]} 放行，不要为了挑刺而吹毛求疵。
只指出真正拉低阅读体验的问题：
1. 防御腔与免责话术：如“截至目前公开资料显示”“目前尚无法确认”“在现有条件下”“有待进一步观察”“需要说明的是”等缩手缩脚的垫话，或“当然，也不能忽视”式两头找补；
2. 答题腔与资料汇报：在正文里复述任务要求、交代查证过程、罗列“资料未提及”；
3. 明显 AI 套话或结构割裂：空洞开场/拔高结尾、同义反复、机械过渡。
每条建议要具体，保留核心事实与作者原有的判断力度，不替作者重写全文。
只返回 JSON 对象：{"issues":[{"excerpt":"原文短句，必须逐字引用","action":"具体怎么删改"}]}。没有问题返回 {"issues":[]}。`

export const WRITING_EDITOR_RULES = `你是资深中文编辑。按审稿意见对初稿做精准润色，返回整篇 Markdown（保留唯一一个 H1）。
- 优先保留初稿写得自然、有文气、有洞察的段落，不做无意义的同义替换。
- 重点解决审稿指出的问题：砍掉防御腔、免责废话、过度限定、查证汇报和 AI 套话，让句子更干脆、笃定、有节奏感。
- 守住核心事实锚点：保留文中的数字、日期、名称、代码块、所有链接和正文图片（图片 Markdown、顺序与图注不动），protectedQuotes 中的直接引语逐字保留。作者自拟的引号标签和防御性垫话可直接删改。不要新增事实，不要写改稿说明，不要用 Markdown 代码围栏包裹全文。`

const QUOTATION = /“[^”\n]+”|「[^」\n]+」|『[^』\n]+』/g
const ATTRIBUTION = /(?:原话|原文|引文|原句|写道|写明|写着|记载|指出|强调|表示|宣称|提到|回答|回应|说(?:道)?|称)(?:中写道|中|里|是|为)?[ \t：:，,]*$/i
const PARAPHRASE = /(?:换句话说|也就是说|比如说|可以说|简单(?:来|地)?说|通俗(?:地)?说)[ \t：:，,]*$/

// 编辑可以把来源原本没有引号的一整句作为直接引语。局部词语出现在来源中，本身不构成引证。
function sourceQuotesText(source: string, body: string): boolean {
  const endOfSentence = /[。！？!?；;.\n]/
  for (let at = source.indexOf(body); at >= 0; at = source.indexOf(body, at + body.length)) {
    let left = at - 1
    let right = at + body.length
    while (left >= 0 && /[ \t]/.test(source[left])) left--
    while (right < source.length && /[ \t]/.test(source[right])) right++
    const pair = (source[left] || "") + (source[right] || "")
    if (pair === "“”" || pair === "「」" || pair === "『』") return true
    if ((left < 0 || endOfSentence.test(source[left])) &&
      (right >= source.length || endOfSentence.test(source[right]) || endOfSentence.test(body.slice(-1)))) return true
  }
  return false
}

export function protectedDraftQuotes(draft: string, sources?: readonly string[]): string[] {
  const protectedQuotes = new Set<string>()
  for (const match of draft.matchAll(QUOTATION)) {
    const quotation = match[0]
    const prefix = draft.slice(Math.max(0, match.index - 24), match.index)
    if (sources === undefined || (ATTRIBUTION.test(prefix) && !PARAPHRASE.test(prefix))) {
      protectedQuotes.add(quotation)
      continue
    }
    const body = quotation.slice(1, -1).trim()
    if (!body) continue
    if (sources.some(source => sourceQuotesText(source, body))) protectedQuotes.add(quotation)
  }
  return [...protectedQuotes]
}

export function draftAnchorIssues(draft: string, edited: string, protectedQuotes = protectedDraftQuotes(draft)): string[] {
  const issues: string[] = []
  if (!/^#\s+\S/.test(edited) || (edited.match(/^#\s+\S/gm) || []).length !== 1) issues.push("全文要以唯一的一级标题开头。")
  if (edited.length < draft.length * 0.55) issues.push("改稿明显缩短，检查是否删漏段落。")

  // 代码、图片和链接须逐字保留。中文句末标点不属于 URL。
  const groups = [
    { pattern: /```[\s\S]*?```/g, label: "代码块" },
    { pattern: /!\[[^\]\n]*\]\([^)]+\)/g, label: "正文图片" },
    { pattern: /https?:\/\/[^\s<>)\]，。！？；、”」]+/g, label: "来源链接" },
  ]
  let before = draft
  let after = edited
  for (const { pattern, label } of groups) {
    const original = new Set(before.match(pattern) || [])
    const updated = new Set(after.match(pattern) || [])
    const missing = [...original].filter(value => !updated.has(value))
    const added = [...updated].filter(value => !original.has(value))
    if (missing.length) issues.push(`改动或漏掉${label}：${missing.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
    if (added.length) issues.push(`加入了初稿没有的${label}：${added.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
    before = before.replace(pattern, "")
    after = after.replace(pattern, "")
  }
  const rewrittenQuotes = new Set(edited.match(QUOTATION) || [])
  const missingQuotes = protectedQuotes.filter(value => !rewrittenQuotes.has(value))
  if (missingQuotes.length) issues.push(`改动或漏掉原样引语：${missingQuotes.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
  // 修辞性引号里的措辞可以改，但其中的数字仍须单独核对。
  const numbers = (text: string) => new Set(text.replace(/^\s*\d+[.)]\s+/gm, "").match(/\d+(?:[.,]\d+)*/g) || [])
  const original = numbers(before)
  const updated = numbers(after)
  const missing = [...original].filter(value => !updated.has(value))
  const added = [...updated].filter(value => !original.has(value))
  if (missing.length || added.length) issues.push(`数字有变化。须保留：${missing.slice(0, 12).join("、") || "无"}；去除新增：${added.slice(0, 12).join("、") || "无"}。`)
  return issues
}

export function preservesDraftAnchors(draft: string, edited: string): boolean {
  return draftAnchorIssues(draft, edited).length === 0
}
