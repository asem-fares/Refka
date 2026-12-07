// Editors shared by the setup wizard and Settings. Each returns { el, save }.
// save() checks the form, calls the RPC, and throws a friendly error when something is wrong.
import { t, lang } from './i18n.js';
import { h, fill, field, toggle, friendly, errText, sheet, confirmSheet, run, toast, today, addMonths, fmtDate, money, latinDigits, nameOf, initial, debounce, icon, gymCountry, showPhone, phoneBox, currencySign, phoneEx } from './ui.js';
import { palette, logoColors, themeOf, THEMES } from '../../lib/brand.js';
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

// ---------------------------------------------------------------- brand
export const COLORS = [['teal', '#0D6B6E'], ['gold', '#B07A1F'], ['red', '#B3261E'], ['orange', '#C2410C'], ['green', '#2E7D32'], ['blue', '#1D4ED8'],
  ['navy', '#1E3A5F'], ['purple', '#6D28D9'], ['magenta', '#A21CAF'], ['charcoal', '#2B2F33'], ['olive', '#5B6B1F'], ['brown', '#7C4A2D']];
const ACCENTS = [['gold', '#B07A1F'], ['amber', '#D97706'], ['lime', '#65A30D'], ['sky', '#0284C7'], ['rose', '#E11D48'], ['silver', '#8A9499']];
const safeColor = c => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : '#0D6B6E');
/** Only data URLs of images may be shown as a logo. */
export const safeLogo = u => (typeof u === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : null);

/** Shrink a picked image to a small square data URL (about 10 to 25 KB). */
function shrinkLogo(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return rej(friendly(t('e_logo_type')));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      // The whole logo fits in the square (a wide "EGO GYM" word mark is never cut); the empty sides take the colour
      // of the logo's own corner, so a logo on a yellow card stays on yellow.
      const side = 192, cv = document.createElement('canvas'); cv.width = cv.height = side;
      const x = cv.getContext('2d'), s = Math.min(side / img.width, side / img.height), w = img.width * s, hh = img.height * s;
      let bg = '#fff';
      try {
        const c1 = document.createElement('canvas'); c1.width = c1.height = 1;
        const g1 = c1.getContext('2d'); g1.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
        const px = g1.getImageData(0, 0, 1, 1).data;
        if (px[3] > 200) bg = `rgb(${px[0]},${px[1]},${px[2]})`;
      } catch (e) { /* white */ }
      x.fillStyle = bg; x.fillRect(0, 0, side, side);
      x.drawImage(img, (side - w) / 2, (side - hh) / 2, w, hh);
      let out = cv.toDataURL('image/jpeg', 0.82);
      if (out.length > 40000) out = cv.toDataURL('image/jpeg', 0.6);
      res(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(friendly(t('e_logo_type'))); };
    img.src = url;
  });
}

