// Every desk action that changes something: one sheet each, one op each (queued, works offline),
// except a new member (needs the server to check the phone) which is sent at once.
import { t } from './i18n.js';
import { h, fill, sheet, run, field, seg, friendly, toast, undoBar, confirmSheet, latinDigits, fmtDate, money, nameOf, curSign, phoneBox } from './ui.js';
import { D, addOp, undoOp, can, sendNow, refreshSnapshot, todayGym, gymCountry } from './core.js';
import { member, packages, packageById, categories, addDays, endFor, renewFrom, priceAfter, installments, trainers, byCard, isFrozen, kindOf, noteNewMember, keepPhoto } from './model.js';
import { photoSheet } from './camera.js';

const rf = window.rf;
export const METHODS = ['cash', 'instapay', 'wallet', 'card'];
const cur = () => (D.gym && D.gym.currency) || 'EGP';
const num = v => Number(latinDigits(String(v == null ? '' : v)).replace(/[,\s]/g, ''));
const CARD = /^[A-Za-z0-9_-]{1,32}$/;
const label = txt => h('span', { class: 'label' }, txt);
const lbl = (txt, el) => h('div', { class: 'field' }, label(txt), el);
const opDone = (msg, op) => undoBar(msg, 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
export const canDiscount = () => can('discount');
export const canRefund = () => can('money') || can('refund');
export const canCommission = () => can('money') || can('staff');

// ---------------------------------------------------------------- package picker (category, then package)
function packagePicker(kind, selected, onPick) {
  const pks = packages(kind), cats = categories(kind);
  let cat = (pks.find(p => p.id === selected) || {}).category || '';
  const box = h('div', { class: 'pkgs', role: 'radiogroup', 'aria-label': t('col_package'), 'data-seg': 'package' });
  const catSeg = cats.length > 1 ? seg([['', t('f_all')], ...cats.map(c => [c, c])], cat, v => { cat = v; paint(); }, 'category-filter') : null;
  if (catSeg) catSeg.el.classList.add('wrap');
  let sel = selected;
  const paint = () => fill(box, pks.filter(p => !cat || p.category === cat).map(p => h('button', {
    type: 'button', role: 'radio', class: 'pkg' + (p.id === sel ? ' on' : ''), 'aria-checked': String(p.id === sel), 'data-v': p.id,
    onclick: () => { sel = p.id; paint(); onPick(p); } },
    h('b', null, nameOf(p)), h('span', { class: 'price ltr' }, money(p.price, cur())),
    h('small', null, [p.days ? t('pk_days', { n: p.days }) : p.months ? t('pk_months', { n: p.months }) : null,
      p.sessions ? t('pk_sessions', { n: p.sessions }) : kind === 'membership' ? t('pk_unlimited') : null,
      p.guest_passes ? t('pk_guests', { n: p.guest_passes }) : null].filter(Boolean).join('  ·  ')))));
  paint();
  return h('div', { class: 'field' }, label(t('col_package')), catSeg ? catSeg.el : null, box);
}

// ---------------------------------------------------------------- payment block
/** Price, discount (permitted staff only), paid now, the rest as an installment with a due date, method, reference. */
function payBlock(opts) {
  let price = opts.price || 0;
  const allowRest = opts.installment !== false;
  const discount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'discount', value: '0', autocomplete: 'off', 'aria-label': t('pay_discount') });
  const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', id: 'amount', value: String(price), autocomplete: 'off' });
  const due = h('input', { class: 'input big ltr', type: 'date', name: 'due_date', value: addDays(todayGym(), 7), min: todayGym() });
  const ref = h('input', { class: 'input big ltr', id: 'ref', name: 'ref', maxlength: 60, autocomplete: 'off' });
  const fD = field(t('pay_discount'), discount, { hint: t('pay_discount_by', { n: (D.desk && D.desk.name) || '' }) });
  const fA = field(t('pay_now') + ' (' + curSign(cur()) + ')', amount), fR = field(t('rn_ref'), ref, { optional: true }), fDue = field(t('pay_due'), due);
  const method = seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', () => paint(), 'method');
  const sum = h('div', { class: 'paysum', id: 'paysum', 'aria-live': 'polite' });
  const toPay = () => priceAfter(price, canDiscount() ? num(discount.value) || 0 : 0);
  function paint() {
    fR.hidden = method.get() === 'cash';
    const a = num(amount.value), rest = Math.max(0, toPay() - (Number.isFinite(a) ? a : 0));
    fDue.hidden = !(allowRest && rest > 0);
    const disc = canDiscount() && num(discount.value) > 0;
    fill(sum, disc ? h('div', { class: 'rl' }, h('span', null, t('pay_price')), h('b', { class: 'ltr' }, money(price, cur()))) : null,
      disc ? h('div', { class: 'rl' }, h('span', null, t('pay_discount')), h('b', { class: 'ltr neg' }, '-' + money(num(discount.value), cur()))) : null,
      h('div', { class: 'rl big' }, h('span', null, t('pay_total')), h('b', { class: 'ltr' }, money(toPay(), cur()))),
      rest > 0 && allowRest ? h('div', { class: 'rl warn' }, h('span', null, t('pay_rest')), h('b', { class: 'ltr' }, money(rest, cur()))) : null);
  }
  discount.addEventListener('input', () => { amount.value = String(toPay()); paint(); });
  amount.addEventListener('input', paint);
  paint();
  return {
    // discount, paid now and the due date of the rest share one row: the confirm button stays on screen at 1366x768
    el: h('div', { class: 'list' }, h('div', { class: 'pay-row' }, canDiscount() ? fD : null, fA, fDue), lbl(t('rn_method'), method.el), fR, sum),
    setPrice(p) { price = p; amount.value = String(toPay()); paint(); },
    /** Returns the payment fields or null (and marks the errors). */
    read() {
      const d = canDiscount() ? num(discount.value) || 0 : 0, a = num(amount.value), total = toPay();
      if (!Number.isFinite(d) || d < 0 || Math.round(d) !== d || (d > 0 && d >= price)) { fD.setErr(t('e_discount')); return null; }
      if (!Number.isFinite(a) || a < 0 || Math.round(a) !== a || a > total) { fA.setErr(t('e_paid', { a: money(total, cur()) })); return null; }
      if (!allowRest && a !== total) { fA.setErr(t('e_paid_full')); return null; }
      if (a === 0 && total > 0 && !allowRest) { fA.setErr(t('e_amount')); return null; }
      const mth = method.get(), r = ref.value.trim();
      if (a > 0 && (mth === 'instapay' || mth === 'wallet') && r.length < 4) { fR.setErr(t('e_ref')); return null; }
      const out = { amount: a, discount: d, method: mth, ref: mth === 'cash' ? null : (r || null) };
      if (a < total) { if (!/^\d{4}-\d{2}-\d{2}$/.test(due.value) || due.value < todayGym()) { fDue.setErr(t('e_date')); return null; } out.due_date = due.value; }
      return out;
    },
  };
}

