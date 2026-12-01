// Demo data for the first live gym, "Ego Gym" (Benha), seeded by dev/seed.js through the real RPCs where possible.
// Direct SQL is used only to spread history (attendance and check-ins) over past days.
'use strict';
const crypto = require('crypto');

const PIN = '123456';
const GEO = { lat: 30.4802591, lng: 31.1824282, radius_m: 120 };

const cairoDay = sec => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(sec * 1000));
const dayKey = (secret, d) => crypto.createHmac('sha256', secret).update('day:' + d).digest('hex');
function staffToken(secret, nowSec) {
  const b = Math.floor(nowSec / 30);
  const sig = crypto.createHmac('sha256', Buffer.from(dayKey(secret, cairoDay(b * 30)), 'hex')).update('stf:' + b).digest('hex').slice(0, 32);
  return 'stf.' + b + '.' + sig;
}
const days = n => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };

const STAFF = [
  // key, phone, name, role_key, label, label_ar, gender, shift, perms override
  ['baraa', '01100000001', 'Baraa Hamdy', 'hr', 'Manager', 'مدير', 'm', { days: [0, 1, 2, 3, 4, 6], start: '12:00', end: '20:00' }],
  ['mariam', '01100000002', 'Mariam Adel', 'reception', 'Reception', 'استقبال', 'f', { days: [0, 1, 2, 3, 4, 6], start: '08:00', end: '16:00' }],
  ['hossam', '01100000003', 'Hossam Said', 'reception', 'Reception', 'استقبال', 'm', { days: [0, 1, 2, 3, 4, 5], start: '16:00', end: '24:00' }],
  ['nada', '01100000004', 'Nada Samy', 'trainer', 'Personal trainer', 'مدربة شخصية', 'f', { days: [0, 2, 4], start: '10:00', end: '16:00' }],
  ['yasmin', '01100000005', 'Yasmin Fouad', 'trainer', 'Personal trainer', 'مدربة شخصية', 'f', { days: [1, 3, 6], start: '10:00', end: '16:00' }],
  ['reem', '01100000006', 'Reem Galal', 'trainer', 'Personal trainer', 'مدربة شخصية', 'f', { days: [0, 1, 2, 3, 4], start: '16:00', end: '21:00' }],
  ['kareem', '01100000007', 'Kareem Fawzy', 'trainer', 'Personal trainer', 'مدرب شخصي', 'm', { days: [0, 1, 2, 3, 4, 6], start: '16:00', end: '23:00' }],
  ['islam', '01100000008', 'Islam Ragab', 'trainer', 'Personal trainer', 'مدرب شخصي', 'm', { days: [0, 2, 4, 6], start: '07:00', end: '13:00' }],
  ['mostafa', '01100000009', 'Mostafa Nagy', 'trainer', 'Head coach', 'كابتن', 'm', { days: [0, 1, 2, 3, 4], start: '17:00', end: '24:00' }],
  ['ali', '01100000010', 'Ali Shawky', 'trainer', 'Personal trainer', 'مدرب شخصي', 'm', { days: [1, 3, 5, 6], start: '14:00', end: '22:00' }],
];
const CLEANERS = [
  ['saeed', 'Saeed Abdo', 'm', { days: [0, 1, 2, 3, 4, 6], start: '07:00', end: '15:00' }],
  ['omhany', 'Om Hany', 'f', { days: [0, 1, 2, 3, 4, 6], start: '15:00', end: '23:00' }],
];
const NAMES = [
  ['Mohamed Ashraf', 'm'], ['Ahmed Reda', 'm'], ['Youssef Hany', 'm'], ['Abdelrahman Mahmoud', 'm'], ['Omar Tamer', 'm'],
  ['Mahmoud Saber', 'm'], ['Ziad Emad', 'm'], ['Khaled Wael', 'm'], ['Hana Mostafa', 'f'], ['Rana Ayman', 'f'],
  ['Farida Hesham', 'f'], ['Malak Osama', 'f'], ['Seif Ibrahim', 'm'], ['Habiba Sherif', 'f'], ['Adham Nasser', 'm'],
  ['Marwan Fathy', 'm'], ['Karim Lotfy', 'm'], ['Hazem Yehia', 'm'], ['Nourhan Adel', 'f'], ['Salma Hamed', 'f'],
  ['Amr Gamal', 'm'], ['Tarek Fekry', 'm'], ['Ibrahim Zaki', 'm'], ['Hussein Kamal', 'm'], ['Mona Saad', 'f'],
  ['Aya Ramadan', 'f'], ['Eslam Magdy', 'm'], ['Bassem Wagdy', 'm'], ['Sherif Anwar', 'm'], ['Mazen Hosny', 'm'],
  ['Laila Farouk', 'f'], ['Dalia Morsy', 'f'], ['Hamza Atef', 'm'], ['Yahia Shaker', 'm'], ['Moaz Helmy', 'm'],
  ['Shahd Yasser', 'f'], ['Rawan Khalil', 'f'], ['Ayman Bakr', 'm'], ['Mohab Essam', 'm'], ['Yara Medhat', 'f'],
];

