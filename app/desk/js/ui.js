// Small DOM helpers for the desk. All user data goes in through text nodes, never through innerHTML.
import { t, lang } from './i18n.js';
import { gymTz, gymCountry } from './core.js';
import * as R from '../../lib/region.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** h('div', {class:'x', onclick:fn}, child, 'text', [more]) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function fill(el, ...kids) { clear(el); add(el, kids); return el; }

/** Static line icons (constants in this file, never user data). */
const ICONS = {
  door: 'M4 21h16M6 21V4h9v17M15 4l3 1.5V21M11.5 12.5h.01',
  users: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 20v-1a4 4 0 0 0-3-3.8M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  cash: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M6 10v4M18 10v4',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  cam: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  out: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  sync: 'M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  warn: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  card: 'M3 6h18v12H3zM3 10h18M7 15h4',
  note: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  chat: 'M4 18l1.5-4A8 8 0 1 1 9 19.5z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2',
  volume: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6',
};
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'i');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', ICONS[name] || ICONS.check);
  svg.appendChild(p);
  return svg;
}
export function logoMark() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 120 104');
  svg.setAttribute('aria-hidden', 'true');
  const mk = (tag, a) => { const e = document.createElementNS(SVG_NS, tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
  svg.append(
    mk('circle', { cx: 38, cy: 22, r: 12, fill: 'currentColor' }), mk('circle', { cx: 82, cy: 22, r: 12, fill: 'currentColor' }),
    mk('path', { d: 'M60,62 C44,32 12,32 12,62 C12,92 44,92 60,62 C76,32 108,32 108,62 C108,92 76,92 60,62', fill: 'none', stroke: 'currentColor', 'stroke-width': 18, 'stroke-linecap': 'round' }));
  return svg;
}

/** QR as an SVG element (qrcode-generator global). Returns null if the library did not load. */
export function qrSvg(text) {
  if (typeof window.qrcode !== 'function') return null;
  try {
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(); let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `-2 -2 ${n + 4} ${n + 4}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR');
    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', '-2'); bg.setAttribute('y', '-2'); bg.setAttribute('width', String(n + 4)); bg.setAttribute('height', String(n + 4)); bg.setAttribute('fill', '#fff');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', '#000');
    svg.append(bg, p);
    return svg;
  } catch (e) { return null; }
}

// ---------- errors ----------
export function errText(e) {
  let code = (e && e.code) || 'unknown';
  const raw = e && e.raw && String(e.raw.message || '');
  if (code === 'unknown' && (!navigator.onLine || /fetch|network|load failed/i.test(raw || String(e && e.message)))) code = 'offline';
  const key = 'err_' + code;
  const s = t(key);
  return s === key ? t('err_unknown') : s;
}
export function friendly(msg) { const e = new Error(msg); e.friendly = msg; e.code = 'client'; return e; }

/** Run an async action from a button: spinner, no double clicks, friendly error next to it. */
export async function run(btn, errEl, fn) {
  if (btn && btn.classList.contains('busy')) return { ok: false };
  if (errEl) errEl.textContent = '';
  let sp;
  if (btn) { btn.classList.add('busy'); btn.setAttribute('aria-busy', 'true'); sp = h('span', { class: 'spin' }); btn.prepend(sp); }
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (!(e && e.code)) console.warn('[desk]', e);
    const msg = (e && e.friendly) || errText(e);
    if (errEl) errEl.textContent = msg; else toast(msg, 'bad');
    return { ok: false, error: e };
  } finally {
    if (btn) { btn.classList.remove('busy'); btn.removeAttribute('aria-busy'); if (sp) sp.remove(); }
  }
}

// ---------- feedback ----------
let toastTimer;
export function toast(msg, kind) {
  const layer = document.getElementById('toasts');
  layer.querySelectorAll('.toast:not(.undo)').forEach(x => x.remove());
  const el = h('div', { class: 'toast ' + (kind || ''), role: 'status' }, msg);
  layer.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

/** "Done. Undo (5)" bar. onUndo runs if pressed in time; onCommit runs when the time is up. */
export function undoBar(msg, ms, onUndo, onCommit) {
  const layer = document.getElementById('toasts');
  const left = h('span', { class: 'cd' });
  let done = false, timer;
  const finish = commit => {
    if (done) return; done = true; clearInterval(timer); el.remove();
    if (commit) onCommit && onCommit(); else onUndo && onUndo();
  };
  const btn = h('button', { type: 'button', class: 'btn sm light', 'data-act': 'undo', onclick: () => finish(false) }, t('undo'), ' ', left);
  const el = h('div', { class: 'toast undo', role: 'status' }, h('span', { class: 'msg' }, msg), btn);
  el._finish = finish;
  layer.appendChild(el);
  // At most two undo bars: in a rush they would pile up over the lists and buttons. The oldest one is kept (sent).
  const undos = [...layer.querySelectorAll('.toast.undo')];
  while (undos.length > 2) { const o = undos.shift(); if (o._finish) o._finish(true); else o.remove(); }
  const end = Date.now() + ms;
  const tick = () => { const s = Math.ceil((end - Date.now()) / 1000); if (s <= 0) finish(true); else left.textContent = '(' + s + ')'; };
  tick(); timer = setInterval(tick, 250);
  return { commit: () => finish(true), undo: () => finish(false) };
}

/** Side sheet (dialog). build(close) returns the content. Esc and the backdrop close it. */
const sheetStack = [];
export function sheet(build, opts = {}) {
  const layer = document.getElementById('layer');
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    wrap.remove(); const i = sheetStack.indexOf(close); if (i >= 0) sheetStack.splice(i, 1);
    if (opts.onClose) opts.onClose();
    if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    window.dispatchEvent(new Event('desk-sheet-closed'));
  };
  const box = h('div', { class: 'box' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'data-sheet': opts.name || '', 'data-noenter': !!opts.noEnter });
  const wrap = h('div', { class: 'sheet', onmousedown: e => { if (e.target === wrap) close(); } }, box);
  // Enter in a field confirms the sheet (its main button), like everywhere else at the desk. A field marked
  // data-enter="next" (card codes: the scanner ends with Enter) moves on to the next field instead.
  box.addEventListener('keydown', e => {
    const el = e.target;
    if (e.key !== 'Enter' || e.isComposing || !el || el.tagName !== 'INPUT' || /^(checkbox|radio|button|submit)$/.test(el.type) || el.closest('form')) return;
    e.preventDefault();   // never let the Enter reach a button that gets the focus after the sheet closes
    if (el.getAttribute('data-enter') === 'next') {
      const f = [...box.querySelectorAll('input:not([type=hidden]):not([disabled]),select,textarea')].filter(x => x.offsetParent);
      const nx = f[f.indexOf(el) + 1]; if (nx) nx.focus();
      return;
    }
    if (box.hasAttribute('data-noenter')) return;
    const btns = [...box.querySelectorAll('[data-primary], .btn.full')].filter(b => b.offsetParent && !b.disabled);
    const b = btns[btns.length - 1]; if (b) b.click();
  });
  add(box, [h('button', { type: 'button', class: 'x', 'aria-label': t('close'), onclick: close }, icon('x')), build(close)]);
  layer.appendChild(wrap);
  sheetStack.push(close);
  const f = box.querySelector('[autofocus]') || box.querySelector('input:not([type=hidden]),select,textarea,.btn.primary');
  if (f) f.focus({ preventScroll: true });
  return close;
}
export const closeTopSheet = () => { const c = sheetStack[sheetStack.length - 1]; if (c) { c(); return true; } return false; };
export const sheetOpen = () => sheetStack.length > 0;
export const closeAllSheets = () => { while (sheetStack.length) sheetStack[sheetStack.length - 1](); };

export function confirmSheet(title, body, yes, danger) {
  return new Promise(res => {
    let answered = false;
    sheet(close => [
      h('h3', null, title), body ? h('p', { class: 'muted' }, body) : null,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { answered = true; close(); res(false); } }, t('cancel')),
        h('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'primary'), 'data-act': 'yes', onclick: () => { answered = true; close(); res(true); } }, yes)),
    ], { onClose: () => { if (!answered) res(false); } });
  });
}

// ---------- form bits ----------
export function field(label, input, opts = {}) {
  const id = input.id || (input.id = 'f' + Math.random().toString(36).slice(2, 8));
  const err = h('div', { class: 'err', role: 'alert' });
  const el = h('div', { class: 'field' + (opts.cls ? ' ' + opts.cls : '') },
    h('label', { for: id }, label, opts.optional ? h('span', { class: 'optl' }, ' ' + t('optional')) : null),
    opts.wrap || input, opts.hint ? h('div', { class: 'hint' }, opts.hint) : null, err);
  el.setErr = m => { err.textContent = m || ''; input.classList.toggle('bad', !!m); };
  input.addEventListener('input', () => el.setErr(''));
  return el;
}
/** Phone input with the gym's dial code in front (+20); local or international input. Returns {wrap, input}. */
export function phoneBox(attrs, code) {
  const input = h('input', Object.assign({ class: 'input big ltr', dir: 'ltr', type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'off', placeholder: R.phoneExample(code) }, attrs || {}));
  const wrap = h('div', { class: 'phonebox', dir: 'ltr' }, h('span', { class: 'dial', 'aria-hidden': 'true' }, R.dialText(code)), input);
  const paint = () => wrap.classList.toggle('intl', /^\s*(\+|00)/.test(latinDigits(input.value)));
  input.addEventListener('input', paint); paint();
  return { wrap, input };
}
/** Segmented choice. items: [[value, label]]. Returns {el, get(), set(v)}. */
export function seg(items, value, onChange, name) {
  let cur = value;
  const btns = items.map(([v, label]) => h('button', { type: 'button', role: 'radio', 'data-v': v, 'aria-checked': String(v === cur), class: v === cur ? 'on' : '',
    onclick: () => { set(v); onChange && onChange(v); } }, label));
  const el = h('div', { class: 'seg', role: 'radiogroup', 'data-seg': name || '' }, btns);
  function set(v) { cur = v; btns.forEach(b => { const on = b.getAttribute('data-v') === String(v); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); }
  return { el, get: () => cur, set };
}

// ---------- values ----------
const loc = () => (lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
export const latinDigits = s => String(s == null ? '' : s).replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, c => c.charCodeAt(0) - 0x6F0);
export function fmtDate(iso) {
  if (!iso) return '';
  const s = String(iso);
  const d = s.length <= 10 ? new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) : new Date(s);
  if (isNaN(d)) return s;
  return new Intl.DateTimeFormat(loc(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
export function fmtTime(ts) {
  const d = new Date(ts); if (isNaN(d)) return '';
  return new Intl.DateTimeFormat(loc(), { hour: 'numeric', minute: '2-digit', timeZone: gymTz() }).format(d);
}
export function fmtDateTime(ts) {
  const d = new Date(ts); if (isNaN(d)) return '';
  return new Intl.DateTimeFormat(loc(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: gymTz() }).format(d);
}
export function fmtAgo(ts) {
  if (!ts) return '';
  const d = new Date(ts); if (isNaN(d)) return '';
  const min = Math.max(0, Math.round((Date.now() - d) / 6e4));
  if (min < 1) return t('ago_now');
  if (min < 60) return t('ago_min', { n: min });
  const hr = Math.round(min / 60);
  if (hr < 24) return t('ago_hr', { n: hr });
  return fmtDateTime(ts);
}
/** Money in the gym's currency: Intl currency format, no decimals (CONTRACT-v1.3 1.4). */
export const money = (n, cur) => R.money(n, cur || 'EGP', lang());
/** The currency sign alone, for field labels like "Amount (ج.م.)". */
export const curSign = cur => R.currencySign(cur || 'EGP', lang());
export const nameOf = o => !o ? '' : (lang() === 'ar' ? (o.name_ar || o.name) : (o.name || o.name_ar)) || '';
/** A stored +number shown the local way (+201012345678 -> 01012345678). */
export const phoneText = p => R.localPhone(p, gymCountry());
export const initial = s => (String(s || '').trim()[0] || '?').toUpperCase();
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
export function debounce(fn, ms) { let tm; return (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); }; }