// ---------------------------------------------------------------- renew
export function renewSheet(id) {
  const m = member(id); if (!m) return;
  if (m.status === 'pending') { toast(t('err_pending_identity'), 'bad'); return; }
  const pks = packages('membership');
  if (!pks.length) { toast(t('no_packages'), 'bad'); return; }
  let pk = pks.find(p => p.id === m.package_id) || pks[0];
  sheet(close => {
    const pay = payBlock({ price: pk.price });
    const card = h('input', { class: 'input big ltr', name: 'card_code', maxlength: 32, autocomplete: 'off', value: m.card_code || '', placeholder: t('card_scan_ph'), 'data-enter': 'next' });
    const fC = field(t('card_code'), card, { optional: true, hint: t('card_h') });
    const preview = h('div', { class: 'notice', id: 'rn-preview' });
    const paintPreview = () => fill(preview, t('rn_preview', { d: fmtDate(endFor(pk, renewFrom(member(id).ends))) }));
    const picker = packagePicker('membership', pk.id, p => { pk = p; pay.setPrice(p.price); paintPreview(); });
    paintPreview();
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-renew' }, t('rn_confirm'));
    ok.addEventListener('click', async () => {
      const p = pay.read(); if (!p) return;
      const c = card.value.trim();
      if (c && c !== (m.card_code || '')) { if (!CARD.test(c)) { fC.setErr(t('e_card')); return; } const o = byCard(c); if (o && o.id !== id) { fC.setErr(t('e_card_used', { name: o.name })); return; } }
      close();
      const args = Object.assign({ membership_id: id, package_id: pk.id }, p);
      if (c && c !== (m.card_code || '')) args.card_code = c;
      const op = await addOp('renew', args);
      opDone(t('rn_done', { name: m.name, d: fmtDate(member(id).ends) }), op);
    });
    return [h('h3', null, t('rn_title')), h('p', { class: 'muted' }, m.name + (m.member_no != null ? '  #' + m.member_no : '')),
      h('div', { class: 'sheet-cols' }, h('div', { class: 'list' }, picker), h('div', { class: 'list' }, pay.el, fC, preview, ok))];
  }, { name: 'renew', wide: true });
}

