# Refka owner setup v1.4: review

I ran 5 full journeys: EN/EGO 390, AR/Bella 390, EN/Atlas 390, EN/Iron 1366, AR/Flex 1366. I also ran probes on Staff and Settings. Screenshots are in `/home/claude/work/review/shots/`, and the scripts are `journey.js`, `probe.js` and `q.js`. Nothing in the repo was changed.

## Critical

**C1. "Use the gym's shifts" silently wipes a staff member's shift.**
- Where: `app/owner/js/hours.js:228-241`.
- What is wrong: in custom mode, tapping the switch sets `picked=[]`, and `value()` then returns `[]`. Save stores `shift: null` with no warning.
- Repro: edit Mona (shift 06:00-15:00). In Settings, move Morning to 08:00. Open Mona: she is now in "Block 1" custom mode (`probe-en-04-staff-edit-orphan.png`). Tap "Use the gym's shifts", then Save. `staff_list` now returns `["Mona Desk", null]`.
- Fix: when switching, pre-pick the closest gym shift. Block saving with nothing picked (`e_pick_shift`), or keep the old blocks.

**C2. Staff are orphaned when the owner edits a gym shift.**
- Where: `hours.js:206`, `staff.js:37-45`. Staff are matched to gym shifts by start/end time only.
- What is wrong: after any change to a shift's times, every staff member on that shift silently becomes "custom" and keeps the old hours. The owner thinks he moved the whole Morning team. Nothing tells him he didn't.
- Repro: the same steps as C1, then look at the Staff list (`probe-en-03-*`).
- Fix: give shifts a stable `id` and store `shift_id` on the staff member. Or, on save, offer: "3 people are on Morning: move them to 08:00-15:00 too?"

## Major

**M1. Suggested shifts don't follow changes to the opening hours.**
- Where: `hours.js:56-57`. The time `change` handlers never call `opts.onChange`; only day toggles do.
- Repro: on step 3, set the hours to 8 AM-11 PM. The shifts stay 06:00-15:00 / 15:00-24:00 (logged in every run; `en-ego_black-390-06-hours-women.png`). This is the default path for almost every owner.
- Fix: call `onChange` in both time handlers.

**M2. Hours, women-only hours and "who trains here" are collected but used nowhere.**
- Where: grep of `app/m`, `app/desk`, `lib`. Only the owner console reads `settings.hours`.
- What is wrong: members don't see opening hours. The desk doesn't warn when a man checks in during women's hours. This is a whole step of effort for an older owner with nothing visible in return.
- Fix: show hours and the next women-only session on the member home and join page. Add a desk banner during women's hours. Until then, cut the step to hours plus shifts.

**M3. Old gyms can have their brand changed by opening and saving the look screen.**
- Where: `parts.js:304-311`. Found by reading the code, not reproduced.
- What is wrong: `save()` always writes `theme:'gym'`. A pre-1.4 gym with `theme:'auto'` and a muted primary (black, grey) shows Refka teal today. After one save it flips to black buttons. The `same` check also fails (`look` was null), so it always saves.
- Fix: keep the saved `theme` when `look==='custom'` and nothing was touched. Skip saving when `!touched()`.

**M4. Wide wordmark logos become unreadable.**
- Where: `parts.js cleanLogo`. Screenshot: `en-iron_mono_wide-1366-03-look-logo.png`.
- What is wrong: a 4:1 wordmark is fitted into a 256px square. In the 44px tile, "IRON HOUSE" is a speck.
- Fix: keep a separate wide logo for the hero, or ask whether there is a "symbol only" version. At minimum, warn when the aspect ratio is over 2.5:1.

**M5. The quick team list is a dead end.**
- Where: `team.js:37`. Rows have the `navrow` look but no handler.
- What is wrong: a typo or a wrong role can't be fixed or removed in the wizard. On top of that, the success toast covers "Continue" (`en-ego_black-390-10-team-added.png`).
- Fix: tapping a row opens the staff editor sheet (edit or remove). Move the toast up.

**M6. The shift and day chips are misaligned and the selected state is weak.**
- Where: `owner.css:502` sets `#shift-pick .chip{align-items:baseline}`, so the labels stick to the top border (`probe-en-07-after-save.png`, team step).
- What is wrong: selected vs unselected days is pale teal vs white, with no check mark (`probe-days-off.png`). That is hard for older eyes. At 390px, "Fri" wraps alone onto a second line.
- Fix: `align-items:center`; a solid accent fill with white text when selected; 7 equal columns in a grid.

