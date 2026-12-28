import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../Icon'
import type { AuthUser, SessionState } from '../data/auth'
import type { SyncBannerState } from '../data/usePersonalTravel'
import './personal.css'

type Props = {
  open: boolean
  session: SessionState
  syncBanner: SyncBannerState
  onClose: () => void
  onSignIn: (input: { email: string; password: string }) => Promise<AuthUser>
  onRegister: (input: {
    email: string
    password: string
    displayName?: string
    inviteCode: string
  }) => Promise<AuthUser>
  onSignOut: () => Promise<void>
  onSyncNow: () => Promise<void>
}

export function AccountPanel({
  open,
  session,
  syncBanner,
  onClose,
  onSignIn,
  onRegister,
  onSignOut,
  onSyncNow,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'signin' | 'register'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setStatus('')
    setBusy(true)
    try {
      if (mode === 'signin') {
        await onSignIn({ email, password })
        setPassword('')
        setStatus('Signed in. Syncing your trips…')
      } else {
        await onRegister({ email, password, displayName, inviteCode })
        setPassword('')
        setInviteCode('')
        setStatus('Account created and signed in.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  async function handleLogoutClick() {
    setError('')
    setStatus('')
    setBusy(true)
    try {
      await onSignOut()
      setStatus('Signed out and cleared this account’s cached trips and routes from this device.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="account-dialog"
      aria-labelledby="account-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <header>
        <h2 id="account-dialog-title">
          {session.authenticated ? 'Personal account' : 'Sign in for synced trips'}
        </h2>
        <button type="button" aria-label="Close account dialog" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      {session.authenticated && session.user ? (
        <div className="account-summary">
          <div className="account-card">
            <strong>{session.user.displayName}</strong>
            <span className="meta">{session.user.email}</span>
            <span className="meta">
              {syncBanner.message || 'Trips, visited dates, and saved routes sync privately to your account.'}
              {syncBanner.pendingCount > 0 && ` (${syncBanner.pendingCount} pending offline edit${syncBanner.pendingCount === 1 ? '' : 's'})`}
            </span>
          </div>

          <p className="meta">
            Your trips and routes are isolated to your account on the server and on this browser. Signing out clears your cached trips, offline queue, and saved routes from this device.
          </p>

          <div className="account-actions">
            <button type="button" disabled={busy} onClick={() => void onSyncNow()}>
              <Icon name="sync" size={16} /> Sync now
            </button>
            <button type="button" className="danger-btn" disabled={busy} onClick={handleLogoutClick}>
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="meta">
            The public atlas works without an account. Sign in with an invite to sync named trips, visited dates, and saved routes between PC and phone.
          </p>

          {!session.configured && (
            <div className="personal-alert warning" role="status">
              Personal accounts are not enabled on this deployment. You can still plan trips locally on this device.
            </div>
          )}

          <div className="account-tabs" role="group" aria-label="Account action">
            <button
              type="button"
              aria-pressed={mode === 'signin'}
              onClick={() => {
                setMode('signin')
                setError('')
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              aria-pressed={mode === 'register'}
              onClick={() => {
                setMode('register')
                setError('')
              }}
            >
              Register with invite
            </button>
          </div>

          <form className="account-form" onSubmit={handleSubmit}>
            <label>
              Email address
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
              />
            </label>

            {mode === 'register' && (
              <label>
                Display name (optional)
                <input
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Richard"
                />
              </label>
            )}

            <label>
              Password
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
              />
            </label>

            {mode === 'register' && (
              <label>
                Invite code
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  placeholder="Enter your invite code"
                />
              </label>
            )}

            {error && (
              <div className="personal-alert error" role="alert">
                {error}
              </div>
            )}
            {status && (
              <div className="personal-alert info" role="status">
                {status}
              </div>
            )}

            <button type="submit" className="primary" disabled={busy || !session.configured}>
              {busy
                ? 'Working…'
                : mode === 'signin'
                  ? 'Sign in'
                  : 'Create account'}
            </button>
          </form>
        </>
      )}
    </dialog>
  )
}
