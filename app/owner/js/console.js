// The daily console after Go Live: link + poster, Home (needs you), Members, Scan, Settings, desk and location.
import { t, lang, setLang } from './i18n.js';
import { h, fill, run, toast, sheet, confirmSheet, field, toggle, icon, qrSvg, errText, friendly, today, addMonths, daysLeft, fmtDate, fmtAgo, money, nameOf, initial, debounce,
  latinDigits, cairoDay, waLink, showPhone, isWide, wideMq } from './ui.js';
import { S, rpc, loadGym, setGym, memberLink, deskLink, brandOf, settingsOf, payOf, geoOf, activePackages, can } from './state.js';
import { go, render, onLeave, route } from './nav.js';
import { frame, setNeedsDot } from './shell.js';
import { gymEditor, brandEditor, packagesEditor, payEditor, importer, safeLogo } from './parts.js';
import { A, amt, amtIn, amtOut } from './api11.js';

const rf = window.rf;

// ---------------------------------------------------------------- link, QR, poster
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall through */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}
export function linkBox(link = memberLink(), id = 'member-link', okKey = 'copied_long') {
  const btn = h('button', { type: 'button', class: 'btn primary sm', 'data-act': 'copy' }, t('copy'));
  btn.addEventListener('click', async () => {
    const ok = await copyText(link);
    btn.textContent = ok ? t('copied') : t('copy'); toast(ok ? t(okKey) : t('copy_fail'));
    setTimeout(() => { btn.textContent = t('copy'); }, 2000);
  });
  return h('div', { class: 'copy-line' }, h('code', { id }, link), btn);
}
function posterEl() {
  const g = S.gym, b = brandOf(g), logo = safeLogo(b.logo), name = nameOf(g);
  return h('div', { class: 'poster', style: { background: b.primary } },
    h('div', { class: 'center', style: { display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' } },
      h('div', { class: 'plogo' }, logo ? h('img', { src: logo, alt: '' }) : initial(name)),
      h('div', { class: 'pname', dir: 'auto' }, name)),
    h('h4', null, t('poster_h')),
    h('div', { class: 'qr' }, qrSvg(memberLink()) || h('span', { style: { color: '#111' } }, memberLink())),
    h('ol', null, [t('poster_1'), t('poster_2'), t('poster_3')].map(x => h('li', null, x))),
    h('div', { class: 'plink' }, memberLink()),
    h('div', { class: 'pw' }, 'Powered by Refka'));
}
function printPoster() {
  fill(document.getElementById('print'), posterEl());
  window.print();
}

export function liveScreen(fresh) {
  const link = memberLink(), qr = qrSvg(link);
  const share = navigator.share ? h('button', { type: 'button', class: 'btn ghost full', onclick: () => navigator.share({ title: nameOf(S.gym), text: t('share_text', { g: nameOf(S.gym) }), url: link }).catch(() => {}) }, t('share')) : null;
  frame({ title: fresh ? t('live_bar') : t('set_link'), back: fresh ? null : 'settings', name: 'live' },
    fresh ? h('div', { class: 'party' }, h('span', null, '✓')) : null,
    h('h2', { class: fresh ? 'center' : '' }, fresh ? t('live_t') : t('link_t')),
    h('p', { class: 'lead' + (fresh ? ' center' : '') }, t('live_l')),
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('live_link')), linkBox()),
    qr ? h('div', { class: 'qrw', id: 'qr' }, qr) : h('div', { class: 'notice warn' }, t('qr_fail')),
    h('p', { class: 'hint center' }, t('live_qr_h')),
    share,
    h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'poster', onclick: () => go('poster') }, t('poster_open')),
    fresh ? h('button', { type: 'button', class: 'btn primary full', 'data-act': 'to-home', onclick: () => go('home') }, t('live_next')) : null,
    fresh && !S.counts.members ? h('div', { class: 'notice' }, t('live_tip')) : null);
}
export function posterScreen() {
  frame({ title: t('poster_t'), back: () => history.length > 1 ? history.back() : go('settings'), name: 'poster' },
    h('p', { class: 'lead', style: { margin: 0 } }, t('poster_l')),
    posterEl(),
    h('button', { type: 'button', class: 'btn primary full', 'data-act': 'print', onclick: printPoster }, t('poster_print')));
}

// ---------------------------------------------------------------- home
const METHOD = { instapay: 'pay_insta', wallet: 'pay_wallet', cash: 'pay_cash', card: 'pay_card' };
export const methodName = m => t(METHOD[m] || 'pay_other');
const pkgName = x => (x && typeof x === 'object' ? nameOf(x) : x || '');

