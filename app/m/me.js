// Me tab: profile, privacy, language, sign out.
import { localPhone } from '../lib/region.js';
import { t, lang, label, keyOf } from './i18n.js';
import { h, fill, icon, btn, tag, note, chips, field, act, toast, avatar, confirmSheet, shrinkImage, photoPicker } from './ui.js';
import { S, rf, screens, push, back, render, setTab, gymName, toggleLang, signOutToEntry, resetState } from './core.js';

function li(ic, title, sub, onclick, props) {
  return h('button', { type: 'button', class: 'li', onclick, ...(props || {}) }, h('span', { class: 'ic' }, icon(ic)),
    h('span', { class: 'grow' }, h('b', { style: { display: 'block' } }, title), sub ? h('span', { class: 'mu', style: { display: 'block' } }, sub) : null),
    h('span', { class: 'chev' }, icon('chev')));
}
const visLabel = p => (p.vis === 'all' ? t('pvAll', { g: gymName() }) : p.vis === 'gender' ? t('pvGender_' + (p.gender === 'f' ? 'f' : 'm')) : t('pvNone'));

screens.me = () => ({
  title: t('tabMe'),
  build(scr) {
    const p = S.profile;
    const tags = p ? [label('g_', p.goal), label('x_', p.level)].filter(Boolean) : [];
    const card = p
      ? h('section', { class: 'card center', id: 'mecard' }, avatar(p, 84), h('h2', { class: 'big' }, p.name),
        p.phone ? h('span', { class: 'mu ltr' }, localPhone(p.phone, (S.gym && S.gym.country) || (rf.country && rf.country()))) : null,
        p.bio ? h('p', { class: 'wrapany', dir: 'auto' }, p.bio) : null,
        tags.length ? h('div', { class: 'tags', style: { 'justify-content': 'center' } }, tags.map(x => tag(x, 'g'))) : null)
      : h('section', { class: 'card center', id: 'mecard' }, avatar({ name: (S.staff && S.staff.name) || '?' }, 84), h('h2', { class: 'big' }, (S.staff && S.staff.name) || t('tabMe')));
    fill(scr, card,
      p ? h('div', { class: 'card', style: { gap: '0', 'padding-block': '2px' } },
        li('edit', t('editProfile'), null, () => push('edit'), { id: 'li-edit' }),
        li('dumbbell', t('answersH'), t('answersSub'), () => push('answers'), { id: 'li-answers' }),
        li('shield', t('privacy'), visLabel(p), () => push('privacy'), { id: 'li-privacy' }),
        S.ms ? li('bell', t('meNotif'), t('meNotifSub'), () => push('notifications'), { id: 'li-notify' }) : null,
        li('gym', t('aboutGym', { g: gymName() }), null, () => setTab('gym'), { id: 'li-gym' })) : null,
      h('div', { class: 'card', style: { gap: '0', 'padding-block': '2px' } },
        li('globe', t('lang'), [t('langName'), lang() === 'ar' ? ' ← ' : ' → ', h('span', { lang: lang() === 'ar' ? 'en' : 'ar' }, t('otherLang'))], toggleLang, { id: 'li-lang' }),
        h('button', { type: 'button', class: 'li danger', id: 'li-out', onclick: () => confirmSheet({ title: t('signOutH'), text: t('signOutP'), yes: t('signOut'), danger: true, run: () => signOutToEntry() }) },
          h('span', { class: 'ic' }, icon('out')), h('b', { class: 'grow' }, t('signOut')))),
      p ? h('button', { type: 'button', class: 'linkb delb', id: 'li-delete', onclick: () => push('delete') }, icon('trash', 16), t('delAcc')) : null,
      h('div', { class: 'pw' }, t('powered')));
  },
});

// Delete my account: the whole confirmation happens on this page (no browser dialogs).
screens.delete = () => ({
  title: t('delAcc'),
  build(scr) {
    const box = h('div', { class: 'col errhost' });
    scr.appendChild(box);
    const what = ['delW1', 'delW2', 'delW3', 'delW4'];
    function first() {
      fill(box,
        h('section', { class: 'card warn' }, h('h3', null, t('delH')), h('p', { class: 'mu' }, t('delP', { g: gymName() })),
          h('ul', { class: 'bul' }, what.map(k => h('li', null, t(k, { g: gymName() }))))),
        note(t('delKeep', { g: gymName() })),
        h('div', { class: 'btns' }, btn(t('cancel'), back, 'sec'), btn(t('delNext'), second, 'danger', { id: 'delnext' })));
    }
    function second() {
      const go = btn(t('delGo'), () => act(go, async () => {
        await rf.rpc('delete_my_account', {});
        try { await rf.signOut(); } catch (e) { /* the account is gone already */ }
        resetState(); S.entry = { step: 'deleted' }; render();
      }), 'danger solid', { id: 'delgo' });
      fill(box,
        h('section', { class: 'card warn center', id: 'delconfirm' }, h('span', { class: 'bigic bad' }, icon('trash', 30)), h('h3', null, t('delSure')), h('p', { class: 'mu' }, t('delSureP'))),
        h('div', { class: 'btns' }, btn(t('delKeepBtn'), back, 'sec', { id: 'delcancel' }), go));
    }
    first();
  },
});

