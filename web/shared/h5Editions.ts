// HTML 阅读页与微信内联版共用栏目身份，微信版使用可内联的边框、底色和字形。
export const h5Editions = [
  { id: "press", name: "城市副刊", fit: "报道 · 人物", icon: "news", glyph: "▤", ink: "#973824", paper: "#faf8f1",
    detail: "#wemd .wx-edition-mast{border-block:3px double #343630} #wemd h2{border-top:2px solid #343630;padding-top:9px}" },
  { id: "field", name: "田野手记", fit: "观察 · 走访", icon: "compass", glyph: "◎", ink: "#405c35", paper: "#e6ebdf",
    detail: "#wemd .wx-edition-mast{background:#334936;color:#fff;padding:10px 14px} #wemd h2{border-left:4px solid #788864;padding-left:10px}" },
  { id: "gallery", name: "光影画册", fit: "摄影 · 图集", icon: "frame", glyph: "▣", ink: "#f5ba75", paper: "#242627",
    detail: "#wemd .wx-edition-mast{background:#242627;color:#f5ba75;padding:12px 14px;border-bottom:4px double #f5ba75} #wemd figure{background:#f0eee9;padding:8px} #wemd figcaption{text-align:center}" },
  { id: "brief", name: "研究简报", fit: "数据 · 科普", icon: "plot", glyph: "↗", ink: "#19566d", paper: "#e4eff2",
    detail: "#wemd .wx-edition-mast,#wemd th{background:#174559;color:white;padding:10px 14px} #wemd h2{color:#19566d;border-bottom:2px solid #87adb8}" },
  { id: "guide", name: "行动清单", fit: "教程 · 攻略", icon: "checklist", glyph: "☑", ink: "#885518", paper: "#f7e9c4",
    detail: "#wemd .wx-edition-mast{border-bottom:2px dashed #a18a58} #wemd h2{background:#f7e9c4;padding:5px 10px} #wemd li{margin:8px 0}" },
  { id: "letter", name: "一封来信", fit: "随笔 · 书信", icon: "letter", glyph: "✉", ink: "#8c4945", paper: "#f4e3dc",
    detail: "#wemd .wx-edition-mast{text-align:center;border-block:1px solid #c9aca5} #wemd h2{text-align:center;color:#8c4945} #wemd>p{font-family:'Songti SC','Noto Serif CJK SC',serif;line-height:1.95}" },
] as const

export const h5WechatTemplates = h5Editions.map((edition, index) => {
  const color = edition.id === "gallery" ? "#745137" : edition.ink
  const background = edition.id === "gallery" ? "#f0eee9" : edition.paper
  return {
    id: `h5-${edition.id}`, name: edition.name, desc: edition.fit, accentColor: color,
    isBuiltin: true, createdAt: 100 + index, updatedAt: 100 + index,
    css: `#wemd{background:#fff;color:#292a27;font-size:16px;line-height:1.85;padding:12px 8px}
#wemd .wx-edition-mast{font-size:14px;font-weight:700;letter-spacing:2px;color:${color};padding:8px 0;margin:0 0 20px}
#wemd .wx-edition-icon{margin-right:8px}
#wemd h2{font-size:21px;line-height:1.45;margin:28px 0 12px} #wemd h3{font-size:18px;margin:22px 0 8px}
#wemd .lead-paragraph{font-size:17px} #wemd p{margin:0 0 14px} #wemd img{max-width:100%;height:auto}
#wemd .callout,#wemd .wx-fold{background:${background};padding:12px 14px;border-radius:3px} #wemd .callout-title,#wemd .wx-fold-summary,#wemd strong{color:${color}}
#wemd table{border-collapse:collapse;width:100%} #wemd th,#wemd td{border-bottom:1px solid #c6c5be;padding:7px}
${edition.detail}`,
  }
})