function needCard(n, after) {
  const err = h('div', { class: 'err', role: 'alert' });
  const kv = pairs => h('div', { class: 'kv' }, pairs.filter(p => p && p[1] != null && p[1] !== '').flatMap(([k, v, ltr]) => [h('span', null, k), h('b', { class: ltr ? 'ltr' : '', dir: ltr ? null : 'auto' }, v)]));
  const head = (ic, cls, title, who) => h('div', { class: 'hd' }, h('span', { class: 'ic ' + cls }, icon(ic)),
    h('div', { class: 'tx' }, h('b', { dir: 'auto' }, who || t('someone')), h('small', null, title + (n.at ? ' · ' + fmtAgo(n.at) : ''))));
  const card = h('div', { class: 'card', 'data-need': n.k, 'data-id': n.id });
  const act = (label, cls, name, fn, okMsg) => {
    const b = h('button', { type: 'button', class: 'btn sm ' + cls, 'data-act': name }, label);
    b.addEventListener('click', async () => {
      card.dataset.busy = '1';
      const r = await run(b, err, fn);
      delete card.dataset.busy;
      if (r.ok && r.data !== false) { toast(okMsg); card.remove(); after(); }
    });
    return b;
  };
  if (n.k === 'pay') {
    fill(card, head('cash', 'ok', t('need_pay'), n.name),
      kv([[t('n_amount'), n.amount != null ? money(n.amount) : null], [t('n_pkg'), pkgName(n.package)], [t('n_method'), n.method ? methodName(n.method) : null], [t('n_ref'), n.ref, true]]),
      h('p', { class: 'hint' }, t(n.method === 'cash' ? 'need_pay_cash_h' : 'need_pay_h')), err,
      h('div', { class: 'row' },
        act(t('reject'), 'danger', 'reject', async () => (await confirmSheet(t('pay_rej_q'), t('pay_rej_h'), t('reject'), true)) ? rpc('owner_decide_payment', { p_id: n.id, p_ok: false }) : false, t('rejected')),
        act(t('pay_ok'), 'ok', 'approve', () => rpc('owner_decide_payment', { p_id: n.id, p_ok: true }), t('pay_ok_done'))));
  } else if (n.k === 'guest') {
    const approve = h('button', { type: 'button', class: 'btn sm ok', 'data-act': 'approve' }, t('guest_ok'));
    approve.addEventListener('click', () => guestSheet(n, () => { toast(t('guest_ok_done')); card.remove(); after(); }));
    fill(card, head('guest', 'warn', t('need_guest'), n.name),
      kv([[t('m_phone'), n.phone ? showPhone(n.phone) : null, true], [t('m_gender'), n.gender ? t(n.gender === 'm' ? 'g_m' : 'g_f') : null]]),
      h('p', { class: 'hint' }, t('need_guest_h')), err,
      h('div', { class: 'row' },
        act(t('guest_no'), 'danger', 'reject', async () => (await confirmSheet(t('guest_rej_q', { n: n.name || '' }), t('guest_rej_h'), t('guest_no'), true)) ? rpc('owner_decide_guest', { p_membership_id: n.id, p_ok: false, p_package_id: null, p_ends: null }) : false, t('rejected')),
        approve));
  } else if (n.k === 'pending') {
    // F1: someone signed in with a phone that is on the gym list. The gym confirms it is really that member.
    const listed = n.listed_name || n.name, claimed = n.claimed_name || n.profile_name || null;
    const mid = n.membership_id || n.id;
    fill(card, head('guest', 'warn', t('need_claim'), listed),
      kv([[t('claim_listed'), listed], [t('claim_gave'), claimed && claimed !== listed ? claimed : null], [t('m_phone'), n.phone ? showPhone(n.phone) : null, true]]),
      h('p', { class: 'hint' }, t('need_claim_h')), err,
      h('div', { class: 'row' },
        act(t('claim_no'), 'danger', 'reject', async () => (await confirmSheet(t('claim_rej_q'), t('claim_rej_h'), t('claim_no'), true)) ? A.decideClaim(mid, false) : false, t('rejected')),
        act(t('claim_ok'), 'ok', 'approve', () => A.decideClaim(mid, true), t('claim_ok_done'))));
  } else if (n.k === 'new_device') {
    fill(card, head('phone', 'warn', t('need_device'), n.name || n.staff_name),
      kv([[t('nd_role'), n.role_label ? (lang() === 'ar' ? n.role_label_ar || n.role_label : n.role_label) : null], [t('nd_when'), n.at ? fmtAgo(n.at) : null]]),
      h('p', { class: 'hint' }, t('need_device_h')), err,
      h('div', { class: 'row' }, act(t('nd_ok'), 'ok', 'approve', () => A.approveDevice(n), t('nd_ok_done'))));
  } else if (n.k === 'report') {
    const about = n.about_name || (n.about && n.about.name) || null;
    const post = n.post || null, body = n.body || (post && post.body) || n.post_body || null, img = safeImg(n.img || (post && post.img) || n.post_img);
    fill(card, head('flag', 'danger', t('need_report'), n.name),
      kv([[t('r_about'), about], [t('r_reason'), n.reason]]),
      body ? h('div', { class: 'quote', dir: 'auto' }, body) : null, img ? h('img', { class: 'postimg', src: img, alt: '' }) : null,
      h('p', { class: 'hint' }, t('need_report_h')), err,
      h('div', { class: 'row' },
        (n.about_post || (post && post.id)) && (!post || post.status !== 'hidden') ? act(t('post_hide'), 'danger', 'hide', async () => { await rpc('owner_decide_post', { p_id: n.about_post || post.id, p_action: 'hide' }); await rpc('owner_resolve_report', { p_id: n.id }); }, t('post_hidden')) : null,
        act(t('report_done'), 'primary', 'done', () => rpc('owner_resolve_report', { p_id: n.id }), t('report_done_ok'))));
  } else if (n.k === 'post') {
    const img = safeImg(n.img);
    fill(card, head('post', '', t('need_post'), n.name),
      n.body ? h('div', { class: 'quote', dir: 'auto' }, n.body) : null, img ? h('img', { class: 'postimg', src: img, alt: '' }) : null, err,
      h('div', { class: 'row' },
        act(t('post_hide'), 'danger', 'hide', () => rpc('owner_decide_post', { p_id: n.id, p_action: 'hide' }), t('post_hidden')),
        act(t('post_ok'), 'ok', 'approve', () => rpc('owner_decide_post', { p_id: n.id, p_action: 'approve' }), t('post_ok_done'))));
  } else return null;   // a kind this console does not know yet: the desk handles it
  return card;
}
const safeImg = u => (typeof u === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : null);

