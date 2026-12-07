// Per-gym region for every Refka front end (CONTRACT-v1.3 part 1): countries, phone numbers, money, days in the
// gym's time zone. Pure functions, no DOM, so the same file runs in the browser and in Node tests.
// Country data comes from lib/countries.js (generated from the rf_countries seed, one source of truth with SQL).
import { COUNTRIES } from './countries.js';

export { COUNTRIES };
export const DEFAULT_COUNTRY = 'EG';
const FALLBACK = { code: 'EG', dial: '20', trunk: '0', currency: 'EGP', tz: 'Africa/Cairo', week_start: 6, name_en: 'Egypt', name_ar: 'مصر' };
const BY = new Map(COUNTRIES.map(c => [String(c.code).toUpperCase(), c]));

// lib/api.js (a classic script) normalizes phones for sign in; it learns the full list here.
const W = typeof window !== 'undefined' ? window : null;
if (W && W.rf && typeof W.rf.setCountries === 'function') W.rf.setCountries(COUNTRIES);

/** Country row for a code, the default country when unknown. */
export const country = code => BY.get(String(code || '').toUpperCase()) || BY.get(DEFAULT_COUNTRY) || FALLBACK;
export const hasCountry = code => BY.has(String(code || '').toUpperCase());
export const countryName = (c, lang) => { c = typeof c === 'string' ? country(c) : c; return (lang === 'ar' ? c.name_ar || c.name_en : c.name_en || c.name_ar) || c.code; };
export const dialText = code => '+' + country(code).dial;

/** Countries sorted by their name in a language (for pickers). */
export function countriesSorted(lang) {
  const coll = new Intl.Collator(lang === 'ar' ? 'ar' : 'en');
  return COUNTRIES.slice().sort((a, b) => coll.compare(countryName(a, lang), countryName(b, lang)));
}

