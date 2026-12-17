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
// brand.surface (v1.4): 'auto' (follows the phone) | 'dark' | 'light'. A black edition runs dark on every phone.
// brand.hero    (v1.4): the big brand card's own colour when it is not the primary (a black card with gold buttons).
// brand.look    (v1.4): which ready look the owner picked: logo | noir | tonal | steel | refka | custom (see looks()).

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
/** Hex from HSL (h 0-360, s and l 0-1). */
export function fromHsl(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
/** The same hue, with saturation and lightness kept inside a range: how a logo colour becomes a usable UI colour. */
export function tune(x, lo, hi, sMin = 0.35, sMax = 0.9) {
  const c = hsl(hex6(x));
  return fromHsl(c.h, Math.min(sMax, Math.max(sMin, c.s)), Math.min(hi, Math.max(lo, c.l)));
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
  // the gym may pin its page: a black edition stays dark on a phone set to light
  const surface = b && (b.surface === 'dark' || b.surface === 'light') ? b.surface : 'auto';
  if (surface !== 'auto') dark = surface === 'dark';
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
  const on = c => (contrast(c, '#ffffff') >= contrast(c, '#111111') ? '#ffffff' : '#111111');
  const onPrimary = on(primary);
  // the brand card: its own colour when the look gives one (a black card), else the primary
  let hero = m.mode === 'gym' && b && hexOk(b.hero) ? hex6(b.hero) : primary;
  i = 0;
  while (hero !== primary && contrast(hero, bg) < 1.12 && i++ < 10) hero = mix(hero, dark ? '#ffffff' : '#000000', .06);
  return { mode: m.mode, why: m.why, primary, accent, text, onPrimary, hero, onHero: on(hero), heroOwn: hero !== primary, bg, dark: !!dark, surface };
}

/**
 * Ready looks made from a logo's colours (logoColors()), best first. Each is a full brand the owner can pick with one tap:
 *   logo   the logo's own colours, tuned so white text reads on them and prices stand out
 *   noir   a black edition: black card and page, the logo's colour as buttons (black and gold, black and red ...)
 *   tonal  one hue in two depths: deep cards and buttons, a bright accent, on a light page
 *   steel  for a black and white logo: charcoal and gold on a light page
 *   refka  Refka teal and gold (the logo and name stay the gym's)
 * A mostly black logo puts the black edition first.
 */
export function looks(info) {
  info = info || {};
  const cs = (info.colors || []).filter(hexOk).map(hex6);
  const out = [];
  if (!info.muted && cs.length) {
    const c1 = cs[0], c2 = cs[1];
    const warm = (() => { const hh = hsl(c1).h; return hh >= 20 && hh <= 70; })();
    const logo = { look: 'logo', theme: 'gym', surface: 'auto', hero: null,
      // the logo's colour as it is when it reads as a colour on a light page (a soft pink stays soft, with dark text);
      // only a colour too pale or too dark to hold a button is tuned
      primary: contrast(c1, '#f7f7f5') >= 1.45 && hsl(c1).l >= 0.18 ? c1 : tune(c1, 0.3, 0.45, 0.45),
      accent: c2 ? tune(c2, 0.42, 0.6, 0.45)
        // one colour only: a soft or bright colour (dark text on it) gets a deep shade of itself, never a foreign gold
        : contrast(c1, '#111111') > contrast(c1, '#ffffff') ? tune(c1, 0.26, 0.36, 0.5)
        : warm ? '#1F4E79' : REFKA.accent };
    const noir = { look: 'noir', theme: 'gym', surface: 'dark', hero: '#141414',
      primary: tune(c1, 0.5, 0.64, 0.5),
      accent: c2 ? tune(c2, 0.58, 0.72, 0.45) : tune(c1, 0.68, 0.78, 0.45) };
    const tonal = { look: 'tonal', theme: 'gym', surface: 'light', hero: tune(c1, 0.16, 0.22, 0.4),
      primary: tune(c1, 0.24, 0.32, 0.45), accent: tune(c1, 0.42, 0.52, 0.6) };
    if (info.dark) out.push(noir, logo, tonal); else out.push(logo, noir, tonal);
  } else {
    // a black and white logo: black and gold for a black logo, charcoal and gold for a logo on white
    const noir = { look: 'noir', theme: 'gym', surface: 'dark', hero: '#141414', primary: '#C9A24A', accent: '#E2C77D' };
    const steel = { look: 'steel', theme: 'gym', surface: 'light', hero: '#1E2226', primary: '#2B3036', accent: '#B07A1F' };
    if (info.none) {   // no logo yet: Refka first
      return [{ look: 'refka', theme: 'refka', surface: 'auto', hero: null, primary: REFKA.primary.toUpperCase(), accent: REFKA.accent.toUpperCase() }, noir, steel];
    }
    if (info.dark) out.push(noir, steel); else out.push(steel, noir);
  }
  out.push({ look: 'refka', theme: 'refka', surface: 'auto', hero: null, primary: REFKA.primary, accent: REFKA.accent });
  return out.map(x => Object.assign(x, { primary: x.primary.toUpperCase(), accent: x.accent.toUpperCase(), hero: x.hero ? x.hero.toUpperCase() : null }));
}

/**
 * Colours in a logo (a data: or https image the page may draw). Resolves to
 * { colors: [hex, ...] up to 3 real hues, most used first, muted: true when the logo has no real hue }.
 */
export function logoColors(src) {
  return new Promise(resolve => {
    if (typeof document === 'undefined' || !src) return resolve({ colors: [], muted: true, dark: false });
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const n = 64, c = document.createElement('canvas'); c.width = n; c.height = n;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, n, n);
        const d = g.getImageData(0, 0, n, n).data, buckets = new Map();
        let solid = 0, darkPx = 0;
        for (let k = 0; k < d.length; k += 4) {
          if (d[k + 3] < 200) continue;
          solid++;
          const x = toHex([d[k], d[k + 1], d[k + 2]]);
          if (hsl(x).l < 0.16) darkPx++;
          if (isMuted(x)) continue;
          const key = (d[k] >> 4) + ',' + (d[k + 1] >> 4) + ',' + (d[k + 2] >> 4);
          const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
          e.n++; e.r += d[k]; e.g += d[k + 1]; e.b += d[k + 2]; buckets.set(key, e);
        }
        const ranked = [...buckets.values()].sort((a, b) => b.n - a.n).map(e => ({ n: e.n, hex: toHex([e.r / e.n, e.g / e.n, e.b / e.n]) }));
        const colorful = ranked.reduce((s, e) => s + e.n, 0);
        const out = [];
        // a second colour must be a real part of the logo, not the fringe of the first (anti-aliasing, JPEG noise)
        const floor = ranked.length ? ranked[0].n * 0.18 : 0;
        for (const e of ranked) {
          if (out.length >= 3) break;
          if (e.n < floor) continue;
          const hh = hsl(e.hex).h;
          if (out.every(o => Math.min(Math.abs(hsl(o).h - hh), 360 - Math.abs(hsl(o).h - hh)) > 25)) out.push(e.hex);
        }
        // a logo whose coloured pixels are under 6% of its ink is a black / white / grey logo
        // dark: a logo that is mostly black (EGO's black badge with a gold ring) asks for a black edition first
        resolve({ colors: out, muted: !solid || colorful / solid < 0.06 || !out.length, dark: !!solid && darkPx / solid > 0.35 });
      } catch (e) { resolve({ colors: [], muted: true, dark: false }); }
    };
    img.onerror = () => resolve({ colors: [], muted: true, dark: false });
    img.src = src;
  });
}
