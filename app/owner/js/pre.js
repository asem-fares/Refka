// Runs before supabase-js. The password reset email sends the owner back to /app/owner/#reset with the
// login tokens added after it (#reset#access_token=...&type=recovery). supabase-js only reads a hash that
// starts with the tokens, so the "reset#" part is taken off here and remembered as a flag.
(function () {
  try {
    var h = location.hash || '';
    var m = /^#\/?reset(?:#|&|\?)(.*)$/.exec(h);
    if (m && /(access_token|error_description|error)=/.test(m[1])) {
      history.replaceState(null, '', location.pathname + location.search + '#' + m[1]);
      window.RF_OWNER_RECOVERY = true;
    } else if (/^#\/?reset$/.test(h) || /type=recovery/.test(h)) {
      window.RF_OWNER_RECOVERY = true;
    }
    if (/error_description=/.test(location.hash)) window.RF_OWNER_RECOVERY_ERR = true;
  } catch (e) { /* old browser: the reset screen still opens from #reset */ }
})();
