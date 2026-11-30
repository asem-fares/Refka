// Webcam in a sheet: QR scanning (jsQR) and member photos (resized JPEG under 60,000 characters).
// Test hook: window.__deskFakeCamera() may return a MediaStream (a canvas stream) instead of the webcam.
import { t } from './i18n.js';
import { h, sheet } from './ui.js';

async function getStream(facing) {
  if (window.__deskFakeCamera) return window.__deskFakeCamera();
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 } }, audio: false });
  throw Object.assign(new Error('nocam'), { name: 'NotSupportedError' });
}
const camErr = e => (e && e.name === 'NotAllowedError' ? t('cam_denied') : e && e.name === 'NotFoundError' ? t('cam_none') : t('cam_unsupported'));

/** Opens the camera and calls onCode(text) once a QR is read. */
export function scanSheet(onCode) {
  let stream = null, timer = null, stopped = false;
  const video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': t('ci_camera') });
  const canvas = h('canvas', { hidden: true });
  const msg = h('p', { class: 'muted', id: 'cam-msg', role: 'status' }, t('cam_wait'));
  const stop = () => { stopped = true; clearTimeout(timer); if (stream) stream.getTracks().forEach(x => x.stop()); stream = null; };
  const close = sheet(() => [h('h3', null, t('ci_camera')), h('div', { class: 'cam' }, video), canvas, msg], { name: 'camera', onClose: stop });
  (async () => {
    try {
      if (typeof window.jsQR !== 'function') throw Object.assign(new Error('nolib'), { name: 'NotSupportedError' });
      stream = await getStream('environment');
      if (stopped) return stop();
      video.srcObject = stream;
      await video.play().catch(() => {});
      msg.textContent = t('cam_hold');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const tick = () => {
        if (stopped) return;
        const w = video.videoWidth, hh = video.videoHeight;
        if (w && hh) {
          const sc = Math.min(1, 720 / Math.max(w, hh));
          canvas.width = Math.round(w * sc); canvas.height = Math.round(hh * sc);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
          if (r && r.data) { close(); onCode(r.data); return; }
        }
        timer = setTimeout(tick, 120);
      };
      tick();
    } catch (e) { msg.textContent = camErr(e); msg.className = 'err'; }
  })();
}

/** Square JPEG data URL, 320 px, under 60,000 characters (quality steps down until it fits). */
export function toPhoto(source, sw, sh) {
  const size = 320, cv = document.createElement('canvas'); cv.width = size; cv.height = size;
  const side = Math.min(sw, sh), sx = (sw - side) / 2, sy = (sh - side) / 2;
  const g = cv.getContext('2d'); g.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  for (const q of [0.82, 0.72, 0.62, 0.5, 0.4, 0.3]) { const d = cv.toDataURL('image/jpeg', q); if (d.length <= 60000) return d; }
  return null;
}

/** Take a photo. Resolves a data URL, or null when closed. */
export function photoSheet(title) {
  return new Promise(resolve => {
    let stream = null, stopped = false, done = false;
    const video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': title });
    const msg = h('p', { class: 'muted', role: 'status' }, t('cam_wait'));
    const prev = h('img', { class: 'photo-prev', alt: '', hidden: true });
    const stop = () => { stopped = true; if (stream) stream.getTracks().forEach(x => x.stop()); stream = null; };
    let shot = null;
    const snapBtn = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'snap', disabled: true }, t('ph_snap'));
    const useBtn = h('button', { type: 'button', class: 'btn ok big', 'data-act': 'use-photo', hidden: true }, t('ph_use'));
    const againBtn = h('button', { type: 'button', class: 'btn ghost big', hidden: true }, t('ph_again'));
    const close = sheet(() => [h('h3', null, title), h('div', { class: 'cam square' }, video, prev), msg, h('div', { class: 'row end' }, againBtn, snapBtn, useBtn)],
      { name: 'photo', onClose: () => { stop(); if (!done) resolve(null); } });
    snapBtn.addEventListener('click', () => {
      shot = toPhoto(video, video.videoWidth, video.videoHeight);
      if (!shot) { msg.textContent = t('ph_too_big'); return; }
      prev.src = shot; prev.hidden = false; video.hidden = true; snapBtn.hidden = true; useBtn.hidden = false; againBtn.hidden = false;
    });
    againBtn.addEventListener('click', () => { prev.hidden = true; video.hidden = false; snapBtn.hidden = false; useBtn.hidden = true; againBtn.hidden = true; });
    useBtn.addEventListener('click', () => { done = true; close(); resolve(shot); });
    (async () => {
      try {
        stream = await getStream('user');
        if (stopped) return stop();
        video.srcObject = stream; await video.play().catch(() => {});
        const ready = () => { if (video.videoWidth) { snapBtn.disabled = false; msg.textContent = t('ph_hint'); } else setTimeout(ready, 100); };
        ready();
      } catch (e) { msg.textContent = camErr(e); msg.className = 'err'; }
    })();
  });
}
