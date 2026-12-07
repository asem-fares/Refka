// Home tab, renew flow and the gym page.
import { t, L, fdate, money, months, errCode, latin, count, lang, localISO } from './i18n.js';
import { h, fill, icon, btn, tag, note, gate, chips, field, act, load, toast, copyText, qrSvg, gymLogo, applyGym, loading } from './ui.js';
import { S, rf, screens, hooks, push, back, setTab, refreshTabs, gymName, gid, firstName } from './core.js';
import { installCard } from './pwa.js';
import { localPhone } from '../lib/region.js';

export function memState(m) {
  if (m && m.status === 'pending') return 'pending';
  if (!m || m.status === 'guest') return 'guest';
  if (m.days_left != null && m.days_left < 0) return 'ended';
  if (m.days_left != null && m.days_left <= 7) return 'soon';
  return 'active';
}
export async function fetchHome() {
  let d;
  try { d = await rf.rpc('member_home', { p_gym: gid() }); }
  catch (e) {
    // the desk has not confirmed who he is yet: no data, only the waiting card
    if (e && e.code === 'pending_identity') return (S.home = { membership: { ...(S.ms || {}), status: 'pending' }, here_now: 0, week_checkins: 0 });
    throw e;
  }
  const was = S.home && S.home.social;
  S.home = d; S.homeAt = Date.now();      // when the QR in it was made: a repaint from memory must not show an old code as fresh
  if (d && d.social !== was) refreshTabs();
  if (d && d.gym) { S.gym = { ...S.gym, ...d.gym }; applyGym(S.gym.brand); }
  if (d && d.membership && S.ms) S.ms = { ...S.ms, ...d.membership };
  return d;
}
const pkgName = p => (p ? L(p.name, p.name_ar) : '');
const cur = () => (S.gym && S.gym.currency) || 'EGP';
const todayISO = () => localISO(new Date());
const memberNo = () => { const m = (S.home && S.home.membership) || S.ms || {}; return m.member_no != null ? String(m.member_no) : ''; };
// "123456" -> "123 456": easier to read out loud at the desk
export const spaced = c => String(c || '').replace(/^(\d{3})(\d{3})$/, '$1 $2');

// F1: a listed phone joined, the desk has to confirm it is really him. Shown after joining and on Home.
export function pendingCard(big) {
  const p = S.profile || {};
  const no = memberNo();
  return h('section', { class: 'card warn pend' + (big ? ' big' : ''), id: 'pendingcard' },
    h('div', { class: 'row' }, h('span', { class: 'bigic sm' }, icon('clock', 26)), h('h2', { class: big ? 'big' : '' }, t('pendH'))),
    h('p', null, t('pendP', { g: gymName() })),
    h('div', { class: 'idrows' },
      h('div', null, h('span', { class: 'mu' }, t('nameL')), h('b', null, p.name || '')),
      p.phone ? h('div', null, h('span', { class: 'mu' }, t('yourNumber')), h('b', { class: 'ltr' }, localPhone(p.phone, (S.gym && S.gym.country) || (rf.country && rf.country())))) : null,
      no ? h('div', null, h('span', { class: 'mu' }, t('memNo')), h('b', { class: 'ltr', id: 'pendno' }, no)) : null));
}