// ---------------------------------------------------------------- new member (online only)
export function newMemberSheet(onDone) {
  sheet(close => {
    if (D.net !== 'online') return [h('h3', null, t('mem_new')), h('div', { class: 'notice warn', id: 'nm-offline' }, t('nm_offline')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    const pks = packages('membership');
    let pk = pks[0], photo = null;
    const name = h('input', { class: 'input big', dir: 'auto', name: 'name', maxlength: 60, autocomplete: 'off' });
    const cc = gymCountry(), pb = phoneBox({ name: 'phone' }, cc), phone = pb.input;
    const year = h('input', { class: 'input big ltr', inputmode: 'numeric', name: 'birth_year', maxlength: 4, placeholder: '1998', autocomplete: 'off' });
    const card = h('input', { class: 'input big ltr', name: 'card_code', maxlength: 32, autocomplete: 'off', placeholder: t('card_scan_ph'), 'data-enter': 'next' });
    const gender = seg([['m', t('g_m')], ['f', t('g_f')]], null, null, 'gender');
    const pay = payBlock({ price: pk ? pk.price : 0 });
    const picker = pks.length ? packagePicker('membership', pk && pk.id, p => { pk = p; pay.setPrice(p.price); }) : h('p', { class: 'err' }, t('no_packages'));
    const fN = field(t('col_name'), name), fP = field(t('col_phone'), phone, { wrap: pb.wrap }), fY = field(t('nm_year'), year, { optional: true }), fC = field(t('card_code'), card, { optional: true, hint: t('card_h') });
    const gErr = h('div', { class: 'err' });
    const ph = h('div', { class: 'photo-slot' }, h('span', { class: 'av big' }, '?'));
    const phBtn = h('button', { type: 'button', class: 'btn ghost', 'data-act': 'take-photo', onclick: async () => {
      const d = await photoSheet(t('ph_title')); if (d) { photo = d; fill(ph, h('img', { class: 'av big photo', src: d, alt: t('ph_title') })); }
    } }, t('ph_take'));
    const err = h('div', { class: 'err', role: 'alert' });
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'save-member' }, t('nm_save'));
    ok.addEventListener('click', async () => {
      const r = await run(ok, err, async () => {
        let bad = false;
        if (name.value.trim().length < 2) { fN.setErr(t('e_name')); bad = true; }
        if (!rf.validPhone(latinDigits(phone.value), cc)) { fP.setErr(t('e_phone')); bad = true; }
        if (!gender.get()) { gErr.textContent = t('e_gender'); bad = true; }
        const y = latinDigits(year.value).trim();
        if (y && !/^(19|20)\d\d$/.test(y)) { fY.setErr(t('e_year')); bad = true; }
        const c = card.value.trim();
        if (c && !CARD.test(c)) { fC.setErr(t('e_card')); bad = true; } else if (c && byCard(c)) { fC.setErr(t('e_card_used', { name: byCard(c).name })); bad = true; }
        if (!pk) bad = true;
        const p = pay.read(); if (!p) bad = true;
        if (bad) throw friendly(t('e_fix'));
        return sendNow('new_member', Object.assign({ name: name.value.trim(), phone: '+' + rf.phoneDigits(latinDigits(phone.value), cc), gender: gender.get(),
          birth_year: y ? Number(y) : null, package_id: pk.id, card_code: c || null, photo: photo || undefined }, p));
      });
      if (!r.ok) return;
      close();
      const no = r.data && r.data.member_no;
      const mid = r.data && r.data.membership_id;
      if (photo && mid) keepPhoto(mid, photo);
      noteNewMember();
      toast(t('nm_done', { n: no != null ? '#' + no : '' }), 'ok');
      await refreshSnapshot();
      if (onDone && mid) onDone(mid);
    });
    return [h('h3', null, t('mem_new')),
      h('div', { class: 'sheet-cols' },
        h('div', { class: 'list' }, h('div', { class: 'photo-row' }, ph, phBtn), fN, fP, h('div', { class: 'grid2' }, h('div', null, lbl(t('nm_gender'), gender.el), gErr), fY), fC),
        h('div', { class: 'list' }, picker, pay.el, err, ok))];
  }, { name: 'new-member', wide: true });
}