function guestSheet(n, done) {
  sheet(close => {
    const pks = activePackages();
    const pk = h('select', { class: 'input' }, pks.map(p => h('option', { value: p.id }, nameOf(p) + ' · ' + money(p.price))));
    const en = h('input', { class: 'input', type: 'date', min: today(), value: pks[0] ? addMonths(today(), pks[0].months) : '' });
    pk.addEventListener('change', () => { const p = pks.find(x => x.id === pk.value); if (p) en.value = addMonths(today(), p.months); });
    const fE = field(t('m_ends'), en), err = h('div', { class: 'err', role: 'alert' });
    const ok = h('button', { type: 'button', class: 'btn ok', 'data-act': 'guest-confirm' }, t('guest_ok'));
    ok.addEventListener('click', async () => {
      const r = await run(ok, err, () => {
        if (!pk.value) throw friendly(t('err_need_package'));
        if (!en.value || en.value < today()) { fE.setErr(t('e_ends')); throw friendly(t('e_fix')); }
        return rpc('owner_decide_guest', { p_membership_id: n.id, p_ok: true, p_package_id: pk.value, p_ends: en.value });
      });
      if (r.ok) { close(); done(); }
    });
    return [h('h3', { dir: 'auto' }, t('guest_sheet_t', { n: n.name || '' })), h('p', { class: 'mini' }, t('guest_sheet_h')),
      pks.length ? field(t('m_pkg'), pk) : h('div', { class: 'notice warn' }, t('err_need_package')), fE, err,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('cancel')), ok)];
  });
}

/** Message for the WhatsApp reminder, in the console language. */
const remindText = m => t('wa_remind', { n: (m.name || '').split(' ')[0], g: nameOf(S.gym), d: fmtDate(m.ends) });

function endingList(rows) {
  const d0 = cairoDay(), soon = rows.filter(m => m.status !== 'guest' && m.status !== 'pending' && m.ends && m.ends >= d0 && daysLeft(m.ends) <= 7)
    .sort((a, b) => (a.ends < b.ends ? -1 : a.ends > b.ends ? 1 : 0));
  if (!soon.length) return h('div', { class: 'empty', id: 'ending-empty' }, h('span', null, t('end_none')));
  return h('div', { class: 'list', id: 'ending' },
    soon.slice(0, 8).map(m => {
      const wa = waLink(m.phone, remindText(m)), left = daysLeft(m.ends);
      return h('div', { class: 'card row-card', 'data-ending': m.id },
        h('div', { class: 'tx' }, h('b', { dir: 'auto' }, m.name || t('someone')),
          h('small', null, [left === 0 ? t('ms_today') : t('ms_days', { n: left }), pkgName(m.package)].filter(Boolean).join(' · '))),
        wa ? h('a', { class: 'btn ghost sm wa', href: wa, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'wa', 'aria-label': t('wa_aria', { n: m.name || '' }) }, icon('chat'), h('span', null, t('wa'))) : null);
    }),
    soon.length > 8 ? h('button', { type: 'button', class: 'btn link', onclick: () => go('members/f/soon') }, t('end_all', { n: soon.length })) : null);
}

