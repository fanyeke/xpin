/**
 * Colour helpers for the tokens: the design mixes with alpha (`color-mix(in oklch, paper 55%,
 * transparent)`), React Native wants `rgba()`.
 */

const HEX_PATTERN = /^#([0-9a-f]{6})$/i;

/** `#rrggbb` + alpha -> `rgba(r, g, b, a)`; an unreadable colour comes back unchanged. */
export function alpha(hex: string, value: number): string {
  const match = HEX_PATTERN.exec(hex);
  if (match === null) return hex;
  const int = parseInt(match[1], 16);
  const r = Math.floor(int / 65_536);
  const g = Math.floor(int / 256) % 256;
  const b = int % 256;
  const clamped = Math.max(0, Math.min(1, value));
  return `rgba(${r}, ${g}, ${b}, ${Math.round(clamped * 100) / 100})`;
}

/** `rgba(r, g, b, a)` or `#rrggbb` with a new alpha. */
export function withAlpha(color: string, value: number): string {
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  if (rgba !== null) {
    const clamped = Math.max(0, Math.min(1, value));
    return `rgba(${Number(rgba[1])}, ${Number(rgba[2])}, ${Number(rgba[3])}, ${Math.round(clamped * 100) / 100})`;
  }
  return alpha(color, value);
}

/** Strips the alpha out of `rgba(...)` so a shadow can carry its own opacity. */
export function rgbOnly(color: string): string {
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  if (rgba === null) return color;
  return `rgb(${Number(rgba[1])}, ${Number(rgba[2])}, ${Number(rgba[3])})`;
}