/* ---------- Home ---------- */
screens.home = () => ({
  title: gymName(),
  build(scr) {
    let qrTimer = 0, tick = 0, alive = true;
    const box = h('div', { class: 'col' });
    scr.appendChild(h('h2', { class: 'big', id: 'greet' }, t('hi', { n: firstName() })));
    scr.appendChild(box);

    function paint(d) {
      clearTimeout(qrTimer); clearInterval(tick);
      const m = d.membership, st = memState(m);
      const stTag = { pending: ['st_pending', 'warn'], guest: ['st_guest', 'warn'], ended: ['st_ended', 'bad'], soon: ['st_soon', 'warn'], active: ['st_active', 'ok'] }[st];
      const no = m && m.member_no != null ? String(m.member_no) : '';
      const card = h('section', { class: 'card g mem', id: 'memcard' },
        h('div', { class: 'between' }, h('span', { class: 'mu' }, t('memH')), tag(t(stTag[0]), stTag[1])),
        h('h3', null, st === 'guest' ? t('st_none') : st === 'pending' ? t('st_pending') : (pkgName(m.package) || t('st_none'))),
        no ? h('div', { class: 'memno' }, h('span', { class: 'mu' }, t('memNo')), h('b', { class: 'ltr', id: 'memno' }, no)) : null);
      if (st === 'pending') card.appendChild(h('p', { class: 'mu' }, t('pendShort', { g: gymName() })));
      else if (st === 'guest') card.appendChild(h('p', { class: 'mu' }, t('guestCard', { g: gymName() })));
      else if (m.ends == null) card.appendChild(h('p', { class: 'mu' }, t('noEnd')));
      else if (st === 'ended') card.appendChild(h('p', { class: 'mu' }, t('endedOn', { d: fdate(m.ends) })));
      else card.appendChild(h('div', { class: 'between' },
        m.days_left === 0 ? h('b', null, t('lastDay')) : h('div', { class: 'row' }, h('span', { class: 'days' }, String(m.days_left)), h('span', { class: 'mu' }, t(lang() === 'ar' && m.days_left >= 3 && m.days_left <= 10 ? 'daysLeftFew' : 'daysLeft'))),
        h('span', { class: 'mu' }, t('endsOn', { d: fdate(m.ends) }))));

      // visits packages, a freeze and a balance left at the desk: the member sees them, not only the desk
      if (st === 'active' || st === 'soon') {
        if (m.visits_left != null) card.appendChild(h('div', { class: 'memno', id: 'visitsleft' }, h('b', null, t('visitsLeft', { n: count('visit', m.visits_left) }))));
        if (m.frozen_until && m.frozen_from && String(m.frozen_from) <= todayISO() && todayISO() <= String(m.frozen_until)) card.appendChild(h('p', { class: 'mu', id: 'frozen' }, t('frozenTill', { d: fdate(m.frozen_until) })));
        if (Number(m.balance_due) > 0) card.appendChild(h('p', { class: 'mu', id: 'balance' }, t('balanceDue', { a: money(m.balance_due, cur()) })));
      }
      const kids = st === 'pending' ? [pendingCard(false)] : [card];
      if (d.pending_payment) kids.push(h('section', { class: 'card warn', id: 'paywait' }, h('h3', null, t('rnWait', { g: gymName() })), h('p', { class: 'mu' }, t('rnWaitP'))));

      // QR
      const qr = h('section', { class: 'card', id: 'qrcard' }, h('h3', null, t('qrH')));
      const ttl = d.qr ? Math.max(2, Math.min(60, Number(d.qr.ttl) || (Number(d.qr.exp) - Date.now() / 1000) || 60)) : 0;
      const until = (S.homeAt || Date.now()) + ttl * 1000;
      if (d.qr && d.qr.token && until - Date.now() < 1000) {
        // the code in memory has run out (back on Home after a while, or no internet): never show it as valid
        qr.appendChild(navigator.onLine === false ? gate(t('qrStale'), 'qr') : h('div', { id: 'qrwait' }, loading()));
        if (navigator.onLine !== false) qrTimer = setTimeout(refresh, 0);
      } else if (d.qr && d.qr.token && typeof window.qrcode === 'function') {
        const left = h('span', { class: 'cnt' });
        qr.appendChild(h('div', { class: 'qrbox', id: 'qr', 'data-token': d.qr.token }, qrSvg(d.qr.token)));
        if (d.qr.code) qr.appendChild(h('div', { class: 'qrcode' }, h('span', { class: 'mu' }, t('qrCodeL')),
          h('b', { class: 'ltr', id: 'qrcode', 'data-code': String(d.qr.code), 'aria-label': String(d.qr.code).split('').join(' ') }, spaced(d.qr.code))));
        qr.appendChild(note(t('qrP')));
        qr.appendChild(h('div', { class: 'between errhost' }, left));
        const upd = () => { const n = Math.max(0, Math.round((until - Date.now()) / 1000)); left.textContent = t('codeIn', { s: lang() === 'ar' ? count('sec', n) : n }); };
        upd(); tick = setInterval(upd, 1000);
        qrTimer = setTimeout(refresh, Math.max(1500, until - Date.now() - 1500));
      } else {
        qr.appendChild(gate(st === 'pending' ? t('qrPending', { g: gymName() }) : st === 'guest' ? t('qrGuest', { g: gymName() }) : st === 'ended' ? t('qrExpired') : t('qrNone'), 'qr'));
        if (st !== 'guest' && st !== 'ended' && st !== 'pending') { const again = btn(t('qrNew'), () => act(again, async () => paint(await fetchHome())), 'sec sm'); qr.appendChild(h('div', { class: 'errhost' }, again)); }
      }
      kids.push(qr);

      kids.push(h('div', { class: 'stats' },
        h('div', { class: 'stat', id: 'herenow' }, h('b', null, String(d.here_now || 0)), h('span', null, t('hereNow'))),
        h('div', { class: 'stat', id: 'weekins' }, h('b', null, String(d.week_checkins || 0)), h('span', null, t('weekIns')))));
      if (!d.pending_payment && st !== 'pending') kids.push(btn(m.package ? t('renew') : t('payFirst'), () => push('renew'), 'wide ' + (st === 'ended' || st === 'soon' || st === 'guest' ? 'gold' : 'sec'), { id: 'renewbtn' }));
      const inst = installCard();
      if (inst) kids.push(inst);
      kids.push(h('div', { class: 'card', style: { gap: '0', 'padding-block': '2px' } },
        h('button', { type: 'button', class: 'li', id: 'aboutgym', onclick: () => setTab('gym') }, h('span', { class: 'ic' }, icon('gym')), h('b', { class: 'grow' }, t('aboutGym', { g: gymName() })), h('span', { class: 'chev' }, icon('chev')))));
      fill(box, kids);
    }
    async function refresh() {
      if (!alive) return;
      if (document.visibilityState !== 'visible') return;      // resumes from the visibility handler
      try { const d = await fetchHome(); if (alive) paint(d); }
      catch (e) {
        if (!alive) return;
        if (errCode(e) === 'not_auth') { alive = false; return hooks.authLost && hooks.authLost(); }
        clearInterval(tick);
        for (const sel of ['#qr', '#qrwait', '#qrcard .qrcode']) { const q = box.querySelector(sel); if (q) q.remove(); }
        const host = box.querySelector('#qrcard');
        if (host) { const again = btn(t('qrNew'), () => act(again, async () => paint(await fetchHome())), 'sec sm'); host.appendChild(h('div', { class: 'errhost col' }, h('div', { class: 'err', role: 'alert' }, t('qrFail')), again)); }
      }
    }
    const onVis = () => { if (document.visibilityState === 'visible' && alive && S.home) refresh(); };
    document.addEventListener('visibilitychange', onVis);
    // Seen before in this session: show it at once and refresh behind it. If the refresh fails (no internet in the
    // gym), the membership card stays on screen with a short note instead of being replaced by an error.
    if (S.home) {
      paint(S.home);
      fetchHome().then(d => { if (alive) paint(d); }, e => {
        if (!alive) return;
        if (errCode(e) === 'not_auth') { alive = false; return hooks.authLost && hooks.authLost(); }
        paint(S.home);
        // offline, the bar under the header already says so; online, the server did not answer
        if (navigator.onLine !== false && !box.querySelector('#homecached')) { const n = note(t('homeCached'), 'wifioff'); n.id = 'homecached'; box.prepend(n); }
      });
    } else load(box, fetchHome, paint);
    if (hooks.badge) hooks.badge();
    return () => { alive = false; clearTimeout(qrTimer); clearInterval(tick); document.removeEventListener('visibilitychange', onVis); };
  },
});

