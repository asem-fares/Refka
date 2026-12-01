// Test only: an in-page stand-in for app/lib/api.js (window.rf) that follows CONTRACT.md and the shapes in
// supabase/migrations/0002_functions.sql. Used by e2e.js when RF_MOCK=1 (no backend running). State lives in localStorage.
(function () {
  class RfError extends Error { constructor(code, raw) { super(code); this.code = code; this.raw = raw; } }
  const KEY = 'rf_mock_db';
  const uid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));
  const iso = d => d.toISOString().slice(0, 10);
  const day = n => iso(new Date(Date.now() + n * 864e5));
  const ago = min => new Date(Date.now() - min * 6e4).toISOString();
  function seed() {
    const g = uid(), u = 'u-atlas', pk1 = uid(), pk3 = uid();
    const m = (name, phone, gender, status, pk, ends, joined) => ({ id: uid(), gym_id: g, name, phone, gender, status, package_id: pk, starts: day(-20), ends, user_id: joined ? uid() : null });
    const ms = [m('Omar Hassan', '+201001110001', 'm', 'active', pk1, day(12), true), m('منى سعيد', '+201001110002', 'f', 'active', pk3, day(3), true),
      m('Karim Adel', '+201001110003', 'm', 'listed', pk1, day(-5), false), m('Youssef Nabil', '+201001110004', 'm', 'guest', null, null, true), m('سارة علي', '+201001110005', 'f', 'guest', null, null, true)];
    return {
      session: null,
      users: [{ id: u, email: 'owner@atlas.test', password: 'atlas1234', kind: 'owner' }],
      gyms: [{ id: g, slug: 'atlas', name: 'Atlas Gym', name_ar: 'أطلس جيم', country: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', week_start: 6, dial: '20', brand: { primary: '#0D6B6E', accent: '#B07A1F' }, settings: { cross: true, posts: 'approve' }, pay: { instapay: 'atlas@instapay', cash: true }, status: 'live', owner_id: u, created_at: ago(9999) }],
      packages: [{ id: pk1, gym_id: g, name: '1 month', name_ar: 'شهر', months: 1, price: 600, before_price: null, until: null, active: true, sort: 1 },
        { id: pk3, gym_id: g, name: '3 months', name_ar: '3 شهور', months: 3, price: 1500, before_price: 1800, until: day(20), active: true, sort: 3 }],
      members: ms,
      payments: [{ id: uid(), gym_id: g, membership_id: ms[0].id, package_id: pk1, amount: 600, method: 'instapay', ref: 'IP-778812', status: 'pending', at: ago(50) },
        { id: uid(), gym_id: g, membership_id: ms[1].id, package_id: pk3, amount: 1500, method: 'cash', ref: null, status: 'pending', at: ago(30) }],
      posts: [{ id: uid(), gym_id: g, name: 'Omar Hassan', body: 'New personal best on deadlift today!', img: null, status: 'pending', at: ago(20) },
        { id: uid(), gym_id: g, name: 'منى سعيد', body: 'مين نازل يتمرن بكرة الصبح؟', img: null, status: 'pending', at: ago(10) },
        { id: uid(), gym_id: g, name: 'Karim Adel', body: 'Selling supplements, call me', img: null, status: 'live', at: ago(300) }],
      reports: [], checkins: [],
    };
  }
  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
  if (!db) { db = seed(); db.reports.push({ id: uid(), gym_id: db.gyms[0].id, name: 'منى سعيد', reason: 'Spam', about_user: null, post_id: db.posts[2].id, status: 'open', at: ago(5) }); }
  const save = () => localStorage.setItem(KEY, JSON.stringify(db));
  save();
  const fail = c => { throw new RfError(c, { message: c }); };
  const me = () => (db.session ? db.users.find(u => u.id === db.session.user.id) : null) || fail('not_auth');
  const gymOf = () => db.gyms.find(g => g.owner_id === me().id);
  const MANAGE = ['members', 'money', 'staff', 'attendance', 'settings'];
  const myStaff = () => { const u = me(); return (db.staff || []).filter(s => s.user_id === u.id && s.active !== false); };
  /** rf_gym_for: the owner, or linked active staff with the perm ('any' = any management perm). */
  const need = (perm, gymId) => {
    const own = gymOf(); if (own && (!gymId || own.id === gymId)) return own;
    const st = myStaff().find(s => (!gymId || s.gym_id === gymId) && (perm === 'any' || !perm ? MANAGE.some(p => s.perms[p]) || s.perms.desk : perm.split('|').some(p => s.perms[p])));
    if (st) return db.gyms.find(g => g.id === st.gym_id);
    if (!own && !myStaff().length) fail('not_owner');
    fail('not_allowed');
  };
  const staffOf = g => { const u = me(); return (db.staff || []).find(s => s.user_id === u.id && s.gym_id === g.id) || null; };
  const gj = g => { const o = Object.assign({}, g); delete o.owner_id; return o; };
  const brief = id => { const p = db.packages.find(x => x.id === id); return p ? { id: p.id, name: p.name, name_ar: p.name_ar, months: p.months } : null; };
  const checkLive = g => {
    if (!db.packages.some(p => p.gym_id === g.id && p.active)) fail('need_package');
    if (!(g.pay.cash || g.pay.instapay || g.pay.wallet)) fail('need_pay');
  };
  const phone = p => { let d = String(p || '').replace(/[^\d]/g, ''); if (/^01\d{9}$/.test(d)) d = '2' + d; return /^\d{10,15}$/.test(d) ? '+' + d : null; };
  const addM = (iso0, n) => { const d = new Date(iso0 + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return iso(d); };
  const F = {
    gym_public({ p_slug }) { const g = db.gyms.find(x => x.slug === String(p_slug).toLowerCase() && x.status === 'live'); return g ? { id: g.id, slug: g.slug, name: g.name, name_ar: g.name_ar, brand: g.brand, status: g.status, packages: [] } : null; },
    owner_create_gym({ p_name, p_name_ar, p_slug }) {
      const u = me(), s = String(p_slug || '').toLowerCase();
      if (!p_name || p_name.length < 2) fail('bad_input');
      if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(s) || s.includes('--') || ['app', 'admin', 'api', 'refka', 'owner', 'www'].includes(s)) fail('slug_bad');
      if (gymOf()) fail('dup');
      if (db.gyms.some(g => g.slug === s)) fail('slug_taken');
      const g = { id: uid(), slug: s, name: p_name, name_ar: p_name_ar, country: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', week_start: 6, dial: '20', brand: {}, settings: { cross: true, posts: 'all' }, pay: { cash: false }, status: 'draft', owner_id: u.id, created_at: new Date().toISOString() };
      db.gyms.push(g); return gj(g);
    },
    owner_get_gym({ p_gym } = {}) {
      me(); let g = gymOf(); if (!g && !myStaff().length) return null; if (!g || (p_gym && g.id !== p_gym)) g = need('any', p_gym);
      const ms = db.members.filter(m => m.gym_id === g.id), c = s => ms.filter(m => m.status === s).length;
      return { gym: gj(g), packages: db.packages.filter(p => p.gym_id === g.id), counts: { members: c('listed') + c('active'), active: c('active'), listed: c('listed'), guests: c('guest') } };
    },
    owner_update_gym({ p_patch }) {
      const g = need('settings');
      for (const k in p_patch) {
        if (!['name', 'name_ar', 'brand', 'settings', 'pay', 'geo'].includes(k)) fail('bad_input');
        if (k === 'name' || k === 'name_ar') g[k] = p_patch[k];
        else { g[k] = Object.assign({}, g[k], p_patch[k]); for (const x in g[k]) if (g[k][x] == null) delete g[k][x]; }
      }
      if (g.status === 'live') checkLive(g);
      return gj(g);
    },
    owner_upsert_package({ p }) {
      const g = need(); let r = p.id ? db.packages.find(x => x.id === p.id && x.gym_id === g.id) : null;
      if (p.id && !r) fail('not_found');
      const n = Object.assign({ active: true, sort: 0, before_price: null, until: null }, r, p);
      if (!n.name || !(n.months >= 1 && n.months <= 36) || !(n.price > 0)) fail('bad_input');
      if (n.before_price != null) { if (!n.until) fail('before_needs_until'); if (n.before_price <= n.price) fail('bad_input'); }
      if (r) Object.assign(r, n); else { r = Object.assign(n, { id: uid(), gym_id: g.id }); db.packages.push(r); }
      if (g.status === 'live') checkLive(g);
      return r;
    },
    owner_delete_package({ p_id }) {
      const g = need(), i = db.packages.findIndex(x => x.id === p_id && x.gym_id === g.id); if (i < 0) fail('not_found');
      const keep = db.packages.slice(); db.packages.splice(i, 1);
      if (g.status === 'live') { try { checkLive(g); } catch (e) { db.packages = keep; throw e; } }
      return { ok: true };
    },
    owner_import_members({ p_rows, p_create_packages }) {
      const g = need('members'); let added = 0, updated = 0, created = 0; const errors = [];
      if (p_rows.length > 5000) fail('limit');
      p_rows.forEach((r, i) => {
        const ph = r.phone ? phone(r.phone) : null, code = r.card_code ? String(r.card_code) : null;
        if (r.phone && !ph) return errors.push({ row: i, code: 'bad_phone' });
        if (!ph && !code) return errors.push({ row: i, code: 'bad_phone' });
        if (code && !/^[A-Za-z0-9_-]{1,32}$/.test(code)) return errors.push({ row: i, code: 'bad_code' });
        if (!r.name || r.name.trim().length < 2 || r.name.length > 60) return errors.push({ row: i, code: 'bad_name' });
        let pk = r.package_id ? db.packages.find(p => p.id === r.package_id && p.gym_id === g.id) : null;
        if (r.package_id && !pk) return errors.push({ row: i, code: 'bad_package' });
        if (r.package_name) {
          const k = String(r.package_name).trim().toLowerCase();
          pk = db.packages.find(p => p.gym_id === g.id && (String(p.name).toLowerCase() === k || String(p.name_ar || '').toLowerCase() === k));
          if (!pk && !p_create_packages) return errors.push({ row: i, code: 'unknown_package' });
          if (!pk) { pk = { id: uid(), gym_id: g.id, name: r.package_name, name_ar: r.package_name, kind: 'membership', days: 30, months: 1, price: 1, active: false, sort: 0, before_price: null, until: null, placeholder: true }; db.packages.push(pk); created++; }
        }
        let m = ph ? db.members.find(x => x.gym_id === g.id && x.phone === ph) : null;
        if (!m && code) m = db.members.find(x => x.gym_id === g.id && x.card_code && x.card_code.toLowerCase() === code.toLowerCase());
        if (m && code && db.members.some(x => x !== m && x.gym_id === g.id && x.card_code && x.card_code.toLowerCase() === code.toLowerCase())) return errors.push({ row: i, code: 'dup_code' });
        const f = { name: r.name, gender: r.gender, package_id: pk ? pk.id : undefined, starts: r.starts, ends: r.ends, card_code: code || undefined, visits_left: r.visits_left, balance_due: r.balance_due, birth_year: r.birth_year, notes: r.notes };
        Object.keys(f).forEach(k => f[k] === undefined && delete f[k]);
        if (m) { Object.assign(m, f); if (ph && !m.phone) m.phone = ph; updated++; }
        else { db.members.push(Object.assign({ id: uid(), gym_id: g.id, phone: ph, gender: null, status: 'listed', package_id: null, starts: null, ends: null, user_id: null, member_no: ++db.seq }, f)); added++; }
      });
      return { added, updated, errors, packages_created: created };
    },
    owner_go_live() { const g = need(); checkLive(g); g.status = 'live'; return gj(g); },
    owner_home() {
      const g = need('any'), mem = id => db.members.find(m => m.id === id) || {}, needs = [];
      db.payments.filter(p => p.gym_id === g.id && p.status === 'pending').forEach(p => needs.push({ k: 'pay', id: p.id, at: p.at, name: mem(p.membership_id).name, phone: mem(p.membership_id).phone, amount: p.amount, method: p.method, ref: p.ref, package: brief(p.package_id), ends: mem(p.membership_id).ends }));
      db.members.filter(m => m.gym_id === g.id && m.status === 'guest').forEach(m => needs.push({ k: 'guest', id: m.id, at: ago(40), name: m.name, phone: m.phone, gender: m.gender }));
      db.reports.filter(r => r.gym_id === g.id && r.status === 'open').forEach(r => { const po = db.posts.find(x => x.id === r.post_id); needs.push({ k: 'report', id: r.id, at: r.at, name: r.name, reason: r.reason, about: null, post: po ? { id: po.id, body: po.body, img: po.img, status: po.status, at: po.at } : null }); });
      db.posts.filter(p => p.gym_id === g.id && p.status === 'pending').forEach(p => needs.push({ k: 'post', id: p.id, at: p.at, name: p.name, body: p.body, img: p.img }));
      const ms = db.members.filter(m => m.gym_id === g.id && m.status !== 'guest'), cs = db.checkins.filter(c => c.gym_id === g.id);
      (db.inst || []).filter(x => x.gym_id === g.id && !x.paid_at && x.due_date <= cday() && (g.owner_id === me().id || (staffOf(g) || { perms: {} }).perms.money)).forEach(x => { const m = mem(x.membership_id); needs.push({ k: 'installment_due', id: x.id, at: x.created_at, name: m.name, phone: m.phone, membership_id: m.id, amount: x.amount - (x.paid_amount || 0), due_date: x.due_date }); });
      db.members.filter(m => m.gym_id === g.id && m.status === 'pending').forEach(m => needs.push({ k: 'pending', id: m.id, membership_id: m.id, at: m.claimed_at || ago(3), name: m.name, listed_name: m.name, claimed_name: m.claimed_name, phone: m.phone }));
      (db.staff || []).filter(s => s.gym_id === g.id && s.active !== false && s.new_device_id).forEach(s => needs.push({ k: 'new_device', id: s.id, at: s.new_device_at, name: s.name, role_label: s.role_label, role_key: s.role_key }));
      const mon = (from, to) => { const r = (db.money || []).filter(x => x.gym_id === g.id && cday(x.at) >= from && cday(x.at) <= to); const i = r.filter(x => x.dir === 'in').reduce((a, x) => a + x.amount, 0), o = r.filter(x => x.dir === 'out').reduce((a, x) => a + x.amount, 0); return { in: i, out: o, net: i - o }; };
      const st0 = staffOf(g), canMoney = g.owner_id === me().id || (st0 && st0.perms.money);
      return { gym: gj(g), needs, money_today: canMoney ? mon(cday(), cday()) : undefined, money_month: canMoney ? mon(cday().slice(0, 8) + '01', cday()) : undefined, stats: Object.assign({ members: ms.length, active_now: new Set(cs.map(c => c.membership_id)).size, checkins_today: cs.filter(c => cday(c.at) === cday()).length, refkas: 0 }, (() => {
        const d0 = day(0), act = ms.filter(m => !(m.frozen_until && m.frozen_until >= d0) && !(m.ends && m.ends < d0));
        return { total: ms.length, active: act.length, expired: ms.filter(m => m.ends && m.ends < d0).length, frozen: ms.filter(m => m.frozen_until && m.frozen_until >= d0).length,
          male: ms.filter(m => m.gender === 'm').length, female: ms.filter(m => m.gender === 'f').length, expiring_7d: act.filter(m => m.ends && m.ends <= day(7)).length,
          balance_due_total: ms.reduce((a, m) => a + (m.balance_due || 0), 0), pt_active: (db.pt || []).filter(x => x.gym_id === g.id && x.status === 'active').length };
      })()),
      checkins_hourly: Array.from({ length: 24 }, (_, hh) => cs.filter(c => cday(c.at) === cday() && Math.floor(cmin(c.at) / 60) === hh).length), checkins_prev: 0,
      money_prev_month: canMoney ? (() => { const d = cday(), p = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 2, 1)).toISOString().slice(0, 10); return mon(p, p.slice(0, 8) + d.slice(8, 10)); })() : undefined };
    },
    owner_members({ p_q, p_filter }) {
      const g = need('members|desk'), q = String(p_q || '').toLowerCase().trim(), dg = q.replace(/[^\d]/g, '').replace(/^0/, '');
      const row = m => ({ id: m.id, member_no: m.member_no || null, card_code: m.card_code || null, name: m.name, phone: m.phone, gender: m.gender, status: m.status, package: brief(m.package_id), starts: m.starts, ends: m.ends, joined: !!m.user_id,
        balance_due: m.balance_due || 0, visits_left: m.visits_left ?? null, frozen_until: m.frozen_until || null, claimed_name: m.claimed_name || null, joined: !!m.user_id,
        last_checkin: (db.checkins.filter(c => c.membership_id === m.id).pop() || {}).at || null });
      let list = db.members.filter(m => m.gym_id === g.id && (!q || m.name.toLowerCase().includes(q) || (dg && m.phone && m.phone.includes(dg)) || (m.card_code && m.card_code.toLowerCase() === q) || String(m.member_no) === q.replace('#', ''))).map(row);
      if (!p_filter) return list.sort((a, b) => a.name.localeCompare(b.name));
      const f = p_filter, d0 = day(0), d7 = day(7), today0 = cday();
      const OK = ['status', 'package_id', 'category', 'gender', 'expiring_days', 'has_balance', 'visited_today', 'joined_from', 'joined_to', 'sort', 'limit', 'offset'];
      if (Object.keys(f).some(k => !OK.includes(k))) fail('bad_input');   // like the backend: unknown keys are refused
      const st = m => (m.status === 'guest' || m.status === 'pending' ? m.status : m.frozen_until && m.frozen_until >= d0 ? 'frozen' : m.ends && m.ends < d0 ? 'expired' : 'active');
      const base = list.filter(m => (!f.gender || m.gender === f.gender) && (!f.package_id || (m.package && m.package.id === f.package_id)) && (!f.category || (db.packages.find(p => m.package && p.id === m.package.id) || {}).category === f.category));
      const is = {
        all: () => true, active: m => st(m) === 'active', expired: m => st(m) === 'expired', frozen: m => st(m) === 'frozen', pending: m => m.status === 'pending', guest: m => m.status === 'guest',
        listed: m => m.status === 'listed' && !m.joined, soon: m => st(m) === 'active' && m.ends && m.ends <= d7 && m.ends >= d0,
        visited_today: m => !!m.last_checkin && cday(m.last_checkin) === today0, has_balance: m => m.balance_due > 0, male: m => m.gender === 'm', female: m => m.gender === 'f',
      };
      const counts = {}; Object.keys(is).forEach(k => { counts[k] = base.filter(is[k]).length; });
      let out = base.filter(m => (!f.status || is[f.status](m)) && (!f.visited_today || is.visited_today(m)) && (!f.has_balance || is.has_balance(m)) && (!f.expiring_days || (m.ends && m.ends >= d0 && m.ends <= day(f.expiring_days))));
      const by = { name: (a, b) => a.name.localeCompare(b.name), ends: (a, b) => String(a.ends || '9999').localeCompare(String(b.ends || '9999')), last: (a, b) => String(b.last_checkin || '').localeCompare(String(a.last_checkin || '')), member_no: (a, b) => (a.member_no || 0) - (b.member_no || 0) }[f.sort || 'name'] || ((a, b) => a.name.localeCompare(b.name));
      out.sort(by); if (f.dir === 'desc') out.reverse();
      const total = out.length, off = f.offset || 0;
      return { rows: out.slice(off, off + Math.min(2000, f.limit || 300)), total, counts };
    },
    owner_update_member({ p_membership_id, p }) {
      const g = need('members'), m = db.members.find(x => x.id === p_membership_id && x.gym_id === g.id) || fail('not_found');
      if (p.phone) { const ph = phone(p.phone); if (!ph) fail('bad_input'); if (db.members.some(x => x !== m && x.gym_id === g.id && x.phone === ph)) fail('dup'); m.phone = ph; }
      ['name', 'gender', 'ends', 'starts', 'birth_year', 'package_id'].forEach(k => { if (p[k] !== undefined) m[k] = p[k]; });
      return { ok: true };
    },
    owner_export_members({ p_gym, p_filter }) {
      const r = F.owner_members({ p_q: (p_filter && p_filter.q) || '', p_filter: Object.assign({}, p_filter, { limit: 2000, offset: 0 }) });
      return r.rows.map(m => ({ member_no: m.member_no, card_code: m.card_code, name: m.name, phone: m.phone, gender: m.gender, package: m.package, starts: m.starts, ends: m.ends, status: m.status, visits_left: m.visits_left, balance_due: m.balance_due, last_checkin: m.last_checkin }));
    },
    owner_decide_payment({ p_id, p_ok }) {
      const g = need('desk|money'), p = db.payments.find(x => x.id === p_id && x.gym_id === g.id && x.status === 'pending'); if (!p) fail('not_found');
      if (p_ok) { const m = db.members.find(x => x.id === p.membership_id), pk = db.packages.find(x => x.id === p.package_id); m.package_id = pk.id; m.ends = addM(m.ends && m.ends > day(0) ? m.ends : day(0), pk.months); }
      p.status = p_ok ? 'ok' : 'rejected'; return { ok: true };
    },
    owner_decide_guest({ p_membership_id, p_ok, p_package_id, p_ends }) {
      const g = need(), m = db.members.find(x => x.id === p_membership_id && x.gym_id === g.id && x.status === 'guest'); if (!m) fail('not_found');
      if (!p_ok) { db.members = db.members.filter(x => x !== m); return { ok: true }; }
      if (p_ends && p_ends < day(0)) fail('bad_input');
      Object.assign(m, { status: 'active', package_id: p_package_id || null, starts: day(0), ends: p_ends || null }); return { ok: true, ends: m.ends };
    },
    owner_decide_post({ p_id, p_action }) { const g = need(), p = db.posts.find(x => x.id === p_id && x.gym_id === g.id); if (!p) fail('not_found'); p.status = p_action === 'approve' ? 'live' : 'hidden'; return { ok: true }; },
    owner_resolve_report({ p_id }) { const g = need(), r = db.reports.find(x => x.id === p_id && x.gym_id === g.id); if (!r) fail('not_found'); r.status = 'done'; return { ok: true }; },
    owner_scan({ p_token }) {
      const g = need(), parts = String(p_token || '').trim().split('.');
      if (parts.length !== 4 || parts[0] !== 'rf1') fail('bad_input');
      const m = db.members.find(x => x.id === parts[1] && x.gym_id === g.id); if (!m) fail('bad_input');
      if (parts[3] === 'old') fail('expired');
      if (m.status !== 'active' || (m.ends && m.ends < day(0))) return { ok: false, valid: false, name: m.name, ends: m.ends, already: false };
      db.checkins.push({ gym_id: g.id, membership_id: m.id, at: new Date().toISOString() });
      return { ok: true, valid: true, name: m.name, ends: m.ends, already: false };
    },
    owner_checkin({ p_membership_id }) {
      const g = need(), m = db.members.find(x => x.id === p_membership_id && x.gym_id === g.id); if (!m) fail('not_found');
      if (m.status === 'guest') fail('not_member'); if (m.ends && m.ends < day(0)) fail('expired');
      db.checkins.push({ gym_id: g.id, membership_id: m.id, at: new Date().toISOString() }); return { ok: true, already: false };
    },
  };

  // ------------------------------------------------------------ v1.1 (CONTRACT-v1.1.md), as the owner console expects it
  const TZ = 'Africa/Cairo';
  function cday(ts) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts ? new Date(ts) : new Date()); }
  function cmin(ts) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map(x => [x.type, x.value])); return (+p.hour % 24) * 60 + +p.minute; }
  const addD = (iso0, n) => { const [y, m, d] = iso0.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const wday = iso0 => { const [y, m, d] = iso0.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  const toMin = s => { const [a, b] = String(s).split(':').map(Number); return a * 60 + b; };
  const blocksOf = sh => (Array.isArray(sh) ? sh : sh && sh.days ? [sh] : []);
  const pub = s => { const o = Object.assign({}, s); o.linked = !!s.user_id; o.has_device = !!s.device_id; o.new_device = !!s.new_device_id; delete o.device_id; delete o.new_device_id; delete o.user_id; return o; };
  ['staff', 'money', 'att', 'closes', 'ops', 'inst', 'pt', 'pts', 'gv'].forEach(k => { if (!db[k]) db[k] = []; });
  if (!db.seq) { db.seq = 0; db.members.forEach(m => { m.member_no = ++db.seq; }); }
  const findStaff = (g, id) => db.staff.find(x => x.id === id && x.gym_id === g.id) || fail('not_found');
  const userPhone = u => u.phone || null;

  Object.assign(F, {
    staff_me() {
      const u = me(), ph = userPhone(u); if (!ph) return [];
      db.staff.filter(s => s.active !== false && s.needs_login && s.phone === ph && !s.user_id).forEach(s => { s.user_id = u.id; });
      return db.staff.filter(s => s.user_id === u.id && s.active !== false).map(s => { const g = db.gyms.find(x => x.id === s.gym_id); return { gym: Object.assign(gj(g), { packages: db.packages.filter(p => p.gym_id === g.id) }), staff_id: s.id, role_key: s.role_key, role_label: s.role_label, role_label_ar: s.role_label_ar, perms: s.perms }; });
    },
    staff_list({ p_gym }) { const g = need('staff', p_gym); return db.staff.filter(s => s.gym_id === g.id).map(pub); },
    staff_upsert({ p_gym, p }) {
      const g = need('staff', p_gym);
      if (!p || !p.name || p.name.trim().length < 2) fail('bad_input');
      const ph = p.phone ? phone(p.phone) : null; if (p.phone && !ph) fail('bad_input'); if (p.needs_login !== false && !ph) fail('bad_input');
      if (ph && db.staff.some(x => x.gym_id === g.id && x.phone === ph && x.id !== p.id)) fail('dup');
      let r = p.id ? findStaff(g, p.id) : null;
      const row = Object.assign({ perms: {}, shift: [], show_to_members: true, needs_login: true, active: true, user_id: null, device_id: null, gender: null, avatar: null }, r || {}, p, { phone: ph, gym_id: g.id });
      if (row.needs_login === false) row.perms = {};
      if (r) Object.assign(r, row); else { r = Object.assign(row, { id: uid(), created_at: new Date().toISOString() }); db.staff.push(r); }
      return pub(r);
    },
    staff_remove({ p_id }) { const g = need('staff'); const s = findStaff(g, p_id); s.active = false; s.user_id = s.user_id; return { ok: true }; },
    staff_reset_device({ p_id }) { const g = need('staff'); const s = findStaff(g, p_id); const had = !!s.new_device_id; s.device_id = s.new_device_id || null; s.new_device_id = null; s.new_device_at = null; return { ok: true, device: had ? 'approved' : 'cleared' }; },
    desk_reset_pin({ p_gym, p_staff_id, p_membership_id }) {
      const g = need(p_staff_id ? 'staff' : 'desk', p_gym);
      let u;
      if (p_staff_id) { const s = findStaff(g, p_staff_id); u = db.users.find(x => x.id === s.user_id) || db.users.find(x => x.phone && x.phone === s.phone); }
      else { const m = db.members.find(x => x.id === p_membership_id && x.gym_id === g.id) || fail('not_found'); u = db.users.find(x => x.id === m.user_id); }
      if (!u) fail('not_found');
      const pin = String(Math.floor(Math.random() * 1e6)).padStart(6, '0'); u.password = pin; return { ok: true, pin };
    },
    owner_decide_pending({ p_membership_id, p_ok }) {
      const g = need('desk|members'), m = db.members.find(x => x.id === p_membership_id && x.gym_id === g.id && x.status === 'pending') || fail('not_found');
      if (p_ok) m.status = 'active'; else { m.status = 'listed'; m.user_id = null; }
      return { ok: true };
    },
    member_join({ p_slug, p_name, p_gender, p_birth_year }) {
      const u = me(), g = db.gyms.find(x => x.slug === p_slug) || fail('not_found'), ph = userPhone(u) || fail('bad_input');
      let m = db.members.find(x => x.gym_id === g.id && x.phone === ph);
      if (m && m.status === 'listed') Object.assign(m, { status: 'pending', user_id: u.id, claimed_name: p_name, claimed_at: new Date().toISOString() });
      else if (!m) { m = { id: uid(), gym_id: g.id, name: p_name, phone: ph, gender: p_gender, status: 'guest', package_id: null, starts: null, ends: null, user_id: u.id }; db.members.push(m); }
      return { membership: { id: m.id, status: m.status }, matched: m.status === 'pending' };
    },
    desk_sync({ p_gym, p_ops }) {
      const g = need('desk', p_gym), st = staffOf(g);
      return { server_time: new Date().toISOString(), results: (p_ops || []).map(op => {
        const seen = db.ops.find(x => x.op_id === op.op_id); if (seen) return seen.res;
        const at = op.at && new Date(op.at) < new Date() ? new Date(op.at).toISOString() : new Date().toISOString();
        let res = { op_id: op.op_id, ok: true };
        const k = op.kind, d = Object.assign({}, op, op.data || {}); if (k === 'staff_mark') d.kind = (op.data && op.data.kind) || op.mark || op.dir;
        if (k === 'cash_in' || k === 'cash_out') db.money.push({ id: uid(), gym_id: g.id, dir: k === 'cash_in' ? 'in' : 'out', amount: d.amount, method: d.method || 'cash', category: d.category, note: d.note || null, staff_id: st && st.id, at, op_id: op.op_id });
        else if (k === 'renew' || k === 'pt_sell') {
          const m = db.members.find(x => x.id === d.membership_id), pk = db.packages.find(x => x.id === d.package_id);
          const canDisc = g.owner_id === me().id || (st && st.perms.discount);
          if (!m || !pk) res = { op_id: op.op_id, ok: false, code: 'not_found' };
          else if ((d.discount || 0) > 0 && !canDisc) res = { op_id: op.op_id, ok: false, code: 'not_allowed' };
          else {
            const owe = Math.max(0, pk.price - (d.discount || 0) - d.amount), mid = uid(), first = !db.money.some(x => x.membership_id === m.id && x.category === 'membership');
            db.money.push({ id: mid, gym_id: g.id, dir: 'in', amount: d.amount, discount: d.discount || 0, method: d.method, category: k === 'pt_sell' ? 'pt' : 'membership', note: null, membership_id: m.id, staff_id: st && st.id, at, op_id: op.op_id, sub_kind: first ? 'new' : 'renewal', package_id: pk.id });
            if (owe) { db.inst.push({ id: uid(), gym_id: g.id, membership_id: m.id, amount: owe, paid_amount: 0, due_date: d.due_date || day(7), paid_at: null, created_at: at }); m.balance_due = (m.balance_due || 0) + owe; }
            if (k === 'renew') { m.package_id = pk.id; m.ends = addD(m.ends && m.ends > day(0) ? m.ends : day(0), pk.days || pk.months * 30); m.visits_left = pk.sessions ?? null; m.guest_passes_left = pk.guest_passes || 0; res.result = { ends: m.ends }; }
            else { const p = { id: uid(), gym_id: g.id, membership_id: m.id, staff_id: d.staff_id, package_id: pk.id, sessions_total: pk.sessions, sessions_left: pk.sessions, price: pk.price, discount: d.discount || 0, paid: d.amount, commission_pct: d.commission_pct ?? null, status: 'active', created_at: at }; db.pt.push(p); res.result = { pt_sub_id: p.id }; }
          }
        }
        else if (k === 'pt_attend') { const p = db.pt.find(x => x.id === d.pt_sub_id); if (!p) res = { op_id: op.op_id, ok: false, code: 'not_found' }; else { p.sessions_left--; db.pts.push({ id: uid(), pt_sub_id: p.id, at }); } }
        else if (k === 'refund') { db.money.push({ id: uid(), gym_id: g.id, dir: 'out', amount: d.amount, method: d.method || 'cash', category: 'refund', note: d.reason || null, membership_id: d.membership_id, staff_id: st && st.id, at, op_id: op.op_id }); }
        else if (k === 'guest_visit') { const m = db.members.find(x => x.id === d.membership_id); if (!m) res = { op_id: op.op_id, ok: false, code: 'not_found' }; else { m.guest_passes_left = Math.max(0, (m.guest_passes_left || 0) - 1); db.gv.push({ id: uid(), gym_id: g.id, membership_id: m.id, name: d.guest_name, phone: d.guest_phone ? phone(d.guest_phone) : null, at }); } }
        else if (k === 'freeze') { const m = db.members.find(x => x.id === d.membership_id); if (!m) res = { op_id: op.op_id, ok: false, code: 'not_found' }; else { m.frozen_from = d.from || day(0); m.frozen_until = addD(m.frozen_from, d.days - 1); m.ends = addD(m.ends || day(0), d.days); } }
        else if (k === 'pay_installment') { const x = db.inst.find(i => i.id === d.installment_id); if (!x) res = { op_id: op.op_id, ok: false, code: 'not_found' }; else { x.paid_amount += d.amount; if (x.paid_amount >= x.amount) x.paid_at = at; const m = db.members.find(y => y.id === x.membership_id); m.balance_due = Math.max(0, (m.balance_due || 0) - d.amount); db.money.push({ id: uid(), gym_id: g.id, dir: 'in', amount: d.amount, method: d.method, category: 'installment', membership_id: m.id, staff_id: st && st.id, at, op_id: op.op_id }); } } else if (k === 'staff_mark') {
          const s = db.staff.find(x => x.id === d.staff_id && x.gym_id === g.id);
          if (!s) res = { op_id: op.op_id, ok: false, code: 'not_found' };
          else if (s.needs_login) res = { op_id: op.op_id, ok: false, code: 'not_allowed' };
          else db.att.push({ id: uid(), gym_id: g.id, staff_id: s.id, kind: d.kind, at, via: 'desk', flags: ['desk_marked'] });
        } else if (k === 'close_day') {
          const last = db.closes.filter(c => c.gym_id === g.id).map(c => c.at).sort().pop() || '';
          const cash = db.money.filter(x => x.gym_id === g.id && x.method === 'cash' && x.at > last);
          const expected = cash.filter(x => x.dir === 'in').reduce((a, x) => a + x.amount, 0) - cash.filter(x => x.dir === 'out').reduce((a, x) => a + x.amount, 0);
          db.closes.push({ id: uid(), gym_id: g.id, day: cday(at), at, expected_cash: expected, counted_cash: Number(d.counted_cash), note: d.note || null, staff_id: st && st.id });
        } else if (k === 'checkin') db.checkins.push({ gym_id: g.id, membership_id: d.membership_id, at });
        else res = { op_id: op.op_id, ok: false, code: 'bad_input' };
        db.ops.push({ op_id: op.op_id, res }); return res;
      }) };
    },
    owner_money({ p_gym, p_from, p_to }) {
      const g = need('money', p_gym), sName = id => { const s = db.staff.find(x => x.id === id); return s ? s.name : null; };
      const rows = db.money.filter(x => x.gym_id === g.id && cday(x.at) >= p_from && cday(x.at) <= p_to).sort((a, b) => (a.at < b.at ? 1 : -1));
      const sum = (r, dir) => r.filter(x => x.dir === dir).reduce((a, x) => a + x.amount, 0);
      const by = key => { const o = {}; rows.forEach(x => { const k0 = x[key] || 'other'; o[k0] = o[k0] || { in: 0, out: 0 }; o[k0][x.dir] += x.amount; }); return o; };
      const days = {}; rows.forEach(x => { const d = cday(x.at); days[d] = days[d] || { day: d, in: 0, out: 0 }; days[d][x.dir] += x.amount; });
      const bs = {}; rows.forEach(x => { const k0 = x.staff_id || ''; bs[k0] = bs[k0] || { staff_id: x.staff_id || null, name: sName(x.staff_id) || 'owner', in: 0, out: 0 }; bs[k0][x.dir] += x.amount; });
      const cash = rows.filter(x => x.method === 'cash');
      return { totals: { in: sum(rows, 'in'), out: sum(rows, 'out'), net: sum(rows, 'in') - sum(rows, 'out'), cash_in: sum(cash, 'in'), cash_out: sum(cash, 'out') },
        by_day: Object.values(days).sort((a, b) => (a.day < b.day ? -1 : 1)), by_method: by('method'), by_category: by('category'), by_staff: Object.values(bs),
        rows: rows.slice(0, 200).map(x => { const m = db.members.find(y => y.id === x.membership_id); return Object.assign({}, x, { by: sName(x.staff_id) || (x.staff_id ? null : 'owner'), member: m ? { name: m.name, member_no: null } : null }); }),
        closes: db.closes.filter(c => c.gym_id === g.id && c.day >= p_from && c.day <= p_to).map(c => Object.assign({}, c, { diff: c.counted_cash - c.expected_cash, by: sName(c.staff_id) || 'owner' })) };
    },
    attendance_today({ p_gym }) {
      const g = need('attendance|desk|staff', p_gym);
      return db.staff.filter(s => s.gym_id === g.id && s.active !== false).map(s => {
        const last = db.att.filter(a => a.staff_id === s.id && Date.now() - new Date(a.at) < 16 * 36e5).sort((a, b) => (a.at < b.at ? -1 : 1)).pop();
        return { staff_id: s.id, name: s.name, role_key: s.role_key, role_label: s.role_label, role_label_ar: s.role_label_ar, needs_login: s.needs_login,
          in_now: !!last && last.kind === 'in', since: last && last.kind === 'in' ? last.at : null, last: last ? { kind: last.kind, at: last.at, via: last.via, flags: last.flags } : null };
      });
    },
    attendance_report({ p_gym, p_from, p_to }) {
      const g = need('attendance', p_gym), today0 = cday();
      return { from: p_from, to: p_to, grace_minutes: 10, staff: db.staff.filter(s => s.gym_id === g.id && s.active !== false).map(s => {
        const rows = db.att.filter(a => a.staff_id === s.id && cday(a.at) >= p_from && cday(a.at) <= p_to).sort((a, b) => (a.at < b.at ? -1 : 1));
        let days = 0, minutes = 0, open = 0; const late = [], early = [], absences = [], flags = {};
        rows.forEach(r => r.flags.forEach(f => { flags[f] = (flags[f] || 0) + 1; }));
        for (let d = p_from; d <= p_to; d = addD(d, 1)) {
          const dr = rows.filter(r => cday(r.at) === d), ins = dr.filter(r => r.kind === 'in');
          const bl = blocksOf(s.shift).find(b => b.days.includes(wday(d)));
          let o = null; dr.forEach(r => { if (r.kind === 'in') o = r; else if (o) { minutes += (new Date(r.at) - new Date(o.at)) / 6e4; o = null; } });
          if (o) open++;
          if (ins.length) {
            days++;
            if (bl) {
              const lm = cmin(ins[0].at) - toMin(bl.start); if (lm > 10) late.push({ day: d, minutes: lm, at: ins[0].at });
              const lo = dr[dr.length - 1]; if (!o && lo && lo.kind === 'out' && toMin(bl.end) - cmin(lo.at) > 10) early.push({ day: d, minutes: toMin(bl.end) - cmin(lo.at), at: lo.at });
            }
          } else if (bl && (d < today0 || (d === today0 && cmin(Date.now()) > toMin(bl.end)))) absences.push(d);
        }
        return { staff_id: s.id, name: s.name, role_key: s.role_key, role_label: s.role_label, active: s.active !== false, needs_login: s.needs_login, shift: s.shift,
          days_worked: days, total_minutes: Math.round(minutes), total_hours: Math.round(minutes / 6) / 10,
          late, late_count: late.length, late_minutes: late.reduce((x, e) => x + e.minutes, 0), early, early_count: early.length,
          absences, absence_count: absences.length, open_sessions: open, flags,
          flagged: rows.filter(r => r.flags.length).map(r => ({ id: r.id, kind: r.kind, at: r.at, via: r.via, flags: r.flags, note: r.note || null })),
          rows: rows.map(r => ({ id: r.id, kind: r.kind, at: r.at, via: r.via, flags: r.flags })) };
      }) };
    },
    attendance_edit({ p_gym, p }) {
      const g = need('staff', p_gym), a = db.att.find(x => x.id === p.id && x.gym_id === g.id) || fail('not_found');
      if (p.at) { if (new Date(p.at) > new Date(Date.now() + 3e5)) fail('bad_input'); a.at = new Date(p.at).toISOString(); }
      if (p.kind) a.kind = p.kind; if ('note' in p) a.note = p.note;
      if (!a.flags.includes('edited')) a.flags.push('edited'); a.via = a.via;
      return { ok: true, id: a.id, staff_id: a.staff_id, kind: a.kind, at: a.at, via: a.via, flags: a.flags, note: a.note };
    },
    owner_report({ p_gym, p_kind, p_from, p_to }) {
      const g = need(p_kind === 'inactive' || p_kind === 'guests' ? 'members|desk|money' : 'money', p_gym), sName = id => { const x = db.staff.find(y => y.id === id); return x ? x.name : 'owner'; };
      const inR = at => cday(at) >= p_from && cday(at) <= p_to, mm = id => db.members.find(x => x.id === id) || {};
      const money = db.money.filter(x => x.gym_id === g.id);
      if (p_kind === 'subs') { const rows = money.filter(x => x.category === 'membership' && x.dir === 'in' && inR(x.at)).map(x => ({ id: x.id, at: x.at, membership_id: x.membership_id, member_no: mm(x.membership_id).member_no, name: mm(x.membership_id).name, package: brief(x.package_id || mm(x.membership_id).package_id), amount: x.amount, discount: x.discount || 0, method: x.method, kind: x.sub_kind || 'renewal', by: sName(x.staff_id) }));
        return { kind: p_kind, rows, totals: { count: rows.length, new: rows.filter(r => r.kind === 'new').length, renewal: rows.filter(r => r.kind !== 'new').length, amount: rows.reduce((a, r) => a + r.amount, 0), discount: rows.reduce((a, r) => a + r.discount, 0) } }; }
      if (p_kind === 'payments') { const rows = money.filter(x => x.dir === 'in' && inR(x.at)).map(x => ({ id: x.id, at: x.at, name: mm(x.membership_id).name || null, category: x.category, method: x.method, amount: x.amount, discount: x.discount || 0, by: sName(x.staff_id) })); return { rows, totals: { count: rows.length, amount: rows.reduce((a, r) => a + r.amount, 0) } }; }
      if (p_kind === 'installments') { const today0 = cday(); const rows = db.inst.filter(x => x.gym_id === g.id && ((x.due_date >= p_from && x.due_date <= p_to) || (!x.paid_at && x.due_date < p_from) || (x.paid_at && inR(x.paid_at)))).map(x => ({ id: x.id, due_date: x.due_date, amount: x.amount, paid_at: x.paid_at, name: mm(x.membership_id).name, phone: mm(x.membership_id).phone, membership_id: x.membership_id, state: x.paid_at ? 'paid' : x.due_date < today0 ? 'late' : 'due' }));
        return { rows, totals: { due: rows.filter(r => r.state === 'due').reduce((a, r) => a + r.amount, 0), late: rows.filter(r => r.state === 'late').reduce((a, r) => a + r.amount, 0), collected: rows.filter(r => r.state === 'paid').reduce((a, r) => a + r.amount, 0) } }; }
      if (p_kind === 'discounts') { const rows = money.filter(x => (x.discount || 0) > 0 && inR(x.at)).map(x => ({ id: x.id, at: x.at, name: mm(x.membership_id).name, amount: x.discount, package: brief(x.package_id), by: sName(x.staff_id), staff_id: x.staff_id || null }));
        const bs = {}; rows.forEach(r => { const k0 = r.staff_id || ''; bs[k0] = bs[k0] || { staff_id: r.staff_id, name: r.by, amount: 0, count: 0 }; bs[k0].amount += r.amount; bs[k0].count++; });
        return { rows, totals: { amount: rows.reduce((a, r) => a + r.amount, 0), by_staff: Object.values(bs) } }; }
      if (p_kind === 'refunds') { const rows = money.filter(x => x.category === 'refund' && inR(x.at)).map(x => ({ id: x.id, at: x.at, name: mm(x.membership_id).name, amount: x.amount, method: x.method, reason: x.note, by: sName(x.staff_id) })); return { rows, totals: { amount: rows.reduce((a, r) => a + r.amount, 0), count: rows.length } }; }
      if (p_kind === 'inactive') { const d0 = day(0); const rows = db.members.filter(m => m.gym_id === g.id && m.status !== 'guest' && m.status !== 'pending' && (!m.ends || m.ends >= d0)).map(m => { const last = (db.checkins.filter(c => c.membership_id === m.id).pop() || {}).at || null; return { membership_id: m.id, member_no: m.member_no, name: m.name, phone: m.phone, package: brief(m.package_id), ends: m.ends, last_checkin: last, days_since: last ? Math.floor((Date.now() - new Date(last)) / 864e5) : null }; }).filter(r => !r.last_checkin || r.days_since >= 14); return { rows, totals: { count: rows.length } }; }
      if (p_kind === 'guests') { const rows = db.gv.filter(x => x.gym_id === g.id && inR(x.at)).map(x => ({ id: x.id, at: x.at, guest_name: x.name, guest_phone: x.phone, member_name: mm(x.membership_id).name, member_no: mm(x.membership_id).member_no })); return { rows, totals: { count: rows.length } }; }
      fail('bad_input');
    },
    pt_report({ p_gym, p_from, p_to }) {
      const g = need('money|staff', p_gym);
      return { trainers: db.staff.filter(x => x.gym_id === g.id && x.perms.train).map(x => {
        const subs = db.pt.filter(p => p.staff_id === x.id), sold = subs.filter(p => cday(p.created_at) >= p_from && cday(p.created_at) <= p_to);
        const done = db.pts.filter(s => subs.some(p => p.id === s.pt_sub_id) && cday(s.at) >= p_from && cday(s.at) <= p_to).length;
        const revenue = sold.reduce((a, p) => a + p.paid, 0), commission = sold.reduce((a, p) => a + Math.round(p.paid * (p.commission_pct || 0) / 100), 0);
        return { staff_id: x.id, name: x.name, subs_sold: sold.length, sessions_done: done, active_subs: subs.filter(p => p.status === 'active').length, revenue, commission };
      }) };
    },
  });

  const wait = ms => new Promise(r => setTimeout(r, ms));

  // ------------------------------------------------------------ v1.3 (CONTRACT-v1.3.md + Deviations B1..B12)
  const NDEF = { on: true, renew_soon: { on: true, days: 3 }, ends_today: { on: true }, after: { on: true, days: 3, adaptive: true },
    winback: { on: true, days: 10, offer: '' }, last: { on: true, days: 30, offer: '' }, renewed: { on: true }, visits_low: { on: true, left: 2 },
    freeze_end: { on: true }, installment: { on: true }, miss_you: { on: true, days: 8 }, send_from: 10, send_to: 21 };
  const NKINDS = ['renew_soon', 'ends_today', 'after', 'winback', 'last', 'renewed', 'visits_low', 'freeze_end', 'installment', 'miss_you'];
  const RANGE = { 'renew_soon.days': [1, 7], 'after.days': [1, 10], 'winback.days': [7, 21], 'last.days': [21, 60], 'visits_low.left': [1, 5], 'miss_you.days': [5, 21] };
  const nset = g => { const o = JSON.parse(JSON.stringify(NDEF)), s = (g.settings && g.settings.notices) || {}; for (const k in s) { if (o[k] && typeof o[k] === 'object') Object.assign(o[k], s[k]); else o[k] = s[k]; } return o; };
  const ZONES = (() => { try { return new Set(Intl.supportedValuesOf('timeZone')); } catch (e) { return new Set(['Africa/Cairo', 'America/New_York', 'Asia/Tokyo', 'Europe/Berlin']); } })();
  const COUNTRY = { EG: ['20', 'EGP'], US: ['1', 'USD'], SA: ['966', 'SAR'], AE: ['971', 'AED'], DE: ['49', 'EUR'], GB: ['44', 'GBP'], TR: ['90', 'TRY'], AL: ['355', 'ALL'], JP: ['81', 'JPY'], FR: ['33', 'EUR'] };
  Object.assign(F, {
    countries_list() { return Object.keys(COUNTRY).map(c => ({ code: c, dial: COUNTRY[c][0], currency: COUNTRY[c][1] })); },
    owner_region_set({ p }) {
      const g = need('settings');
      for (const k in p) if (!['country', 'timezone', 'currency', 'week_start'].includes(k)) fail('bad_input');
      if (p.country != null && !COUNTRY[p.country]) fail('bad_country');
      if (p.timezone != null && !ZONES.has(p.timezone)) fail('bad_timezone');
      if (p.currency != null && !/^[A-Z]{3}$/.test(p.currency)) fail('bad_currency');
      if (p.week_start != null && !(Number.isInteger(+p.week_start) && +p.week_start >= 0 && +p.week_start <= 6)) fail('bad_input');
      Object.assign(g, p); if (p.country) g.dial = COUNTRY[p.country][0]; if (p.week_start != null) g.week_start = +p.week_start;
      (db.audit = db.audit || []).push({ gym_id: g.id, what: 'region', p, at: new Date().toISOString() });
      return gj(g);
    },
    owner_notices_get() {
      const g = need('settings|members|money'), st = nset(g), preview = {};
      NKINDS.forEach(k => { preview[k] = { ar: { title: g.name_ar || g.name, body: k }, en: { title: g.name, body: k } }; });
      return { settings: st, preview, kinds: NKINDS };
    },
    owner_notices_set({ p }) {
      const g = need('settings'), st = nset(g);
      for (const k in p) {
        if (!(k in NDEF)) fail('bad_input');
        if (st[k] && typeof st[k] === 'object') Object.assign(st[k], p[k]); else st[k] = p[k];
      }
      for (const r in RANGE) { const [a, b] = r.split('.'), v = st[a][b]; if (!(Number.isInteger(v) && v >= RANGE[r][0] && v <= RANGE[r][1])) fail('bad_input'); }
      if (!(st.send_from >= 0 && st.send_from <= 23 && st.send_to >= 1 && st.send_to <= 24 && st.send_from < st.send_to)) fail('bad_input');
      ['winback', 'last'].forEach(k => { st[k].offer = String(st[k].offer || '').replace(/https?:\/\/\S+/g, '').replace(/[<>]/g, '').trim(); if (st[k].offer.length > 120) fail('bad_input'); });
      g.settings = Object.assign({}, g.settings, { notices: st });
      return F.owner_notices_get();
    },
    owner_notice_test({ p_membership, p_kind }) {
      const u = me(), m = db.members.find(x => x.id === p_membership) || fail('not_found'), g = db.gyms.find(x => x.id === m.gym_id);
      need('settings', g.id);
      if (!NKINDS.includes(p_kind)) fail('bad_input');
      if (!m.user_id) fail('no_app');
      db.tests = (db.tests || []).filter(x => Date.now() - x.at < 3600e3);
      if (db.tests.filter(x => x.by === u.id).length >= 5) fail('rate_limited');
      db.tests.push({ by: u.id, at: Date.now(), membership_id: m.id, kind: p_kind });
      return { ok: true, id: uid(), title: g.name, body: p_kind };
    },
    owner_notices_report({ p_from, p_to }) {
      const g = need('members|money'), ms = db.members.filter(m => m.gym_id === g.id && m.status !== 'guest');
      const kinds = [{ kind: 'renew_soon', queued: 0, sent: 6, opened: 4, renewed: 3, revenue: 1800 }, { kind: 'after', queued: 0, sent: 3, opened: 1, renewed: 1, revenue: 600 }];
      const tot = kinds.reduce((a, k) => { ['queued', 'sent', 'opened', 'renewed', 'revenue'].forEach(x => { a[x] = (a[x] || 0) + k[x]; }); return a; }, {});
      const app = ms.filter(m => m.user_id).length;
      return { from: p_from, to: p_to, kinds, totals: tot, reach: { push: Math.min(1, app), inbox: Math.max(0, app - 1), none: ms.length - app } };
    },
  });
  async function rpc(name, args) {
    await wait(60);
    if (!F[name]) fail('unknown');
    try { return JSON.parse(JSON.stringify(F[name](args || {}) ?? null)); } finally { save(); }
  }
  const sess = u => ({ access_token: 'mock', user: { id: u.id, email: u.email, user_metadata: { kind: u.kind, name: u.name, phone: u.phone } } });
  const CT = { EG: { code: 'EG', dial: '20', trunk: '0' }, US: { code: 'US', dial: '1', trunk: '1' } };
  let home = 'EG';
  const digits = (p, cc) => {
    const s0 = String(p || '').trim(); let d = s0.replace(/[^\d]/g, ''); const c = CT[cc || home] || CT.EG;
    if (c.code === 'EG') { if (d.startsWith('00')) d = d.slice(2); if (/^01\d{9}$/.test(d)) d = '2' + d; return d; }
    if (d.startsWith('00')) return d.slice(2); if (s0.startsWith('+')) return d; if (c.trunk && d.startsWith(c.trunk)) d = d.slice(c.trunk.length); return c.dial + d;
  };
  window.rf = {
    rpc, RfError, mock: true,
    sb: { auth: {
      resetPasswordForEmail: async () => { await wait(60); db.resetAsked = (db.resetAsked || 0) + 1; save(); return { data: {}, error: null }; },
      updateUser: async ({ password }) => { await wait(60); const u = db.session && db.users.find(x => x.id === db.session.user.id); if (!u) return { data: null, error: { message: 'not signed in' } }; u.password = password; save(); return { data: { user: db.session.user }, error: null }; },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    } },
    // test hooks: what other devices would do (a member joins with a listed phone, a staff phone joins once)
    _mock: { db: () => db, save },
    session: async () => db.session,
    signOut: async () => { db.session = null; save(); },
    ownerSignUp: async (email, password, name) => {
      await wait(60);
      if (db.users.some(u => u.email === email)) fail('account_exists');
      const u = { id: uid(), email, password, name, kind: 'owner' }; db.users.push(u); db.session = sess(u); save(); return { session: db.session, user: db.session.user };
    },
    validPhone: (p, c) => /^\d{10,15}$/.test(digits(p, c)), validPin: p => /^\d{6}$/.test(String(p || '')), phoneDigits: (p, c) => digits(p, c),
    setCountries: list => { (list || []).forEach(c => { CT[c.code] = c; }); }, setCountry: c => { if (/^[A-Z]{2}$/.test(c || '')) home = c; }, country: () => home,
    memberSignUp: async (ph, pin, cc) => {
      await wait(60); const p = '+' + digits(ph, cc), email = 'p' + digits(ph, cc) + '@m.refka.tech';
      if (db.users.some(u => u.email === email)) fail('account_exists');
      const u = { id: uid(), email, password: String(pin), kind: 'member', phone: p }; db.users.push(u); db.session = sess(u); save(); return { session: db.session, user: db.session.user };
    },
    memberSignIn: async (ph, pin, cc) => {
      await wait(60); const email = 'p' + digits(ph, cc) + '@m.refka.tech';
      const u = db.users.find(x => x.email === email && x.password === String(pin)); if (!u) fail('bad_login');
      db.session = sess(u); save(); return { session: db.session, user: db.session.user };
    },
    ownerSignIn: async (email, password) => {
      await wait(60);
      const u = db.users.find(x => x.email === email && x.password === password); if (!u) fail('bad_login');
      db.session = sess(u); save(); return { session: db.session, user: db.session.user };
    },
  };
})();
