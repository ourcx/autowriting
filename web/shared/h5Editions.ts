// 栏目名和图标只用于编辑器选模板。六套正文使用同一套微信图文结构。
const themes = [
  {
    id: "press", name: "城市副刊", fit: "报道 · 人物", icon: "news", ink: "#794137", paper: "#f5eeeb",
    detail: `#wemd h2 { padding-bottom: 8px; border-bottom: 1px solid #d9c7c1 }
#wemd .lead-paragraph { color: #49413e }`,
  },
  {
    id: "field", name: "田野手记", fit: "观察 · 走访", icon: "compass", ink: "#496351", paper: "#edf2eb",
    detail: `#wemd h2 { border-left: 3px solid #799480; padding-left: 10px }
#wemd blockquote.multiquote-1 { background: #f5f7f3; border: 0; padding: 12px 14px }`,
  },
  {
    id: "gallery", name: "光影画册", fit: "摄影 · 图集", icon: "frame", ink: "#6b5241", paper: "#f2ede7",
    detail: `#wemd h2 { font-weight: 500; letter-spacing: .06em }
#wemd figure { margin: 24px 0 }
#wemd figcaption { text-align: center; letter-spacing: .03em }`,
  },
  {
    id: "brief", name: "研究简报", fit: "数据 · 科普", icon: "plot", ink: "#325970", paper: "#edf3f5",
    detail: `#wemd h2 { color: #325970; padding-bottom: 6px; border-bottom: 2px solid #d6e4ea }
#wemd th { background: #edf3f5; color: #274d61 }
#wemd .callout-summary { border-left: 3px solid #819ca9 }`,
  },
  {
    id: "guide", name: "行动清单", fit: "教程 · 攻略", icon: "checklist", ink: "#795b2c", paper: "#f7f2e8",
    detail: `#wemd h2 .content { border-bottom: 3px solid #e9dbb8 }
#wemd li { margin: 8px 0 } #wemd .task-list-status { color: #795b2c }`,
  },
  {
    id: "letter", name: "一封来信", fit: "随笔 · 书信", icon: "letter", ink: "#805653", paper: "#f6efee",
    detail: `#wemd > p, #wemd h2 { font-family: 'Songti SC', 'Noto Serif CJK SC', serif }
#wemd h2 { font-weight: 500; color: #805653 }
#wemd blockquote.multiquote-1 { border-left: 1px solid #bda09c; padding-left: 16px }`,
  },
] as const

export const h5Editions = themes.map(theme => ({
  ...theme,
  wechat: `h5-${theme.id}`,
  css: `#wemd { color: #333; line-height: 1.8; overflow-wrap: break-word; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif }
#wemd p { margin: 0 0 16px }
#wemd h1, #wemd h2, #wemd h3 { color: #222; line-height: 1.5; font-weight: 600 }
#wemd h1 { font-size: 21px; margin: 26px 0 12px }
#wemd h2 { font-size: 19px; margin: 30px 0 12px }
#wemd h3 { font-size: 17px; margin: 24px 0 8px }
#wemd .prefix:empty, #wemd .suffix:empty { display: none }
#wemd .chapter-num { margin-right: 8px; color: ${theme.ink}; font-size: 14px }
#wemd blockquote.multiquote-1 { margin: 20px 0; padding-left: 12px; border-left: 2px solid ${theme.ink}; color: #555 }
#wemd figure, #wemd .wx-closing-comic { margin: 20px 0 }
#wemd img { display: block; max-width: 100%; height: auto }
#wemd figcaption { margin: 6px 0 0; font-size: 14px; color: #666; line-height: 1.65 }
#wemd .wx-fold { border: 0; border-radius: 0; background: transparent; margin: 22px 0 }
#wemd .wx-fold-summary { padding: 0; margin: 0 0 6px; font-size: 1em; font-weight: 600; color: #222 }
#wemd .wx-fold-body { padding: 0; border: 0; font-size: 1em; line-height: inherit; color: inherit }
#wemd .wx-fold-body > :last-child, #wemd blockquote > p:last-child { margin-bottom: 0 }
#wemd ol, #wemd ul { padding-left: 1.5em }
#wemd .task-list-item { list-style: none } #wemd .task-list-status { margin-right: .5em }
#wemd a { color: #576b95 }
#wemd table { border-collapse: collapse; width: 100% } #wemd th, #wemd td { text-align: left; border-bottom: 1px solid #ddd; padding: 6px }
#wemd .table-container, #wemd pre { overflow-x: auto }
${theme.detail}`,
}))

export type H5Edition = typeof h5Editions[number]

export const h5WechatTemplates = h5Editions.map((edition, index) => ({
  id: edition.wechat, name: edition.name, desc: edition.fit, accentColor: edition.ink, css: edition.css,
  isBuiltin: true, createdAt: 100 + index, updatedAt: 100 + index,
}))