export function homeScreen() {
  const statsEl = h('div', { class: 'stats' }), needsEl = h('div', { class: 'list', id: 'needs' });
  const moneyEl = h('div', { class: 'stats two', id: 'home-money' });
  const endEl = h('div', { id: 'ending-box' });
  const err = h('div', { class: 'err', role: 'alert' });
  const stamp = h('span', { class: 'hint' });
  const refreshBtn = h('button', { type: 'button', class: 'btn link', 'data-act': 'refresh' }, t('refresh'));
  let sig = null, alive = true, loadedOnce = false;
  fill(needsEl, h('div', { class: 'boot', style: { minHeight: '120px' } }, h('span', { class: 'spin big' })));

  // A tile opens the matching filtered member list.
  const TILE = { st_members: 'all', st_active: 'active', st_today: 'today', st_expiring: 'soon' };
  function paintStats(s) {
    s = s || {};
    const items = [['st_members', s.members], ['st_active', s.active_now], ['st_today', s.checkins_today], ['st_expiring', s.expiring_7d], ['st_refkas', s.refkas]];
    fill(statsEl, items.map(([k, v]) => {
      const kids = [h('b', null, v == null ? '0' : v), h('span', null, t(k))];
      return TILE[k] && can('members')
        ? h('button', { type: 'button', class: 'stat tap', 'data-stat': k, onclick: () => go('members/f/' + TILE[k]) }, kids)
        : h('div', { class: 'stat', 'data-stat': k }, kids);
    }));
  }
  function paintMoney(d) {
    if (!can('money')) return;
    const tile = (k, v, range) => h('button', { type: 'button', class: 'stat tap money-tile', 'data-money': range, onclick: () => go('money/' + range) },
      h('span', null, t(k)), h('b', { class: 'ltr-num' }, money(amtIn(v))),
      amtOut(v) ? h('small', null, t('mn_out_short', { n: money(amtOut(v)) })) : null);
    fill(moneyEl, tile('hm_today', d.money_today, 'today'), tile('hm_month', d.money_month, 'month'));
  }
  function paintNeeds(needs) {
    setNeedsDot(needs.length);
    if (!needs.length) {
      return fill(needsEl, h('div', { class: 'empty', id: 'needs-empty' }, h('b', null, t('home_clear')), h('span', null, t(S.counts.members || S.role === 'staff' ? 'home_clear_h' : 'home_clear_new')),
        S.role === 'staff' ? null : S.counts.members ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => go('link') }, t('home_share'))
          : h('button', { type: 'button', class: 'btn primary sm', onclick: () => go('members/add') }, t('mem_add'))));
    }
    fill(needsEl, needs.map(n => needCard(n, () => load(true))).filter(Boolean));
  }
  async function loadEnding() {
    if (!can('members')) return;
    try { const rows = await rpc('owner_members', { p_q: '' }); if (alive) fill(endEl, endingList(rows || [])); }
    catch (e) { if (alive) fill(endEl, h('div', { class: 'err' }, errText(e))); }
  }
  async function load(quiet, btn) {
    const r = await run(btn || null, quiet && loadedOnce ? h('div') : err, () => rpc('owner_home'));
    if (!alive || !r.ok) { if (!loadedOnce && alive) fill(needsEl, h('button', { type: 'button', class: 'btn ghost full', onclick: () => load(false) }, t('retry'))); return; }
    const d = r.data || {}; loadedOnce = true; err.textContent = '';
    if (d.gym) setGym(d.gym);
    paintStats(d.stats); paintMoney(d);
    const needs = (d.needs || []).filter(n => ['pay', 'guest', 'pending', 'new_device', 'report', 'post'].includes(n.k)), s = needs.map(n => n.k + n.id).join('|');
    // Do not redraw while the owner is in the middle of an action on a card or has a sheet open.
    const busy = needsEl.querySelector('[data-busy]') || document.querySelector('#layer .sheet');
    if (s !== sig && !(quiet && busy)) { sig = s; paintNeeds(needs); } else setNeedsDot(needs.length);
    stamp.textContent = t('updated_now');
  }
  refreshBtn.addEventListener('click', () => { load(false, refreshBtn); loadEnding(); });
  const timer = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 30000);
  const onVis = () => { if (document.visibilityState === 'visible') load(true); };
  document.addEventListener('visibilitychange', onVis);
  onLeave(() => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVis); });

  paintStats(null);
  frame({ title: nameOf(S.gym), brand: true, tabs: true, name: 'home' },
    h('div', { class: 'home-grid' },
      h('div', { class: 'col' },
        can('money') ? [h('div', { class: 'section-label' }, t('hm_money')), moneyEl] : null,
        h('div', { class: 'section-label' }, t('home_stats')), statsEl,
        can('members') ? [h('div', { class: 'section-label' }, t('end_t')), endEl] : null),
      h('div', { class: 'col' },
        h('div', { class: 'hd', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('div', { class: 'section-label', style: { flex: '1', margin: 0 } }, t('home_needs')), stamp, refreshBtn),
        err, needsEl)));
  load(false); loadEnding();
}

// ---------------------------------------------------------------- members
function memberState(m) {
  if (m.status === 'guest') return { k: 'guest', pill: 'warn', label: t('ms_guest') };
  if (m.status === 'pending') return { k: 'guest', pill: 'warn', label: t('ms_pending') };
  const d = daysLeft(m.ends);
  if (d == null) return { k: 'active', pill: 'done', label: t('ms_open') };
  if (d < 0) return { k: 'ended', pill: 'bad', label: t('ms_ended', { n: -d }) };
  if (d === 0) return { k: 'soon', pill: 'warn', label: t('ms_today') };
  if (d <= 7) return { k: 'soon', pill: 'warn', label: t('ms_days', { n: d }) };
  return { k: 'active', pill: 'done', label: t('ms_days', { n: d }) };
}
const visitedToday = m => !!m.last_checkin && cairoDay(m.last_checkin) === cairoDay();
const FILTERS = [['all', 'mf_all'], ['active', 'mf_active'], ['soon', 'mf_soon'], ['ended', 'mf_ended'], ['today', 'mf_today'], ['notjoined', 'mf_notjoined'], ['guest', 'mf_guest']];
const inFilter = (m, k) => k === 'all' || (k === 'notjoined' ? !m.joined && m.status !== 'guest' && m.status !== 'pending' : k === 'today' ? visitedToday(m) : memberState(m).k === k);

