// Refka member app: entry point. Screens register themselves on import.
import './home.js';
import './social.js';
import './me.js';
import './gym.js';
import './onboard.js';
import './train.js';
import './staff.js';
import { boot } from './entry.js';
import { registerSW, watchOnline } from './pwa.js';
import { S, render } from './core.js';

if (!window.rf) {
  // The Supabase client or config did not load (offline, blocked CDN). Say so in both languages instead of a blank page.
  const p = document.createElement('p');
  p.style.cssText = 'padding:24px;text-align:center';
  p.textContent = 'Could not load the app. Check your internet and open the link again. · معرفناش نحمّل التطبيق. راجع النت وافتح اللينك تاني.';
  const r = document.getElementById('root'); r.textContent = ''; r.appendChild(p);
} else {
  boot();
  watchOnline(() => { if (S.entry && S.entry.step === 'fail') boot(); else if (S.mode === 'app' && !S.stack.length) render(); });
  registerSW('sw.js', './');
}
