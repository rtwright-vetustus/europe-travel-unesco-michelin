export type SwStatus =
  | 'idle'
  | 'registering'
  | 'ready'
  | 'update-available'
  | 'unsupported'
  | 'error'

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[]
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
  prompt(): Promise<void>
}

export type PwaInstallSnapshot = {
  swStatus: SwStatus
  installed: boolean
  canPromptInstall: boolean
  updateReady: boolean
  swError: string | null
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null
let activeRegistration: ServiceWorkerRegistration | null = null
let initialized = false
let updateWatchStarted = false
let refreshingForUpdate = false
const SW_RELOAD_GUARD_KEY = 'wtg-sw-reloaded'
const UPDATE_CHECK_MS = 60_000

let snapshot: PwaInstallSnapshot = {
  swStatus: 'idle',
  installed: false,
  canPromptInstall: false,
  updateReady: false,
  swError: null,
}

const listeners = new Set<(next: PwaInstallSnapshot) => void>()

function emit(patch: Partial<PwaInstallSnapshot>) {
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) {
    listener(snapshot)
  }
}

export function isStandaloneInstalled(): boolean {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  if (nav.standalone === true) return true
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone)').matches
  }
  return false
}

export function getPwaSnapshot(): PwaInstallSnapshot {
  return snapshot
}

export function subscribePwaSnapshot(listener: (next: PwaInstallSnapshot) => void): () => void {
  listeners.add(listener)
  listener(snapshot)
  return () => {
    listeners.delete(listener)
  }
}

export async function registerOfflineServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined') return null

  if (!initialized) {
    initialized = true
    emit({ installed: isStandaloneInstalled() })

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault()
      deferredInstallPrompt = event as BeforeInstallPromptEvent
      emit({ canPromptInstall: true })
    })

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null
      emit({ installed: true, canPromptInstall: false })
    })
  }

  if (!('serviceWorker' in navigator)) {
    emit({ swStatus: 'unsupported' })
    return null
  }

  // Avoid registering SW on file:// or non-secure remote origins
  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]'
  if (window.location.protocol !== 'https:' && !isLocalhost) {
    emit({ swStatus: 'unsupported' })
    return null
  }

  if (activeRegistration) return activeRegistration

  emit({ swStatus: 'registering', swError: null })
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    activeRegistration = registration
    watchForServiceWorkerUpdates(registration)

    if (registration.waiting) {
      emit({ swStatus: 'update-available', updateReady: true })
      activateWaitingWorker(registration)
    } else {
      emit({ swStatus: 'ready', updateReady: false })
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing
      if (!installing) return
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          emit({ swStatus: 'update-available', updateReady: true })
          activateWaitingWorker(registration)
        } else if (installing.state === 'activated') {
          emit({ swStatus: 'ready', updateReady: false })
        }
      })
    })

    return registration
  } catch (error) {
    emit({
      swStatus: 'error',
      swError: error instanceof Error ? error.message : 'Service Worker registration failed.',
    })
    return null
  }
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstallPrompt) return 'unavailable'
  const promptEvent = deferredInstallPrompt
  deferredInstallPrompt = null
  emit({ canPromptInstall: false })
  await promptEvent.prompt()
  const choice = await promptEvent.userChoice
  if (choice.outcome === 'accepted') {
    emit({ installed: true, canPromptInstall: false })
  }
  return choice.outcome
}

function activateWaitingWorker(registration: ServiceWorkerRegistration | null): boolean {
  const waiting = registration?.waiting
  if (!waiting) return false
  waiting.postMessage({ type: 'SKIP_WAITING' })
  return true
}

function watchForServiceWorkerUpdates(registration: ServiceWorkerRegistration): void {
  if (updateWatchStarted || typeof window === 'undefined') return
  updateWatchStarted = true
  const hadController = Boolean(navigator.serviceWorker.controller)

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshingForUpdate) return
    try {
      if (sessionStorage.getItem(SW_RELOAD_GUARD_KEY) === '1') return
    } catch {
      // Private mode can block sessionStorage; still avoid a reload loop below.
    }
    const active = document.activeElement
    const editing =
      active instanceof HTMLElement &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        active.isContentEditable)
    if (editing) {
      emit({ swStatus: 'update-available', updateReady: true })
      return
    }
    refreshingForUpdate = true
    try {
      sessionStorage.setItem(SW_RELOAD_GUARD_KEY, '1')
    } catch {
      // Ignore storage failures; refreshingForUpdate still blocks a second reload in this page.
    }
    window.location.reload()
  })

  const checkForUpdate = () => {
    void registration.update().catch(() => {
      // Offline or a transient network error should not block the current worker.
    })
  }

  checkForUpdate()
  window.setInterval(checkForUpdate, UPDATE_CHECK_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate()
  })
}

export function applyServiceWorkerUpdate(): boolean {
  return activateWaitingWorker(activeRegistration)
}
