// Refka brand engine: one place that turns a gym's brand into colours people can live with.
//
// Principle: Refka is the skeleton, the gym is the skin.
//  - Layout, type, neutrals, status colours (ok / warn / bad) and spacing never change: they are Refka's.
//  - Staff tools (owner console, desk, clock) always run on the Refka palette; the gym shows as its logo and name.
//  - Member-facing screens wear the gym's colours, but only through this engine, which can say "no".
//
// brand.theme (saved per gym):
//   'auto'  (default)  gym colours when they work as colours; Refka colours when they don't (black, white, grey,
//                      or so dark / pale that buttons and cards blur into the page).
//   'gym'              the gym's colours, still made readable (contrast is never optional).
//   'refka'            Refka teal and gold, the gym keeps its logo and name.

export const REFKA = Object.freeze({ primary: '#0d6b6e', accent: '#c9973a' });
export const THEMES = ['auto', 'gym', 'refka'];

export const hexOk = s => typeof s === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s.trim());
export const hex6 = s => { s = String(s).trim().replace('#', ''); return '#' + (s.length === 3 ? s.split('').map(c => c + c).join('') : s.slice(0, 6)).toLowerCase(); };
const rgb = x => [0, 2, 4].map(i => parseInt(x.slice(1).substr(i, 2), 16));
const toHex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const lum = x => { const [r, g, b] = rgb(x).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; };
export const mix = (a, b, p) => { const A = rgb(a), B = rgb(b); return toHex(A.map((v, i) => v * (1 - p) + B[i] * p)); };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
/** HSL of a hex colour: h 0-360, s and l 0-1. */
export function hsl(x) {
  const [r, g, b] = rgb(x).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}
/** A colour that cannot carry a brand: no real hue (black, white, greys) or too dark / too pale to be seen as a colour. */
export function isMuted(x) {
  if (!hexOk(x)) return true;
  const { s, l } = hsl(hex6(x));
  return s < 0.18 || l < 0.12 || l > 0.9;
}
export const themeOf = b => (b && THEMES.includes(b.theme) ? b.theme : 'auto');

/** Which colours actually run: 'gym' or 'refka', and why. */
export function modeOf(b) {
  const th = themeOf(b);
  if (th === 'refka') return { mode: 'refka', why: 'owner' };
  const p = b && hexOk(b.primary) ? hex6(b.primary) : null;
  if (!p) return { mode: 'refka', why: 'none' };
  if (th === 'auto' && isMuted(p)) return { mode: 'refka', why: 'muted' };
  return { mode: 'gym', why: th };
}

/**
 * The palette a screen uses, for a light or dark page.
 * primary  buttons, chips, the hero card      onPrimary  text on primary (white or near-black)
 * text     primary used as text / icons on the page (4.5:1)      accent  prices and highlights (3:1 on the page)
 */
export function palette(b, dark) {
  const bg = dark ? '#0b0b0c' : '#f7f7f5';
  const m = modeOf(b);
  let primary = m.mode === 'gym' ? hex6(b.primary) : REFKA.primary;
  let accent = m.mode === 'gym' && b && hexOk(b.accent) && !isMuted(b.accent) ? hex6(b.accent) : REFKA.accent;
  // surfaces must stand apart from the page: a black hero on a black page (or white on white) is lifted
  let i = 0;
  while (contrast(primary, bg) < 1.6 && i++ < 14) primary = mix(primary, dark ? '#ffffff' : '#000000', .1);
  i = 0;
  while (contrast(accent, bg) < 3 && i++ < 14) accent = mix(accent, dark ? '#ffffff' : '#000000', .12);
  let text = primary; i = 0;
  while (contrast(text, bg) < 4.5 && i++ < 14) text = mix(text, dark ? '#ffffff' : '#000000', .15);
  const onPrimary = contrast(primary, '#ffffff') >= contrast(primary, '#111111') ? '#ffffff' : '#111111';
  return { mode: m.mode, why: m.why, primary, accent, text, onPrimary, bg };
}

/**
 * Colours in a logo (a data: or https image the page may draw). Resolves to
 * { colors: [hex, ...] up to 3 real hues, most used first, muted: true when the logo has no real hue }.
 */
export function logoColors(src) {
  return new Promise(resolve => {
    if (typeof document === 'undefined' || !src) return resolve({ colors: [], muted: true });
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const n = 64, c = document.createElement('canvas'); c.width = n; c.height = n;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, n, n);
        const d = g.getImageData(0, 0, n, n).data, buckets = new Map();
        let solid = 0;
        for (let k = 0; k < d.length; k += 4) {
          if (d[k + 3] < 200) continue;
          solid++;
          const x = toHex([d[k], d[k + 1], d[k + 2]]);
          if (isMuted(x)) continue;
          const key = (d[k] >> 4) + ',' + (d[k + 1] >> 4) + ',' + (d[k + 2] >> 4);
          const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
          e.n++; e.r += d[k]; e.g += d[k + 1]; e.b += d[k + 2]; buckets.set(key, e);
        }
        const ranked = [...buckets.values()].sort((a, b) => b.n - a.n).map(e => ({ n: e.n, hex: toHex([e.r / e.n, e.g / e.n, e.b / e.n]) }));
        const colorful = ranked.reduce((s, e) => s + e.n, 0);
        const out = [];
        for (const e of ranked) {
          if (out.length >= 3) break;
          const hh = hsl(e.hex).h;
          if (out.every(o => Math.min(Math.abs(hsl(o).h - hh), 360 - Math.abs(hsl(o).h - hh)) > 25)) out.push(e.hex);
        }
        // a logo whose coloured pixels are under 6% of its ink is a black / white / grey logo
        resolve({ colors: out, muted: !solid || colorful / solid < 0.06 || !out.length });
      } catch (e) { resolve({ colors: [], muted: true }); }
    };
    img.onerror = () => resolve({ colors: [], muted: true });
    img.src = src;
  });
}
