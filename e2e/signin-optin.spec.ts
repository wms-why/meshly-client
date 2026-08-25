/**
 * Opt-in browser sign-in — e2e coverage for the new chrome.
 *
 * We mock `@tauri-apps/plugin-shell.open()` via Vite's resolve.alias
 * (gated on E2E=1, see vite.config.ts and e2e/shell-mock.ts). The
 * mock records every requested URL on `window.__shellOpenCalls`,
 * which is what these specs assert against.
 *
 * `ensureIdentity()` is a Tauri IPC call; under E2E the Rust side
 * isn't running, so the `tunnel`/`identity` card shows "loading…"
 * forever. That's fine for these specs — we only assert on the sign-in
 * chrome, not the identity card content.
 *
 * What we cover:
 *   1. Fresh load: topbar "Sign in" button is visible; nudge is shown.
 *   2. Topbar button click opens the configured login URL.
 *   3. Nudge dismiss persists across reload.
 *   4. Nudge "Sign in" + "Learn more" CTAs open different URLs.
 *   5. Nav labels render the localised (en) strings.
 *   6. zh locale swaps the strings without a code change.
 */
import { test, expect, type Page } from '@playwright/test'

const LOGIN_URL_FRAGMENT = '/login?client=meshly-client'
const DOCS_URL_FRAGMENT = '/docs/desktop-sign-in'

interface SeedOpts {
  /** Defaults to 'en' if omitted. */
  locale?: 'en' | 'zh'
  /**
   * 'keep' (default): never touch the dismiss key — useful for tests
   *   that drive dismissal through the UI and reload.
   * 'force-on'  : seed the key to dismissed=true before mount.
   * 'force-off' : clear the key before mount.
   */
  dismissed?: 'keep' | 'force-on' | 'force-off'
}

/**
 * Seed localStorage BEFORE the React app mounts so that:
 *   - the locale can be set deterministically (no in-app switcher yet);
 *   - tests that need a pre-dismissed nudge don't have to click ✕ first.
 *
 * `addInitScript` runs in every new page/iframe before any other script,
 * so the zustand persist writer on the first render sees our values.
 */
async function seed(page: Page, opts: SeedOpts = {}) {
  const { locale = 'en', dismissed = 'keep' } = opts
  await page.addInitScript(
    ({ locale, dismissed }) => {
      window.localStorage.setItem('meshly.locale', locale)
      if (dismissed === 'force-on') {
        window.localStorage.setItem(
          'meshly.signin-nudge',
          JSON.stringify({ state: { dismissed: true }, version: 0 }),
        )
      } else if (dismissed === 'force-off') {
        window.localStorage.removeItem('meshly.signin-nudge')
      }
      // 'keep': do nothing — leave whatever zustand wrote previously.
    },
    { locale, dismissed },
  )
}

test.describe('opt-in browser sign-in (meshly-client)', () => {
  test('topbar "Sign in" button + nudge render on a fresh load', async ({ page }) => {
    await seed(page)
    await page.goto('/')

    await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible()
    // The nudge sits at the bottom of the Overview tab.
    await expect(page.getByText('Sign in once')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Dismiss sign-in nudge' }),
    ).toBeVisible()
  })

  test('topbar "Sign in" click opens the configured login URL', async ({ page }) => {
    await seed(page)
    await page.goto('/')

    await page.getByRole('button', { name: 'Sign in' }).first().click()

    const calls = await page.evaluate(() => window.__shellOpenCalls)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.at(-1)!.url).toContain(LOGIN_URL_FRAGMENT)
  })

  test('dismissing the nudge persists across reload', async ({ page }) => {
    // 'keep' so the dismiss test can write through the real zustand
    // persist path; addInitScript will not clobber it on reload.
    await seed(page)
    await page.goto('/')
    await expect(page.getByText('Sign in once')).toBeVisible()

    // Drive the dismiss through the actual UI so we exercise zustand's
    // own persist writer (rather than hand-rolling a JSON shape).
    await page.getByRole('button', { name: 'Dismiss sign-in nudge' }).click()
    await expect(page.getByText('Sign in once')).toBeHidden()

    // Reload — zustand persist should restore `dismissed: true`.
    await page.reload()
    await expect(page.getByText('Sign in once')).toBeHidden()

    // The topbar "Sign in" button must STILL be there (per v3: opt-in,
    // not gated). The dismissal only suppresses the nudge.
    await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible()
  })

  test('nudge "Sign in" + "Learn more" CTAs open different URLs', async ({ page }) => {
    await seed(page)
    await page.goto('/')

    // Nudge primary CTA: should open the login URL.
    const nudge = page.locator('aside[role="note"]')
    await nudge.getByRole('button', { name: 'Sign in' }).click()
    const lastAfterSignIn = await page.evaluate(() => window.__shellOpenCalls.at(-1))
    expect(lastAfterSignIn?.url).toContain(LOGIN_URL_FRAGMENT)

    // Nudge "Learn more": should open docs.
    await nudge.getByRole('button', { name: 'Learn more' }).click()
    const lastAfterDocs = await page.evaluate(() => window.__shellOpenCalls.at(-1))
    expect(lastAfterDocs?.url).toContain(DOCS_URL_FRAGMENT)
  })

  test('nav labels render the localised (en) strings', async ({ page }) => {
    await seed(page, { locale: 'en' })
    await page.goto('/')

    await expect(page.getByText('Overview', { exact: true })).toBeVisible()
    await expect(page.getByText('Services', { exact: true }).first()).toBeVisible()
  })

  test('zh locale swaps the strings without a code change', async ({ page }) => {
    await seed(page, { locale: 'zh' })
    await page.goto('/')

    // 概览 + 服务 come from app.tabs.{overview,services} in zh.ts.
    await expect(page.getByText('概览', { exact: true })).toBeVisible()
    await expect(page.getByText('服务', { exact: true }).first()).toBeVisible()
    // Nudge title is "只需登录一次" in zh.
    await expect(page.getByText('只需登录一次')).toBeVisible()
  })
})