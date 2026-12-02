/** `system` follows the operating system's light or dark setting. */
export type Theme = 'system' | 'light' | 'dark'

export const THEME_KEY = 'pmc.ui.theme'

export const THEMES: ReadonlyArray<readonly [Theme, string]> = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'Auto'],
]

export function loadTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch { /* storage blocked */ }
  return 'system'
}

export function saveTheme(theme: Theme): void {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, theme)
  } catch { /* not critical */ }
}

/** Sets `data-theme` on <html>, which the stylesheet's colour tokens key off. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
}

const systemDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches

/** The theme actually showing, resolving `system`. */
export function shownTheme(theme: Theme, dark = systemDark()): 'light' | 'dark' {
  return theme === 'system' ? (dark ? 'dark' : 'light') : theme
}
