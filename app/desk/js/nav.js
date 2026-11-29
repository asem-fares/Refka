// Hash routes for the desk screens: #/checkin, #/members, #/money, #/staff, #/needs.
let renderFn = () => {};
export const setRenderer = f => { renderFn = f; };
export const route = () => (location.hash.replace(/^#\/?/, '').split('/')[0] || 'checkin');
export const go = r => { if (route() === r) renderFn(); else location.hash = '#/' + r; };