// ---------------------------------------------------------------- freeze / unfreeze
export function freezeSheet(id) {
  const m = member(id); if (!m) return;
  if (isFrozen(m) || (m.frozen_from && m.frozen_from > todayGym())) return unfreeze(m);
  sheet(close => {
    const left = m.freeze_days_left || 0;
    const from = h('input', { class: 'input big ltr', type: 'date', name: 'from', value: todayGym(), min: todayGym() });
    const days = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'days', value: String(Math.max(1, Math.min(7, left || 7))), autocomplete: 'off' });
    const note = h('input', { class: 'input big', dir: 'auto', name: 'note', maxlength: 200, autocomplete: 'off' });
    const fF = field(t('fz_from'), from), fD = field(t('fz_days'), days, { hint: t('fz_left', { n: left }) }), fN = field(t('mo_note'), note, { optional: true });
    const prev = h('div', { class: 'notice', id: 'fz-preview' });
    const paint = () => { const d = num(days.value); fill(prev, Number.isFinite(d) && d > 0 && m.ends ? t('fz_preview', { d: fmtDate(addDays(m.ends, d)) }) : ''); };
    days.addEventListener('input', paint); paint();
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-freeze' }, t('fz_confirm'));
    ok.addEventListener('click', async () => {
      const d = num(days.value);
      if (!Number.isFinite(d) || d < 1 || d > 365 || Math.round(d) !== d) { fD.setErr(t('e_days')); return; }
      if (d > left && !can('members')) { fD.setErr(t('fz_over', { n: left })); return; }
      if (d > left && !note.value.trim()) { fN.setErr(t('fz_over_note')); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from.value) || from.value < todayGym()) { fF.setErr(t('e_date')); return; }
      close();
      const op = await addOp('freeze', { membership_id: id, from: from.value, days: d, note: note.value.trim() || null });
      opDone(t('fz_done', { name: m.name, n: d }), op);
    });
    return [h('h3', null, t('fz_title')), h('p', { class: 'muted' }, m.name), h('div', { class: 'grid2' }, fF, fD), fN, prev, ok];
  }, { name: 'freeze' });
}
async function unfreeze(m) {
  const yes = await confirmSheet(t('uf_q', { name: m.name }), t('uf_h', { d: fmtDate(m.frozen_until) }), t('uf_btn'));
  if (!yes) return;
  const op = await addOp('unfreeze', { membership_id: m.id });
  opDone(t('uf_done', { name: m.name }), op);
}