export function membersScreen(start) {
  let all = [], filter = FILTERS.some(f => f[0] === start) ? start : 'all', alive = true, seq = 0;
  let sortKey = 'name', sortDir = 1;
  const q = h('input', { class: 'input', type: 'search', dir: 'auto', placeholder: t('mem_search'), 'aria-label': t('mem_search'), enterkeyhint: 'search' });
  const chips = h('div', { class: 'chips scroll', role: 'tablist' }), listEl = h('div', { class: 'list', id: 'members' }), err = h('div', { class: 'err', role: 'alert' });
  const count = h('div', { class: 'hint' });
  const checkinBtn = (m, e, ok, last) => {
    const btn = h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'checkin' }, t('mem_checkin'));
    btn.addEventListener('click', async () => {
      ok.textContent = '';
      const r = await run(btn, e, () => rpc('owner_checkin', { p_membership_id: m.id }).catch(x => { throw x.code === 'expired' ? friendly(t('scan_expired')) : x.code === 'not_member' ? friendly(t('ms_guest')) : x; }));
      if (r.ok) { ok.textContent = t(r.data && r.data.already ? 'scan_already' : 'mem_checked'); m.last_checkin = new Date().toISOString(); last.textContent = t('mem_last', { t: fmtAgo(m.last_checkin) }); }
    });
    return btn;
  };
  const SORTS = {
    name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), lang()),
    ends: (a, b) => String(a.ends || '9999').localeCompare(String(b.ends || '9999')),
    last: (a, b) => String(b.last_checkin || '').localeCompare(String(a.last_checkin || '')),
    status: (a, b) => { const o = { guest: 0, soon: 1, ended: 2, active: 3 }; return o[memberState(a).k] - o[memberState(b).k] || SORTS.ends(a, b); },
    pkg: (a, b) => pkgName(a.package).localeCompare(pkgName(b.package), lang()),
  };
  function card(m) {
    const st = memberState(m), e = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
    const last = h('small', null, m.last_checkin ? t('mem_last', { t: fmtAgo(m.last_checkin) }) : t('mem_never'));
    return h('div', { class: 'card', 'data-member': m.id },
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, h('b', { dir: 'auto' }, m.name || t('someone')), h('small', { class: 'ltr' }, showPhone(m.phone))),
        h('span', { class: 'pill ' + st.pill }, st.label)),
      h('small', null, [pkgName(m.package) || t('mem_nopkg'), m.ends ? t('ends_on', { d: fmtDate(m.ends) }) : null, m.joined ? null : t('mem_notjoined')].filter(Boolean).join(' · ')),
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, last), m.status === 'guest' || m.status === 'pending' ? null : checkinBtn(m, e, ok, last)), e, ok);
  }
  function table(rows) {
    const th = (k, key) => h('th', { scope: 'col', 'aria-sort': sortKey === k ? (sortDir > 0 ? 'ascending' : 'descending') : null },
      k ? h('button', { type: 'button', class: 'sort' + (sortKey === k ? ' on' : ''), 'data-sort': k, onclick: () => { if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; } paint(); } },
        t(key), sortKey === k ? h('span', { 'aria-hidden': 'true' }, sortDir > 0 ? ' ▲' : ' ▼') : null) : t(key));
    return h('table', { class: 'tbl', id: 'members-table' },
      h('thead', null, h('tr', null, th('name', 'm_name'), th(null, 'm_phone'), th('pkg', 'm_pkg'), th('ends', 'm_ends'), th('status', 'm_status'), th('last', 'm_last'), th(null, 'm_action'))),
      h('tbody', null, rows.map(m => {
        const st = memberState(m), e = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
        const last = h('span', null, m.last_checkin ? fmtAgo(m.last_checkin) : t('mem_never'));
        return h('tr', { 'data-member': m.id },
          h('td', null, h('b', { dir: 'auto' }, m.name || t('someone')), m.joined ? null : h('small', { class: 'mini' }, t('mem_notjoined'))),
          h('td', { class: 'ltr' }, showPhone(m.phone)),
          h('td', { dir: 'auto' }, pkgName(m.package) || t('mem_nopkg')),
          h('td', null, m.ends ? fmtDate(m.ends) : ''),
          h('td', null, h('span', { class: 'pill ' + st.pill }, st.label)),
          h('td', null, last),
          h('td', null, m.status === 'guest' || m.status === 'pending' ? null : checkinBtn(m, e, ok, last), e, ok));
      })));
  }
  function paint() {
    fill(chips, FILTERS.map(([k, key]) => {
      const n = k === 'all' ? all.length : all.filter(m => inFilter(m, k)).length;
      return h('button', { type: 'button', class: 'chip' + (filter === k ? ' on' : ''), role: 'tab', 'aria-selected': String(filter === k), 'data-f': k, onclick: () => { filter = k; paint(); } }, t(key) + ' ' + n);
    }));
    const rows = all.filter(m => inFilter(m, filter));
    count.textContent = rows.length ? t('mem_count', { n: rows.length }) : '';
    if (!rows.length) {
      const none = !all.length && !q.value.trim();
      return fill(listEl, h('div', { class: 'empty' }, h('b', null, t(none ? 'mem_empty' : 'mem_none')), h('span', null, t(none ? 'mem_empty_h' : 'mem_none_h')),
        none ? h('button', { type: 'button', class: 'btn primary sm', onclick: () => go('members/add') }, t('mem_add')) : null));
    }
    const shown = isWide() ? rows.slice().sort((a, b) => SORTS[sortKey](a, b) * sortDir).slice(0, 300) : rows.slice(0, 300);
    fill(listEl, isWide() ? table(shown) : shown.map(card), rows.length > 300 ? h('div', { class: 'hint center' }, t('mem_more')) : null);
  }
  async function load() {
    const my = ++seq;
    const r = await run(null, err, () => rpc('owner_members', { p_q: q.value.trim() }));
    if (!alive || my !== seq) return;
    if (!r.ok) return fill(listEl, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
    all = r.data || []; paint();
  }
  q.addEventListener('input', debounce(load, 300));
  const onMq = () => { if (all.length) paint(); };
  wideMq.addEventListener('change', onMq);
  onLeave(() => { alive = false; wideMq.removeEventListener('change', onMq); });
  fill(listEl, h('div', { class: 'boot', style: { minHeight: '120px' } }, h('span', { class: 'spin big' })));
  frame({ title: t('tab_members'), tabs: true, name: 'members',
    right: h('button', { type: 'button', class: 'chip-btn', 'data-act': 'add-members', onclick: () => go('members/add') }, '+ ' + t('mem_add_short')) },
    q, chips, count, err, listEl);
  load();
}
export function addMembersScreen() {
  const im = importer();
  frame({ title: t('mem_add'), back: 'members', name: 'members-add' }, h('p', { class: 'lead', style: { margin: 0 } }, t('wz5_l')), im.el,
    h('button', { type: 'button', class: 'btn ghost full', onclick: () => go('members') }, t('mem_back')));
}

