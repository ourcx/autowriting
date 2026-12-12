import { Link } from "react-router-dom"
import "./PublicHomePage.css"

interface FeatureCard {
  id: string
  image: string
  imageAlt: string
  isIllustration?: boolean
  badge: string
  badgeTone: "emerald" | "indigo" | "amber"
  title: string
  description: string
}

const FEATURE_CARDS: ReadonlyArray<FeatureCard> = [
  {
    id: "workbench",
    image: "/assets/ui/article-cover-default.webp",
    imageAlt: "柔和自然光下的静谧阅读与创作空间",
    badge: "01 · 写作台",
    badgeTone: "emerald",
    title: "专注写作与 AI 协作",
    description: "Warm-Stone 纸感画布配合安静侧栏，把视觉注意力完整还给文字与结构。",
  },
  {
    id: "themes",
    image: "/assets/ui/publish-still-life.webp",
    imageAlt: "纸质刊物版式与手机端公众号排版实时预览对比",
    badge: "02 · 刊物排版",
    badgeTone: "indigo",
    title: "32 套精调公众号样式",
    description: "边写边看手机端真实排版，自动适配标题层级、引文、分割线与图注留白。",
  },
  {
    id: "drafts",
    image: "/assets/ui/empty-desk.webp",
    imageAlt: "打开的稿纸笔记本与钢笔茶杯手绘插画",
    isIllustration: true,
    badge: "03 · 发布闭环",
    badgeTone: "amber",
    title: "一键推送微信草稿箱",
    description: "自动上传封面与正文插图，保留完整草稿回执与历史版本，发布零返工。",
  },
]

interface GuideItem {
  step: string
  title: string
  detail: string
}

const GUIDE_ITEMS: ReadonlyArray<GuideItem> = [
  {
    step: "01",
    title: "素材与风格归档",
    detail: "摘录网页、访谈纪要与往期样文，在同一上下文中完成提纲与起草。",
  },
  {
    step: "02",
    title: "多稿对照与审校",
    detail: "并排比对不同切入版本，逐段修正空话与语病，保留每次修订记录。",
  },
  {
    step: "03",
    title: "微信实机样式直出",
    detail: "32 套刊物级主题全部针对微信内联样式校准，标题、引文与图片不走样。",
  },
  {
    step: "04",
    title: "安全写入草稿箱",
    detail: "封面与正文配图直传微信素材库并留存草稿回执，不误触发群发。",
  },
]

