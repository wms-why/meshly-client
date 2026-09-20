/**
 * Barrel export for the theme feature. Consumers should import from
 * `@/features/theme` rather than reaching into individual files.
 */
export { useTheme } from './use-theme'
export {
  THEME_STORAGE_KEY,
  isTheme,
  persistTheme,
  resolveAppearance,
  resolveStoredTheme,
  type Theme,
} from './theme'