// ---------------------------------------------------------------- time zones
export function browserZone() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } }
// Zones of countries that span more than one zone (or use an alias), so the browser zone still finds the country.
const EXTRA_ZONES = {
  'America/Chicago': 'US', 'America/Denver': 'US', 'America/Phoenix': 'US', 'America/Los_Angeles': 'US', 'America/Anchorage': 'US',
  'Pacific/Honolulu': 'US', 'America/Detroit': 'US', 'America/Indiana/Indianapolis': 'US', 'America/Boise': 'US',
  'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Winnipeg': 'CA', 'America/Halifax': 'CA', 'America/Regina': 'CA', 'America/St_Johns': 'CA', 'America/Montreal': 'CA',
  'America/Mexico_City': 'MX', 'America/Tijuana': 'MX', 'America/Monterrey': 'MX', 'America/Cancun': 'MX',
  'America/Manaus': 'BR', 'America/Fortaleza': 'BR', 'America/Recife': 'BR', 'America/Bahia': 'BR',
  'America/Argentina/Cordoba': 'AR', 'America/Buenos_Aires': 'AR',
  'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU', 'Australia/Hobart': 'AU', 'Australia/Darwin': 'AU',
  'Asia/Calcutta': 'IN', 'Asia/Kolkata': 'IN', 'Asia/Jakarta': 'ID', 'Asia/Makassar': 'ID', 'Asia/Jayapura': 'ID',
  'Asia/Kuching': 'MY', 'Pacific/Chatham': 'NZ', 'Atlantic/Canary': 'ES', 'Africa/Ceuta': 'ES', 'Atlantic/Madeira': 'PT', 'Atlantic/Azores': 'PT',
  'Europe/Kiev': 'UA', 'Europe/Kyiv': 'UA', 'Asia/Istanbul': 'TR', 'Europe/Belfast': 'GB', 'Asia/Aden': 'YE', 'Africa/El_Aaiun': 'MA',
};
/** The country of a zone, or null. */
export function countryOfZone(tz) {
  if (!tz) return null;
  for (const c of COUNTRIES) if (c.tz === tz) return c;
  const x = EXTRA_ZONES[tz];
  return x && BY.has(x) ? BY.get(x) : null;
}
export const zoneBelongs = (tz, code) => { const c = countryOfZone(tz); return !!c && c.code === country(code).code; };
/** The owner's likely country from the browser time zone, else Egypt. */
export const guessCountry = () => {
  // "Join now" on refka.tech passes the country the visitor picked for prices (?country=SA): that wins.
  try { const q = (new URLSearchParams(location.search).get('country') || '').toUpperCase(); if (BY.has(q)) return q; } catch (e) { /* no location (tests) */ }
  return (countryOfZone(browserZone()) || country(DEFAULT_COUNTRY)).code;
};
/** Country, zone (browser zone when it belongs to the country), currency and week start for a new gym. */
export function regionDefaults(code) {
  const c = country(code), bz = browserZone();
  return { country: c.code, timezone: zoneBelongs(bz, c.code) ? bz : c.tz, currency: c.currency, week_start: Number(c.week_start) };
}
export function allZones() {
  let z = [];
  try { z = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []; } catch (e) { z = []; }
  if (!z.length) z = [...new Set(COUNTRIES.map(c => c.tz))].sort();
  return z;
}
/** Zones offered first for a country: its default, any known extra zones, the browser zone when it belongs. */
export function zonesFor(code) {
  const c = country(code), out = [c.tz];
  for (const z in EXTRA_ZONES) if (EXTRA_ZONES[z] === c.code && !out.includes(z) && validZone(z)) out.push(z);
  const bz = browserZone(); if (bz && zoneBelongs(bz, c.code) && !out.includes(bz)) out.splice(1, 0, bz);
  return out;
}
const fmtCache = new Map();
function dtf(key, make) { let f = fmtCache.get(key); if (!f) { f = make(); fmtCache.set(key, f); } return f; }
export function validZone(tz) { try { dtf('v' + tz, () => new Intl.DateTimeFormat('en-US', { timeZone: tz })); return true; } catch (e) { return false; } }
const safeZone = tz => (tz && validZone(tz) ? tz : FALLBACK.tz);
/** City part of a zone for display: "America/New_York" -> "New York". */
export const zoneLabel = tz => String(tz || '').split('/').slice(1).join(' / ').replace(/_/g, ' ') || String(tz || '');
/** UTC offset of a zone now, like "GMT+2". */
export function zoneOffset(tz, at) {
  try {
    const p = dtf('o' + tz, () => new Intl.DateTimeFormat('en-US', { timeZone: safeZone(tz), timeZoneName: 'shortOffset' })).formatToParts(new Date(at || Date.now()));
    const x = p.find(y => y.type === 'timeZoneName'); return x ? x.value : '';
  } catch (e) { return ''; }
}

