// Shared Refka client. One rule: every data call is rf.rpc(name, args). No table access from the front end.
// Requires supabase-js UMD (window.supabase) and app/config.js loaded first.
(function () {
  const cfg = window.REFKA_CONFIG;
  const sb = window.supabase.createClient(cfg.url, cfg.anon, { auth: { persistSession: true, autoRefreshToken: true } });
  class RfError extends Error { constructor(code, raw) { super(code); this.code = code; this.raw = raw; } }
  const codeOf = e => {
    if (e && (e.code === '42501' || e.code === 'PGRST301' || e.status === 401)) return 'not_auth';   // signed out or session ran out
    const m = (e && (e.message || e.error_description || e.msg)) || 'unknown';
    return /^[a-z_]+$/.test(m) ? m : 'unknown';
  };
  // Countries for phone numbers: Egypt built in, the full list from lib/countries.js once lib/region.js loads
  // (rf.setCountries). The default country is the gym's (rf.setCountry), remembered on this device.
  const LATIN = s => String(s == null ? '' : s).replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, c => c.charCodeAt(0) - 0x6F0);
  const CT = { EG: { code: 'EG', dial: '20', trunk: '0' } };
  let home = 'EG';
  try { const c = localStorage.getItem('rf_country'); if (/^[A-Z]{2}$/.test(c || '')) home = c; } catch (e) { /* private mode */ }
  const setCountries = list => { for (const c of list || []) if (c && c.code) CT[String(c.code).toUpperCase()] = c; };
  const setCountry = code => {
    code = String(code || '').toUpperCase(); if (!/^[A-Z]{2}$/.test(code)) return;
    home = code; try { localStorage.setItem('rf_country', code); } catch (e) { /* private mode */ }
  };
  // Mirrors SQL rf_phone(p, country) and lib/region.js phoneDigits: + or 00 = already international; otherwise one
  // leading trunk prefix is dropped and the dial code put in front. Egypt keeps the v1 rule exactly (01xxxxxxxxx).
  function phoneDigits(p, country) {
    const s = LATIN(p).trim();
    let d = s.replace(/[^\d]/g, '');
    if (!d) return '';
    const c = CT[String(country || home).toUpperCase()] || CT.EG;
    if (c.code === 'EG') { if (d.startsWith('00')) d = d.slice(2); return /^01\d{9}$/.test(d) ? '2' + d : d; }   // v1 rule, unchanged
    if (d.startsWith('00')) return d.slice(2);
    if (s.startsWith('+')) return d;
    if (c.trunk && d.startsWith(c.trunk)) d = d.slice(c.trunk.length);
    return c.dial + d;
  }
  const phoneEmail = (p, c) => 'p' + phoneDigits(p, c) + '@m.refka.tech';
  const validPhone = (p, c) => /^\d{10,15}$/.test(phoneDigits(p, c));
  const validPin = p => /^\d{6}$/.test(String(p || ''));
  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw new RfError(codeOf(error), error);
    return data;
  }
  async function wrapAuth(p) {
    const { data, error } = await p;
    if (error) {
      const m = (error.message || '').toLowerCase();
      const code = m.includes('already') ? 'account_exists' : m.includes('invalid') ? 'bad_login' : m.includes('rate') ? 'slow_down' : 'auth_failed';
      throw new RfError(code, error);
    }
    return data;
  }
  window.rf = {
    sb, rpc, RfError, phoneDigits, validPhone, validPin, setCountries, setCountry, country: () => home,
    session: async () => (await sb.auth.getSession()).data.session,
    signOut: () => sb.auth.signOut(),
    ownerSignUp: (email, password, name) => wrapAuth(sb.auth.signUp({ email, password, options: { data: { kind: 'owner', name } } })),
    ownerSignIn: (email, password) => wrapAuth(sb.auth.signInWithPassword({ email, password })),
    memberSignUp: (phone, pin, country) => wrapAuth(sb.auth.signUp({ email: phoneEmail(phone, country), password: String(pin), options: { data: { kind: 'member', phone: '+' + phoneDigits(phone, country) } } })),
    memberSignIn: (phone, pin, country) => wrapAuth(sb.auth.signInWithPassword({ email: phoneEmail(phone, country), password: String(pin) })),
  };
})();
