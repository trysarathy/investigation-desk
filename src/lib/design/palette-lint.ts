// Azure palette lint (master prompt v2, Part C.1). Pure functions, no I/O.
// A colour is forbidden when it reads green, teal, brown or purple:
//   - hue 60–190° with saturation above 15% (yellow-green through teal), or
//   - hue 15–50° with lightness below 45% (the brown zone: dark orange, tan, khaki, olive-brown), or
//   - hue 245–335° with saturation above 20% (violet, purple, magenta: v4 brief, "NO PURPLE"). Indigo-blue up to
//     244° (the blue-greys and periwinkles of the state palette sit at 215–230°) and crimson from 336° stay clear.
// Near-greys (saturation ≤ 15%) are allowed at any hue in the first band.

export type Rgb = { r: number; g: number; b: number };
export type Hsl = { h: number; s: number; l: number };
export type Finding = { colour: string; hsl: Hsl; reason: "green-teal" | "brown" | "purple" };

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3,8})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split("").map((c) => c + c).join("");
  else if (h.length === 8) h = h.slice(0, 6);
  else if (h.length !== 6) return null;
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  return { h, s: s * 100, l: l * 100 };
}

// The brief's band ends at 170°. The old "Ledger" teal #0E7C7B sits at 180°, so 170° would let the very
// teal the brief removes pass. The band ends at 190° instead; sky (198–200°) and azure (211°) stay clear.
export const GREEN_TEAL_HUE: readonly [number, number] = [60, 190];
export const BROWN_HUE: readonly [number, number] = [15, 50];
export const PURPLE_HUE: readonly [number, number] = [245, 335];

export function classifyHsl({ h, s, l }: Hsl): Finding["reason"] | null {
  if (h >= GREEN_TEAL_HUE[0] && h <= GREEN_TEAL_HUE[1] && s > 15) return "green-teal";
  if (h >= BROWN_HUE[0] && h <= BROWN_HUE[1] && l < 45 && s > 0) return "brown";
  if (h >= PURPLE_HUE[0] && h <= PURPLE_HUE[1] && s > 20) return "purple";
  return null;
}

export const classify = (rgb: Rgb) => classifyHsl(rgbToHsl(rgb));

// Colour literals: #rgb(a), #rrggbb(aa), rgb()/rgba(), hsl()/hsla().
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const RGB = /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/g;
const HSL = /hsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?[\s,]+(\d+(?:\.\d+)?)%[\s,]+(\d+(?:\.\d+)?)%/g;

// In code (ts/tsx/js/json/html) a hex counts only in a colour position: right after a quote or backtick,
// after "prop:" (CSS inside a template string), or after a border style. So a PR number in a comment
// ("see 174" written with a hash) is not a colour. In CSS and SVG every hex counts.
const CODE_CONTEXT = /(?:["'`]|:\s*|\b(?:solid|dashed|dotted|double)\s+)$/;
export function findForbidden(text: string, opts: { code?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  const push = (colour: string, hsl: Hsl) => {
    const reason = classifyHsl(hsl);
    if (reason) out.push({ colour, hsl: { h: Math.round(hsl.h), s: Math.round(hsl.s), l: Math.round(hsl.l) }, reason });
  };
  for (const m of text.matchAll(HEX)) {
    if (opts.code && !CODE_CONTEXT.test(text.slice(Math.max(0, m.index! - 12), m.index))) continue;
    const rgb = hexToRgb(m[0]);
    if (rgb) push(m[0], rgbToHsl(rgb));
  }
  for (const m of text.matchAll(RGB)) push(m[0], rgbToHsl({ r: +m[1], g: +m[2], b: +m[3] }));
  for (const m of text.matchAll(HSL)) push(m[0], { h: ((+m[1] % 360) + 360) % 360, s: +m[2], l: +m[3] });
  return out;
}

// WCAG 2.x relative luminance and contrast ratio.
export function luminance({ r, g, b }: Rgb): number {
  const f = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [hexToRgb(a), hexToRgb(b)];
  if (!x || !y) throw new Error(`not a hex colour: ${a} / ${b}`);
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

// Colour-vision-deficiency simulation (Machado, Oliveira & Fernandes 2009, severity 1.0), applied in linear RGB.
export type Cvd = "protanopia" | "deuteranopia" | "tritanopia";
const CVD: Record<Cvd, number[][]> = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const toLin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));

export function simulate(hex: string, type: Cvd): string {
  const rgb = hexToRgb(hex);
  if (!rgb) throw new Error(`not a hex colour: ${hex}`);
  const lin = [toLin(rgb.r), toLin(rgb.g), toLin(rgb.b)];
  const out = CVD[type].map((row) => toSrgb(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]));
  return `#${out.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

// CIE76 colour difference in CIELAB (D65). About 2.3 is just noticeable; below about 10 is easy to confuse.
export function deltaE(a: string, b: string): number {
  const lab = (hex: string) => {
    const { r, g, b: bl } = hexToRgb(hex)!;
    const [R, G, B] = [toLin(r), toLin(g), toLin(bl)];
    const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
