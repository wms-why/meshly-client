import { LoginForm } from './LoginForm'

/**
 * Legacy full-screen login shell. The active shell is
 * `<ClientShell>` — this wrapper remains only so callers that still
 * import `<Login>` keep working (e.g. tests, future full-screen
 * routes). New code should embed `<LoginForm onSignedIn onCancel>`
 * directly inside its own modal / route.
 */
export function Login({ onSignedIn }: { onSignedIn: (s: import('./authClient').Session) => void }) {
  return (
    <div className="auth-body">
      <LoginForm onSignedIn={onSignedIn} />
    </div>
  )
}