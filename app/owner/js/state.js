// Shared state for the owner console. The server is the source of truth; this is only a cache of the last answer.
const rf = window.rf;

// role: 'owner' (gyms.owner_id, the only admin) or 'staff' (a staff row with management permissions).
export const S = { session: null, gym: null, packages: [], counts: {}, needsCount: 0, role: null, perms: {}, staff: null, staffGyms: [] };

// v1 owner functions find the gym from the caller; for staff the gym is passed so a person on two teams is clear.
const GYM_ARG = ['owner_get_gym', 'owner_update_gym', 'owner_upsert_package', 'owner_import_members', 'owner_go_live', 'owner_home', 'owner_members', 'owner_scan',
  'owner_region_set', 'owner_notices_get', 'owner_notices_set', 'owner_notices_report'];
export async function rpc(name, args) {
  if (S.role === 'staff' && S.gym && GYM_ARG.includes(name) && !(args && 'p_gym' in args)) args = Object.assign({}, args, { p_gym: S.gym.id });
  try { return await rf.rpc(name, args); }
  catch (e) { if (e && e.code === 'not_auth') window.dispatchEvent(new Event('rf-owner-signedout')); throw e; }
}

const sortPk = list => (list || []).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.months - b.months);

/** Load the owner's gym. Returns the gym or null when he has none yet. */
export async function loadGym() {
  if (S.role === 'staff') return S.gym;
  const r = await rf.rpc('owner_get_gym');   // not_auth here is handled by the caller
  if (!r || !r.gym) { S.gym = null; S.packages = []; S.counts = {}; return null; }
  S.gym = r.gym; setGym({});
  S.packages = sortPk(r.packages);
  S.counts = r.counts || {};
  return S.gym;
}

// Permissions that open the console. desk, expenses and train belong to the desk and the member app.
export const MANAGE = ['members', 'money', 'staff', 'attendance', 'settings'];
export const PERMS = ['desk', 'expenses', 'discount', 'refund', 'money', 'members', 'staff', 'attendance', 'settings', 'train'];
// v1.2 flags: sent only when switched on, so a backend that does not know them yet still accepts the rest.
export const NEW_PERMS = ['discount', 'refund'];

/** Staff sign in: staff_me() lists the gyms this person works at. The first one with a management permission is used. */
export async function loadStaff() {
  const list = (await rf.rpc('staff_me')) || [];
  S.staffGyms = (Array.isArray(list) ? list : (list.gyms || [])).filter(x => x && !x.is_owner);
  const pick = S.staffGyms.find(x => x.perms && MANAGE.some(p => x.perms[p])) || S.staffGyms[0] || null;
  S.staff = pick;
  S.perms = (pick && pick.perms) || {};
  S.gym = pick && pick.gym ? pick.gym : null;
  S.packages = sortPk(S.gym && S.gym.packages);
  S.counts = (pick && pick.counts) || {};
  if (S.gym && MANAGE.some(p => S.perms[p])) {
    // the full gym (packages for accepting a guest, member counts) for this staff member's gym
    const r = await rf.rpc('owner_get_gym', { p_gym: S.gym.id });
    if (r && r.gym) { S.gym = r.gym; S.packages = sortPk(r.packages); S.counts = r.counts || {}; if (r.perms) S.perms = r.perms; }
  }
  return pick;
}

/** Can the signed-in person use this part of the console? The owner can use everything. */
export const can = p => S.role === 'owner' || !!(S.perms && S.perms[p]);
export const canManage = () => S.role === 'owner' || MANAGE.some(p => can(p));

export function setGym(g) {
  if (g && g.id) S.gym = Object.assign({}, S.gym, g);
  if (S.gym && S.gym.country && rf && rf.setCountry) rf.setCountry(S.gym.country);   // phone numbers typed here follow the gym
  return S.gym;
}

export const memberLink = () => location.origin + '/app/?g=' + encodeURIComponent(S.gym ? S.gym.slug : '');
// Outside Egypt the link carries the gym's country, so the first sign-in at a new desk already shows the right phone code.
export const deskLink = () => location.origin + '/app/desk/' + (S.gym && S.gym.country && S.gym.country !== 'EG' ? '?country=' + encodeURIComponent(S.gym.country) : '');
export const linkPrefix = () => location.host + '/app/?g=';

export const brandOf = g => Object.assign({ primary: '#0D6B6E', accent: '#B07A1F', logo: null }, (g && g.brand) || {});
export const payOf = g => Object.assign({ cash: false }, (g && g.pay) || {});
export const settingsOf = g => Object.assign({ cross: true, posts: 'all' }, (g && g.settings) || {});
export const geoOf = g => Object.assign({ lat: null, lng: null, radius_m: 120 }, (g && g.geo) || {});
export const hasPay = g => { const p = payOf(g); return !!(p.instapay || p.wallet || p.cash); };
export const activePackages = () => S.packages.filter(p => p.active !== false);

// Small per browser memory (wizard step, language). Never holds gym data.
export const mem = {
  get(k) { try { return localStorage.getItem('rf_owner_' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('rf_owner_' + k, v); } catch (e) { /* private mode */ } },
  del(k) { try { localStorage.removeItem('rf_owner_' + k); } catch (e) { /* private mode */ } },
};
