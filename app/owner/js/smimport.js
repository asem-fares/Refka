// Import from Smart Manager (or any Excel / CSV member list): read the file in the browser with the self-hosted
// SheetJS, guess the columns from Smart Manager's Arabic headers, map package names, check every row, then send
// batches of 1,000 to owner_import_members. Rows are matched by phone, then card code, so running it again is safe.
import { t, lang } from './i18n.js';
import { h, fill, run, field, friendly, errText, toast, latinDigits, nameOf, money, fmtDate, downloadCsv, showPhone, icon } from './ui.js';
import { S, rpc, loadGym, activePackages } from './state.js';
import { normPhone, parseDate } from './parts.js';
import { autoName, daysOf } from './packages.js';

const BATCH = 1000;
export const FIELDS = ['name', 'card_code', 'phone', 'package', 'duration', 'starts', 'ends', 'status', 'visits_left', 'balance_due', 'gender', 'birth_year', 'notes'];
const REQUIRED = ['name'];

// Arabic is compared without hamza, taa marbuta and alef maqsura differences, and without spaces.
export const norm = s => latinDigits(s).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\s_:.\-/]+/g, '');
// [field, words]; the first field whose word is found in a header wins, so specific words come first.
const GUESS = [
  ['card_code', ['كوداللاعب', 'كودالعضو', 'الكود', 'كود', 'رقمالكارت', 'الباركود', 'membercode', 'code', 'card', 'barcode']],
  ['package', ['نوعالاشتراك', 'اسمالاشتراك', 'الباقه', 'الاشتراك', 'package', 'plan', 'subscription']],
  ['status', ['حالهالعضويه', 'الحاله', 'حاله', 'status']],
  ['starts', ['بدايهالاشتراك', 'تاريخالبدايه', 'بدايه', 'منتاريخ', 'start', 'from']],
  ['ends', ['انتهاءالاشتراك', 'نهايهالاشتراك', 'تاريخالانتهاء', 'انتهاء', 'نهايه', 'end', 'expir', 'to']],
  ['duration', ['مدهالاشتراك', 'المده', 'مده', 'duration', 'period']],
  ['visits_left', ['التمارينالمتبقيه', 'الحصصالمتبقيه', 'التمريناتالمتبقيه', 'المتبقيمنالحصص', 'visitsleft', 'remaining', 'sessionsleft']],
  ['balance_due', ['المديونيه', 'المبلغالمتبقي', 'الباقي', 'مستحق', 'balance', 'due']],
  ['phone', ['التليفون', 'تليفون', 'الموبايل', 'موبايل', 'الهاتف', 'هاتف', 'رقمالتليفون', 'phone', 'mobile', 'tel']],
  ['gender', ['النوع', 'الجنس', 'gender', 'sex']],
  ['birth_year', ['سنهالميلاد', 'تاريخالميلاد', 'ميلاد', 'birth', 'dob']],
  ['notes', ['ملاحظات', 'notes', 'note', 'comments']],
  ['name', ['اسماللاعب', 'اسمالعضو', 'الاسم', 'اسم', 'name', 'member']],
];
const GENDER = { m: 'm', male: 'm', man: 'm', 'ذكر': 'm', 'راجل': 'm', 'رجل': 'm', 'رجاله': 'm', f: 'f', female: 'f', woman: 'f', 'انثي': 'f', 'ست': 'f', 'سيده': 'f', 'بنت': 'f', 'ستات': 'f' };

/** Guess which column holds which field. headers: array of strings. Returns {field: columnIndex}.
 *  Every (column, field) pair gets a score: an exact header match wins, then the longest word found inside the
 *  header ("بداية الاشتراك" is the start date, not the package, though it contains "الاشتراك"). Best pairs first. */
export function guessColumns(headers) {
  const hs = headers.map(x => norm(x)), pairs = [];
  hs.forEach((hh, i) => {
    if (!hh) return;
    GUESS.forEach(([f, words]) => {
      let sc = 0;
      for (const w of words) {
        if (hh === w) sc = Math.max(sc, 1000 + w.length);
        else if (hh.includes(w) && (w.length > 3 || hh.length <= w.length + 2)) sc = Math.max(sc, w.length);
      }
      if (sc) pairs.push([sc, i, f]);
    });
  });
  pairs.sort((a, b) => b[0] - a[0]);
  const map = {}, used = new Set();
  for (const [, i, f] of pairs) if (map[f] == null && !used.has(i)) { map[f] = i; used.add(i); }
  return map;
}
/** The header row: the row among the first 15 with the most recognised headers. */
export function findHeader(grid) {
  let best = 0, bestN = 0;
  grid.slice(0, 15).forEach((r, i) => { const n = Object.keys(guessColumns(r.map(String))).length; if (n > bestN) { bestN = n; best = i; } });
  return best;
}

