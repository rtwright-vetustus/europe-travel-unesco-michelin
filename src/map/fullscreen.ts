export type FullscreenMode = 'native' | 'expanded-fallback'

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

export function canUseNativeFullscreen(
  element: FullscreenElement | null | undefined,
  doc: FullscreenDocument | null | undefined = typeof document !== 'undefined' ? (document as FullscreenDocument) : null,
): boolean {
  if (!element || !doc) return false
  const standard = Boolean(doc.fullscreenEnabled && typeof element.requestFullscreen === 'function')
  const webkit = Boolean(doc.webkitFullscreenEnabled && typeof element.webkitRequestFullscreen === 'function')
  return standard || webkit
}

export function resolveFullscreenMode(
  element: FullscreenElement | null | undefined,
  doc: FullscreenDocument | null | undefined = typeof document !== 'undefined' ? (document as FullscreenDocument) : null,
): FullscreenMode {
  return canUseNativeFullscreen(element, doc) ? 'native' : 'expanded-fallback'
}

export function getActiveFullscreenElement(
  doc: FullscreenDocument | null | undefined = typeof document !== 'undefined' ? (document as FullscreenDocument) : null,
): Element | null {
  if (!doc) return null
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

export async function enterNativeFullscreen(element: FullscreenElement): Promise<boolean> {
  try {
    if (typeof element.requestFullscreen === 'function') {
      await element.requestFullscreen()
      return true
    }
    if (typeof element.webkitRequestFullscreen === 'function') {
      await element.webkitRequestFullscreen()
      return true
    }
  } catch {
    return false
  }
  return false
}

export async function exitNativeFullscreen(
  doc: FullscreenDocument = document as FullscreenDocument,
): Promise<void> {
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen()
    } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen()
    }
  } catch {
    // Ignore exit failures when browser already left fullscreen
  }
}