/* ---------- Renew ---------- */
function payMethods() {
  const p = (S.gym && S.gym.pay) || {};
  const out = [];
  if (p.instapay && String(p.instapay).trim()) out.push(['instapay', t('payInsta')]);
  if (p.wallet && String(p.wallet).trim()) out.push(['wallet', t('payWallet')]);
  if (p.cash === true) out.push(['cash', t('payDesk')]);
  return out;
}
function copyRow(value, id) {
  const b = btn(t('copy'), async () => {
    const ok = await copyText(String(value));
    if (!ok) return toast(t('copyFail'));
    b.textContent = t('copied'); toast(t('copied')); setTimeout(() => { b.textContent = t('copy'); }, 1800);
  }, 'sec sm');
  return h('div', { class: 'copyrow', id }, h('b', { class: 'ltr' }, String(value)), b);
}
// How long a package runs: from its days when it has them (45 days is not "2 months"), plus the visits of a visits package.
function pkgLength(p) {
  const d = Number(p.days) || 0, parts = [];
  if (Number(p.sessions) > 0) parts.push(count('visit', p.sessions));
  if (d) parts.push(d % 30 === 0 ? months(d / 30) : d === 365 ? months(12) : count('day', d));
  else if (p.months) parts.push(months(p.months));
  return parts.join(' · ');
}
// Packages a gym marks for women (or for men) are shown to that gender only. Unmarked ones are shown to everyone,
// and if the filter would leave nothing (a gym that marked every package "Men"), the whole list is shown.
const FOR_W = /women|ladies|female|girls|سيدات|ستات|بنات|حريمي|نساء|للسيدات/i, FOR_M = /\bmen\b|\bmale\b|gents|رجال|رجالة|شباب|للرجال/i;
export function pkgsFor(list) {
  const g = S.profile && S.profile.gender;
  if (g !== 'm' && g !== 'f') return list;
  const out = list.filter(p => {
    const c = String(p.category || '') + ' ' + String(p.name || '') + ' ' + String(p.name_ar || '');
    const w = FOR_W.test(c), m = !w && FOR_M.test(c);
    return g === 'f' ? !m : !w;
  });
  return out.length ? out : list;
}
function pkgCard(p, sel, onclick) {
  return h(onclick ? 'button' : 'div', { type: onclick ? 'button' : null, class: 'card' + (sel ? ' sel' : ''), 'data-pkg': p.id, 'aria-pressed': onclick ? (sel ? 'true' : 'false') : null, onclick },
    h('div', { class: 'between' }, h('b', { class: 'wrapany' }, pkgName(p)),
      h('span', null, p.before_price ? h('span', { class: 'strike' }, money(p.before_price, cur())) : null, h('span', { class: 'price' }, money(p.price, cur())))),
    h('div', { class: 'between' }, h('span', { class: 'mu' }, pkgLength(p)), p.before_price && p.until ? tag(t('offerUntil', { d: fdate(p.until) }), 'gold') : null));
}

