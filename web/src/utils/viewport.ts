import { useEffect, useState } from "react"

export const MOBILE_BREAKPOINT_PX = 768
const VIEWPORT_PREF_KEY = "dashy_viewport_pref"

export type ViewportPreference = "auto" | "mobile" | "desktop"

export function getViewportPreference(): ViewportPreference {
  if (typeof window === "undefined") return "auto"
  try {
    const param = new URLSearchParams(window.location.search).get("view")
    if (param === "mobile" || param === "desktop") {
      sessionStorage.setItem(VIEWPORT_PREF_KEY, param)
      return param
    }
    if (param === "auto") {
      sessionStorage.removeItem(VIEWPORT_PREF_KEY)
      return "auto"
    }
    const stored = sessionStorage.getItem(VIEWPORT_PREF_KEY)
    if (stored === "mobile" || stored === "desktop") return stored
  } catch {
    // ignore storage restrictions
  }
  return "auto"
}

export function setViewportPreference(pref: ViewportPreference): void {
  if (typeof window === "undefined") return
  try {
    if (pref === "auto") sessionStorage.removeItem(VIEWPORT_PREF_KEY)
    else sessionStorage.setItem(VIEWPORT_PREF_KEY, pref)
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event("dashy:viewport-change"))
}

export function detectIsMobileViewport(): boolean {
  if (typeof window === "undefined") return false
  const pref = getViewportPreference()
  if (pref === "mobile") return true
  if (pref === "desktop") return false
  return window.innerWidth <= MOBILE_BREAKPOINT_PX
}

export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => detectIsMobileViewport())

  useEffect(() => {
    if (typeof window === "undefined") return
    const update = () => setIsMobile(detectIsMobileViewport())
    const mq = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`)
    mq.addEventListener("change", update)
    window.addEventListener("dashy:viewport-change", update)
    update()
    return () => {
      mq.removeEventListener("change", update)
      window.removeEventListener("dashy:viewport-change", update)
    }
  }, [])

  return isMobile
}
