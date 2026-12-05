/**
 * English dictionary — source of truth for the `Dict` type.
 *
 * Mirrors meshly-web's shape: en defines the type, every other locale
 * must satisfy `Dict`. Keep keys flat-by-section so callers can pass
 * dotted paths to `translate()` (e.g. `t('signIn.nudge.title')`).
 */
export const en = {
  common: {
    appName: 'meshly',
  },
  theme: {
    cardTitle: 'Appearance',
    option: {
      light: 'Light',
      dark: 'Dark',
      system: 'Follow system',
    },
    hint: 'Choose how meshly-client looks. "Follow system" matches your macOS appearance setting.',
  },
  app: {
    welcome: 'Welcome',
    tabs: {
      overview: 'Overview',
      services: 'Services',
      devices: 'Devices',
      preferences: 'Preferences',
    },
    signedOutHint:
      "You can use meshly-client without signing in — paste a NodeID on the {services} tab to direct-connect. The {signin} button in the top-right opens {web} in your default browser. The session is restored automatically when you return.",
    identityCardTitle: 'Your local identity',
    nodeIdLabel: 'NodeID',
    identityPathLabel: 'Identity file',
    overviewFooter:
      'Manage your services, see what you can consume, and start the sidecar from the tabs on the left.',
  },
  signIn: {
    topbar: {
      signIn: 'Sign in',
      openingBrowser: 'Opening browser…',
      awaiting: 'Awaiting sign-in…',
      retry: 'Retry sign-in',
      titleAttr: 'Opens meshly.link in your browser',
    },
    banner: {
      awaiting: 'Complete sign-in in your browser. This window will pick it up automatically.',
      cancel: 'Cancel',
      cancelTitle: 'Forget the in-progress sign-in',
    },
    nudge: {
      title: 'Sign in once',
      copy: 'Unlocks cloud dashboards, device sync, and Stripe billing. Your tunnels and direct NodeID connects work fine without it.',
      cta: 'Sign in',
      learnMore: 'Learn more',
      dismissLabel: 'Dismiss sign-in nudge',
    },
  },
  signInError: {
    timeout: 'Sign-in timed out. Please try again.',
    exchange: 'Could not finish sign-in. Please try again.',
    browser: 'Could not open your browser. Try again or sign in from the meshly.link page directly.',
  },
  userMenu: {
    cloudDashboard: 'Cloud dashboard',
    accountSettings: 'Account settings',
    signOut: 'Sign out',
  },
  errors: {
    openBrowserFailed: 'Could not open your browser. Try again or sign in from the {web} page directly.',
  },
  pairing: {
    title: 'Add by pairing code',
    hint: 'Point your camera at the QR code the provider shows, pick an image, or paste the code. No account needed.',
    pastePlaceholder: 'Paste a pairing code (meshly1…)',
    add: 'Add',
    decoding: 'Reading the pairing code…',
    scanning: 'Scanning — hold the QR code in view.',
    failed: 'Could not read that pairing code: {reason}',
    imported: 'Added {service}. Enable it below to bring the tunnel up.',
    refreshed: 'Re-paired {service}. The shared secret was updated; the existing address was kept.',
  },
  dsh: {
    open: 'Open DSH',
    opening: 'Opening…',
    openFailed: 'Could not open DSH: {reason}',
  },
  coreUpdate: {
    cardTitle: 'meshly-core',
    bundledLabel: 'Bundled core',
    unknown: 'unknown',
    checking: 'Checking…',
    checkAgain: 'Check again',
    upToDate: 'Up to date with the latest release.',
    available: 'meshly-core {tag} is out — this app bundles {current}.',
    commandLabel: 'To update a separately installed command-line copy, run:',
    readOnly:
      'This app only reports core updates. The binary sits inside the signed app bundle, so a newer core arrives with an app release — nothing is downloaded or replaced here.',
    failed: 'Could not check for updates: {reason}',
  },
} as const

/**
 * Recursively widen all leaf string literals to `string` so other locales
 * (which may be incomplete or translated loosely) can satisfy this type.
 */
type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> }

export type Dict = Widen<typeof en>