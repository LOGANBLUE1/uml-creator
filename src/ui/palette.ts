export type ThemeName = 'light' | 'dark'

/** Diagram colors. The same values are published as CSS variables, so exported images match the screen. */
export const PALETTE: Record<ThemeName, Record<'canvas' | 'block' | 'border' | 'ink' | 'muted' | 'line', string>> = {
  light: { canvas: '#f2f5f7', block: '#ffffff', border: '#5c6b7a', ink: '#17212b', muted: '#5a6876', line: '#33424f' },
  dark: { canvas: '#12171c', block: '#1c242c', border: '#6b7b8b', ink: '#e4ebf1', muted: '#9aa8b5', line: '#b3c0cc' },
}