// ---------------------------------------------------------------- scan
export function scanScreen() {
  const resultEl = h('div', { id: 'scan-result', 'aria-live': 'assertive' });
  const code = h('input', { class: 'input ltr', dir: 'ltr', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: t('scan_ph'), 'aria-label': t('scan_code') });
  const err = h('div', { class: 'err', role: 'alert' });
  const send = h('button', { type: 'button', class: 'btn primary', 'data-act': 'scan-send' }, t('scan_check'));
  const camBox = h('div'), camErr = h('div', { class: 'err', role: 'alert' });
  let stream = null, raf = 0, busy = false, lastTok = '', lastAt = 0, alive = true;

  function show(kind, big, lines) {
    fill(resultEl, h('div', { class: 'scan-state ' + (kind === 'ok' ? 'st-ok' : 'st-bad'), 'data-result': kind },
      h('div', { class: 'mark' }, kind === 'ok' ? '✓' : '✕'), h('div', { class: 'big', dir: 'auto' }, big), lines.filter(Boolean).map(l => h('div', null, l))));
    if (navigator.vibrate) try { navigator.vibrate(kind === 'ok' ? 60 : [80, 60, 80]); } catch (e) { /* not allowed */ }
  }
  async function check(token, btn) {
    token = String(token || '').trim();
    if (!token) { err.textContent = t('e_scan_empty'); return; }
    if (busy) return; busy = true; err.textContent = '';
    const r = await run(btn || null, h('div'), () => rpc('owner_scan', { p_token: token }));
    busy = false;
    if (!alive) return;
    if (r.ok) {
      const d = r.data || {}, left = daysLeft(d.ends);
      const endLine = d.ends ? t(left != null && left < 0 ? 'scan_ended_on' : 'scan_until', { d: fmtDate(d.ends) }) : null;
      if (d.valid && d.ok !== false) show('ok', d.name || t('scan_ok'), [t(d.already ? 'scan_already' : 'scan_ok'), endLine]);
      else show('bad', d.name || t('scan_bad'), [t(left != null && left < 0 ? 'scan_expired' : 'scan_bad_h'), endLine]);
      code.value = '';
    } else {
      const c = r.error && r.error.code;
      show('bad', t(c === 'expired' ? 'scan_old' : c === 'not_found' || c === 'bad_input' || c === 'bad_token' ? 'scan_bad' : 'scan_fail'), [c === 'expired' ? t('scan_old_h') : c === 'not_found' || c === 'bad_input' || c === 'bad_token' ? t('scan_bad_h') : errText(r.error)]);
    }
  }
  send.addEventListener('click', () => check(code.value, send));
  code.addEventListener('keydown', e => { if (e.key === 'Enter') check(code.value, send); });

  function stop() { cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(x => x.stop()); stream = null; }
  async function startCam(btn) {
    const r = await run(btn, camErr, async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw friendly(t('cam_none'));
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
      catch (e) { throw friendly(t(e && e.name === 'NotAllowedError' ? 'cam_denied' : 'cam_none')); }
    });
    if (!r.ok) return;
    if (!alive) return stop();
    const video = h('video', { playsinline: true, muted: true, autoplay: true });
    video.srcObject = stream;
    fill(camBox, h('div', { class: 'cam' }, video), h('button', { type: 'button', class: 'btn ghost full', onclick: () => { stop(); paintCam(); } }, t('cam_stop')));
    try { await video.play(); } catch (e) { /* autoplay */ }
    const det = new window.BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!stream) return;
      try {
        if (!busy && video.readyState >= 2) {
          const codes = await det.detect(video);
          const v = codes[0] && codes[0].rawValue;
          // The same code is not sent again for a few seconds, so one scan is one check-in.
          if (v && (v !== lastTok || Date.now() - lastAt > 4000)) { lastTok = v; lastAt = Date.now(); await check(v); }
        }
      } catch (e) { /* a frame that failed to decode */ }
      raf = requestAnimationFrame(tick);
    };
    tick();
  }
  function paintCam() {
    if ('BarcodeDetector' in window) {
      const b = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'cam' }, t('cam_start'));
      b.addEventListener('click', () => startCam(b));
      fill(camBox, b);
    } else fill(camBox, h('div', { class: 'notice' }, t('cam_unsupported')));
  }
  paintCam();
  onLeave(() => { alive = false; stop(); });
  frame({ title: t('tab_scan'), tabs: true, name: 'scan' },
    h('div', { class: 'narrow list' },
      h('p', { class: 'lead', style: { margin: 0 } }, t('scan_l')),
      resultEl, camBox, camErr,
      h('div', { class: 'section-label' }, t('scan_or')),
      h('div', { class: 'field' }, h('div', { class: 'hint' }, t('scan_code_h')), code, err), send));
}

// ---------------------------------------------------------------- settings
const navCard = (path, ic, title, detail) => h('button', { type: 'button', class: 'card navrow', 'data-go': path, onclick: () => go(path) },
  h('span', { class: 'ic' }, icon(ic)), h('span', { class: 'tx' }, h('b', null, title), detail ? h('small', { dir: 'auto' }, detail) : null), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));

