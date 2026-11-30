// v1.1 calls in one place (CONTRACT-v1.1.md sections 2, 4, 5, 8), plus small readers that accept the
// shapes the contract leaves open (a number or {in, out}, a list or a map).
import { S, rpc } from './state.js';

const G = () => (S.gym ? S.gym.id : null);

export const A = {
  money: (from, to) => rpc('owner_money', { p_gym: G(), p_from: from, p_to: to }),
  staffList: () => rpc('staff_list', { p_gym: G() }),
  staffUpsert: p => rpc('staff_upsert', { p_gym: G(), p }),
  staffRemove: id => rpc('staff_remove', { p_id: id }),
  staffResetDevice: id => rpc('staff_reset_device', { p_id: id }),
  staffResetPin: id => rpc('desk_reset_pin', { p_gym: G(), p_staff_id: id }),
  // "This is their new phone": staff_reset_device moves the waiting device to the staff row.
  approveDevice: n => rpc('staff_reset_device', { p_id: n.staff_id || n.id }),
  attToday: () => rpc('attendance_today', { p_gym: G() }),
  attReport: (from, to) => rpc('attendance_report', { p_gym: G(), p_from: from, p_to: to }),
  attEdit: (id, patch) => rpc('attendance_edit', { p_gym: G(), p: Object.assign({ id }, patch) }),
  decideClaim: (id, ok) => rpc('owner_decide_pending', { p_membership_id: id, p_ok: ok }),
  saveGeo: geo => rpc('owner_update_gym', { p_patch: { geo } }),
};

/** A money figure: a plain number, or {in, out, net}. */
export const amt = v => (v == null ? 0 : typeof v === 'number' ? v : typeof v === 'string' ? Number(v) || 0 : Number(v.net ?? v.total ?? v.amount ?? ((v.in || 0) - (v.out || 0))) || 0);
export const amtIn = v => (v == null ? 0 : typeof v === 'object' ? Number(v.in ?? v.total ?? v.amount ?? 0) || 0 : Number(v) || 0);
export const amtOut = v => (v && typeof v === 'object' ? Number(v.out || 0) || 0 : 0);

/** {cash: 100} or {cash: {in, out}} or [{method, in, out}] into [{key, in, out}]. */
export function pairs(x, keyName) {
  if (!x) return [];
  if (Array.isArray(x)) return x.map(r => ({ key: r[keyName] ?? r.key ?? r.name ?? '', name: r.name, in: Number(r.in ?? r.amount ?? 0) || 0, out: Number(r.out || 0) || 0, n: r.n ?? r.count }));
  return Object.keys(x).map(k => ({ key: k, in: amtIn(x[k]), out: amtOut(x[k]) }));
}

/** A shift in the contract format: one block or a list of {days:[0..6], start:'HH:MM', end:'HH:MM'}. */
export function shiftBlocks(s) {
  if (!s) return [];
  const list = Array.isArray(s) ? s : Array.isArray(s.blocks) ? s.blocks : [s];
  return list.filter(b => b && Array.isArray(b.days)).map(b => ({ days: b.days.map(Number).filter(d => d >= 0 && d <= 6), start: String(b.start || ''), end: String(b.end || '') }));
}
