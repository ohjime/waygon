import { useLayoutEffect, useRef } from 'react'

// The drawer scrolls separately from its footer. A phone keyboard can also
// cover part of the drawer without changing the layout viewport.
export function useSuggestionMenu(active: boolean, content: unknown) {
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = menu.current
    const form = panel?.closest('form')
    if (!active || !panel || !form) return
    const viewport = window.visualViewport
    const reveal = () => {
      const bounds = form.getBoundingClientRect()
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0)
      const bottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : innerHeight)
      // Leave room for the label and input above the scrollable choices.
      const limit = Math.max(80, Math.min(235, bottom - top - 64))
      panel.style.bottom = ''
      panel.style.maxHeight = limit + 'px'
      const overflow = panel.getBoundingClientRect().bottom + 6 - bottom
      if (overflow <= 0) return
      form.scrollTop += Math.ceil(overflow)
      // A wide form may have no more scroll range above a soft keyboard.
      const rect = panel.getBoundingClientRect()
      if (rect.bottom <= bottom) return
      const below = bottom - rect.top - 6
      const above = panel.parentElement!.getBoundingClientRect().top - top - 6
      if (above > below) panel.style.bottom = '100%'
      panel.style.maxHeight = Math.max(80, Math.min(limit, Math.max(above, below))) + 'px'
    }
    reveal()
    viewport?.addEventListener('resize', reveal)
    viewport?.addEventListener('scroll', reveal)
    return () => {
      viewport?.removeEventListener('resize', reveal)
      viewport?.removeEventListener('scroll', reveal)
    }
  }, [active, content])
  return menu
}