export function settingsScreen() {
  const g = S.gym, st = settingsOf(g), p = payOf(g), geo = geoOf(g), full = can('settings');
  const payBits = [p.instapay ? t('pay_insta') : null, p.wallet ? t('pay_wallet') : null, p.cash ? t('pay_cash') : null].filter(Boolean).join(' · ');

  // feed rule and men-women requests save on tap
  const ruleErr = h('div', { class: 'err', role: 'alert' }), ruleOk = h('div', { class: 'okmsg', role: 'status' });
  const saveSettings = async (patch, btn, revert) => {
    ruleOk.textContent = '';
    const r = await run(btn, ruleErr, async () => setGym(await rpc('owner_update_gym', { p_patch: { settings: Object.assign({}, settingsOf(S.gym), patch) } })));
    if (r.ok) ruleOk.textContent = t('saved'); else revert();
  };
  let posts = st.posts;
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('set_posts') });
  const postsHint = h('div', { class: 'hint' });
  const paintSeg = () => {
    fill(seg, [['all', 'posts_all'], ['approve', 'posts_approve'], ['off', 'posts_off']].map(([v, k]) => {
      const b = h('button', { type: 'button', class: posts === v ? 'on' : '', role: 'radio', 'aria-checked': String(posts === v), 'data-posts': v }, t(k));
      b.addEventListener('click', () => { if (posts === v) return; const old = posts; posts = v; paintSeg(); saveSettings({ posts: v }, seg.querySelector('[data-posts=' + v + ']'), () => { posts = old; paintSeg(); }); });
      return b;
    }));
    postsHint.textContent = t('posts_' + posts + '_h');
  };
  paintSeg();
  const crossT = toggle(st.cross, v => saveSettings({ cross: v }, null, () => { crossT.classList.toggle('on', !v); crossT.setAttribute('aria-checked', String(!v)); }), t('set_cross'));
  crossT.dataset.act = 'cross';

  const langSeg = h('div', { class: 'seg' }, [['ar', 'العربية'], ['en', 'English']].map(([v, l]) =>
    h('button', { type: 'button', class: lang() === v ? 'on' : '', lang: v, 'data-lang': v, onclick: () => { setLang(v); render(); } }, l)));
  const outErr = h('div', { class: 'err', role: 'alert' });
  const out = h('button', { type: 'button', class: 'btn danger full', 'data-act': 'signout' }, t('sign_out'));
  out.addEventListener('click', async () => {
    if (!await confirmSheet(t('sign_out_q'), '', t('sign_out'), true)) return;
    const r = await run(out, outErr, () => rf.signOut());
    if (r.ok) { S.session = null; S.gym = null; S.role = null; go('auth'); }
  });
  const u = S.session && S.session.user, email = u ? (S.role === 'staff' ? showPhone(u.user_metadata && u.user_metadata.phone) : u.email) : '';
  const geoSet = geo.lat != null && geo.lng != null;

  frame({ title: t('tab_settings'), tabs: true, name: 'settings' },
    h('div', { class: 'narrow list' },
      full ? [
        h('div', { class: 'section-label' }, t('set_share')),
        navCard('link', 'link', t('set_link'), t('set_link_h')),
        navCard('settings/desk', 'desk', t('desk_t'), t('desk_nav_h')),
        h('div', { class: 'section-label' }, t('set_gym')),
        navCard('settings/gym', 'gym', t('set_name'), nameOf(g)),
        navCard('settings/location', 'pin', t('loc_t'), geoSet ? t('loc_set', { r: geo.radius_m || 120 }) : t('loc_unset')),
        navCard('settings/brand', 'brush', t('wz2_t'), t('set_brand_h')),
        navCard('settings/packages', 'tag', t('wz3_t'), t('set_pk_h', { n: activePackages().length })),
        navCard('settings/pay', 'cash', t('wz4_t'), payBits || t('rv_no_pay')),
        can('members') ? navCard('members/add', 'users', t('mem_add'), t('rv_members', { n: S.counts.members || 0 })) : null,
        h('div', { class: 'section-label' }, t('set_rules')),
        h('div', { class: 'card' }, h('b', null, t('set_posts')), seg, postsHint),
        h('div', { class: 'card' }, h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('set_cross')), h('small', null, t('set_cross_h'))), crossT)),
        ruleErr, ruleOk,
      ] : can('desk') ? [h('div', { class: 'section-label' }, t('set_share')), navCard('settings/desk', 'desk', t('desk_t'), t('desk_nav_h'))] : null,
      h('div', { class: 'section-label' }, t('set_lang')),
      langSeg,
      h('div', { class: 'section-label' }, t('set_account')),
      email ? h('div', { class: 'hint ltr' }, email) : null,
      out, outErr));
}

export function settingsEdit(which) {
  const map = {
    gym: [t('set_name'), gymEditor, t('wz1_l')],
    brand: [t('wz2_t'), brandEditor, t('wz2_l')],
    packages: [t('wz3_t'), () => packagesEditor({ showActive: true }), t('wz3_l2')],
    pay: [t('wz4_t'), payEditor, t('wz4_l')],
  };
  const m = map[which]; if (!m) return go('settings', true);
  const ed = m[1]();
  const err = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
  const btn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'save' }, t('save'));
  btn.addEventListener('click', async () => {
    ok.textContent = '';
    const r = await run(btn, err, () => ed.save());
    if (r.ok) { ok.textContent = t('saved'); toast(t('saved')); if (which === 'packages') render(); }
  });
  frame({ title: m[0], back: 'settings', name: 'settings-' + which }, h('p', { class: 'lead', style: { margin: 0 } }, m[2]), ed.el, err, ok, btn);
}

