import DOMPurify from "dompurify"

export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: false },
    ADD_TAGS: ["mp-miniprogram"],
    ADD_ATTR: [
      "data-diagram-kind",
      "data-diagram-source",
      "data-lang",
      "data-miniprogram-appid",
      "data-miniprogram-path",
      "data-miniprogram-title",
      "data-miniprogram-imageurl",
      "data-miniprogram-type",
      "data-miniprogram-servicetype",
      "data-mp-name",
    ],
  })
}