export default function PublicHomePage() {
  return (
    <div className="ph-root">
      <header className="ph-topbar">
        <div className="ph-topbar-inner">
          <Link className="ph-brand" to="/" aria-label="Dashy 首页">
            <span className="ph-brand-mark" aria-hidden="true">D</span>
            <span className="ph-brand-name">Dashy</span>
          </Link>

          <nav className="ph-topbar-nav" aria-label="官网导航">
            <a href="#workbench">工作台</a>
            <a href="#themes">32套排版样式</a>
            <a href="#drafts">微信草稿箱</a>
            <a href="#guide">功能说明</a>
          </nav>

          <div className="ph-topbar-actions">
            <Link className="ph-btn ph-btn--ghost-white ph-btn--sm" to="/login">
              登录
            </Link>
            <Link className="ph-btn ph-btn--primary ph-btn--sm" to="/register">
              免费开始写作
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* ── 首屏：左文右图双栏编辑台（1:1 对齐 Penpot 00 官网首页） ── */}
        <section className="ph-hero" aria-labelledby="ph-title">
          <div className="ph-hero-inner">
            <div className="ph-hero-copy">
              <span className="ph-hero-pill">公众号深度创作工作台 · 2.0</span>

              <h1 id="ph-title" className="ph-hero-title">
                专注把内容写透，
                <br />
                把排版与发布交给 Dashy
              </h1>

              <p className="ph-hero-subtitle">
                摆脱反复粘贴和格式错乱。在纯净的刊物级工作台完成起草、润色与 32 套微信公众号实时预览，一键推送至草稿箱。
              </p>

              <div className="ph-cta-row">
                <Link className="ph-btn ph-btn--primary ph-btn--lg" to="/register">
                  <span>立即进入工作台</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <a className="ph-btn ph-btn--secondary ph-btn--lg" href="#features">
                  浏览排版样例
                </a>
              </div>

              <p className="ph-hero-meta">
                32 套刊物级主题 · 微信实机零错位同步 · 本地优先可回溯
              </p>
            </div>

            <div className="ph-hero-visual" aria-label="Dashy 创作与排版预览窗口">
              <div className="ph-browser">
                <div className="ph-browser-bar">
                  <div className="ph-browser-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <span className="ph-browser-url">dashy.studio / 创作与排版预览</span>
                  <span aria-hidden="true" />
                </div>

                <div className="ph-browser-body">
                  <div className="ph-browser-media">
                    <img
                      src="/assets/ui/hero-studio.webp"
                      alt="阳光洒在木质书桌、笔记本与咖啡杯上的 Dashy 创作桌面"
                      loading="eager"
                    />
                  </div>
                </div>
              </div>

              <aside className="ph-draft-float" aria-label="微信草稿箱实时同步回执">
                <div className="ph-draft-float-top">
                  <span className="ph-pill ph-pill--emerald">已同步微信草稿</span>
                  <span className="ph-draft-float-time">2 秒前</span>
                </div>
                <p className="ph-draft-float-title">《东山口漫步：旧街区的新生》</p>
                <p className="ph-draft-float-meta">刊物衬线风格 · 3,420 字 · 图片已直传</p>
              </aside>
            </div>
          </div>
        </section>

        {/* ── 三栏摄影特性卡片（1440×960 首屏内可见） ── */}
        <section className="ph-features" id="features" aria-label="核心创作与发布能力">
          <div className="ph-features-grid">
            {FEATURE_CARDS.map((card) => (
              <article className="ph-feature-card" id={card.id} key={card.id}>
                <div
                  className={`ph-feature-media ${card.isIllustration ? "is-illustration" : ""}`}
                >
                  <img src={card.image} alt={card.imageAlt} loading="eager" />
                </div>
                <span className={`ph-pill ph-pill--${card.badgeTone} ph-feature-pill`}>
                  {card.badge}
                </span>
                <h2 className="ph-feature-title">{card.title}</h2>
                <p className="ph-feature-desc">{card.description}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ── 简洁双栏功能说明与安心承诺 ── */}
        <section className="ph-guide" id="guide" aria-labelledby="ph-guide-title">
          <div className="ph-guide-card">
            <div className="ph-guide-lead">
              <span className="ph-pill ph-pill--emerald">功能说明 · 创作闭环</span>
              <h2 id="ph-guide-title" className="ph-guide-title">
                从零散灵感到微信草稿箱，
                <br />
                全流程收在同一张安静书桌
              </h2>
              <p className="ph-guide-desc">
                支持接入常用大模型与公众号配置，草稿、版本历史与图片回执均按项目结构化沉淀，随时回看与复用。
              </p>
              <div className="ph-guide-actions">
                <Link className="ph-btn ph-btn--primary" to="/register">
                  <span>免费注册开始写作</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <Link className="ph-btn ph-btn--secondary" to="/login">
                  登录已有工作台
                </Link>
              </div>
            </div>

            <ol className="ph-guide-list">
              {GUIDE_ITEMS.map((item) => (
                <li className="ph-guide-item" key={item.step}>
                  <span className="ph-guide-step">{item.step}</span>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="ph-footer">
        <div className="ph-footer-inner">
          <div className="ph-footer-left">
            <Link className="ph-footer-brand" to="/">
              <span className="ph-brand-mark ph-brand-mark--sm" aria-hidden="true">D</span>
              <span>Dashy</span>
            </Link>
            <span className="ph-footer-tagline">公众号深度创作工作台</span>
          </div>

          <a
            className="ph-footer-filing"
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noreferrer"
            aria-label="ICP备案信息"
          >
            粤ICP备2025430004号-2
          </a>

          <div className="ph-footer-links">
            <Link to="/login">登录</Link>
            <Link to="/register">免费注册</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
