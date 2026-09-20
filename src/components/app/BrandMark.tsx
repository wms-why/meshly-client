/**
 * Brand mark — inline SVG of the meshly logo so `currentColor` cascades
 * from the parent and follows the theme (light/dark). Sourced from
 * `../../brand/...` in the umbrella repo; copied into this repo's
 * `public/` only when a build pipeline demands a static URL (see
 * `brand/README.md`). The lockup path is the horizontal `logo.svg`;
 * when we just need the mark (favicon-size surfaces) callers pass
 * `iconOnly` to render `icon.svg` instead.
 *
 * Color comes from CSS `color` on the parent — we set it to
 * `var(--foreground)` in `app.css` so the strokes and wordmark stay
 * legible on the dark sidebar without committing to a hardcoded hex.
 *
 * For surfaces where the parent can't drive the colour (e.g. a hero
 * block pinned to the brand colour, an email signature, a print
 * export), pass `tone` to pin the rendered colour to a fixed value:
 *
 *   tone="auto"   — follow `currentColor` (default; lets the theme win)
 *   tone="light"  — #FFFFFF for dark / brand-coloured backgrounds
 *   tone="dark"   — ink (#0F172A) for light hero / signature use
 *   tone="brand"  — ember (#E2531C) for coloured social avatars / slides
 *
 * Hex values come from `/brand/README.md` (`ink`, `paper`) and
 * `app.css`'s `--primary` token (light-mode ember), so all surfaces
 * stay in sync with the source of truth.
 */

type Tone = 'auto' | 'light' | 'dark' | 'brand'

type Props = {
  /** Pixel height of the rendered SVG. Width scales with the source viewBox. */
  height?: number
  /** When true, render only the icon mark (icon.svg, viewBox 240x180). */
  iconOnly?: boolean
  /** Accessible label override. Defaults to "meshly". */
  title?: string
  /** Extra class names appended to the wrapper span. */
  className?: string
  /**
   * Pin the rendered colour. `auto` (default) uses `currentColor` so
   * the surrounding `color:` style drives the mark — that's what you
   * want for sidebar / inline UI. The other values lock to a fixed
   * hex and ignore the theme.
   */
  tone?: Tone
}

const TONE_COLOR: Record<Tone, string | undefined> = {
  auto: undefined,
  light: '#FFFFFF',
  dark: '#0F172A',
  brand: '#E2531C',
}

export function BrandMark({
  height = 28,
  iconOnly = false,
  title = 'meshly',
  className,
  tone = 'auto',
}: Props) {
  const wrapperStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    lineHeight: 0,
    // Only set `color` when the tone is fixed — `auto` must inherit.
    ...(TONE_COLOR[tone] !== undefined ? { color: TONE_COLOR[tone] } : {}),
  }

  if (iconOnly) {
    return (
      <span className={className} style={wrapperStyle} aria-label={title}>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 240 180"
          width={height * (240 / 180)}
          height={height}
          role="img"
          aria-label={title}
        >
          <title>{title}</title>
          <path
            d="M 40 160 V 80 Q 40 40 80 40 Q 120 40 120 80 V 160 M 120 80 Q 120 40 160 40 Q 200 40 200 80 V 160"
            fill="none"
            stroke="currentColor"
            strokeWidth="14"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <g fill="currentColor">
            <circle cx="40" cy="160" r="13" />
            <circle cx="120" cy="80" r="13" />
            <circle cx="200" cy="160" r="13" />
            <circle cx="80" cy="40" r="13" />
            <circle cx="160" cy="40" r="13" />
          </g>
        </svg>
      </span>
    )
  }

  return (
    <span className={className} style={wrapperStyle} aria-label={title}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 720 180"
        width={height * (720 / 180)}
        height={height}
        role="img"
        aria-label={title}
      >
        <title>{title}</title>
        <path
          d="M 40 160 V 80 Q 40 40 80 40 Q 120 40 120 80 V 160 M 120 80 Q 120 40 160 40 Q 200 40 200 80 V 160"
          fill="none"
          stroke="currentColor"
          strokeWidth="14"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g fill="currentColor">
          <circle cx="40" cy="160" r="13" />
          <circle cx="120" cy="80" r="13" />
          <circle cx="200" cy="160" r="13" />
          <circle cx="80" cy="40" r="13" />
          <circle cx="160" cy="40" r="13" />
        </g>
        <text
          x="265"
          y="120"
          fontFamily="Inter, Geist, 'SF Pro Display', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
          fontSize="110"
          fontWeight="600"
          letterSpacing="-3.5"
          fill="currentColor"
        >
          meshly
        </text>
      </svg>
    </span>
  )
}