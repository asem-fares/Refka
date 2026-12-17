// Editors shared by the setup wizard and Settings. Each returns { el, save }.
// save() checks the form, calls the RPC, and throws a friendly error when something is wrong.
import { t, lang } from './i18n.js';
import { h, fill, field, toggle, friendly, errText, sheet, confirmSheet, run, toast, today, addMonths, fmtDate, money, latinDigits, nameOf, initial, debounce, icon, gymCountry, showPhone, phoneBox, currencySign, phoneEx } from './ui.js';
import { palette, logoColors, themeOf, looks } from '../../lib/brand.js';
import * as R from '../../lib/region.js';
const { e164 } = R;
import { S, rpc, loadGym, setGym, brandOf, payOf, linkPrefix, activePackages } from './state.js';

const rf = window.rf;
const num = v => { const n = parseInt(latinDigits(v).replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : null; };

// ---------------------------------------------------------------- gym name + link
export const slugify = s => latinDigits(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
const slugOk = s => /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(s) && !s.includes('--');

export function gymEditor() {
  const g = S.gym;
  const name = h('input', { class: 'input ltr', dir: 'ltr', maxlength: 60, autocomplete: 'organization', value: g ? g.name || '' : '', placeholder: 'Atlas Gym' });
  const nameAr = h('input', { class: 'input', dir: 'rtl', lang: 'ar', maxlength: 60, value: g ? g.name_ar || '' : '', placeholder: 'أطلس جيم' });
  const fName = field(t('gym_name_en'), name);
  const fNameAr = field(t('gym_name_ar'), nameAr);
  const kids = [fName, fNameAr];
  let slug, fSlug, slugTouched = false, known = {};

  if (!g) {
    slug = h('input', { class: 'input', dir: 'ltr', maxlength: 30, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', inputmode: 'url', placeholder: 'atlas' });
    const box = h('div', { class: 'slugbox' }, h('span', { class: 'ltr' }, linkPrefix()), slug);
    const state = h('div', { class: 'okmsg' });
    const sugg = h('div', { class: 'chips' });
    fSlug = field(t('slug_label'), slug, { wrap: box, hint: t('slug_hint') });
    fSlug.append(state, sugg);
    const suggest = base => {
      const b = base.slice(0, 24).replace(/-+$/, '');
      fill(sugg, [b + '-gym', b + '-eg', b + '2'].filter(slugOk).map(v =>
        h('button', { type: 'button', class: 'chip ltr', onclick: () => { slug.value = v; slugTouched = true; fill(sugg); check(); } }, v)));
    };
    const show = (kind, msg) => {
      box.classList.toggle('bad', kind === 'bad'); box.classList.toggle('good', kind === 'good');
      fSlug.err.textContent = kind === 'bad' ? msg : ''; state.textContent = kind === 'good' ? msg : '';
    };
    // Live check: the format is checked here; a link used by a live gym is found through gym_public.
    const remote = debounce(async v => {
      if (known[v] === undefined) { try { known[v] = !!(await rf.rpc('gym_public', { p_slug: v })); } catch (e) { return; } }
      if (slug.value.replace(/-+$/, '') !== v) return;
      if (known[v]) { show('bad', t('err_slug_taken')); suggest(v); } else show('good', t('slug_ok'));
    }, 450);
    const check = () => {
      const v = slug.value; fill(sugg);
      if (!v) return show('', '');
      // a dash at the end is fine while he is still typing ("ego-"): it is dropped on save
      const vv = v.replace(/-+$/, '');
      if (!slugOk(vv)) return show(v !== vv && vv.length < 3 ? '' : 'bad', t('err_slug_bad'));
      show('', ''); remote(vv);
    };
    slug.addEventListener('input', () => {
      slug.value = latinDigits(slug.value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').replace(/-{2,}/g, '-').slice(0, 30);
      slugTouched = true; check();
    });
    name.addEventListener('input', () => { if (!slugTouched) { slug.value = slugify(name.value).replace(/-gym$|-fitness$/, '') || slugify(name.value); check(); } });
    fSlug.markTaken = v => { known[v] = true; show('bad', t('err_slug_taken')); suggest(v); };
    fSlug.markBad = () => show('bad', t('err_slug_bad'));
    kids.push(fSlug);
  } else {
    kids.push(h('div', { class: 'field' }, h('div', { class: 'label' }, t('slug_label')),
      h('div', { class: 'copy-line' }, h('code', null, linkPrefix() + g.slug)), h('div', { class: 'hint' }, t('slug_fixed'))));
  }

  async function save() {
    const n = name.value.trim(), na = nameAr.value.trim();
    let bad = false;
    if (n.length < 2) { fName.setErr(t('e_gname')); bad = true; }
    if (na.length < 2) { fNameAr.setErr(t('e_gname_ar')); bad = true; }
    if (!S.gym) {
      const v = slug.value.replace(/-+$/, ''); slug.value = v;
      if (!slugOk(v)) { fSlug.markBad(); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      try {
        setGym(await rpc('owner_create_gym', { p_name: n, p_name_ar: na, p_slug: v }));
        if (!S.gym) await loadGym();
      } catch (e) {
        if (e.code === 'slug_taken') { fSlug.markTaken(v); throw friendly(t('e_fix')); }
        if (e.code === 'slug_bad') { fSlug.markBad(); throw friendly(t('e_fix')); }
        throw e;
      }
    } else {
      if (bad) throw friendly(t('e_fix'));
      if (n !== S.gym.name || na !== S.gym.name_ar) setGym(await rpc('owner_update_gym', { p_patch: { name: n, name_ar: na } }));
    }
  }
  return { el: h('div', { class: 'list' }, kids), save };
}

// ---------------------------------------------------------------- region (CONTRACT-v1.3 1.4)
/** Country, time zone, currency and week start. A new gym starts from the browser's zone (else Egypt). Returns {el, save, value}. */
export function regionEditor() {
  const g = S.gym || {};
  const L = lang();
  const start = g.country && R.hasCountry(g.country)
    ? { country: g.country, timezone: g.timezone || R.country(g.country).tz, currency: g.currency || R.country(g.country).currency, week_start: g.week_start != null ? Number(g.week_start) : Number(R.country(g.country).week_start) }
    : R.regionDefaults(R.guessCountry());
  const v = Object.assign({}, start);
  const country = h('select', { class: 'input', name: 'country', 'data-k': 'country' },
    R.countriesSorted(L).map(c => h('option', { value: c.code }, R.countryName(c, L))));
  const tz = h('select', { class: 'input ltr', dir: 'ltr', name: 'timezone', 'data-k': 'timezone' });
  const cur = h('select', { class: 'input', name: 'currency', 'data-k': 'currency' });
  const week = h('select', { class: 'input', name: 'week_start', 'data-k': 'week_start' },
    [6, 0, 1, 2, 3, 4, 5].map(d => h('option', { value: String(d) }, R.weekdayName(d, L))));
  const sample = h('div', { class: 'notice region-sample', id: 'region-sample', 'aria-live': 'polite' });
  const zoneText = z => R.zoneLabel(z) + '  (' + R.zoneOffset(z) + ')';
  function paintTz() {
    const sug = R.zonesFor(v.country);
    if (v.timezone && !sug.includes(v.timezone)) sug.push(v.timezone);
    const all = R.allZones().filter(z => !sug.includes(z));
    fill(tz, h('optgroup', { label: t('rg_tz_sug') }, sug.map(z => h('option', { value: z }, zoneText(z)))),
      h('optgroup', { label: t('rg_tz_all') }, all.map(z => h('option', { value: z }, z.replace(/_/g, ' ')))));
    tz.value = v.timezone;
  }
  function paintCur() {
    const list = R.currencies(); if (!list.includes(v.currency)) list.push(v.currency);
    const own = R.country(v.country).currency;
    const sorted = [own, ...list.filter(c => c !== own).sort((a, b) => R.currencyName(a, L).localeCompare(R.currencyName(b, L), L))];
    fill(cur, sorted.map(c => h('option', { value: c }, L === 'ar' ? R.currencyName(c, L) : R.currencyName(c, L) + ' (' + c + ')')));
    cur.value = v.currency;
  }
  function paintSample() {
    const c = R.country(v.country), local = R.phoneExample(v.country);
    const intl = R.dialText(v.country) + ' ' + (c.trunk && c.trunk !== c.dial && local.startsWith(c.trunk) ? local.slice(c.trunk.length) : local);
    fill(sample,
      h('div', null, t('rg_s_money'), ' ', h('b', { 'data-sample': 'money' }, R.money(1500, v.currency, L))),
      h('div', null, t('rg_s_phone'), ' ', h('b', { class: 'ltr', dir: 'ltr', 'data-sample': 'phone' }, local), ' · ', h('b', { class: 'ltr', dir: 'ltr' }, intl)),
      h('div', { class: 'mini' }, t('rg_now', { t: R.timeIn(Date.now(), v.timezone) })));
  }
  country.value = v.country; week.value = String(v.week_start);
  paintTz(); paintCur(); paintSample();
  country.addEventListener('change', () => {
    Object.assign(v, R.regionDefaults(country.value));       // pre-fills the other three; he can still change them
    week.value = String(v.week_start); paintTz(); paintCur(); paintSample();
  });
  tz.addEventListener('change', () => { v.timezone = tz.value; paintSample(); });
  cur.addEventListener('change', () => { v.currency = cur.value; paintSample(); });
  week.addEventListener('change', () => { v.week_start = Number(week.value); });
  const fC = field(t('rg_country'), country, { hint: S.gym && S.gym.status === 'live' ? t('rg_country_h') : null }), fT = field(t('rg_tz'), tz, { hint: t('rg_tz_h') });
  const el = h('div', { class: 'list', id: 'region-editor' }, fC, fT,
    h('div', { class: 'grid2' }, field(t('rg_cur'), cur), field(t('rg_week'), week)),
    sample);
  const changed = () => !S.gym || ['country', 'timezone', 'currency'].some(k => S.gym[k] !== v[k]) || Number(S.gym.week_start) !== v.week_start;
  async function save(force) {
    if (!R.validZone(v.timezone)) { fT.setErr(t('e_tz')); throw friendly(t('e_fix')); }
    if (!force && !changed()) return S.gym;
    const r = await rpc('owner_region_set', { p: { country: v.country, timezone: v.timezone, currency: v.currency, week_start: v.week_start } });
    if (r && typeof r === 'object' && r.id) setGym(r);
    else { S.gym = Object.assign({}, S.gym, { country: v.country, timezone: v.timezone, currency: v.currency, week_start: v.week_start }); setGym({}); }
    if (window.rf && window.rf.setCountry) window.rf.setCountry(v.country);
    return S.gym;
  }
  return { el, save, value: () => Object.assign({}, v) };
}

// ---------------------------------------------------------------- brand (v1.4: ready looks made from the logo)
export const COLORS = [['teal', '#0D6B6E'], ['gold', '#B07A1F'], ['red', '#B3261E'], ['orange', '#C2410C'], ['green', '#2E7D32'], ['blue', '#1D4ED8'],
  ['navy', '#1E3A5F'], ['purple', '#6D28D9'], ['magenta', '#A21CAF'], ['charcoal', '#2B2F33'], ['olive', '#5B6B1F'], ['brown', '#7C4A2D']];
const ACCENTS = [['gold', '#B07A1F'], ['amber', '#D97706'], ['lime', '#65A30D'], ['sky', '#0284C7'], ['rose', '#E11D48'], ['silver', '#8A9499']];
const hex6u = c => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c.toUpperCase() : null);
/** Only data URLs of images may be shown as a logo. */
export const safeLogo = u => (typeof u === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : null);

/**
 * A picked image to a clean square logo (a data URL, about 15 to 60 KB):
 *  - empty margins around the mark are cut, so a logo with a lot of white around it is not tiny in the app;
 *  - a transparent logo is laid on a plate that makes it readable: white under a dark mark, near black under a light one;
 *  - a logo with its own background keeps it (a black badge stays black), the square's sides take that colour.
 */
export function shrinkLogo(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return rej(friendly(t('e_logo_type')));
    if (file.size > 8 * 1024 * 1024) return rej(friendly(t('e_logo_big')));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if ((img.naturalWidth || 0) * (img.naturalHeight || 0) > 40e6) return rej(friendly(t('e_logo_big')));
      try { res(cleanLogo(img)); } catch (e) { rej(friendly(t('e_logo_type'))); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(friendly(t('e_logo_type'))); };
    img.src = url;
  });
}
export let wideLast = false;   // the last logo was a wide word mark
function cleanLogo(img) {
  // read the picture at a working size
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  const k = Math.min(1, 640 / Math.max(W0, H0)), W = Math.max(1, Math.round(W0 * k)), H = Math.max(1, Math.round(H0 * k));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'); x.drawImage(img, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  const at = (i, j) => (j * W + i) * 4;
  // the background: transparent when the corners are, else the colour the four corners share
  const cs = [at(0, 0), at(W - 1, 0), at(0, H - 1), at(W - 1, H - 1)];
  const clear = cs.filter(o => d[o + 3] < 40).length >= 3;
  const bg = clear ? null : [0, 1, 2].map(c => Math.round(cs.reduce((s, o) => s + d[o + c], 0) / 4));
  const isInk = o => clear ? d[o + 3] > 40 : d[o + 3] > 40 && Math.abs(d[o] - bg[0]) + Math.abs(d[o + 1] - bg[1]) + Math.abs(d[o + 2] - bg[2]) > 60;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, inkL = 0, inkN = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const o = at(i, j);
    if (!isInk(o)) continue;
    if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j;
    if (clear) { inkL += (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255; inkN++; }
  }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  // the plate behind the logo
  let plate;
  if (clear) plate = inkN && inkL / inkN > 0.72 ? '#141414' : '#ffffff';
  else plate = 'rgb(' + bg.join(',') + ')';
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, pad = Math.round(Math.max(bw, bh) * 0.12);
  const side = 256, out = document.createElement('canvas'); out.width = out.height = side;
  const o2 = out.getContext('2d');
  o2.fillStyle = plate; o2.fillRect(0, 0, side, side);
  const box = Math.max(bw, bh) + pad * 2, sc = side / box;
  o2.imageSmoothingQuality = 'high';
  o2.drawImage(cv, x0, y0, bw, bh, (side - bw * sc) / 2, (side - bh * sc) / 2, bw * sc, bh * sc);
  let data = out.toDataURL('image/jpeg', 0.9);
  if (data.length > 60000) data = out.toDataURL('image/jpeg', 0.78);
  // a wide word mark becomes small in a square: say so, a square version (the symbol) reads better in the app
  wideLast = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh)) > 2.4 && bw > bh;
  return data;
}

/** The colours a look runs with in a light page, for the cards and the preview. */
const lookKey = l => [l.look, l.primary, l.accent, l.hero || '', l.surface || 'auto'].join('|');

/** A small member-app screen painted with one look: the owner sees his own gym, not a colour swatch. */
function lookScreen(look, logo, big) {
  const pal = palette(look, false);
  const g = S.gym, gname = nameOf(g) || 'Gym', p = activePackages()[0];
  const card = pal.dark ? '#161718' : '#ffffff', fg = pal.dark ? '#F2F2F2' : '#141414', mut = pal.dark ? '#A3A3A3' : '#5F5F5F';
  const mark = logo ? h('img', { src: logo, alt: '' }) : initial(gname);
  return h('div', { class: 'lk-screen' + (big ? ' big' : ''), style: { background: pal.bg, color: fg }, 'aria-hidden': 'true' },
    h('div', { class: 'lk-hero', style: { color: pal.onHero, boxShadow: pal.heroOwn ? `inset 0 0 0 1px ${pal.primary}66` : 'none',
      // the accent circle in the card's top corner, as in the members' app (a background, so it never leaves the card)
      background: `radial-gradient(circle at ${lang() === 'ar' ? '0' : '100%'} 0, color-mix(in srgb, ${pal.accent} 24%, transparent) 0 ${big ? 92 : 44}px, transparent ${big ? 93 : 45}px), linear-gradient(150deg, ${pal.hero}, ${mixDark(pal.hero, pal.onHero)})` } },
      h('span', { class: 'lk-lg', style: { background: logo ? 'transparent' : pal.primary, color: pal.onPrimary, boxShadow: pal.heroOwn ? `0 0 0 2px ${pal.primary}` : '0 0 0 2px rgba(255,255,255,.25)' } }, mark),
      h('b', { class: 'lk-nm' }, gname),
      big ? h('small', { style: { opacity: .8 } }, t('lk_prev_sub')) : null),
    h('div', { class: 'lk-row', style: { background: card, color: fg } },
      h('span', null, p ? nameOf(p) : t('lk_sample')), h('b', { style: { color: pal.accent } }, money(p ? p.price : samplePrice()))),
    h('div', { class: 'lk-btn', style: { background: pal.primary, color: pal.onPrimary } }, t('prev_btn')),
    big ? h('div', { class: 'lk-chips' },
      h('span', { class: 'on', style: { background: pal.primary, color: pal.onPrimary } }, t('lk_chip1')),
      h('span', { style: { color: mut, borderColor: pal.dark ? '#2A2B2E' : '#E2E2DE' } }, t('lk_chip2'))) : null);
}
// a believable price for the preview before he has packages, so he sees the accent colour on a price
const samplePrice = () => { const c = (S.gym && S.gym.currency) || 'EGP'; return c === 'EGP' ? 1000 : ['SAR', 'AED', 'QAR', 'TRY'].includes(c) ? 300 : ['KWD', 'BHD', 'OMR', 'JOD'].includes(c) ? 25 : 60; };
const mixDark = (c, on) => (on === '#ffffff' ? `color-mix(in srgb, ${c} 50%, #000)` : `color-mix(in srgb, ${c} 70%, #fff)`);

export function brandEditor() {
  const b = brandOf(S.gym);
  let logo = safeLogo(b.logo);
  let info = { colors: [], muted: true, dark: false, none: true };   // what the logo says (logoColors)
  let options = [];                                            // the ready looks for this logo
  // the brand being edited: one of the looks, or his own colours
  const raw = (S.gym && S.gym.brand) || {};                     // what he saved (brandOf fills defaults)
  let cur = { look: raw.look || (raw.theme === 'refka' ? 'refka' : raw.primary ? 'custom' : null), theme: themeOf(b),
    primary: hex6u(b.primary) || '#0D6B6E', accent: hex6u(b.accent) || '#C9973A', hero: hex6u(b.hero), surface: b.surface || 'auto' };
  let touched = false;                                          // something changed in this visit (save needed)
  let touchedByOwner = false;                                   // he picked a look himself
  let showCustom = cur.look === 'custom';

  const logoErr = h('div', { class: 'err', role: 'alert' });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'data-k': 'logo-file' });
  const drop = h('button', { type: 'button', class: 'lk-drop', 'data-act': 'logo-pick', onclick: () => file.click() });
  const removeBtn = h('button', { type: 'button', class: 'btn link', 'data-act': 'logo-remove', onclick: async () => { logo = null; wide = false; if (await readLogo()) { keepLook(); paint(); } } }, t('logo_remove'));
  let wide = false;
  const wideNote = h('div', { class: 'notice', id: 'logo-wide' });
  const grid = h('div', { class: 'lk-grid', role: 'radiogroup', 'aria-label': t('lk_pick') });
  const pickHint = h('div', { class: 'hint' });
  const big = h('div', { class: 'lk-big' });
  const customBox = h('div', { class: 'list lk-custom' });
  const customBtn = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'lk-custom', 'aria-expanded': 'false', onclick: () => {
    showCustom = !showCustom;
    if (showCustom && cur.look !== 'custom') { cur = Object.assign({}, cur, { look: 'custom', theme: 'gym' }); touched = true; touchedByOwner = true; }
    paint();
  } });

  let seq = 0;                                                  // only the latest logo read may set the looks
  async function readLogo() {
    const my = ++seq;
    const inf = logo ? await logoColors(logo) : { colors: [], muted: true, dark: false, none: true };
    if (my !== seq) return false;
    info = inf; options = looks(info); return true;
  }
  const pickBest = () => { const o = options[0]; cur = Object.assign({}, o); touched = true; showCustom = false; };
  // a new or removed logo keeps the kind of look he chose (black edition stays black, own colours stay his)
  const keepLook = () => {
    if (cur.look === 'custom') { touched = true; return; }
    const same = options.find(o => o.look === cur.look);
    if (same) { cur = Object.assign({}, same); touched = true; showCustom = false; } else pickBest();
  };

  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    const r = await run(drop, logoErr, () => shrinkLogo(f));
    if (!r.ok) return;
    logo = r.data; wide = wideLast;
    if (!await readLogo()) return;
    // a first logo: start from the look that suits it best; a changed logo keeps the kind of look he chose
    if (touchedByOwner) keepLook(); else pickBest();
    paint();
  });

  const sw = (list, get, set, extra) => h('div', { class: 'swatches', role: 'radiogroup' },
    [...extra.filter(x => !list.some(([, c]) => c === x)).map(x => [t('logo') + ' ' + x, x]), ...list].map(([n, hx]) => {
      const on = get() === hx.toUpperCase();
      return h('button', { type: 'button', class: 'sw' + (on ? ' on' : ''), role: 'radio', 'aria-checked': String(on), 'aria-label': n, 'data-c': hx, style: { background: hx },
        onclick: () => { set(hx.toUpperCase()); touched = true; paint(); } });
    }));
  const picker = (get, set, label) => {
    const inp = h('input', { type: 'color', class: 'lk-color', value: get().toLowerCase(), 'aria-label': label });
    inp.addEventListener('input', () => { set(inp.value.toUpperCase()); touched = true; paintSoft(); });
    inp.addEventListener('change', () => paint());
    return h('label', { class: 'lk-pick' }, inp, h('span', null, t('lk_any')));
  };

  function paintCustom() {
    const logoCols = info.colors.map(x => x.toUpperCase());
    const set = (k, v) => { cur[k] = v; cur.look = 'custom'; cur.theme = 'gym'; touchedByOwner = true; };
    const surf = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('lk_page') }, ['auto', 'light', 'dark'].map(v =>
      h('button', { type: 'button', class: cur.surface === v ? 'on' : '', role: 'radio', 'aria-checked': String(cur.surface === v), 'data-surface': v,
        onclick: () => { set('surface', v); if (v === 'dark' && !cur.hero) cur.hero = '#141414'; if (v !== 'dark' && cur.hero === '#141414') cur.hero = null; touched = true; paint(); } }, t('lk_page_' + v))));
    fill(customBox,
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('color_primary')), h('div', { class: 'hint' }, t('color_primary_h')),
        sw(COLORS, () => cur.primary, v => set('primary', v), logoCols), picker(() => cur.primary, v => set('primary', v), t('color_primary'))),
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('color_accent')), h('div', { class: 'hint' }, t('color_accent_h')),
        sw(ACCENTS, () => cur.accent, v => set('accent', v), logoCols), picker(() => cur.accent, v => set('accent', v), t('color_accent'))),
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('lk_page')), h('div', { class: 'hint' }, t('lk_page_h')), surf));
  }
  // while he drags a colour picker only the previews change, so the picker keeps its place
  function paintSoft() { fill(big, lookScreen(cur, logo, true)); for (const c of grid.children) c.classList.remove('on'); }

  function paint() {
    fill(drop, logo ? h('span', { class: 'lk-logo' }, h('img', { src: logo, alt: t('logo') })) : h('span', { class: 'lk-plus' }, '+'),
      h('span', { class: 'tx' }, h('b', null, logo ? t('logo_change') : t('logo_add')), h('small', null, t('lk_drop_h'))));
    removeBtn.hidden = !logo;
    wideNote.hidden = !(logo && wide); wideNote.textContent = t('lk_wide');
    pickHint.textContent = t(logo ? 'lk_pick_h' : 'lk_pick_h0');
    const selKey = cur.look === 'custom' ? null : lookKey(cur);
    fill(grid, options.map((o, i) => {
      const on = selKey === lookKey(o) || (cur.look === o.look && cur.look === 'refka');
      return h('button', { type: 'button', class: 'lk-card' + (on ? ' on' : ''), role: 'radio', 'aria-checked': String(on), 'data-look': o.look,
        onclick: () => { cur = Object.assign({}, o); touched = true; touchedByOwner = true; showCustom = false; paint(); } },
        lookScreen(o, logo, false),
        h('span', { class: 'lk-name' }, h('b', null, t('lk_' + o.look + (o.look === 'noir' && info.muted ? '_m' : ''))), i === 0 && logo ? h('em', null, t('lk_best')) : null),
        h('small', null, t('lk_' + o.look + '_h')));
    }));
    fill(big, lookScreen(cur, logo, true));
    customBox.hidden = !showCustom;
    customBtn.setAttribute('aria-expanded', String(showCustom));
    fill(customBtn, t(showCustom ? 'lk_custom_hide' : 'lk_custom'));
    if (showCustom) paintCustom();
  }

  const el = h('div', { class: 'list', id: 'brand-editor' },
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('logo'), h('span', { class: 'optl' }, ' ' + t('optional'))),
      drop, file, wideNote, removeBtn, logoErr),
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('lk_pick')), pickHint, grid),
    customBtn, customBox,
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('prev_title')), big));

  // first paint: the looks for the saved logo; a gym that never chose starts on the best one
  readLogo().then(okRead => {
    if (!okRead) return;
    if (!cur.look) pickBest(); else touched = false;
    if (cur.look && cur.look !== 'custom' && cur.look !== 'refka' && !options.some(o => lookKey(o) === lookKey(cur))) { cur.look = 'custom'; showCustom = true; }
    paint();
  });
  options = looks(info); if (!cur.look) pickBest(); paint();

  async function save() {
    const was = brandOf(S.gym);
    // opened and saved without a change: nothing is written (an older gym keeps its theme exactly as it runs today)
    if (!touched && (was.logo || null) === logo && raw.primary) return;
    const brand = { logo, primary: cur.primary, accent: cur.accent, theme: cur.look === 'refka' ? 'refka' : 'gym',
      surface: cur.surface || 'auto', hero: cur.hero || null, look: cur.look || 'custom' };
    const same = (was.logo || null) === logo && hex6u(was.primary) === brand.primary && hex6u(was.accent) === brand.accent && themeOf(was) === brand.theme
      && (was.surface || 'auto') === brand.surface && (hex6u(was.hero) || null) === brand.hero && (was.look || null) === brand.look;
    if (same && S.gym.brand && S.gym.brand.primary) return;
    setGym(await rpc('owner_update_gym', { p_patch: { brand } }));
  }
  return { el, save, touched: () => touched };
}