export function brandEditor() {
  const b = brandOf(S.gym);
  let primary = safeColor(b.primary), accent = safeColor(b.accent), logo = safeLogo(b.logo), theme = themeOf(b);
  let fromLogo = [], logoNote = '', fromLogoPicked = false;   // fromLogoPicked: the colours came from the last logo, not from him
  const DEF = { primary: COLORS[0][1], accent: ACCENTS[0][1] };
  const lz = h('div', { class: 'lz' }), prev = h('div', { class: 'mprev' });
  const logoErr = h('div', { class: 'err', role: 'alert' });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const removeBtn = h('button', { type: 'button', class: 'btn link', onclick: () => { logo = null; fromLogo = []; logoNote = ''; if (fromLogoPicked) { primary = DEF.primary; accent = DEF.accent; fromLogoPicked = false; } paint(); } }, t('logo_remove'));
  const pickBtn = h('button', { type: 'button', class: 'btn ghost sm', onclick: () => file.click() });
  const noteEl = h('div', { class: 'hint', id: 'logo-colors' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    const r = await run(pickBtn, logoErr, () => shrinkLogo(f));
    if (!r.ok) return;
    logo = r.data;
    // The gym's identity starts from its logo: take its real colours when it has some.
    const lc = await logoColors(logo);
    fromLogo = lc.colors;
    if (!lc.muted && lc.colors.length) { primary = lc.colors[0].toUpperCase(); if (lc.colors[1]) accent = lc.colors[1].toUpperCase(); logoNote = t('logo_cols'); fromLogoPicked = true; }
    else {
      // A black and white logo after a colourful one: the old logo's colours go too, as the note promises.
      if (fromLogoPicked) { primary = DEF.primary; accent = DEF.accent; fromLogoPicked = false; }
      logoNote = t('logo_mono');
    }
    paint();
  });
  const swBtn = (n, hex, get, set) => {
    const btn = h('button', { type: 'button', class: 'sw', role: 'radio', 'aria-label': n, 'data-c': hex, style: { background: hex }, onclick: () => { set(hex); fromLogoPicked = false; paint(); } });
    btn._get = get; return btn;
  };
  const prim = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('color_primary') });
  const acc = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('color_accent') });
  const withExtra = (list, cur) => {
    const extra = [...fromLogo, cur].map(x => x.toUpperCase()).filter((x, i, a) => a.indexOf(x) === i && !list.some(([, hx]) => hx.toUpperCase() === x));
    return [...extra.map(x => [t('logo') + ' ' + x, x]), ...list];
  };
  const themeSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('th_label'), id: 'theme-seg' });
  const themeHint = h('div', { class: 'hint' }), themeNow = h('div', { class: 'pill', id: 'theme-now' });
  const colorFields = h('div', { class: 'list' });
  function paint() {
    fill(prim, withExtra(COLORS, primary).map(([n, hx]) => swBtn(n, hx, () => primary, v => { primary = v; })));
    fill(acc, withExtra(ACCENTS, accent).map(([n, hx]) => swBtn(n, hx, () => accent, v => { accent = v; })));
    for (const grp of [prim, acc]) for (const x of grp.children) { const on = x.dataset.c.toLowerCase() === x._get().toLowerCase(); x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); }
    fill(themeSeg, THEMES.map(v => {
      const bt = h('button', { type: 'button', class: theme === v ? 'on' : '', role: 'radio', 'aria-checked': String(theme === v), 'data-theme': v, onclick: () => { theme = v; paint(); } }, t('th_' + v));
      return bt;
    }));
    themeHint.textContent = t('th_' + theme + '_h');
    colorFields.hidden = theme === 'refka';
    const pal = palette({ primary, accent, theme }, false);
    // Say it only when Automatic falls back to Refka colours: the one case the owner might not expect.
    themeNow.textContent = t('th_now_refka'); themeNow.hidden = !(pal.mode === 'refka' && theme !== 'refka');
    noteEl.textContent = logoNote; noteEl.hidden = !logoNote;
    const gname = nameOf(S.gym) || 'Gym';
    const mark = () => (logo ? h('img', { src: logo, alt: '' }) : initial(gname));
    fill(lz, mark()); lz.style.background = logo ? '#fff' : pal.primary;
    fill(pickBtn, logo ? t('logo_change') : t('logo_add'));
    removeBtn.hidden = !logo;
    const p = activePackages()[0];
    fill(prev,
      h('div', { class: 'cov', style: { background: pal.primary } }),
      h('div', { class: 'bd' },
        h('div', { class: 'lg', style: { background: logo ? '#fff' : pal.primary, color: pal.onPrimary } }, mark()),
        h('div', { class: 'nm' }, gname),
        h('div', { class: 'pr', style: { color: pal.accent } }, p ? nameOf(p) + ' · ' + money(p.price) : t('prev_price')),
        h('div', { class: 'mb', style: { background: pal.primary, color: pal.onPrimary } }, t('prev_btn'))));
  }
  fill(colorFields,
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('color_primary')), h('div', { class: 'hint' }, t('color_primary_h')), prim),
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('color_accent')), h('div', { class: 'hint' }, t('color_accent_h')), acc));
  paint();
  const el = h('div', { class: 'list' },
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('logo'), h('span', { class: 'optl' }, ' ' + t('optional'))),
      h('div', { class: 'logo-zone' }, lz, h('div', { class: 'col' }, pickBtn, removeBtn, file)), logoErr, noteEl,
      h('div', { class: 'hint' }, t('logo_h'))),
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('th_label')), themeSeg, themeHint),
    colorFields,
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('prev_title')), themeNow, prev));
  async function save() {
    const cur = brandOf(S.gym);
    if (cur.primary === primary && cur.accent === accent && (cur.logo || null) === logo && themeOf(cur) === theme && S.gym.brand && S.gym.brand.primary) return;
    setGym(await rpc('owner_update_gym', { p_patch: { brand: { primary, accent, logo, theme } } }));
  }
  return { el, save };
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
