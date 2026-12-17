import DOMPurify from "dompurify"

export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: false },
    ADD_ATTR: ["data-diagram-kind", "data-diagram-source", "data-lang"],
  })
}