async function seedEgo(pool, user, users, as, memberUser) {
  const out = { staff: [], members: [], pending: [], expired: [], guests: [] };
  await user('ego_owner', 'ahmed@ego.test', 'ego12345', { kind: 'owner', name: 'Ahmed Ego' });
  await as('ego_owner', 'owner_create_gym', { p_name: 'Ego Gym', p_name_ar: 'إيجو جيم', p_slug: 'ego' });
  await as('ego_owner', 'owner_update_gym', { p_gym: 'ego', p_patch: {
    brand: { primary: '#111111', accent: '#E31E24' },
    pay: { instapay: 'egogym@instapay', wallet: '01055550000', cash: true },
    settings: { cross: false, posts: 'approve' },
    geo: GEO } });
  const pk = {};
  for (const [k, p] of Object.entries({
    m1: { name: '1 month', name_ar: 'شهر', months: 1, price: 600, sort: 1 },
    m3: { name: '3 months', name_ar: '٣ شهور', months: 3, price: 1500, sort: 2 },
    m6: { name: '6 months', name_ar: '٦ شهور', months: 6, price: 2700, before_price: 3000, until: days(25), sort: 3 },
    m12: { name: '12 months', name_ar: 'سنة', months: 12, price: 4800, sort: 4 } })) {
    pk[k] = (await as('ego_owner', 'owner_upsert_package', { p_gym: 'ego', p })).id;
  }

  // ---- 40 members on the list: 1-12 joined and confirmed, 13-15 claimed (pending), 16-21 expired, rest listed
  const pkFor = i => [pk.m1, pk.m3, pk.m6, pk.m12][i % 4];
  const rows = NAMES.map(([name, g], i) => {
    const n = i + 1;
    const expired = n >= 16 && n <= 21;
    return { phone: '012000000' + String(n).padStart(2, '0'), name, gender: g, package_id: pkFor(i),
      birth_year: n === 12 ? new Date().getFullYear() - 16 : 1985 + (n % 20),
      starts: days(expired ? -60 - n : -(n * 3)), ends: days(expired ? -(n - 14) * 3 : 10 + n * 4) };
  });
  const imp = await as('ego_owner', 'owner_import_members', { p_gym: 'ego', p_rows: rows });
  if (imp.errors.length) throw new Error('ego import errors ' + JSON.stringify(imp.errors));
  await as('ego_owner', 'owner_go_live', { p_gym: 'ego' });

  // ---- staff: owner adds Baraa (manager, HR permissions); Baraa adds the rest (shows that HR can manage staff)
  const st = {};
  st.baraa = await as('ego_owner', 'staff_upsert', { p_gym: 'ego', p: { name: STAFF[0][2], phone: STAFF[0][1], role_key: 'hr',
    role_label: 'Manager', role_label_ar: 'مدير', gender: 'm', shift: STAFF[0][7] } });
  for (const [key, phone] of STAFF) await memberUser('ego_' + key, phone.replace(/^0/, '0'));
  await as('ego_baraa', 'staff_me', {});
  for (const [key, phone, name, role, label, labelAr, gender, shift] of STAFF.slice(1)) {
    const p = { name, phone, role_key: role, role_label: label, role_label_ar: labelAr, gender, shift };
    if (gender === 'f' && role === 'trainer' && key === 'yasmin') p.vis = 'gender';   // she shows to women only
    st[key] = await as(role === 'reception' ? 'ego_owner' : 'ego_baraa', 'staff_upsert', { p_gym: 'ego', p });
  }
  for (const [key, name, gender, shift] of CLEANERS) {
    st[key] = await as('ego_baraa', 'staff_upsert', { p_gym: 'ego', p: { name, role_key: 'cleaner', role_label: 'Cleaning',
      role_label_ar: 'نظافة', gender, shift, needs_login: false, show_to_members: false } });
  }
  for (const [key] of STAFF.slice(1)) await as('ego_' + key, 'staff_me', {});
  for (const [key, phone, name, , label] of STAFF) out.staff.push([phone, name, label]);
  for (const [, name] of CLEANERS) out.staff.push(['(no login)', name, 'Cleaning']);

  // ---- members who joined (1-15); 1-12 confirmed by the desk (Mariam), 13-15 stay pending
  for (let n = 1; n <= 15; n++) {
    const r = rows[n - 1], key = 'ego_m' + n;
    await memberUser(key, r.phone);
    const j = await as(key, 'member_join', { p_slug: 'ego', p_name: r.name, p_gender: r.gender, p_birth_year: r.birth_year });
    if (n <= 12) {
      await as('ego_mariam', 'owner_decide_pending', { p_membership_id: j.membership.id, p_ok: true });
      await as(key, 'update_profile', { p_patch: { goal: ['build_muscle', 'lose_fat', 'get_stronger', 'fitness'][n % 4],
        level: ['beginner', 'intermediate', 'advanced'][n % 3], times: [['morning'], ['evening'], ['night'], ['afternoon', 'evening']][n % 4],
        days_per_week: 3 + (n % 4), focus: ['weights', 'cardio', 'functional', 'mixed'][n % 4], partner: ['yes', 'maybe', 'no'][n % 3],
        partner_pref: 'same_gender', years: ['0-1', '1-3', '3+'][n % 3], height_cm: 165 + n, weight_kg: 70 + n, onboarded: true } });
      out.members.push([r.phone, r.name, '#' + n, n === 12 ? 'member, 16 years old (social off)' : 'member']);
    } else {
      out.pending.push([r.phone, r.name, '#' + n]);
    }
  }
  for (let n = 18; n <= 21; n++) out.expired.push([rows[n - 1].phone, rows[n - 1].name, '#' + n]);
  for (const [i, nm] of [['90', 'Fady Guest'], ['91', 'Nader Guest']].entries()) {
    const phone = '012000000' + nm[0];
    await memberUser('ego_g' + i, phone);
    await as('ego_g' + i, 'member_join', { p_slug: 'ego', p_name: nm[1], p_gender: 'm', p_birth_year: 1999 });
    out.guests.push([phone, nm[1]]);
  }
  await as('ego_m3', 'member_renew', { p_gym: 'ego', p_package_id: pk.m3, p_method: 'instapay', p_ref: 'IP-902214' });

  // ---- desk: Mariam syncs a morning of offline actions
  const snap = await as('ego_mariam', 'desk_snapshot', { p_gym: 'ego' });
  const byNo = n => snap.members.find(m => m.member_no === n);
  const op = (kind, data, minsAgo) => ({ op_id: crypto.randomUUID(), kind, at: new Date(Date.now() - minsAgo * 60000).toISOString(), data });
  const ops = [
    op('checkin', { membership_id: byNo(1).id }, 240), op('checkin', { membership_id: byNo(2).id }, 230),
    op('checkin', { membership_id: byNo(5).id }, 200), op('checkin', { membership_id: byNo(16).id }, 190),   // trained while expired
    op('renew', { membership_id: byNo(16).id, package_id: pk.m1, amount: 600, method: 'cash' }, 188),
    op('renew', { membership_id: byNo(17).id, package_id: pk.m3, amount: 1400, method: 'cash', ref: 'discount 100' }, 150),
    op('cash_in', { amount: 350, method: 'cash', category: 'supplements', note: 'Whey 1 kg' }, 120),
    op('cash_in', { amount: 50, method: 'cash', category: 'day_pass', note: 'Day pass' }, 110),
    op('cash_out', { amount: 1200, category: 'electricity', note: 'November bill' }, 100),
    op('staff_mark', { staff_id: st.saeed.id, kind: 'in' }, 300),
    op('checkin', { membership_id: byNo(8).id }, 60), op('checkin', { membership_id: byNo(9).id }, 45),
  ];
  const sync = await as('ego_mariam', 'desk_sync', { p_gym: 'ego', p_ops: ops });
  const bad = sync.results.filter(r => !r.ok);
  if (bad.length) throw new Error('ego desk ops refused ' + JSON.stringify(bad));
  const nm = await as('ego_mariam', 'desk_sync', { p_gym: 'ego', p_ops: [op('new_member', { name: 'Walid Sobhy', phone: '01200000041',
    gender: 'm', birth_year: 1998, package_id: pk.m1, amount: 600, method: 'cash' }, 5)] });
  if (!nm.results[0].ok) throw new Error('ego new member refused ' + JSON.stringify(nm.results));
  await as('ego_owner', 'owner_money', { p_gym: 'ego' });

  // ---- attendance history (last 6 days) for staff with shifts, plus a live clock-in by Mariam
  await pool.query(`
    insert into attendance (gym_id, staff_id, kind, at, via, flags, lat, lng, accuracy)
    select s.gym_id, s.id, k.kind,
           case when k.kind = 'in' then w.w_start + make_interval(mins => (abs(hashtext(s.id::text || d::text)) % 30) - 5)
                else least(w.w_end, now() - interval '1 hour') - make_interval(mins => abs(hashtext(d::text || s.id::text)) % 20) end,
           case when s.needs_login then 'qr' else 'desk' end,
           case when s.needs_login then '{}'::text[] else array['desk_marked'] end,
           case when s.needs_login then 30.48026 end, case when s.needs_login then 31.18243 end, case when s.needs_login then 18 end
    from staff s
    join gyms g on g.id = s.gym_id and g.slug = 'ego'
    cross join generate_series(1, 6) n
    cross join lateral (select (rf_today(g.id) - n) as d) dd
    cross join lateral rf_shift_window(s.shift, dd.d, g.timezone) w
    cross join (values ('in'), ('out')) k(kind)
    where w.w_start is not null and (abs(hashtext(s.id::text || n::text)) % 7) <> 0`);
  const secret = (await pool.query(`select qr_secret from gyms where slug = 'ego'`)).rows[0].qr_secret;
  const clock = await as('ego_mariam', 'staff_clock', { p_gym: 'ego', p_token: staffToken(secret, Date.now() / 1000),
    p_lat: 30.48031, p_lng: 31.18239, p_accuracy: 22, p_device_id: 'seed-device-mariam-01' });
  if (clock.kind !== 'in') throw new Error('ego clock-in failed ' + JSON.stringify(clock));
  // past check-ins for the joined members
  await pool.query(`insert into checkins (gym_id, membership_id, at, via)
    select m.gym_id, m.id, now() - (d || ' days')::interval - interval '6 hours', 'qr'
    from memberships m join gyms g on g.id = m.gym_id and g.slug = 'ego' cross join generate_series(1, 6) d
    where m.status = 'active' and (hashtext(m.id::text || d::text) % 3) <> 0`);

  // ---- trainer link (member 1 asks Kareem, Kareem accepts) and workouts
  const link = await as('ego_m1', 'trainer_link_request', { p_gym: 'ego', p_staff_id: st.kareem.id });
  await as('ego_kareem', 'trainer_link_respond', { p_id: link.id, p_accept: true });
  await as('ego_kareem', 'workout_save', { p_gym: 'ego', p: { user_id: users.ego_m1.id, day: days(-2), title: 'Push day',
    items: [{ exercise: 'Bench press', sets: [{ kg: 60, reps: 10, done: true }, { kg: 70, reps: 8, done: true }, { kg: 75, reps: 6, done: true }] },
            { exercise: 'Shoulder press', sets: [{ kg: 20, reps: 12, done: true }, { kg: 22.5, reps: 10, done: true }] }],
    note: 'Good form on the last set.' } });
  await as('ego_m1', 'workout_save', { p_gym: 'ego', p: { day: days(0), title: 'Legs',
    items: [{ exercise: 'Squat', sets: [{ kg: 80, reps: 8, done: true }, { kg: 90, reps: 5, done: true }] },
            { exercise: 'Leg press', sets: [{ kg: 150, reps: 12, done: true }] }] } });
  await as('ego_m2', 'trainer_link_request', { p_gym: 'ego', p_staff_id: st.islam.id });   // waits for Islam

  // ---- v1.2: Smart Manager style packages (durations in days), PT list, single items
  const P = async p => (await as('ego_owner', 'owner_upsert_package', { p_gym: 'ego', p })).id;
  const v2 = {};
  v2.month = await P({ name: 'Month', name_ar: 'شهر', days: 30, price: 600, category: 'Men', guest_passes: 1, freeze_days: 3, sort: 10 });
  v2.month_half = await P({ name: 'Month and a half', name_ar: 'شهر ونص', days: 45, price: 850, category: 'Men', guest_passes: 1, freeze_days: 5, extras: { inbody: 1 }, sort: 11 });
  v2.three = await P({ name: 'Three months', name_ar: 'تلات شهور', days: 90, price: 1500, category: 'Men', guest_passes: 2, freeze_days: 10, extras: { inbody: 1 }, sort: 12 });
  v2.six = await P({ name: 'Six months', name_ar: 'ست شهور', days: 180, price: 2700, category: 'Men', guest_passes: 4, freeze_days: 20, extras: { inbody: 2, steam: 2 }, sort: 13 });
  v2.year = await P({ name: 'Year', name_ar: 'سنة', days: 365, price: 4800, category: 'Men', guest_passes: 6, freeze_days: 30, extras: { inbody: 4, steam: 6 }, sort: 14 });
  v2.year_two = await P({ name: 'Year and two months', name_ar: 'سنة وشهرين', days: 425, price: 5400, category: 'Men', guest_passes: 8, freeze_days: 45, extras: { inbody: 4, steam: 8 }, sort: 15 });
  v2.women12 = await P({ name: 'Women month (12 visits)', name_ar: 'شهر سيدات ١٢ زيارة', days: 30, sessions: 12, price: 500, category: 'Women', sort: 16 });
  const PT = [[1, 1, 250], [4, 14, 900], [8, 28, 1200], [12, 42, 1600], [16, 56, 2000], [20, 84, 2300], [24, 98, 2500], [28, 105, 2800],
    [36, 112, 3500], [42, 119, 3900], [50, 126, 4500]];
  const pt = {};
  for (const [n, d, price] of PT) pt[n] = await P({ name: n === 1 ? '1 Session' : `${n} Sessions / ${d} days`, name_ar: n === 1 ? 'حصة واحدة' : `${n} حصة / ${d} يوم`,
    kind: 'pt', sessions: n, days: d, price, category: 'PT', sort: 100 + n });
  const dayPass = await P({ name: 'Day pass', name_ar: 'يوم واحد', kind: 'single', price: 100, category: 'Single', sort: 200 });
  await P({ name: 'InBody test', name_ar: 'قياس InBody', kind: 'single', price: 150, category: 'Single', sort: 201 });
  for (const k of ['m1', 'm3', 'm6', 'm12']) await as('ego_owner', 'owner_upsert_package', { p_gym: 'ego', p: { id: pk[k], active: false } });

  // ---- Smart Manager import: card codes for members 1-8, two card-only records with balances
  await as('ego_owner', 'owner_import_members', { p_gym: 'ego', p_rows: [
    ...rows.slice(0, 8).map((r, i) => ({ phone: r.phone, name: r.name, card_code: 'EGO-' + String(1001 + i) })),
    { name: 'Hamada Card Only', card_code: 'EGO-2001', package_name: 'Three months', starts: days(-20), balance_due: 500, notes: 'from Smart Manager' },
    { name: 'Sameh Card Only', card_code: 'EGO-2002', package_name: 'month', starts: days(-40), notes: 'from Smart Manager' }] });

  // ---- desk (Mariam): renewals with a balance, PT sales for Kareem and Islam, a freeze, a guest, a day pass
  const s2 = await as('ego_mariam', 'desk_snapshot', { p_gym: 'ego' });
  const no = n => s2.members.find(m => m.member_no === n).id;
  const ops2 = [
    op('renew', { membership_id: no(4), package_id: v2.three, amount: 1000, method: 'cash', due_date: days(7) }, 80),
    op('renew', { membership_id: no(18), package_id: v2.month, amount: 600, method: 'cash' }, 70),
    op('pt_sell', { membership_id: no(1), staff_id: st.kareem.id, package_id: pt[8], amount: 1200, method: 'cash', commission_pct: 40 }, 65),
    op('pt_sell', { membership_id: no(5), staff_id: st.islam.id, package_id: pt[12], amount: 800, method: 'instapay', commission_pct: 30, due_date: days(14) }, 60),
    op('pt_sell', { membership_id: no(6), staff_id: st.kareem.id, package_id: pt[4], amount: 900, method: 'cash', commission_pct: 40 }, 55),
    op('renew', { membership_id: no(5), package_id: v2.month, amount: 600, method: 'cash' }, 52),
    op('guest_visit', { membership_id: no(5), guest_name: 'Hany Friend', guest_phone: '01099990001' }, 50),
    op('sell_single', { package_id: dayPass, amount: 100, method: 'cash', name: 'Walk-in visitor' }, 40),
    op('renew', { membership_id: no(7), package_id: v2.three, amount: 1500, method: 'cash' }, 35),
    op('freeze', { membership_id: no(7), days: 7, note: 'travelling' }, 30),
  ];
  const r2 = await as('ego_mariam', 'desk_sync', { p_gym: 'ego', p_ops: ops2 });
  const bad2 = r2.results.filter(r => !r.ok);
  if (bad2.length) throw new Error('ego v1.2 desk ops refused ' + JSON.stringify(bad2));
  const ptKareem = r2.results[2].result.pt_sub_id;
  const ptOf = k => r2.results.find(r => r.result && r.result.trainer === k && r.result.pt_sub_id !== ptKareem);
  await as('ego_mariam', 'desk_sync', { p_gym: 'ego', p_ops: [op('pt_attend', { pt_sub_id: ptKareem }, 20), op('pt_attend', { pt_sub_id: ptOf('Islam Ragab').result.pt_sub_id }, 15)] });
  await as('ego_kareem', 'pt_attend_trainer', { p_pt_sub_id: ptOf('Kareem Fawzy').result.pt_sub_id });
  // the owner gives a discount (reception has no discount permission)
  await as('ego_owner', 'desk_sync', { p_gym: 'ego', p_ops: [op('renew', { membership_id: no(3), package_id: v2.month_half, amount: 750, discount: 100, method: 'cash' }, 10)] });
  // ---- v1.3: Assem joined the app, accepted reminders and offers, his membership ends in 3 days; a renewal history
  // (usually a few days late) and notices in his inbox: an old receipt and today's renew_soon
  await memberUser('ego_assem', '01200000050');
  await as('ego_owner', 'owner_import_members', { p_gym: 'ego', p_rows: [{ phone: '01200000050', name: 'Assem Sabry', gender: 'm',
    package_id: v2.month, starts: days(-27), ends: days(3) }] });
  const ja = await as('ego_assem', 'member_join', { p_slug: 'ego', p_name: 'Assem Sabry', p_gender: 'm', p_birth_year: 1997,
    p_notify_reminders: true, p_notify_offers: true });
  await as('ego_mariam', 'owner_decide_pending', { p_membership_id: ja.membership.id, p_ok: true });
  await as('ego_assem', 'me_set_lang', { p_lang: 'ar' });
  await as('ego_owner', 'owner_notices_set', { p_gym: 'ego', p: { winback: { offer: 'خصم 15% لو جددت الأسبوع ده' } } });
  const aid = ja.membership.id;
  await pool.query(`insert into renewals (gym_id, membership_id, prev_ends, new_starts, new_ends, late_days, amount, at)
    select m.gym_id, m.id, (current_date - x.back)::date, (current_date - x.back + x.late + 1)::date, (current_date - x.back + x.late + 31)::date,
           x.late, 600, now() - make_interval(days => x.back - x.late - 1)
    from memberships m, (values (120, 2), (90, 4), (60, -1), (30, 3)) x(back, late) where m.id = $1`, [aid]);
  await pool.query(`select rf_notice_put(m, g, 'renewed', 'seed-' || (current_date - 27)::text, jsonb_build_object('date', current_date + 3),
      now() - interval '27 days', false, false, 'sent') from memberships m join gyms g on g.id = m.gym_id where m.id = $1`, [aid]);
  const tc = await pool.connect();
  try {
    await tc.query(`select set_config('rf.now', ((rf_today(g.id)::timestamp + interval '17 hours 50 minutes') at time zone g.timezone)::text, false)
                    from gyms g where g.slug = 'ego'`);
    await tc.query('select rf_notify_tick()');
  } finally { await tc.query(`select set_config('rf.now', '', false)`); tc.release(); }
  await pool.query(`update notices set status = 'sent', sent_at = least(due_at, now()), due_at = least(due_at, now())
                    where membership_id = $1 and status = 'queued'`, [aid]);
  out.assem = { phone: '01200000050', id: aid };

  out.v12 = { cards: 'EGO-1001 .. EGO-1008 (members #1-#8), EGO-2001 / EGO-2002 (card only, no phone)', frozen: '#7 for 7 days',
    balances: '#4 owes 500, EGO-2001 owes 500 (imported), #5 owes 800 on PT', pt: 'Kareem: #1 (8 sessions), #6 (4 sessions); Islam: #5 (12 sessions, installments)' };
  return out;
}