screens.edit = () => ({
  title: t('editProfile'),
  build(scr) {
    const p = S.profile;
    const st = { avatar: p.avatar || null, avatarDirty: false };
    const name = h('input', { class: 'in', type: 'text', maxlength: '60', autocomplete: 'name', value: p.name || '', name: 'name' });
    const bio = h('textarea', { class: 'in', rows: '2', maxlength: '300', placeholder: t('bioPh'), name: 'bio' }); bio.value = p.bio || '';
    const err = h('div', { class: 'err', role: 'alert' });
    const avBox = h('span', null);
    const paintAv = () => fill(avBox, avatar({ ...p, name: name.value || p.name, avatar: st.avatar }, 84));
    const picker = photoPicker(async f => {
      err.textContent = ''; pick.classList.add('busy');
      try { st.avatar = await shrinkImage(f, { max: 256, limit: 50000, square: true }); st.avatarDirty = true; paintAv(); paintRm(); } catch (e) { err.textContent = t('e_img'); }
      pick.classList.remove('busy');
    });
    picker.id = 'avatarfile';
    const pick = btn([icon('photo', 16), t('addPhoto')], () => picker.click(), 'sec sm');
    const rm = btn(t('rmPhoto'), () => { st.avatar = null; st.avatarDirty = true; paintAv(); paintRm(); }, 'ghost sm');
    const paintRm = () => { rm.classList.toggle('hidden', !st.avatar); pick.lastChild.textContent = st.avatar ? t('chPhoto') : t('addPhoto'); };
    paintAv(); paintRm();
    const save = btn(t('save'), null, 'wide', { type: 'submit', id: 'savebtn' });
    const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
      ev.preventDefault(); err.textContent = '';
      const n = name.value.replace(/\s+/g, ' ').trim();
      if (!n) { err.textContent = t('e_name'); name.focus(); return; }
      if (Array.from(n).length < 2) { err.textContent = t('e_nameShort'); name.focus(); return; }
      act(save, async () => {
        const patch = { name: n, bio: bio.value.trim() || null };
        if (st.avatarDirty) patch.avatar = st.avatar;
        S.profile = await rf.rpc('update_profile', { p_patch: patch });
        toast(t('savedT')); back();
      });
    } },
    h('div', { class: 'card center' }, avBox, h('div', { class: 'btns', style: { 'justify-content': 'center' } }, pick, rm), picker),
    field(t('nameL'), name), field(t('bioL'), bio),
    err, save);
    fill(scr, form);
  },
});

screens.privacy = () => ({
  title: t('privacy'),
  build(scr) {
    const box = h('div', { class: 'col errhost', id: 'privacy' });
    const g = gymName();
    const cross = !(S.gym && S.gym.settings && S.gym.settings.cross === false);
    const paint = () => {
      const p = S.profile, gk = p.gender === 'f' ? 'f' : 'm';
      const minor = new Date().getFullYear() - Number(p.birth_year) < 18;
      const opts = [
        ['all', t('pvAll', { g }), cross ? t('pvAllP', { g }) : t('pvAllP', { g }).split('. ')[0] + '. ' + t('pvAllPNoCross', { g })],
        ['gender', t('pvGender_' + gk), t('pvGenderP_' + gk, { g })],
        ['none', t('pvNone'), t('pvNoneP')],
      ];
      fill(box, h('div', { class: 'h2' }, t('pvSee')),
        opts.map(([v, title, text]) => {
          const sel = p.vis === v;
          const b = h('button', { type: 'button', class: 'card opt' + (sel ? ' sel' : ''), role: 'radio', 'aria-checked': sel ? 'true' : 'false', 'data-vis': v, onclick: () => {
            if (S.profile.vis === v) return;
            act(b, async () => { S.profile = await rf.rpc('update_profile', { p_patch: { vis: v } }); paint(); toast(t('savedT')); });
          } }, h('span', { class: 'rd' }), h('span', { class: 'grow' }, h('b', { style: { display: 'block' } }, title), h('span', { class: 'mu', style: { display: 'block' } }, text)));
          return b;
        }),
        note(t('pvReq'), 'lock'), minor ? note(t('pvMinor')) : null);
    };
    paint();
    scr.appendChild(box);
  },
});
export { lang };