**M7. The look preview hides the accent and sits below the fold on desktop.**
- Packages come at step 4, so the preview row says "Your packages show here" with no price. The accent colour is never shown to the owner.
- At 1366x768 the page is a 560px column and the big preview starts at about y=1000.
- Four near-duplicate mini previews plus one big preview is a lot of repetition.
- Fix: use a sample price ("EGP 500") in the accent colour. On wide screens, put the looks on the left and a sticky preview on the right.

## Minor

1. **Removing or changing the logo resets the look.** `pickBest()` discards a custom or noir choice; after removal it jumps to Refka teal (`probe-en-10`). Keep the choice unless the owner picks again.
2. **Wrong default accent for pastel logos.** A single-colour pastel logo gets Refka gold as its accent (`brand.js:96`). On Bella that makes a salmon blob on pink (`cmp-bella.png`). Use a tonal deep shade of the same hue.
3. **Load race in `brandEditor`.** It first paints Refka as selected, then `readLogo()` resolves. A gym with a saved logo but no `look` stays on Refka (`parts.js:298`). A fast logo upload can also be overwritten by the slower first `readLogo`.
4. **Plural bugs.** "1 people" (EN), and Arabic `'{n} أشخاص'` (`rv_team_n`) is wrong for 1 and for 11 and up. Use plural forms.
5. **Copy.**
   - Mixed spelling: "Colors and logo chosen" next to "colours".
   - "تيل Refka": Egyptians don't say تيل. Use "أخضر بترولي".
   - "الدور ظبطهم خلاص" is clumsy. Try "الدور بيحددهم لوحده".
   - "PNG or JPG" leaves out WebP.
6. **Shift names in two languages.** Typing a name in the Arabic UI only updates `name_ar`, so English still says "Morning". A name typed first is copied into both.
7. **"Add a shift" can start broken.** After a shift ending at 16:00, the default is 16:00-16:00, which fails on save (`hours.js:126`).
8. **Shift and hours edge cases.**
   - A 24h gym gets "Morning 00:00-12:00".
   - An overnight gym gets "Morning" from 4 PM.
   - Shifts and women's hours are never checked against the opening hours.
   - There is no "Open 24 hours" option; "Midnight to Midnight" is ambiguous.
9. **Staff edit screen is long.** It opens "More options" expanded (`staff.js`, `open: s ? true : null`), making the page 2,678px.
10. **DB validation gaps (`0026`).**
    - Primary/accent accept 8-digit hex that the client rejects, which silently falls back to Refka.
    - The logo may be any `https://` URL, so a tracking pixel can be loaded on members' phones.
    - `women_hours` is kept for a women-only gym.
    - Duplicate shift names are allowed.
    - Suggested fix: limit the logo to data URLs (or the project's storage host) and limit colours to 6-digit hex.
11. **Logo upload limits.** A huge-dimension image under 8 MB can still exhaust memory while decoding. Check `naturalWidth*naturalHeight` (for example, under 40 MP). If 2 corners are transparent, the plate becomes black.

**Security:** names and shift names render as text, and `<img onerror>` showed as literal text (`probe-en-07`). No XSS found.

## Maintainability (solo founder)

- `owner_update_gym` is copy-pasted in full for each version (0002, 0007, 0022, 0026), and `deploy.sql` duplicates the migration. Move to one per-key validator function, and generate `deploy.sql`.
- `lookScreen` re-implements the member hero CSS. It will drift from `app/m/app.css`. Render the real member component in an iframe, or share the CSS.
- The full brand JSON, including a logo of up to 60 KB, ships in every `rf_gym_brief` and `rf_gym_json`. Serve the logo as a cached file.
- Add the C1, C2 and M1 cases to `e2e.js`. Today the tests only cover the happy path.

## Top 5 changes for the owner

1. Give shifts a stable id, and ask "move everyone on Morning?" when its times change. This fixes C1 and C2.
2. Make shifts follow the opening hours live (M1), and offer an "Open 24 hours" option.
3. Show the hours and women's hours in the member app and at the desk, so step 3 pays off (M2).
4. Handle logos properly: support wide wordmarks and keep the chosen look when the logo changes. Show a sample price in the preview and keep the preview in view on desktop (M4, M7).
5. Make the team step editable (tap a row to edit or remove), and use clear, solid, centred day and shift chips (M5, M6).