/** Days from a Smart Manager duration cell or package name: 1 (month), 30, "شهر + نص شهر", "تلت شهور", "سنة", "8 Sessions". */
export function labelDays(label) {
  const s = norm(label);
  const n = parseInt(latinDigits(label).replace(/[^\d]/g, ''), 10);
  if (/session|حصه|حصص|تمرين/.test(s)) return null;
  const words = [['سنتين', 730], ['نصسنه', 180], ['سنه', 365], ['ستشهور', 180], ['6شهور', 180], ['تسعشهور', 270], ['تلتشهور', 90], ['ثلاثشهور', 90], ['3شهور', 90], ['شهرين', 60], ['شهرونصف', 45], ['شهرونص', 45], ['نصشهر', 15], ['اسبوعين', 14], ['اسبوع', 7], ['شهر', 30], ['year', 365], ['month', 30], ['week', 7]];
  let base = 0;
  for (const [w, d] of words) if (s.includes(w)) { base = d; break; }
  if (/\+/.test(s) && base) {   // "سنة + شهرين", "تلت شهور + شهر"
    let tot = 0; s.split('+').forEach(part => { const p = labelDays(part); if (p) tot += p; });
    return tot || base;
  }
  if (base) return base;
  if (Number.isFinite(n)) return n <= 24 ? n * 30 : n;      // Smart Manager: 1 = one month, 30 / 180 = days
  return null;
}
const sessionsOf = label => { const s = norm(label); const n = parseInt(latinDigits(label).replace(/[^\d]/g, ''), 10); return /session|حصه|حصص/.test(s) && n ? n : null; };

// ---------------------------------------------------------------- reading the file
let xlsxLoading = null;
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxLoading) xlsxLoading = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js';
    s.onload = () => (window.XLSX ? res(window.XLSX) : rej(new Error('xlsx'))); s.onerror = () => { xlsxLoading = null; rej(friendly(t('imx_lib'))); };
    document.head.appendChild(s);
  });
  return xlsxLoading;
}
const isoOfDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Reads .xlsx, .xls or .csv. Returns {raw, text}: two grids, raw values (dates as Date) and the text Excel shows. */
export async function readFile(file) {
  const X = await loadXlsx();
  const buf = await file.arrayBuffer();
  let wb;
  if (/\.(csv|txt)$/i.test(file.name) || /csv|text\/plain/.test(file.type)) {
    let txt;
    try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { txt = new TextDecoder('windows-1256').decode(buf); }   // old Arabic Windows CSV
    wb = X.read(txt.replace(/^﻿/, ''), { type: 'string', raw: true });
  } else {
    wb = X.read(buf, { type: 'array', cellDates: true });
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw friendly(t('imx_empty'));
  const raw = X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
  const text = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
  return { raw, text, sheet: wb.SheetNames[0] };
}
function cellDate(v, txt) {
  if (v instanceof Date && !isNaN(v)) return isoOfDate(new Date(v.getTime() + 12 * 36e5));   // noon: no time zone slip
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + v * 864e5); return d.toISOString().slice(0, 10); }
  return parseDate(String(txt || v || '').trim().split(/\s+/)[0]);
}