function printEgo(o) {
  console.log('\nSeeded "Ego Gym" (Benha)  ->  member app http://localhost:54321/app/?g=ego   desk http://localhost:54321/app/desk/');
  console.log('\nOwner   ahmed@ego.test / ego12345');
  console.log('Staff (phone / PIN ' + PIN + '):');
  for (const [p, n, l] of o.staff) console.log('  ' + p.padEnd(12) + ' ' + n.padEnd(15) + ' ' + l);
  console.log('Members who joined (phone / PIN ' + PIN + '):');
  for (const [p, n, no, w] of o.members) console.log('  ' + p + '  ' + n.padEnd(20) + no.padEnd(5) + w);
  console.log('Pending identity claims (PIN ' + PIN + '), waiting for the desk:');
  for (const [p, n, no] of o.pending) console.log('  ' + p + '  ' + n.padEnd(20) + no);
  console.log('Expired, not joined: ' + o.expired.map(x => x[0] + ' ' + x[2]).join(', ') + '  (#16 and #17 were expired and renewed at the desk today)');
  console.log('Guests (PIN ' + PIN + '): ' + o.guests.map(x => x[0] + ' ' + x[1]).join(', '));
  console.log('Listed, not joined yet: 01200000022 .. 01200000040; added at the desk: 01200000041');
  if (o.assem) console.log('v1.3: Assem Sabry ' + o.assem.phone + ' (PIN ' + PIN + ') ends in 3 days, reminders and offers on, renewal history, notices in his inbox');
  if (o.v12) {
    console.log('v1.2: cards ' + o.v12.cards);
    console.log('      frozen ' + o.v12.frozen + '; balances ' + o.v12.balances);
    console.log('      PT ' + o.v12.pt + '. PT and membership lists as in Smart Manager (durations in days).');
  }
}

module.exports = { seedEgo, printEgo, staffToken, PIN };
