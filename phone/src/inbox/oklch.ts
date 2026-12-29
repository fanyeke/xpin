/**
 * OKLCH -> sRGB conversion for the theme packs (design/DESIGN.md uses OKLCH; React Native and older
 * Android WebViews do not parse `oklch()`). Formulas: OKLab reference implementation (Björn
 * Ottosson), sRGB transfer function, channels clamped into gamut. Unparsable input yields `null` so
 * callers fall back to the built-in palette instead of rendering an invented colour.
 */

export type Rgba = {r: number; g: number; b: number; a: number};

const OKLCH_PATTERN =
  /^\s*oklch\(\s*(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s*(?:\/\s*(-?\d*\.?\d+%?)\s*)?\)\s*$/i;

function parseAlpha(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const percent = raw.endsWith('%');
  const value = Number(percent ? raw.slice(0, -1) : raw);
  const alpha = percent ? value / 100 : value;
  if (!Number.isFinite(alpha)) return 1;
  return Math.max(0, Math.min(1, alpha));
}

/** Parses `oklch(L C H)` / `oklch(L C H / A)` into 8-bit sRGB channels, or `null`. */
export function parseOklch(value: string): Rgba | null {
  const match = OKLCH_PATTERN.exec(value);
  if (match === null) return null;
  const lightness = Number(match[1]);
  const chroma = Number(match[2]);
  const hueDegrees = Number(match[3]);
  if (!Number.isFinite(lightness) || !Number.isFinite(chroma) || !Number.isFinite(hueDegrees)) {
    return null;
  }
  const alpha = parseAlpha(match[4]);

  const hue = (hueDegrees * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);

  const lRoot = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = lightness - 0.0894841775 * a - 1.291485548 * b;

  const l = lRoot ** 3;
  const m = mRoot ** 3;
  const s = sRoot ** 3;

  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];

  const channels = linear.map(channel => {
    const gamma = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(gamma * 255)));
  });

  return {r: channels[0]!, g: channels[1]!, b: channels[2]!, a: alpha};
}

function hex2(value: number): string {
  return value.toString(16).padStart(2, '0');
}

export function rgbaToCss(color: Rgba): string {
  if (color.a >= 1) {
    return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  }
  const alpha = Math.round(color.a * 100) / 100;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

/** CSS colour string for a theme token: `#rrggbb`, `rgba(...)`, or `null` when unreadable. */
export function oklchToCss(value: string): string | null {
  const parsed = parseOklch(value);
  return parsed === null ? null : rgbaToCss(parsed);
}

/** Mixes two opaque hex colours; `weight` is the share of the second colour. */
export function mixHex(from: string, to: string, weight: number): string | null {
  const parse = (hex: string): [number, number, number] | null => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (match === null) return null;
    const int = parseInt(match[1]!, 16);
    return [Math.floor(int / 65_536), Math.floor(int / 256) % 256, int % 256];
  };
  const a = parse(from);
  const b = parse(to);
  if (a === null || b === null) return null;
  const clamped = Math.max(0, Math.min(1, weight));
  const channels = [0, 1, 2].map(index =>
    Math.round(a[index]! * (1 - clamped) + b[index]! * clamped),
  );
  return `#${hex2(channels[0]!)}${hex2(channels[1]!)}${hex2(channels[2]!)}`;
}