// ---------------------------------------------------------------- rows
/** Build checked rows from the grids, the column map and the package map. */
export function buildRows(grid, hdr, cols, pkgMap) {
  const out = [], seenPhone = new Map(), seenCode = new Map();
  const get = (r, f) => (cols[f] == null ? '' : String(grid.text[r][cols[f]] ?? '').trim());
  for (let r = hdr + 1; r < grid.text.length; r++) {
    if (!grid.text[r] || grid.text[r].every(c => String(c).trim() === '')) continue;
    const row = { line: r + 1, err: null, warn: [] };
    row.name = get(r, 'name').replace(/\s+/g, ' ');
    const codeRaw = latinDigits(get(r, 'card_code')).replace(/\s+/g, '');
    const phoneRaw = get(r, 'phone');
    row.phone = phoneRaw ? normPhone(phoneRaw) : null;
    if (codeRaw) { if (/^[A-Za-z0-9_-]{1,32}$/.test(codeRaw)) row.card_code = codeRaw; else row.warn.push('imx_w_code'); }
    if (phoneRaw && !row.phone) row.warn.push('imx_w_phone');
    const label = get(r, 'package') || get(r, 'duration');
    row.label = label;
    const pm = label ? pkgMap[norm(label)] : null;
    if (pm && pm.mode !== 'none') row.package_name = pm.name;
    const dateOf = f => { if (cols[f] == null) return null; const v = cellDate(grid.raw[r] ? grid.raw[r][cols[f]] : '', grid.text[r][cols[f]]); if (!v && get(r, f)) row.warn.push('imx_w_date'); return v; };
    row.starts = dateOf('starts'); row.ends = dateOf('ends');
    if (row.starts && row.ends && row.ends < row.starts) { row.warn.push('imx_w_date'); row.starts = null; }
    const n = f => { const v = get(r, f); if (!v) return null; const x = parseInt(latinDigits(v).replace(/[^\d-]/g, ''), 10); return Number.isFinite(x) && x >= 0 ? x : null; };
    row.visits_left = n('visits_left'); row.balance_due = n('balance_due');
    const g = GENDER[norm(get(r, 'gender'))]; if (g) row.gender = g;
    const by = n('birth_year'); if (by && by > 1920 && by < 2025) row.birth_year = by;
    else { const d = dateOf('birth_year'); if (d) row.birth_year = +d.slice(0, 4); }
    const nt = get(r, 'notes'); if (nt) row.notes = nt.slice(0, 500);
    row.status = get(r, 'status');
    // checks
    if (row.name.length < 2) row.err = 'e_row_name';
    else if (row.name.length > 60) row.err = 'e_row_long';
    else if (!row.phone && !row.card_code) row.err = phoneRaw ? 'e_row_phone' : 'imx_e_nokey';
    else if (row.phone && seenPhone.has(row.phone)) row.err = 'imx_e_dup_phone';
    else if (row.card_code && seenCode.has(row.card_code.toLowerCase())) row.err = 'imx_e_dup_code';
    if (!row.err) { if (row.phone) seenPhone.set(row.phone, row); if (row.card_code) seenCode.set(row.card_code.toLowerCase(), row); }
    out.push(row);
  }
  return out;
}
const payloadOf = r => {
  const o = { name: r.name };
  for (const k of ['phone', 'card_code', 'package_name', 'starts', 'ends', 'visits_left', 'balance_due', 'gender', 'birth_year', 'notes']) if (r[k] != null && r[k] !== '') o[k] = r[k];
  return o;
};

/** Distinct package labels with a guess: an existing package with that name or that many days, else a new placeholder. */
export function packageGuesses(labels) {
  const pks = S.packages.filter(p => p.kind !== 'single');
  const out = {};
  for (const [label, count] of labels) {
    const k = norm(label), days = labelDays(label), ses = sessionsOf(label);
    // Two packages can share a name ("شهر" for men and for women): the general one (no category, shown) goes first.
    const best = list => list.slice().sort((a, b) => (a.active === false) - (b.active === false) || !!a.category - !!b.category)[0] || null;
    let p = best(pks.filter(x => norm(x.name) === k || norm(x.name_ar || '') === k));
    if (!p && ses) p = best(pks.filter(x => x.kind === 'pt' && x.sessions === ses)) || best(pks.filter(x => (x.kind || 'membership') === 'membership' && x.sessions === ses));
    if (!p && days) p = best(pks.filter(x => (x.kind || 'membership') === 'membership' && daysOf(x) === days && !x.sessions)) || best(pks.filter(x => (x.kind || 'membership') === 'membership' && daysOf(x) === days));
    const newName = /^\d+$/.test(latinDigits(label).trim()) && days ? autoName({ days }, 'en') : label;
    out[k] = p ? { label, count, mode: 'pkg', id: p.id, name: p.name, days } : { label, count, mode: 'new', name: newName.slice(0, 40), days };
  }
  return out;
}

