import { useState } from 'react'
import { signInEmail, signUpEmail, type Session } from './authClient'

/**
 * Pure form: no chrome, no layout. Reused inside <ClientShell>'s
 * login modal (with `onCancel`) and as the body of the legacy
 * <Login> wrapper.
 *
 * Owns the auth API calls and form state. Parent only learns via
 * `onSignedIn(session)` on success.
 */
export function LoginForm({
  onSignedIn,
  onCancel,
}: {
  onSignedIn: (s: Session) => void
  onCancel?: () => void
}) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      const s =
        mode === 'sign-in'
          ? await signInEmail(email, password)
          : await signUpEmail(email, password, name || email.split('@')[0])
      onSignedIn(s)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-card">
      <div className="flex items-center gap-2 mb-6">
        <span className="kicker">meshly</span>
      </div>
      <h1 className="text-2xl font-semibold mb-1">
        {mode === 'sign-in' ? 'Sign in' : 'Create account'}
      </h1>
      <p className="text-fg-3 text-sm mb-6">
        {mode === 'sign-in'
          ? 'Use the email and password for your meshly account.'
          : 'Pick anything — your account will be created on meshly.link.'}
      </p>

      <form onSubmit={submit} className="flex flex-col gap-4">
        {mode === 'sign-up' && (
          <Field label="Name" htmlFor="name">
            <input
              id="name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </Field>
        )}
        <Field label="Email" htmlFor="email">
          <input
            id="email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </Field>
        <Field label="Password" htmlFor="password">
          <input
            id="password"
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
            minLength={8}
            required
          />
        </Field>

        {err && <div className="field-hint err">{err}</div>}

        <button type="submit" className="btn btn-primary mt-2" disabled={busy}>
          {busy ? '…' : mode === 'sign-in' ? 'Sign in' : 'Create account'}
        </button>
      </form>

      <div className="divider my-5">or</div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          className="btn btn-ghost w-full"
          onClick={() => setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')}
        >
          {mode === 'sign-in' ? 'Create a new account' : 'I already have an account'}
        </button>
        {onCancel && (
          <button
            type="button"
            className="btn btn-ghost w-full"
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  )
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor: string
  children: React.ReactNode
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor} className="text-xs text-fg-2 font-medium">
        {label}
      </label>
      {children}
    </div>
  )
}