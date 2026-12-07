// Staff code: a rotating QR (30 s) that staff scan with their own phone camera to clock in or out.
// The token is made here from the cached day key, so the code keeps working offline.
// The desk can mark only staff without a login (cleaners). Staff with a login must scan: that is the anti-abuse rule.
import { t } from './i18n.js';
import { h, fill, icon, qrSvg, toast, undoBar, fmtTime, initial } from './ui.js';
import { lang } from './i18n.js';
import { D, addOp, undoOp, now, onChange } from './core.js';
import { staffToken } from './codes.js';
import { staffList } from './model.js';

const roleOf = s => (lang() === 'ar' ? s.role_label_ar || s.role_label : s.role_label || s.role_label_ar) || '';
export const clockUrl = (slug, token) => location.origin + '/app/clock/?g=' + encodeURIComponent(slug) + '&t=' + encodeURIComponent(token);

export function staffScreen(main) {
  const qrBox = h('div', { class: 'qrbig', id: 'staff-qr' });
  const count = h('b', { class: 'cd ltr', id: 'staff-cd' });
  const bar = h('i');
  const meter = h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 30 }, bar);
  const side = h('aside', { class: 'card staff-side', id: 'staff-side' });
  const full = h('button', { type: 'button', class: 'btn ghost', 'data-act': 'fullscreen', onclick: () => {
    const el = document.querySelector('.staffcode');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {});
  } }, icon('full'), t('sc_full'));
  let lastBucket = null, timer = null;

  async function tick() {
    const n = now();
    const tk = await staffToken((D.snap && D.snap.day_keys) || [], n).catch(() => null);
    if (!tk) {
      if (lastBucket !== 'none') { lastBucket = 'none'; fill(qrBox, h('div', { class: 'notice warn', id: 'sc-nokey' }, t('sc_nokey'))); }
      fill(count, ''); bar.style.width = '0';
    } else {
      if (tk.bucket !== lastBucket) {
        lastBucket = tk.bucket;
        const url = clockUrl(D.gym.slug, tk.token);
        const svg = qrSvg(url);
        fill(qrBox, svg || h('p', { class: 'err' }, t('sc_noqr')));
        qrBox.setAttribute('data-token', tk.token);
        qrBox.setAttribute('data-url', url);
      }
      const left = Math.max(0, Math.ceil((tk.expMs - n) / 1000));
      count.textContent = String(left);
      bar.style.width = Math.round(left / 30 * 100) + '%';
      meter.setAttribute('aria-valuenow', String(left));
    }
    timer = setTimeout(tick, 250);
  }

  const paintSide = () => {
    const list = staffList().filter(s => s.active !== false);
    const inNow = list.filter(s => s.in), cleaners = list.filter(s => s.needs_login === false);
    fill(side,
      h('div', { class: 'hd' }, h('h3', null, t('sc_in_now')), h('b', { class: 'count', id: 'in-count' }, String(inNow.length))),
      inNow.length ? h('ul', { class: 'people', id: 'in-now' }, inNow.map(s => h('li', { 'data-staff': s.id },
        h('span', { class: 'av' }, initial(s.name)), h('span', { class: 'tx' }, h('b', null, s.name), h('small', null, roleOf(s) + (s.since ? '  ·  ' + t('sc_since', { t: fmtTime(s.since) }) : ''))),
        s._local ? h('span', { class: 'pill todo' }, t('waiting')) : null)))
        : h('p', { class: 'muted' }, t('sc_nobody')),
      h('h3', { class: 'mt' }, t('sc_mark_t')),
      h('p', { class: 'muted' }, t('sc_mark_l')),
      cleaners.length ? h('ul', { class: 'people', id: 'cleaners' }, cleaners.map(s => h('li', { 'data-staff': s.id },
        h('span', { class: 'av' }, initial(s.name)), h('span', { class: 'tx' }, h('b', null, s.name), h('small', null, s.in ? t('sc_is_in') : t('sc_is_out'))),
        h('button', { type: 'button', class: 'btn ' + (s.in ? 'ghost' : 'ok'), 'data-act': s.in ? 'mark-out' : 'mark-in', onclick: () => mark(s, s.in ? 'out' : 'in') }, s.in ? t('sc_out') : t('sc_in')))))
        : h('p', { class: 'muted' }, t('sc_no_cleaners')));
  };
  async function mark(s, kind) {
    if (s.needs_login !== false) { toast(t('err_desk_staff_login'), 'bad'); return; }
    const op = await addOp('staff_mark', { staff_id: s.id, kind });
    undoBar(t(kind === 'in' ? 'sc_marked_in' : 'sc_marked_out', { name: s.name }), 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
  }

  fill(main, h('div', { class: 'staffcode' },
    h('section', { class: 'sc-main' },
      h('div', { class: 'sc-hd' }, h('h2', null, t('sc_title')), h('div', { class: 'sp' }), full),
      h('p', { class: 'sc-explain', id: 'sc-explain' }, t('sc_explain')),
      qrBox,
      h('div', { class: 'sc-count' }, h('span', null, t('sc_new_in')), ' ', count, ' ', h('span', null, t('sc_seconds'))), meter,
      h('ol', { class: 'steps' }, h('li', null, t('sc_step1')), h('li', null, t('sc_step2')), h('li', null, t('sc_step3')))),
    side));
  paintSide();
  tick();
  const off = onChange(paintSide);
  return () => { clearTimeout(timer); off(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
}
