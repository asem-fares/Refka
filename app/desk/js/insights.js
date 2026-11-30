// Desk insights for the receptionist: today's peak hours, members whose membership ends this week and members who
// stopped coming (click to chat on WhatsApp), birthdays today. Nothing about money beyond today.
import { t, lang } from './i18n.js';
import { h, fill, icon, fmtDate, fmtDateTime, nameOf, debounce } from './ui.js';
import { D, onChange, now } from './core.js';
import { hourly, expiringSoon, stoppedComing, birthdaysToday, daysLeft } from './model.js';
import { memberSheet } from './members.js';
import { avatar } from './checkin.js';

const SVG = 'http://www.w3.org/2000/svg';
const mk = (tag, a, txt) => { const e = document.createElementNS(SVG, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
const digits = p => String(p || '').replace(/\D/g, '');
export const waLink = (phone, text) => 'https://wa.me/' + digits(phone) + '?text=' + encodeURIComponent(text);

/** 24 bars, peak highlighted, the current hour marked. Hours run left to right in both languages. */
export function peakChart(data) {
  const W = 720, H = 190, pad = 26, bw = (W - pad * 2) / 24, max = Math.max(1, ...data);
  const peak = data.indexOf(Math.max(...data));
  const hourNow = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Cairo' }).format(new Date(now())));
  const total = data.reduce((a, b) => a + b, 0);
  const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart', 'aria-label': total ? t('in_peak_aria', { h: String(peak).padStart(2, '0') + ':00', n: data[peak], t: total }) : t('in_peak_none'), direction: 'ltr' });
  for (let i = 0; i <= 2; i++) { const y = pad + (H - pad * 2) * i / 2; svg.appendChild(mk('line', { x1: pad, x2: W - pad, y1: y, y2: y, class: 'grid' })); }
  data.forEach((n, i) => {
    const bh = (H - pad * 2) * n / max, x = pad + i * bw + 2, y = H - pad - bh;
    const r = mk('rect', { x, y, width: bw - 4, height: Math.max(bh, n ? 2 : 0), rx: 3, class: 'bar' + (i === peak && n ? ' peak' : '') + (i === hourNow ? ' now' : '') });
    r.appendChild(mk('title', {}, String(i).padStart(2, '0') + ':00  ' + n));
    svg.appendChild(r);
    if (n && (i === peak || n === max)) svg.appendChild(mk('text', { x: x + (bw - 4) / 2, y: y - 6, class: 'val', 'text-anchor': 'middle' }, String(n)));
    if (i % 3 === 0) svg.appendChild(mk('text', { x: x + (bw - 4) / 2, y: H - 8, class: 'ax', 'text-anchor': 'middle' }, String(i).padStart(2, '0')));
  });
  svg.appendChild(mk('line', { x1: pad + hourNow * bw + bw / 2, x2: pad + hourNow * bw + bw / 2, y1: pad - 8, y2: H - pad, class: 'nowline' }));
  return svg;
}

function personRow(m, extra, msg) {
  return h('li', { 'data-member': m.id }, avatar(m),
    h('button', { type: 'button', class: 'tx lnk', onclick: () => memberSheet(m.id) }, h('b', null, m.name), h('small', null, extra)),
    m.phone ? h('a', { class: 'btn wa sm', href: waLink(m.phone, msg), target: '_blank', rel: 'noopener noreferrer', 'data-act': 'whatsapp', 'aria-label': t('wa_aria', { name: m.name }) }, icon('chat'), t('wa')) : null);
}

export function insightsScreen(main) {
  const chart = h('div', { class: 'chartbox', id: 'peak' });
  const exp = h('ul', { class: 'people big', id: 'expiring' });
  const gone = h('ul', { class: 'people big', id: 'stopped' });
  const bday = h('ul', { class: 'people big', id: 'birthdays' });
  const gym = () => nameOf(D.gym);
  const paint = () => {
    const data = hourly(), total = data.reduce((a, b) => a + b, 0), peak = data.indexOf(Math.max(...data));
    fill(chart, peakChart(data), h('p', { class: 'muted' }, total ? t('in_peak_txt', { h: String(peak).padStart(2, '0') + ':00', n: data[peak], t: total }) : t('in_peak_none')));
    const e = expiringSoon(7);
    fill(exp, e.length ? e.slice(0, 50).map(m => personRow(m, t('in_ends', { d: fmtDate(m.ends), n: daysLeft(m.ends) }), t('wa_expiring', { name: m.name.split(' ')[0], g: gym(), d: fmtDate(m.ends) })))
      : h('li', { class: 'muted' }, t('in_exp_none')));
    const g = stoppedComing(14);
    fill(gone, g.length ? g.slice(0, 50).map(m => personRow(m, m.last_checkin ? t('in_last', { d: fmtDateTime(m.last_checkin) }) : t('in_never'), t('wa_miss', { name: m.name.split(' ')[0], g: gym() })))
      : h('li', { class: 'muted' }, D.snap && D.snap.members && D.snap.members.some(m => 'last_checkin' in m) ? t('in_gone_none') : t('in_gone_nodata')));
    const b = birthdaysToday();
    fill(bday, b.length ? b.map(m => personRow(m, t('in_bday'), t('wa_bday', { name: m.name.split(' ')[0], g: gym() }))) : h('li', { class: 'muted' }, t('in_bday_none')));
  };
  fill(main, h('div', { class: 'page insights' },
    h('div', { class: 'page-hd' }, h('h2', null, t('nav_insights')), h('span', { class: 'muted' }, t('in_sub'))),
    h('section', { class: 'card', 'aria-labelledby': 'in-peak' }, h('h3', { id: 'in-peak' }, t('in_peak')), chart),
    h('div', { class: 'cols2' },
      h('section', { class: 'card', 'aria-labelledby': 'in-exp' }, h('h3', { id: 'in-exp' }, t('in_exp')), h('p', { class: 'muted' }, t('in_exp_h')), exp),
      h('section', { class: 'card', 'aria-labelledby': 'in-gone' }, h('h3', { id: 'in-gone' }, t('in_gone')), h('p', { class: 'muted' }, t('in_gone_h')), gone)),
    h('section', { class: 'card', 'aria-labelledby': 'in-bday' }, h('h3', { id: 'in-bday' }, t('in_bday_t')), bday)));
  paint();
  return onChange(debounce(paint, 300));
}
export { lang };
