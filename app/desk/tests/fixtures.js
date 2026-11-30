// Builds a fresh gym for one desk test run through the real auth endpoints and RPCs (no direct SQL):
// owner + gym + packages + members, a reception account (phone + PIN, perm desk), a trainer with a login,
// a cleaner without login, and two members who joined the app (identity approved) so they have live QR codes.
'use strict';

const ANON = process.env.RF_ANON || 'dev-anon-key';
const PIN = '246810';

function client(api) {
  async function call(path, body, token, method) {
    const r = await fetch(api + path, {
      method: method || 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || ANON) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const txt = await r.text();
    let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = txt; }
    if (!r.ok) { const e = new Error(path + ' ' + r.status + ' ' + (j && (j.message || j.msg) || txt)); e.code = j && j.message; throw e; }
    return j;
  }
  const signUp = async (email, password, data) => (await call('/auth/v1/signup', { email, password, data })).access_token;
  const signIn = async (email, password) => (await call('/auth/v1/token?grant_type=password', { email, password })).access_token;
  const rpc = (token, name, args) => call('/rest/v1/rpc/' + name, args || {}, token);
  return { signUp, signIn, rpc };
}

const phoneEmail = local => 'p2' + local.replace(/^0/, '0') + '@m.refka.tech';
const isoDay = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function build(api, tag) {
  const c = client(api);
  const stamp = (Date.now().toString(36) + Math.random().toString(36).slice(2, 5)).slice(-9);
  const digits = () => String(Math.floor(1e7 + Math.random() * 9e7)).slice(0, 8);
  const phone = () => '010' + digits();
  const F = { pin: PIN, stamp };

  // owner and gym
  F.ownerEmail = `desk-${tag}-${stamp}@test.local`; F.ownerPw = 'desk-pass-123';
  F.owner = await c.signUp(F.ownerEmail, F.ownerPw, { kind: 'owner', name: 'Desk Owner' });
  F.slug = ('dk' + tag + stamp).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 28);
  F.gym = await c.rpc(F.owner, 'owner_create_gym', { p_name: 'Desk Gym ' + stamp, p_name_ar: 'جيم الاستقبال', p_slug: F.slug });
  await c.rpc(F.owner, 'owner_update_gym', { p_patch: { pay: { cash: true, instapay: 'deskgym@instapay' }, geo: { lat: 30.4802591, lng: 31.1824282, radius_m: 120 } } });
  const V12 = process.env.RF_V11 ? {} : null;   // v1.2 package fields unless RF_V11 is set
  const pkg = (p, extra) => c.rpc(F.owner, 'owner_upsert_package', { p: Object.assign(p, V12 ? {} : extra) });
  F.pk1 = await pkg({ name: '1 month', name_ar: 'شهر', months: 1, price: 500, sort: 1 }, { days: 30, category: 'Men', guest_passes: 2, freeze_days: 7, extras: { inbody: 1 } });
  F.pk3 = await pkg({ name: '3 months', name_ar: '٣ شهور', months: 3, price: 1300, sort: 2 }, { days: 90, category: 'Men', guest_passes: 4, freeze_days: 14 });
  if (!V12) {
    F.pkW = await pkg({ name: '12 visits', name_ar: '١٢ زيارة', months: 1, price: 450, sort: 3 }, { days: 30, sessions: 12, category: 'Women' });
    F.pkDay = await pkg({ name: 'Day pass', name_ar: 'يوم واحد', months: 1, price: 100, sort: 10 }, { kind: 'single' });
    F.pkCup = await pkg({ name: 'Cupping', name_ar: 'حجامة', months: 1, price: 250, sort: 11 }, { kind: 'single' });
    F.pkPT = await pkg({ name: '8 Sessions', name_ar: '٨ حصص', months: 1, price: 1200, sort: 20 }, { kind: 'pt', sessions: 8, days: 28 });
  }
  await c.rpc(F.owner, 'owner_go_live', {});

  // members on the list: A, B join the app; C, D, E for the offline part (E expired); X stays as is
  const names = tag === 'ar'
    ? { A: 'أحمد سامي', B: 'منى خالد', C: 'كريم عادل', D: 'سارة نبيل', E: 'طارق فتحي', X: 'هالة منصور', G: 'جمال حسن' }
    : { A: 'Adam Sami', B: 'Bassma Khaled', C: 'Karim Adel', D: 'Dina Nabil', E: 'Tarek Fathy', X: 'Hala Mansour', G: 'Gamal Hassan' };
  const rows = {
    A: [names.A, 'm', 30], B: [names.B, 'f', 60], C: [names.C, 'm', 20], D: [names.D, 'f', 45], E: [names.E, 'm', -4], X: [names.X, 'f', 90], G: [names.G, 'm', 40],
  };
  F.m = {};
  for (const k of Object.keys(rows)) F.m[k] = { key: k, name: rows[k][0], gender: rows[k][1], phone: phone(), ends: isoDay(rows[k][2]) };
  F.m.C.card = 'C' + stamp.slice(-6).toUpperCase(); F.m.D.card = '000' + String(Math.floor(Math.random() * 1e6)); F.m.G.card = '00' + String(Math.floor(1e7 + Math.random() * 8e7));
  const imp = await c.rpc(F.owner, 'owner_import_members', { p_rows: Object.values(F.m).map(x => Object.assign({ phone: x.phone, name: x.name, gender: x.gender, package_id: F.pk1.id, starts: isoDay(-30), ends: x.ends },
    x.card && !process.env.RF_V11 ? { card_code: x.card } : {})) });
  if (imp.errors && imp.errors.length) throw new Error('import errors ' + JSON.stringify(imp.errors));
  const list = await c.rpc(F.owner, 'owner_members', { p_q: '' });
  for (const k of Object.keys(F.m)) {
    const row = list.find(r => r.name === F.m[k].name);
    F.m[k].id = row.id; F.m[k].no = row.member_no;
  }

  // two members join the app: pending (F1) until the owner approves
  for (const k of ['A', 'B']) {
    const x = F.m[k];
    x.token = await c.signUp(phoneEmail(x.phone), PIN, { kind: 'member', phone: '+2' + x.phone });
    await c.rpc(x.token, 'member_join', { p_slug: F.slug, p_name: x.name, p_gender: x.gender, p_birth_year: 1995 });
    await c.rpc(F.owner, 'owner_decide_pending', { p_membership_id: x.id, p_ok: true });
  }

  // staff: reception (phone + PIN, desk + expenses), trainer (own login), cleaner (no login)
  F.recPhone = phone(); F.trainerPhone = phone();
  F.reception = await c.rpc(F.owner, 'staff_upsert', { p_gym: F.gym.id, p: { name: tag === 'ar' ? 'رنا الاستقبال' : 'Rana Reception', phone: F.recPhone, role_key: 'reception', role_label: 'Reception', role_label_ar: 'استقبال' } });
  if (!process.env.RF_V11) await c.rpc(F.owner, 'staff_upsert', { p_gym: F.gym.id, p: { id: F.reception.id || F.reception.staff.id, perms: { desk: true, expenses: true, discount: true } } });
  F.trainer = await c.rpc(F.owner, 'staff_upsert', { p_gym: F.gym.id, p: { name: tag === 'ar' ? 'يوسف المدرب' : 'Youssef Trainer', phone: F.trainerPhone, role_key: 'trainer', role_label: 'Trainer', role_label_ar: 'مدرب', gender: 'm' } });
  F.cleaner = await c.rpc(F.owner, 'staff_upsert', { p_gym: F.gym.id, p: { name: tag === 'ar' ? 'سعيد النضافة' : 'Saeed Cleaner', role_key: 'cleaner', role_label: 'Cleaner', role_label_ar: 'نضافة' } });
  for (const s of ['reception', 'trainer', 'cleaner']) F[s] = F[s].staff || F[s];
  F.recToken = await c.signUp(phoneEmail(F.recPhone), PIN, { kind: 'member', phone: '+2' + F.recPhone });
  F.trainerToken = await c.signUp(phoneEmail(F.trainerPhone), PIN, { kind: 'member', phone: '+2' + F.trainerPhone });
  await c.rpc(F.recToken, 'staff_me', {});
  await c.rpc(F.trainerToken, 'staff_me', {});
  F.c = c;
  return F;
}

module.exports = { build, client, PIN };