// ---------------------------------------------------------------- screen
export function smImport({ onDone } = {}) {
  let grid = null, hdr = 0, cols = {}, pkgMap = {}, rows = [], view = 'all';
  const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv', hidden: true, 'data-act': 'imx-file' });
  const pick = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'imx-pick', onclick: () => file.click() }, icon('desk'), h('span', null, t('imx_pick')));
  const fileErr = h('div', { class: 'err', role: 'alert' });
  const fileInfo = h('div', { class: 'notice', hidden: true, id: 'imx-file-info' });
  const colsBox = h('div', { class: 'list', hidden: true, id: 'imx-cols' });
  const pkgBox = h('div', { class: 'list', hidden: true, id: 'imx-pkgs' });
  const prevBox = h('div', { class: 'list', hidden: true, id: 'imx-preview' });
  const progress = h('div', { class: 'progress', hidden: true, id: 'imx-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i'), h('span'));
  const sendErr = h('div', { class: 'err', role: 'alert' });
  const result = h('div', { class: 'notice ok', hidden: true, id: 'imx-result', role: 'status' });
  const sendBtn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'imx-send', hidden: true });

  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    result.hidden = true;
    const r = await run(pick, fileErr, async () => {
      if (f.size > 25 * 1024 * 1024) throw friendly(t('imx_big'));
      const g = await readFile(f);
      if (!g.text.length) throw friendly(t('imx_empty'));
      return g;
    });
    if (!r.ok) return;
    grid = r.data; hdr = findHeader(grid.text);
    cols = guessColumns(grid.text[hdr].map(String));
    fileInfo.hidden = false; fill(fileInfo, h('b', { dir: 'auto' }, f.name), ' ', t('imx_rows', { n: Math.max(0, grid.text.length - hdr - 1) }));
    paintCols(); repkg(); rebuild();
  });

  function colSelect(f) {
    const heads = grid.text[hdr].map(String);
    const sample = i => { for (let r = hdr + 1; r < Math.min(grid.text.length, hdr + 8); r++) { const v = String(grid.text[r][i] ?? '').trim(); if (v) return v; } return ''; };
    const sel = h('select', { class: 'input', 'data-col': f, 'aria-label': t('imx_f_' + f) },
      h('option', { value: '' }, t('imx_col_none')),
      heads.map((x, i) => h('option', { value: String(i), selected: cols[f] === i }, (x || t('imx_col_n', { n: i + 1 })) + (sample(i) ? '  (' + sample(i).slice(0, 24) + ')' : ''))));
    sel.addEventListener('change', () => {
      const v = sel.value === '' ? null : +sel.value;
      for (const k in cols) if (cols[k] === v) delete cols[k];
      if (v == null) delete cols[f]; else cols[f] = v;
      paintCols(); if (f === 'package' || f === 'duration') repkg(); rebuild();
    });
    return h('div', { class: 'map-row' }, h('label', { class: 'label' }, t('imx_f_' + f), REQUIRED.includes(f) ? null : h('span', { class: 'optl' }, ' ' + t('optional'))), sel);
  }
  function paintCols() {
    colsBox.hidden = false;
    fill(colsBox, h('div', { class: 'section-label' }, t('imx_cols_t')), h('p', { class: 'hint' }, t('imx_cols_h')),
      h('div', { class: 'card map-grid' }, FIELDS.map(colSelect)),
      cols.phone == null && cols.card_code == null ? h('div', { class: 'notice warn' }, t('imx_need_key')) : null);
  }
  function repkg() {
    const counts = new Map();
    for (let r = hdr + 1; r < grid.text.length; r++) {
      const c = cols.package != null ? cols.package : cols.duration; if (c == null) break;
      const v = String(grid.text[r][c] ?? '').trim(); if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    const byNorm = new Map(); for (const [l, n] of counts) { const k = norm(l); const x = byNorm.get(k); byNorm.set(k, x ? [x[0], x[1] + n] : [l, n]); }
    pkgMap = packageGuesses([...byNorm.values()]);
    paintPkgs();
  }
  function paintPkgs() {
    const keys = Object.keys(pkgMap);
    pkgBox.hidden = !keys.length;
    if (!keys.length) return fill(pkgBox);
    const pks = S.packages.filter(p => p.kind !== 'single');
    fill(pkgBox, h('div', { class: 'section-label' }, t('imx_pk_t')), h('p', { class: 'hint' }, t('imx_pk_h')),
      h('div', { class: 'card' }, keys.sort((a, b) => pkgMap[b].count - pkgMap[a].count).map(k => {
        const m = pkgMap[k];
        const sel = h('select', { class: 'input', 'data-pkmap': m.label, 'aria-label': m.label },
          pks.map(p => h('option', { value: 'p:' + p.id, selected: m.mode === 'pkg' && m.id === p.id }, nameOf(p) + (p.price ? ' · ' + money(p.price) : '') + (p.active === false ? ' · ' + t('pk_hidden') : ''))),
          h('option', { value: 'new', selected: m.mode === 'new' }, t('imx_pk_new', { n: m.name })),
          h('option', { value: 'none', selected: m.mode === 'none' }, t('imx_pk_none')));
        sel.addEventListener('change', () => {
          if (sel.value.startsWith('p:')) { const p = pks.find(x => x.id === sel.value.slice(2)); Object.assign(m, { mode: 'pkg', id: p.id, name: p.name }); }
          else if (sel.value === 'new') Object.assign(m, { mode: 'new', id: null, name: /^\d+$/.test(latinDigits(m.label).trim()) && m.days ? autoName({ days: m.days }, 'en') : m.label.slice(0, 40) });
          else Object.assign(m, { mode: 'none', id: null });
          rebuild();
        });
        return h('div', { class: 'map-row' }, h('div', { class: 'tx' }, h('b', { dir: 'auto' }, m.label), h('small', { class: 'mini' }, t('imx_pk_count', { n: m.count }))), sel);
      })));
  }
  function rebuild() {
    rows = cols.name == null ? [] : buildRows(grid, hdr, cols, pkgMap);
    paintPreview();
  }
  function paintPreview() {
    prevBox.hidden = !grid;
    const ok = rows.filter(r => !r.err), bad = rows.length - ok.length, nophone = ok.filter(r => !r.phone).length, newPk = Object.values(pkgMap).filter(m => m.mode === 'new').length;
    sendBtn.hidden = !ok.length; fill(sendBtn, t('imx_send', { n: ok.length.toLocaleString('en-US') })); sendBtn.disabled = !ok.length;
    if (cols.name == null) return fill(prevBox, h('div', { class: 'notice warn' }, t('imx_need_name')));
    const shown = rows.filter(r => view === 'all' || (view === 'bad' ? r.err : view === 'nophone' ? !r.err && !r.phone : false));
    const seg = h('div', { class: 'seg', role: 'tablist' }, [['all', 'imx_v_all', rows.length], ['bad', 'imx_v_bad', bad], ['nophone', 'imx_v_nophone', nophone]].map(([k, key, n]) =>
      h('button', { type: 'button', role: 'tab', class: view === k ? 'on' : '', 'aria-selected': String(view === k), 'data-view': k, onclick: () => { view = k; paintPreview(); } }, t(key) + ' ' + n)));
    const line = r => h('div', { class: 'irow' + (r.err ? ' bad' : ''), 'data-line': r.line },
      h('div', { class: 'tx' }, h('b', { dir: 'auto' }, r.name || t('imp_noname')),
        h('small', null, [t('imx_line', { n: r.line }), r.card_code ? t('imx_code', { c: r.card_code }) : null, r.phone ? showPhone(r.phone) : null].filter(Boolean).join(' · ')),
        h('small', { dir: 'auto' }, [pkgLabel(r), r.ends ? t('ends_on', { d: fmtDate(r.ends) }) : null, r.visits_left != null ? t('imx_visits', { n: r.visits_left }) : null, r.balance_due ? t('imx_due', { n: money(r.balance_due) }) : null].filter(Boolean).join(' · ')),
        r.err ? h('span', { class: 'err' }, t(r.err)) : null,
        !r.err && !r.phone ? h('span', { class: 'hint' }, t('imx_nophone')) : null,
        r.warn.length ? h('span', { class: 'hint warn-t' }, [...new Set(r.warn)].map(w => t(w)).join(' ')) : null));
    fill(prevBox, h('div', { class: 'section-label' }, t('imp_preview')),
      h('div', { class: 'stats', id: 'imx-sum' },
        h('div', { class: 'stat', 'data-k': 'ok' }, h('b', null, ok.length.toLocaleString('en-US')), h('span', null, t('imx_s_ok'))),
        h('div', { class: 'stat' + (bad ? ' bad' : ''), 'data-k': 'bad' }, h('b', null, bad.toLocaleString('en-US')), h('span', null, t('imx_s_bad'))),
        h('div', { class: 'stat', 'data-k': 'nophone' }, h('b', null, nophone.toLocaleString('en-US')), h('span', null, t('imx_s_nophone')))),
      newPk ? h('div', { class: 'notice' }, t('imx_newpk', { n: newPk })) : null,
      seg,
      h('div', { class: 'list' }, shown.slice(0, 100).map(line)),
      shown.length > 100 ? h('p', { class: 'hint center' }, t('imx_more', { n: (shown.length - 100).toLocaleString('en-US') })) : null,
      bad ? h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'imx-bad-csv', onclick: () => badCsv(rows.filter(r => r.err)) }, t('imx_bad_csv')) : null,
      h('p', { class: 'hint' }, t('imx_safe')));
  }
  // the package as the owner knows it, in the screen language
  function pkgLabel(r) {
    if (!r.label) return null;
    const pm = pkgMap[norm(r.label)];
    if (pm && pm.mode === 'pkg') { const p = S.packages.find(x => x.id === pm.id); if (p) return nameOf(p); }
    return pm && pm.mode === 'none' ? null : r.label;
  }
  function badCsv(list, server) {
    downloadCsv('refka-import-problems.csv', [t('imx_c_line'), t('imx_f_name'), t('imx_f_card_code'), t('imx_f_phone'), t('imx_f_package'), t('imx_c_problem')],
      list.map(r => [r.line, r.name, r.card_code || '', r.phone ? showPhone(r.phone) : '', r.package_name || r.label || '', server && r.srv ? r.srv : t(r.err)]));
  }

  sendBtn.addEventListener('click', async () => {
    const ok = rows.filter(r => !r.err);
    if (!ok.length) return;
    result.hidden = true; progress.hidden = false;
    const bar = progress.querySelector('i'), lbl = progress.querySelector('span');
    const tot = { added: 0, updated: 0, failed: [] , created: 0 };
    const step = done => { const p = Math.round(done / ok.length * 100); bar.style.width = p + '%'; progress.setAttribute('aria-valuenow', p); lbl.textContent = t('imx_prog', { a: done.toLocaleString('en-US'), b: ok.length.toLocaleString('en-US') }); };
    step(0);
    const r = await run(sendBtn, sendErr, async () => {
      for (let i = 0; i < ok.length; i += BATCH) {
        const part = ok.slice(i, i + BATCH);
        const res = (await rpc('owner_import_members', { p_rows: part.map(payloadOf), p_create_packages: true })) || {};
        tot.added += res.added || 0; tot.updated += res.updated || 0; tot.created += res.packages_created || (res.created_packages || []).length || 0;
        (res.errors || []).forEach(e => { const row = part[e.row]; if (row) { row.srv = t('err_row_' + e.code) === 'err_row_' + e.code ? (t('err_' + e.code) === 'err_' + e.code ? t('err_unknown') : t('err_' + e.code)) : t('err_row_' + e.code); tot.failed.push(row); } });
        step(Math.min(ok.length, i + BATCH));
      }
    });
    if (!r.ok) { lbl.textContent = t('imx_stopped'); return; }
    result.hidden = false;
    fill(result, t('imp_done', { a: tot.added.toLocaleString('en-US'), u: tot.updated.toLocaleString('en-US') }),
      tot.failed.length ? [' ', t('imp_done_bad', { n: tot.failed.length }), ' ', h('button', { type: 'button', class: 'btn link', 'data-act': 'imx-fail-csv', onclick: () => badCsv(tot.failed, true) }, t('imx_bad_csv'))] : null,
      Object.values(pkgMap).some(m => m.mode === 'new') ? [' ', t('imx_price_new')] : null);
    toast(t('imx_done_toast'));
    try { await loadGym(); } catch (e) { /* counts refresh is best effort */ }
    result.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (onDone) onDone(tot);
  });

  const el = h('div', { class: 'list', id: 'imx' },
    h('div', { class: 'card soft' }, h('b', null, t('imx_how_t')), h('ol', { class: 'steps' }, ['imx_how1', 'imx_how2', 'imx_how3'].map(k => h('li', null, t(k))))),
    pick, file, fileErr, fileInfo, colsBox, pkgBox, prevBox, sendErr, progress, sendBtn, result);
  return { el };
}
export { lang, errText, field };