// ---------------------------------------------------------------- pay balance (installments)
export function payBalanceSheet(id) {
  const m = member(id); if (!m) return;
  const list = installments(id);
  sheet(close => {
    if (!list.length) return [h('h3', null, t('bal_title')), h('p', { class: 'muted' }, m.balance_due > 0 ? t('bal_wait_sync') : t('bal_none')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    let inst = list[0];
    const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', id: 'amount', value: String(inst.left), autocomplete: 'off' });
    const fA = field(t('pay_now') + ' (' + curSign(cur()) + ')', amount);
    const method = seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', null, 'method');
    const pick = seg(list.map(i => [i.id, money(i.left, cur()) + '  ·  ' + t('due_on', { d: fmtDate(i.due_date) })]), inst.id, v => { inst = list.find(i => i.id === v); amount.value = String(inst.left); }, 'installment');
    pick.el.classList.add('wrap', 'col');
    const ok = h('button', { type: 'button', class: 'btn ok big full', 'data-act': 'confirm-pay' }, t('bal_confirm'));
    ok.addEventListener('click', async () => {
      const a = num(amount.value);
      if (!Number.isFinite(a) || a < 1 || a > inst.left || Math.round(a) !== a) { fA.setErr(t('e_paid', { a: money(inst.left, cur()) })); return; }
      close();
      const op = await addOp('pay_installment', { installment_id: inst.id, membership_id: id, amount: a, method: method.get() });
      opDone(t('bal_done', { a: money(a, cur()), name: m.name }), op);
    });
    return [h('h3', null, t('bal_title')), h('p', { class: 'muted' }, m.name + '  ·  ' + t('bal_total', { a: money(m.balance_due, cur()) })),
      lbl(t('bal_which'), pick.el), fA, lbl(t('rn_method'), method.el), ok];
  }, { name: 'pay-balance' });
}

// ---------------------------------------------------------------- PT
export function ptSellSheet(id) {
  const m = member(id); if (!m) return;
  const pks = packages('pt'), trs = trainers();
  sheet(close => {
    if (!pks.length || !trs.length) return [h('h3', null, t('pt_sell')), h('p', { class: 'muted' }, !pks.length ? t('pt_no_pkgs') : t('pt_no_trainers')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    let pk = pks[0];
    const tr = seg(trs.map(s => [s.id, s.name]), null, null, 'trainer'); tr.el.classList.add('wrap');
    const trErr = h('div', { class: 'err' });
    const pay = payBlock({ price: pk.price });
    const picker = packagePicker('pt', pk.id, p => { pk = p; pay.setPrice(p.price); });
    const comm = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'commission', maxlength: 3, autocomplete: 'off', placeholder: '0-100' });
    const fCm = field(t('pt_commission'), comm, { optional: true, hint: t('pt_commission_h') });
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-pt' }, t('pt_confirm'));
    ok.addEventListener('click', async () => {
      if (!tr.get()) { trErr.textContent = t('pt_pick_trainer'); return; }
      const p = pay.read(); if (!p) return;
      const args = Object.assign({ membership_id: id, staff_id: tr.get(), package_id: pk.id }, p);
      if (canCommission() && comm.value.trim()) {
        const c = num(comm.value);
        if (!Number.isFinite(c) || c < 0 || c > 100 || Math.round(c) !== c) { fCm.setErr(t('e_pct')); return; }
        args.commission_pct = c;
      }
      close();
      const op = await addOp('pt_sell', args);
      opDone(t('pt_done', { name: m.name, p: nameOf(pk) }), op);
    });
    return [h('h3', null, t('pt_sell')), h('p', { class: 'muted' }, m.name),
      h('div', { class: 'sheet-cols' }, h('div', { class: 'list' }, lbl(t('pt_trainer'), tr.el), trErr, picker),
        h('div', { class: 'list' }, pay.el, canCommission() ? fCm : null, h('p', { class: 'hint' }, t('pt_consent')), ok))];
  }, { name: 'pt-sell', wide: true });
}
export async function ptAttend(sub, m) {
  if (sub._local) { toast(t('pt_wait_sync'), 'bad'); return; }
  if (!(sub.sessions_left > 0)) { toast(t('pt_none_left'), 'bad'); return; }
  const op = await addOp('pt_attend', { pt_sub_id: sub.id, membership_id: m && m.id });
  opDone(t('pt_attended', { name: m ? m.name : '', n: sub.sessions_left - 1 }), op);
}

// ---------------------------------------------------------------- guest visit
export function guestSheet(id) {
  const m = member(id); if (!m) return;
  sheet(close => {
    if (!(m.guest_passes_left > 0)) return [h('h3', null, t('gv_title')), h('p', { class: 'muted' }, t('gv_none')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    const name = h('input', { class: 'input big', dir: 'auto', name: 'guest_name', maxlength: 60, autocomplete: 'off' });
    const cc = gymCountry(), pb = phoneBox({ name: 'guest_phone' }, cc), phone = pb.input;
    const fN = field(t('gv_name'), name), fP = field(t('gv_phone'), phone, { optional: true, wrap: pb.wrap });
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-guest' }, t('gv_confirm'));
    ok.addEventListener('click', async () => {
      if (name.value.trim().length < 2) { fN.setErr(t('e_name')); return; }
      const ph = latinDigits(phone.value).trim();
      if (ph && !rf.validPhone(ph, cc)) { fP.setErr(t('e_phone')); return; }
      close();
      const op = await addOp('guest_visit', { membership_id: id, guest_name: name.value.trim(), guest_phone: ph ? '+' + rf.phoneDigits(ph, cc) : null });
      opDone(t('gv_done', { g: name.value.trim(), name: m.name }), op);
    });
    return [h('h3', null, t('gv_title')), h('p', { class: 'muted' }, t('gv_left', { name: m.name, n: m.guest_passes_left })), fN, fP, ok];
  }, { name: 'guest' });
}

// ---------------------------------------------------------------- extras (InBody, steam ...)
export async function useExtra(m, key) {
  const n = Number((m.extras_left || {})[key]) || 0;
  if (n <= 0) { toast(t('err_no_extras'), 'bad'); return; }
  const op = await addOp('use_extra', { membership_id: m.id, key });
  opDone(t('ex_done', { k: extraName(key), name: m.name, n: n - 1 }), op);
}
export const extraName = k => { const s = t('ex_' + String(k).toLowerCase()); return s === 'ex_' + String(k).toLowerCase() ? k : s; };

// ---------------------------------------------------------------- refund / cancel
export function refundSheet(id) {
  const m = member(id); if (!m || !canRefund()) return;
  sheet(close => {
    const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', autocomplete: 'off' });
    const reason = h('input', { class: 'input big', dir: 'auto', name: 'reason', maxlength: 200, autocomplete: 'off' });
    const cancel = h('input', { type: 'checkbox', name: 'cancel', id: 'rf-cancel' });
    const method = seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', null, 'method');
    const fA = field(t('rf_amount') + ' (' + curSign(cur()) + ')', amount), fR = field(t('rf_reason'), reason);
    const ok = h('button', { type: 'button', class: 'btn danger-solid big full', 'data-act': 'confirm-refund' }, t('rf_confirm'));
    ok.addEventListener('click', async () => {
      const a = num(amount.value);
      if (!Number.isFinite(a) || a < 0 || Math.round(a) !== a || (a === 0 && !cancel.checked)) { fA.setErr(t('e_amount')); return; }
      if (reason.value.trim().length < 3) { fR.setErr(t('rf_reason_h')); return; }
      if (cancel.checked && !(await confirmSheet(t('rf_cancel_q', { name: m.name }), t('rf_cancel_h'), t('rf_confirm'), true))) return;
      close();
      const op = await addOp('refund', { membership_id: id, amount: a, method: method.get(), reason: reason.value.trim(), cancel: cancel.checked });
      opDone(t('rf_done', { a: money(a, cur()), name: m.name }), op);
    });
    return [h('h3', null, t('rf_title')), h('p', { class: 'muted' }, m.name), fA, lbl(t('rn_method'), method.el), fR,
      h('label', { class: 'check', for: 'rf-cancel' }, cancel, h('span', null, t('rf_cancel'))), ok];
  }, { name: 'refund' });
}

// ---------------------------------------------------------------- card code, photo
export function cardSheet(id) {
  const m = member(id); if (!m) return;
  sheet(close => {
    const card = h('input', { class: 'input big ltr', name: 'card_code', maxlength: 32, autocomplete: 'off', value: m.card_code || '', placeholder: t('card_scan_ph'), autofocus: true });
    const fC = field(t('card_code'), card, { hint: t('card_h') });
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'save-card' }, t('save'));
    const save = async () => {
      const c = card.value.trim();
      if (c && !CARD.test(c)) { fC.setErr(t('e_card')); return; }
      const o = c && byCard(c); if (o && o.id !== id) { fC.setErr(t('e_card_used', { name: o.name })); return; }
      close();
      const op = await addOp('set_card', { membership_id: id, card_code: c || null });
      opDone(t('card_done', { name: m.name }), op);
    };
    ok.addEventListener('click', save);
    return [h('h3', null, t('card_title')), h('p', { class: 'muted' }, m.name), fC, ok];
  }, { name: 'card' });
}
export async function takePhoto(id) {
  const m = member(id); if (!m) return;
  const d = await photoSheet(t('ph_title_for', { name: m.name }));
  if (!d) return;
  keepPhoto(id, d);
  await addOp('set_photo', { membership_id: id, photo: d }, { hold: false });
  toast(t('ph_saved'), 'ok');
}

// ---------------------------------------------------------------- single sale
export function singleSheet(preId) {
  const pks = packages('single');
  sheet(close => {
    if (!pks.length) return [h('h3', null, t('sl_title')), h('p', { class: 'muted' }, t('sl_none')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    let pk = pks.find(p => p.id === preId) || pks[0];
    const pay = payBlock({ price: pk.price, installment: false });
    const picker = packagePicker('single', pk.id, p => { pk = p; pay.setPrice(p.price); });
    const name = h('input', { class: 'input big', dir: 'auto', name: 'buyer', maxlength: 60, autocomplete: 'off' });
    const cc = gymCountry(), pb = phoneBox({ name: 'buyer_phone' }, cc), phone = pb.input;
    const fP = field(t('gv_phone'), phone, { optional: true, wrap: pb.wrap });
    const ok = h('button', { type: 'button', class: 'btn ok big full', 'data-act': 'confirm-single' }, t('sl_confirm'));
    ok.addEventListener('click', async () => {
      const p = pay.read(); if (!p) return;
      const ph = latinDigits(phone.value).trim();
      if (ph && !rf.validPhone(ph, cc)) { fP.setErr(t('e_phone')); return; }
      close();
      const op = await addOp('sell_single', Object.assign({ package_id: pk.id, name: name.value.trim() || null, phone: ph ? '+' + rf.phoneDigits(ph, cc) : null }, p));
      opDone(t('sl_done', { p: nameOf(pk), a: money(p.amount, cur()) }), op);
    });
    return [h('h3', null, t('sl_title')), picker, h('div', { class: 'grid2' }, field(t('sl_buyer'), name, { optional: true }), fP), pay.el, ok];
  }, { name: 'single', wide: true });
}
export { kindOf, packageById };