// ---------------------------------------------------------------- gym location (staff clock-in checks it)
const mapsUrl = (lat, lng) => 'https://www.google.com/maps?q=' + encodeURIComponent(lat + ',' + lng);
const numIn = v => { const s = latinDigits(v).replace(/[٫,]/g, '.').trim(); return s === '' ? null : Number(s); };

export function locationScreen() {
  const g0 = geoOf(S.gym);
  const lat = h('input', { class: 'input ltr', dir: 'ltr', inputmode: 'decimal', maxlength: 14, name: 'lat', value: g0.lat ?? '', placeholder: '30.4802591' });
  const lng = h('input', { class: 'input ltr', dir: 'ltr', inputmode: 'decimal', maxlength: 14, name: 'lng', value: g0.lng ?? '', placeholder: '31.1824282' });
  const rad = h('input', { class: 'input ltr', dir: 'ltr', inputmode: 'numeric', maxlength: 4, name: 'radius', value: g0.radius_m ?? 120 });
  const fLat = field(t('loc_lat'), lat), fLng = field(t('loc_lng'), lng), fRad = field(t('loc_radius'), rad, { hint: t('loc_radius_h') });
  const acc = h('div', { class: 'notice', hidden: true, role: 'status', id: 'loc-acc' });
  const hereErr = h('div', { class: 'err', role: 'alert' });
  const maps = h('a', { class: 'btn ghost full', target: '_blank', rel: 'noopener noreferrer', 'data-act': 'maps' }, icon('pin'), h('span', null, t('loc_maps')));
  const syncMap = () => { const a = numIn(lat.value), b = numIn(lng.value); const ok = Number.isFinite(a) && Number.isFinite(b) && a !== null && b !== null; maps.hidden = !ok; if (ok) maps.href = mapsUrl(a, b); };
  [lat, lng].forEach(x => x.addEventListener('input', syncMap)); syncMap();
  const here = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'here' }, icon('pin'), h('span', null, t('loc_here')));
  here.addEventListener('click', async () => {
    acc.hidden = true;
    const r = await run(here, hereErr, () => new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(friendly(t('loc_none')));
      navigator.geolocation.getCurrentPosition(res, e => rej(friendly(t(e && e.code === 1 ? 'loc_denied' : 'loc_fail'))), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    }));
    if (!r.ok) return;
    const c = r.data.coords;
    lat.value = c.latitude.toFixed(7); lng.value = c.longitude.toFixed(7); fLat.setErr(''); fLng.setErr(''); syncMap();
    const a = Math.round(c.accuracy || 0);
    acc.hidden = false; acc.className = 'notice' + (a > 50 ? ' warn' : ' ok');
    acc.textContent = t('loc_acc', { n: a }) + ' ' + t(a > 50 ? 'loc_acc_weak' : 'loc_acc_good');
  });
  const err = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
  const btn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'save' }, t('save'));
  btn.addEventListener('click', async () => {
    ok.textContent = '';
    const r = await run(btn, err, async () => {
      const a = numIn(lat.value), b = numIn(lng.value), rr = numIn(rad.value);
      let bad = false;
      if (a === null || !Number.isFinite(a) || a < -90 || a > 90) { fLat.setErr(t('e_lat')); bad = true; }
      if (b === null || !Number.isFinite(b) || b < -180 || b > 180) { fLng.setErr(t('e_lng')); bad = true; }
      if (rr === null || !Number.isFinite(rr) || rr < 30 || rr > 1000) { fRad.setErr(t('e_radius')); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      const g = await A.saveGeo({ lat: a, lng: b, radius_m: Math.round(rr) });
      setGym(g && g.id ? g : Object.assign({}, S.gym, { geo: { lat: a, lng: b, radius_m: Math.round(rr) } }));
    });
    if (r.ok) { ok.textContent = t('saved'); toast(t('saved')); }
  });
  frame({ title: t('loc_t'), back: 'settings', name: 'settings-location' },
    h('div', { class: 'narrow list' },
      h('p', { class: 'lead', style: { margin: 0 } }, t('loc_l')),
      h('div', { class: 'notice' }, t('loc_tip')),
      here, hereErr, acc,
      h('div', { class: 'grid2' }, fLat, fLng), fRad, maps,
      err, ok, btn));
}

// ---------------------------------------------------------------- reception desk link + install help
export function deskScreen() {
  const steps = ['desk_s1', 'desk_s2', 'desk_s3', 'desk_s4'];
  frame({ title: t('desk_t'), back: 'settings', name: 'settings-desk' },
    h('div', { class: 'narrow list' },
      h('p', { class: 'lead', style: { margin: 0 } }, t('desk_l')),
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('desk_link')), linkBox(deskLink(), 'desk-link', 'desk_copied')),
      h('a', { class: 'btn ghost full', href: deskLink(), target: '_blank', rel: 'noopener', 'data-act': 'open-desk' }, t('desk_open')),
      h('div', { class: 'section-label' }, t('desk_how')),
      h('ol', { class: 'steps' }, steps.map(k => h('li', null, t(k)))),
      h('div', { class: 'notice' }, h('b', null, t('desk_off_t')), ' ', t('desk_off')),
      h('div', { class: 'notice warn' }, h('b', null, t('desk_4g_t')), ' ', t('desk_4g')),
      h('p', { class: 'hint' }, t('desk_who'))));
}
export { route };
