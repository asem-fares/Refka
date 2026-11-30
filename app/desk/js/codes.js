// Offline code checks for the desk (CONTRACT-v1.1 section 3 and 4). Pure functions on WebCrypto, so the same
// file runs in the browser and in Node (tests/codes.test.js compares it with the SQL functions).
//   day_key = hmac_sha256(qr_secret, 'day:' || YYYY-MM-DD)            (given to the desk as hex in desk_snapshot)
//   member  : rf2.<membership_id>.<bucket60>.<sig>   sig = first 16 bytes hex of hmac_sha256(day_key, id || ':' || bucket)
//   code    : 6 digits = first 4 bytes of sig as uint32 (big endian) mod 1,000,000, zero padded
//   staff   : stf.<bucket30>.<sig>                    sig = first 16 bytes hex of hmac_sha256(day_key, 'stf:' || bucket)
const subtle = (globalThis.crypto && globalThis.crypto.subtle) || null;
const enc = new TextEncoder();

export const hasCrypto = () => !!subtle;

export function hexToBytes(hex) {
  const s = String(hex || '').trim().toLowerCase();
  if (!/^([0-9a-f]{2})+$/.test(s)) throw new Error('bad_hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
export const bytesToHex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

const keyCache = new Map();   // day key hex -> CryptoKey
async function keyFor(hex) {
  let k = keyCache.get(hex);
  if (!k) {
    k = subtle.importKey('raw', hexToBytes(hex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(hex, k);
    if (keyCache.size > 16) keyCache.delete(keyCache.keys().next().value);
  }
  return k;
}
async function hmacHex(keyHex, msg, nBytes) {
  const sig = new Uint8Array(await subtle.sign('HMAC', await keyFor(keyHex), enc.encode(msg)));
  return bytesToHex(sig.subarray(0, nBytes));
}

/** The gym's time zone (CONTRACT-v1.3 1.2): day keys and code buckets follow the gym's calendar day. Set from the
 *  snapshot; Egypt's zone until the desk knows its gym. */
let ZONE = 'Africa/Cairo';
const fmts = new Map();
export function setZone(tz) {
  if (!tz || tz === ZONE) return ZONE;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); ZONE = tz; } catch (e) { /* unknown zone: keep the last good one */ }
  return ZONE;
}
export const zone = () => ZONE;
/** Calendar day (YYYY-MM-DD) of an epoch in milliseconds, in a zone (default: the gym's). */
export function gymDay(ms, tz) {
  const z = tz || ZONE;
  let f = fmts.get(z);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }); fmts.set(z, f); }
  const p = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}

export const bucket60 = ms => Math.floor(ms / 60000);
export const bucket30 = ms => Math.floor(ms / 30000);

export const memberSig = (dayKey, membershipId, bucket) => hmacHex(dayKey, String(membershipId) + ':' + bucket, 16);
export function codeFromSig(sigHex) {
  const n = parseInt(String(sigHex).slice(0, 8), 16) >>> 0;
  return String(n % 1000000).padStart(6, '0');
}
export const staffSig = (dayKey, bucket) => hmacHex(dayKey, 'stf:' + bucket, 16);

/** Day key for the gym's day of this bucket start, or null if the desk does not have it cached. */
export function keyForBucket(dayKeys, bucket, seconds, tz) {
  const day = gymDay(bucket * seconds * 1000, tz);
  const k = (dayKeys || []).find(d => d && d.day === day);
  return k ? k.key : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check a scanned member token. now = corrected epoch ms.
 * Returns {ok:true, membership_id, bucket} or {ok:false, why:'format'|'old'|'nokey'|'sig'}.
 */
export async function checkMemberToken(token, dayKeys, now, tz) {
  const p = String(token || '').trim().split('.');
  if (p.length !== 4 || p[0] !== 'rf2' || !UUID.test(p[1]) || !/^\d{1,12}$/.test(p[2]) || !/^[0-9a-f]{32}$/i.test(p[3])) return { ok: false, why: 'format' };
  const b = Number(p[2]), cur = bucket60(now);
  if (b !== cur && b !== cur - 1) return { ok: false, why: b > cur ? 'sig' : 'old' };
  const key = keyForBucket(dayKeys, b, 60, tz);
  if (!key) return { ok: false, why: 'nokey' };
  const sig = await memberSig(key, p[1].toLowerCase(), b);
  if (sig !== p[3].toLowerCase()) return { ok: false, why: 'sig' };
  return { ok: true, membership_id: p[1].toLowerCase(), bucket: b };
}

/**
 * Find which member owns a 6 digit code (current or previous minute). members: [{id}].
 * Returns {ok:true, membership_id} or {ok:false, why:'nokey'|'none'|'many'}.
 */
export async function findByCode(code, members, dayKeys, now, tz) {
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c)) return { ok: false, why: 'none' };
  const cur = bucket60(now), hits = new Set(); let haveKey = false;
  for (const b of [cur, cur - 1]) {
    const key = keyForBucket(dayKeys, b, 60, tz);
    if (!key) continue;
    haveKey = true;
    const sigs = await Promise.all(members.map(m => memberSig(key, m.id, b)));
    sigs.forEach((s, i) => { if (codeFromSig(s) === c) hits.add(members[i].id); });
  }
  if (!haveKey) return { ok: false, why: 'nokey' };
  if (hits.size === 1) return { ok: true, membership_id: [...hits][0] };
  return { ok: false, why: hits.size ? 'many' : 'none' };
}

/** Staff attendance token for this moment, or null without a cached key. */
export async function staffToken(dayKeys, now, tz) {
  const b = bucket30(now);
  const key = keyForBucket(dayKeys, b, 30, tz);
  if (!key) return null;
  return { token: 'stf.' + b + '.' + (await staffSig(key, b)), bucket: b, expMs: (b + 1) * 30000 };
}
