/**
 * Top-right user menu (signed-in only).
 *
 * Replaces the inline email + Sign-out block in the sidebar footer.
 * "Cloud dashboard" and "Account settings" both open the system browser
 * via `openShell()` — we never embed a WebView for cross-origin
 * `meshly.link/app` content. Sign-out goes through `authClient.signOut()`
 * (handled by the parent); on success the parent flips `session` to
 * null and this component unmounts.
 *
 * Closes on outside-click or Escape; both listeners are registered only
 * while the menu is open.
 */
import { useEffect, useRef, useState } from 'react'
import { open as openShell } from '@tauri-apps/plugin-shell'
import type { Session } from '@/features/auth/authClient'
import { MESHLY_WEB_URL } from '@/lib/env'
import { useTranslation } from '@/features/i18n/provider'

export function UserMenu({
  session,
  onSignOut,
}: {
  session: Session
  onSignOut: () => void | Promise<void>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function openInBrowser(path: string): Promise<void> {
    setOpen(false)
    await openShell(`${MESHLY_WEB_URL}${path}`)
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="btn btn-ghost user-menu-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="truncate max-w-[180px]">{session.user.email}</span>
        <span aria-hidden="true" className="user-menu-caret">▾</span>
      </button>
      {open && (
        <div role="menu" className="user-menu">
          <div className="user-menu-email">{session.user.email}</div>
          <hr className="user-menu-sep" />
          <button
            role="menuitem"
            type="button"
            className="user-menu-item"
            onClick={() => void openInBrowser('/app')}
          >
            {t('userMenu.cloudDashboard')} <span aria-hidden="true">↗</span>
          </button>
          <button
            role="menuitem"
            type="button"
            className="user-menu-item"
            onClick={() => void openInBrowser('/app/settings')}
          >
            {t('userMenu.accountSettings')} <span aria-hidden="true">↗</span>
          </button>
          <hr className="user-menu-sep" />
          <button
            role="menuitem"
            type="button"
            className="user-menu-item user-menu-item-danger"
            onClick={() => {
              setOpen(false)
              void onSignOut()
            }}
          >
            {t('userMenu.signOut')}
          </button>
        </div>
      )}
    </div>
  )
}