screens.renew = () => ({
  title: t('rnH', { g: gymName() }),
  build(scr) {
    const box = h('div', { class: 'col' });
    scr.appendChild(box);
    const st = { pkg: null, method: null };
    function waiting() {
      fill(box, h('section', { class: 'card warn center', id: 'paywait' }, h('span', { class: 'bigic' }, icon('clock', 32)), h('h3', null, t('rnWait', { g: gymName() })), h('p', { class: 'mu' }, t('rnWaitP'))), btn(t('back'), back, 'sec wide'));
    }
    function paint(d) {
      if (d.pending_payment) return waiting();
      const pkgs = pkgsFor(S.gym.packages || []), methods = payMethods();
      if (!pkgs.length) return fill(box, gate(t('noPkgs', { g: gymName() }), 'info'), btn(t('back'), back, 'sec wide'));
      if (!methods.length) return fill(box, gate(t('noPay', { g: gymName() }), 'info'), btn(t('back'), back, 'sec wide'));
      if (!st.pkg || !pkgs.some(p => p.id === st.pkg)) st.pkg = pkgs.length === 1 ? pkgs[0].id : null;
      if (!st.method || !methods.some(m => m[0] === st.method)) st.method = methods.length === 1 ? methods[0][0] : null;
      const list = h('div', { class: 'col', id: 'pkgs' });
      const detail = h('div', { class: 'col', id: 'paydetail' });
      const ref = h('input', { class: 'in num', type: 'text', name: 'ref', maxlength: '60', autocomplete: 'off', autocapitalize: 'off' });
      const err = h('div', { class: 'err', role: 'alert' });
      const send = btn('', null, 'wide', { type: 'submit', id: 'rnsend' });
      const paintPk = () => fill(list, pkgs.map(p => pkgCard(p, st.pkg === p.id, () => { st.pkg = p.id; paintPk(); paintDetail(); })));
      function paintDetail() {
        const p = pkgs.find(x => x.id === st.pkg);
        const amt = p ? money(p.price, cur()) : '';
        send.textContent = st.method === 'cash' ? t('cashGo') : t('sendProof', { g: gymName() });
        if (!st.method || !p) return fill(detail);
        if (st.method === 'cash') return fill(detail, h('div', { class: 'card' }, h('p', null, t('cashP', { a: amt }))));
        fill(detail, h('div', { class: 'h2' }, t('rn3')), h('div', { class: 'card' },
          h('p', null, st.method === 'instapay' ? t('instaTo', { a: amt }) : t('walletTo', { a: amt })),
          copyRow(S.gym.pay[st.method], 'payaddr'),
          field(t('ref'), ref, t('refH'))));
      }
      const meth = chips(methods, v => v === st.method, v => { st.method = v; paintDetail(); }, { id: 'methods', 'aria-label': t('rn2') });
      const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
        ev.preventDefault(); err.textContent = '';
        if (!st.pkg || !st.method) { err.textContent = t('e_pick'); return; }
        const r = latin(ref.value).replace(/\s+/g, ' ').trim();
        if (st.method !== 'cash' && r.length < 4) { err.textContent = t('e_ref'); ref.focus(); return; }
        act(send, async () => {
          try { await rf.rpc('member_renew', { p_gym: gid(), p_package_id: st.pkg, p_method: st.method, p_ref: st.method === 'cash' ? null : r }); }
          catch (e) { if (e && e.code === 'pending_exists') { S.home.pending_payment = true; waiting(); } throw e; }
          S.home.pending_payment = true; waiting(); toast(t('rnSent', { g: gymName() }));
        });
      } },
      S.ms && S.ms.status === 'guest' ? note(t('rnGuest')) : null,
      h('div', { class: 'h2' }, t('rn1')), list, h('div', { class: 'h2' }, t('rn2')), meth, detail, err, send);
      paintPk(); paintDetail();
      fill(box, form);
    }
    load(box, fetchHome, paint);
  },
});

export { pkgCard, copyRow, pkgName, cur };