function parts(ms, tz) {
  const f = dtf('p' + tz, () => new Intl.DateTimeFormat('en-GB', { timeZone: safeZone(tz), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }));
  const o = {};
  for (const x of f.formatToParts(new Date(ms == null ? Date.now() : ms))) o[x.type] = x.value;
  if (o.hour === '24') o.hour = '00';
  return o;
}
/** Calendar day 'YYYY-MM-DD' of a moment in a zone. */
export const dayIn = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
/** Clock time 'HH:MM' (24 h) of a moment in a zone. */
export const timeIn = (ms, tz) => { const p = parts(ms, tz); return `${p.hour}:${p.minute}`; };
/** Hour 0..23 of a moment in a zone. */
export const hourIn = (ms, tz) => Number(parts(ms, tz).hour) % 24;
/** Wall clock 'YYYY-MM-DDTHH:MM' of a moment in a zone (for <input type=datetime-local>). */
export const wallClock = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
/** The moment (ISO) for a wall clock 'YYYY-MM-DDTHH:MM' in a zone (inverse of wallClock). */
export function fromWallClock(v, tz) {
  const want = Date.parse(v + ':00Z');
  if (isNaN(want)) return null;
  let d = want;
  for (let i = 0; i < 3; i++) { const diff = Date.parse(wallClock(d, tz) + ':00Z') - want; if (!diff) break; d -= diff; }
  return new Date(d).toISOString();
}
export function addDays(iso, n) { const [y, m, d] = String(iso).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
export const dow = iso => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
/** First day of the week holding iso, weeks starting on ws (0 = Sunday ... 6 = Saturday). */
export const weekStartOf = (iso, ws) => addDays(iso, -((dow(iso) - (Number(ws) || 0) + 7) % 7));
const loc = lang => (lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB');
/** Weekday name, 0 = Sunday. */
export const weekdayName = (d, lang, style) => new Intl.DateTimeFormat(loc(lang), { weekday: style || 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + Number(d))));

// ---------------------------------------------------------------- money
const numLoc = lang => (lang === 'ar' ? 'ar-u-nu-latn' : 'en');
const okCur = c => (/^[A-Z]{3}$/.test(String(c || '')) ? String(c) : FALLBACK.currency);
/** 1500 -> "EGP 1,500" / "1,500 ج.م." (Intl currency format, no decimals). */
export function money(n, currency, lang) {
  const v = Number(n) || 0;
  try {
    return dtf('m' + lang + okCur(currency), () => new Intl.NumberFormat(numLoc(lang), { style: 'currency', currency: okCur(currency), maximumFractionDigits: 0, minimumFractionDigits: 0 })).format(v);
  } catch (e) { return v.toLocaleString('en-US') + ' ' + okCur(currency); }
}
/** The currency sign alone, for field labels ("ج.م.", "$", "EGP"). */
export function currencySign(currency, lang) {
  try {
    const p = new Intl.NumberFormat(numLoc(lang), { style: 'currency', currency: okCur(currency), maximumFractionDigits: 0 }).formatToParts(1);
    const x = p.find(y => y.type === 'currency'); return x ? x.value : okCur(currency);
  } catch (e) { return okCur(currency); }
}
export function currencyName(currency, lang) {
  try { return new Intl.DisplayNames([lang === 'ar' ? 'ar' : 'en'], { type: 'currency' }).of(okCur(currency)) || okCur(currency); } catch (e) { return okCur(currency); }
}
export const currencies = () => [...new Set(COUNTRIES.map(c => c.currency).filter(Boolean))].sort();

// ---------------------------------------------------------------- phones
export const latinDigits = s => String(s == null ? '' : s).replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, c => c.charCodeAt(0) - 0x6F0);
/**
 * Digits of the full international number (no +), mirroring SQL rf_phone(p, country):
 * a leading + or 00 means already international; otherwise one leading trunk prefix is dropped and the dial code
 * put in front. Egypt keeps exactly the v1 rule (only 01xxxxxxxxx gets the 20) so existing logins never change.
 */
export function phoneDigits(raw, code) {
  const s = latinDigits(raw).trim();
  let d = s.replace(/[^\d]/g, '');
  if (!d) return '';
  const c = country(code);
  if (c.code === 'EG') { if (d.startsWith('00')) d = d.slice(2); return /^01\d{9}$/.test(d) ? '2' + d : d; }   // v1 rule, unchanged
  if (d.startsWith('00')) return d.slice(2);
  if (s.startsWith('+')) return d;
  if (c.trunk && d.startsWith(c.trunk)) d = d.slice(c.trunk.length);
  return c.dial + d;
}
export const validPhone = (raw, code) => /^\d{10,15}$/.test(phoneDigits(raw, code));
/** '+<digits>' or null. */
export const e164 = (raw, code) => (validPhone(raw, code) ? '+' + phoneDigits(raw, code) : null);
/** A stored +number shown the local way for the gym's country: +201012345678 -> 01012345678; other countries stay +. */
export function localPhone(p, code) {
  const s = String(p || '');
  if (!s) return '';
  const c = country(code);
  if (s.startsWith('+' + c.dial)) return (c.trunk && c.trunk !== c.dial ? c.trunk : '') + s.slice(1 + c.dial.length);
  return s;
}
/** A local example number for placeholders. */
export function phoneExample(code) {
  const c = country(code);
  const EX = { EG: '01012345678', SA: '0501234567', AE: '0501234567', US: '2015550123', CA: '4165550123', GB: '07400123456', DE: '015123456789', TR: '05321234567' };
  return EX[c.code] || ((c.trunk || '') + '123456789');
}