// ---------------------------------------------------------------- packages (v2 editor lives in packages.js)
export { packagesEditor, autoName } from './packages.js';
import { daysOf } from './packages.js';

// ---------------------------------------------------------------- how members pay
export function payEditor() {
  const p = payOf(S.gym);
  // A gym still in setup that never saved a way to pay: cash at the desk starts on (the owner can turn it off).
  const fresh = !(S.gym && S.gym.status === 'live') && !p.instapay && !p.wallet && !p.cash;
  let cash = fresh ? true : !!p.cash;
  const insta = h('input', { class: 'input ltr', dir: 'ltr', maxlength: 60, autocapitalize: 'none', spellcheck: 'false', value: p.instapay || '', placeholder: gymCountry() === 'EG' ? 'name@instapay' : 'IBAN / pay.link' });
  const wallet = h('input', { class: 'input ltr', dir: 'ltr', inputmode: 'tel', maxlength: 16, value: p.wallet || '', placeholder: phoneEx() });
  const fI = field(t('pay_insta'), insta, { optional: true, hint: t('pay_insta_h') });
  const fW = field(t('pay_wallet'), wallet, { optional: true, hint: t('pay_wallet_h') });
  const el = h('div', { class: 'list' },
    h('div', { class: 'notice' }, t('pay_note')),
    fI, fW,
    h('div', { class: 'card soft' }, h('div', { class: 'trow' },
      h('div', { class: 'tx' }, h('b', null, t('pay_cash')), h('small', null, t('pay_cash_h'))),
      toggle(cash, v => { cash = v; }, t('pay_cash')))));
  async function save() {
    const i = insta.value.trim(), w = latinDigits(wallet.value).replace(/[^\d]/g, '');
    let bad = false;
    if (i && i.length < 4) { fI.setErr(t('e_insta')); bad = true; }
    if (w && !/^01[0125]\d{8}$/.test(w)) { fW.setErr(t('e_wallet')); bad = true; }
    if (bad) throw friendly(t('e_fix'));
    if (!i && !w && !cash) throw friendly(t('err_need_pay'));
    const pay = { cash };
    if (i) pay.instapay = i;
    if (w) pay.wallet = w;
    setGym(await rpc('owner_update_gym', { p_patch: { pay } }));
  }
  return { el, save };
}

