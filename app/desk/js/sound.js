// Check-in sounds: a soft two-note chime for "come in", a low double tone for expired / frozen / no visits.
// Muted state is a per-desk preference (localStorage). Fails silently without audio.
const KEY = 'rf_desk_mute';
let actx = null;
export const muted = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
export function setMuted(v) { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) { /* private mode */ } }
function note(freq, start, len, type, vol) {
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.value = freq;
  const t0 = actx.currentTime + start;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
  o.connect(g); g.connect(actx.destination); o.start(t0); o.stop(t0 + len + 0.02);
}
/** kind: 'ok' | 'bad' | 'warn' */
export function play(kind) {
  if (muted()) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    if (kind === 'ok') { note(1046.5, 0, 0.16, 'sine', 0.12); note(1318.5, 0.11, 0.24, 'sine', 0.1); }
    else if (kind === 'warn') note(659.3, 0, 0.22, 'triangle', 0.1);
    else { note(196, 0, 0.18, 'square', 0.05); note(174.6, 0.22, 0.28, 'square', 0.05); }
  } catch (e) { /* no audio */ }
}