// ---------------------------------------------------------------- members import
const GENDER = { m: 'm', male: 'm', man: 'm', boy: 'm', 'ذكر': 'm', 'راجل': 'm', 'ولد': 'm', 'رجل': 'm', f: 'f', female: 'f', woman: 'f', girl: 'f', 'أنثى': 'f', 'انثى': 'f', 'ست': 'f', 'بنت': 'f', 'سيدة': 'f' };

/** A typed or pasted phone to '+<digits>' for the gym's country (CONTRACT-v1.3 1.3), or null when it does not look like
 *  a phone. Egypt keeps its stricter v1 check (mobile 01x only, and the Excel case where the first zero was eaten). */
export function normPhone(v) {
  if (gymCountry() !== 'EG') {
    const s = latinDigits(v).trim();
    return /^(\+|00)?[\d\s().-]{7,20}$/.test(s) ? e164(s, gymCountry()) : null;
  }
  let d = latinDigits(v).replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^1[0125]\d{8}$/.test(d)) d = '20' + d;           // Excel ate the first zero
  else if (/^01[0125]\d{8}$/.test(d)) d = '2' + d;
  if (d.startsWith('20')) return /^201[0125]\d{8}$/.test(d) ? '+' + d : null;
  return /^\d{10,15}$/.test(d) && /^\s*(\+|00)/.test(latinDigits(v)) ? '+' + d : null;
}
export function parseDate(v) {
  const s = latinDigits(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function matchPackage(cell) {
  const s = latinDigits(cell).trim().toLowerCase(); if (!s) return null;
  // Two packages can share a name ("شهر" for men and for women): the general one (no category, shown) goes first.
  const pk = S.packages.slice().sort((a, b) => (a.active === false) - (b.active === false) || !!a.category - !!b.category);
  let p = pk.find(x => (x.name || '').toLowerCase() === s || (x.name_ar || '') === s);
  if (p) return p;
  let months = null;
  const m = s.match(/^(\d{1,2})\s*(m|mo|month|months|شهر|شهور|اشهر|أشهر)?$/);
  if (m) months = +m[1];
  else if (s === 'شهر' || s === 'month') months = 1;
  else if (s === 'شهرين') months = 2;
  else if (s === 'سنة' || s === 'سنه' || s === 'year' || s === '1 year') months = 12;
  else if (s === 'نص سنة' || s === 'نص سنه') months = 6;
  return months ? pk.find(x => (daysOf(x) || 0) === months * 30 && !x.sessions) || pk.find(x => (daysOf(x) || 0) === months * 30) || pk.find(x => x.months === months) || null : null;
}
/** Turn pasted text (Excel, Sheets, WhatsApp list) into rows. Columns can come in any order. */
export function parseMembers(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let cells = line.includes('\t') ? line.split('\t') : line.split(/[,;،]/);
    cells = cells.map(c => c.trim()).filter(Boolean);
    if (cells.length === 1) {                              // "Ahmed Ali 01012345678"
      const m = latinDigits(cells[0]).match(/^(.*?)[\s:-]*((?:\+|00)?[\d\s-]{10,17})$/);
      if (m && m[1].trim()) cells = [m[1].trim(), m[2].trim()];
    }
    const r = { name: '', phoneRaw: '', gender: null, package_id: null, ends: null };
    for (const c of cells) {
      const low = c.toLowerCase();
      if (!r.phoneRaw && normPhone(c)) { r.phoneRaw = c; continue; }
      if (!r.ends && parseDate(c)) { r.ends = parseDate(c); continue; }
      if (!r.gender && GENDER[low]) { r.gender = GENDER[low]; continue; }
      if (!r.package_id) { const p = matchPackage(c); if (p) { r.package_id = p.id; continue; } }
      if (!r.name && /\p{L}/u.test(c)) { r.name = c; continue; }
      if (!r.phoneRaw && /^[\d\s+()-]{6,}$/.test(latinDigits(c))) r.phoneRaw = c;   // looks like a phone but is wrong: keep it so he can fix it
    }
    // A header line has words only and no phone: skip it.
    if (!r.phoneRaw && /^(name|الاسم|اسم|الإسم|member|العضو)$/i.test(r.name)) continue;
    out.push(r);
  }
  return out;
}

/** onDone(result) is called after a successful import with nothing left to fix. */
export function importer({ onDone } = {}) {
  let rows = [];
  const ta = h('textarea', { class: 'input', dir: 'auto', placeholder: t('imp_ph'), 'aria-label': t('imp_paste') });
  const readBtn = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'imp-read', onclick: () => {
    const got = parseMembers(ta.value);
    if (!got.length) { pasteErr.textContent = t('e_imp_empty'); return; }
    pasteErr.textContent = ''; rows = rows.concat(got); ta.value = ''; paint();
    listEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } }, t('imp_read'));
  const pasteErr = h('div', { class: 'err', role: 'alert' });
  const defPkg = h('select', { class: 'input' });
  const defEnd = h('input', { class: 'input', type: 'date' });
  const defaults = h('div', { class: 'card soft' }, h('small', null, t('imp_def_h')),
    h('div', { class: 'grid2' }, field(t('imp_def_pkg'), defPkg), field(t('imp_def_end'), defEnd)));
  const summary = h('div', { class: 'notice' });
  const listEl = h('div', { class: 'list' });
  const sendErr = h('div', { class: 'err', role: 'alert' });
  const result = h('div', { class: 'notice ok', id: 'imp-result', hidden: true, role: 'status' });
  const sendBtn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'imp-send' });
  const handBtn = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'imp-hand', onclick: () => editRow(null) }, '+ ' + t('imp_hand'));
  const previewBox = h('div', { class: 'list' }, h('div', { class: 'section-label' }, t('imp_preview')), summary, defaults, listEl, sendErr, sendBtn);

  const pkgOptions = (sel, cur, none) => fill(sel, h('option', { value: '' }, none),
    activePackages().map(p => h('option', { value: p.id, selected: p.id === cur }, nameOf(p))));
  pkgOptions(defPkg, '', t('imp_none'));
  defPkg.addEventListener('change', () => {
    const p = S.packages.find(x => x.id === defPkg.value);
    if (p && !defEnd.value) defEnd.value = addMonths(today(), p.months);
    paint();
  });
  defEnd.addEventListener('change', () => paint());

  function validate() {
    const seen = new Map();
    rows.forEach(r => {
      r.phone = normPhone(r.phoneRaw); r.err = r.srv || null;
      if (!r.name || r.name.trim().length < 2) r.err = t('e_row_name');
      else if (r.name.trim().length > 60) r.err = t('e_row_long');
      else if (!r.phone) r.err = r.phoneRaw ? t('e_row_phone', { ex: phoneEx() }) : t('e_row_nophone');
      else if (seen.has(r.phone)) r.err = t('e_row_dup');
      if (r.phone && !seen.has(r.phone)) seen.set(r.phone, r);
    });
  }
  function paint() {
    validate();
    const bad = rows.filter(r => r.err).length, good = rows.length - bad;
    previewBox.hidden = !rows.length;
    summary.className = 'notice' + (bad ? ' warn' : ' ok');
    summary.textContent = bad ? t('imp_sum_bad', { ok: good, bad }) : t('imp_sum_ok', { ok: good });
    fill(sendBtn, t('imp_send', { n: good })); sendBtn.disabled = !good; sendBtn.hidden = !good;
    fill(listEl, rows.map(r => {
      const pk = S.packages.find(p => p.id === (r.package_id || defPkg.value));
      const ends = r.ends || defEnd.value;
      const bits = [pk ? nameOf(pk) : null, ends ? t('ends_on', { d: fmtDate(ends) }) : null, r.gender ? t(r.gender === 'm' ? 'g_m' : 'g_f') : null].filter(Boolean).join(' · ');
      return h('div', { class: 'irow' + (r.err ? ' bad' : '') },
        h('div', { class: 'tx' }, h('b', null, r.name || t('imp_noname')),
          h('small', { class: 'ltr' }, r.phone ? showPhone(r.phone) : r.phoneRaw || ''),
          bits ? h('small', null, bits) : null,
          r.err ? h('span', { class: 'err' }, r.err) : null),
        h('button', { type: 'button', class: 'btn ghost sm', onclick: () => editRow(r) }, r.err ? t('fix') : t('edit')),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('remove'), onclick: () => { rows = rows.filter(x => x !== r); paint(); } }, '✕'));
    }));
  }
  function editRow(r) {
    const isNew = !r; const d = r || { name: '', phoneRaw: '', gender: null, package_id: null, ends: null };
    sheet(close => {
      const nm = h('input', { class: 'input', dir: 'auto', maxlength: 60, value: d.name, autocomplete: 'off' });
      const pb = phoneBox({ value: d.phone ? showPhone(d.phone) : d.phoneRaw }), ph = pb.input;
      const pk = h('select', { class: 'input' }); pkgOptions(pk, d.package_id, t('imp_none'));
      const en = h('input', { class: 'input', type: 'date', value: d.ends || '' });
      let g = d.gender;
      const seg = h('div', { class: 'seg' });
      const segPaint = () => fill(seg, [['m', t('g_m')], ['f', t('g_f')], [null, t('g_none')]].map(([v, l]) =>
        h('button', { type: 'button', class: g === v ? 'on' : '', onclick: () => { g = v; segPaint(); } }, l)));
      segPaint();
      pk.addEventListener('change', () => { const p = S.packages.find(x => x.id === pk.value); if (p && !en.value) en.value = addMonths(today(), p.months); });
      const fN = field(t('m_name'), nm), fP = field(t('m_phone'), ph, { wrap: pb.wrap });
      const ok = () => {
        let bad = false;
        if (nm.value.trim().length < 2) { fN.setErr(t('e_row_name')); bad = true; }
        if (!normPhone(ph.value)) { fP.setErr(t('e_row_phone', { ex: phoneEx() })); bad = true; }
        if (bad) return;
        Object.assign(d, { name: nm.value.trim(), phoneRaw: ph.value.trim(), gender: g, package_id: pk.value || null, ends: en.value || null, srv: null });
        if (isNew) rows.push(d);
        close(); paint();
      };
      return [h('h3', null, isNew ? t('imp_hand') : t('imp_edit')), fN, fP,
        h('div', { class: 'field' }, h('div', { class: 'label' }, t('m_gender'), h('span', { class: 'optl' }, ' ' + t('optional'))), seg),
        h('div', { class: 'grid2' }, field(t('m_pkg'), pk), field(t('m_ends'), en)),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('cancel')), h('button', { type: 'button', class: 'btn primary', 'data-act': 'row-ok', onclick: ok }, isNew ? t('add') : t('save')))];
    });
  }
  sendBtn.addEventListener('click', async () => {
    validate();
    const good = rows.filter(r => !r.err);
    if (!good.length) return;
    const payload = good.map(r => {
      const o = { phone: r.phone, name: r.name.trim() };
      if (r.gender) o.gender = r.gender;
      const pk = r.package_id || defPkg.value; if (pk) o.package_id = pk;
      const en = r.ends || defEnd.value; if (en) { o.ends = en; }
      return o;
    });
    const r = await run(sendBtn, sendErr, () => rpc('owner_import_members', { p_rows: payload }));
    if (!r.ok) return;
    const res = r.data || {}, errs = res.errors || [];
    // errors[].row is the 0 based index in the rows we sent.
    const base = 0;
    const failed = new Set();
    errs.forEach(e => { const row = good[e.row - base]; if (row) { row.srv = t('err_row_' + e.code) === 'err_row_' + e.code ? errText(e) : t('err_row_' + e.code); failed.add(row); } });
    rows = rows.filter(x => x.err || failed.has(x));
    result.hidden = false;
    result.textContent = (res.updated ? t('imp_done', { a: res.added || 0, u: res.updated }) : t('imp_done_a', { a: res.added || 0 })) + (failed.size ? ' ' + t('imp_done_bad', { n: failed.size }) : '');
    paint();
    try { await loadGym(); } catch (e) { /* counts refresh is best effort */ }
    result.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (onDone) onDone(res, rows.length);
  });

  paint();
  const el = h('div', { class: 'list' },
    result,
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('imp_paste')), h('div', { class: 'hint' }, t('imp_paste_h')), ta, pasteErr),
    readBtn, handBtn, previewBox);
  return { el, pending: () => rows.length };
}

export { icon };
