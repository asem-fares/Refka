# Refka owner setup: UX review

Full journeys: Arabic 390 (EGO), English 390 (Atlas), English 1366 (Iron). A fast path covered all 6 logos, the member app in light and dark, and the desk. Screenshots: `/home/claude/work/review2/ux/`. No code changed; shift-sync bugs fixed after my run are left out.

## Scores

| Area | Score |
|---|---|
| Speed to live | 7/10 |
| Clarity | 7/10 |
| Visual quality | 7.5/10 |
| Arabic quality | 7.5/10 |
| **Overall** | **7/10** |

Shortest path: **12 taps, 7 typed fields**, about 2-3 minutes. The effort sits in Packages and after go-live.

## Step by step (Arabic, 390)

| Step | Decisions needed (controls shown) | Verdict | Top issue |
|---|---|---|---|
| Sign-up | 3 | Good | Asks for email; owners here live on phone and WhatsApp |
| 1 Gym | 2-3 (7) | OK | The Arabic name is required, and the link turns red before he types it |
| 2 Look | 1 upload | Excellent | Nothing to fix |
| 3 Hours | 0 (25 controls, 1,261 px) | Heavy | Three topics on one screen |
| 4 Packages | 1 price (78 controls, 2,434 px) | Poor | Four full editors to type four numbers |
| 5 Payment | 0 | Good | Nothing to fix |
| 6 Team | 0 (4 per person) | OK | The "pending" prompt has no Add button |
| 7 Members | 0 | OK | Nothing to fix |
| 8 Go live | 1 | Good | "Go to my gym" is pushed ahead of sharing the link |

## Critical

**C1. Setup progress is lost on a new device.**
- Seen in: `ar-390-ego_black-22-resume.png`.
- What happens: the step is saved in `localStorage` (`wizard.js:17`). Step 6 on the phone becomes step 2 on the laptop.
- Fix: derive the step on the server: the first required step not done, else the step after the last saved.

**C2. The packages screen hides the one decision.**
- Seen in: `ar-390-ego_black-12-s4.png`.
- What is wrong: each card shows tabs, section, 6 day chips and more; an empty price shows "0" (reads as free); the error sits 2,400 px down.
- Fix: one row per package, `شهر .... [ السعر ج.م ]`, details behind "عدّل التفاصيل"; focus the first price on error; copy **"اكتب سعر باقة واحدة على الأقل."**

## Major

**M1. The first home screen is 11 tiles of zeros and an empty chart.**
- Seen in: `ar-390-ego_black-32-home.png` and `en-1366-iron_mono_wide-32-home.png`.
- Fix: until the first check-in, replace the stats with a checklist: send the link, add members, invite reception, print the poster.

**M2. The live screen doesn't push sharing.**
- Seen in: `ar-390-ego_black-31-live.png`.
- What is wrong: sharing needs `navigator.share`; the link is a raw `?g=` URL.
- Fix: main button **"ابعت اللينك على واتساب"**, "روح لجيمي" secondary, a short link.

**M3. The team prompt doesn't answer its own question.**
- Seen in: `ar-390-ego_black-26-s6-pending.png`.
- What is wrong: it asks "تضيف الشخص ده الأول؟" but the only buttons are "إلغاء" and the plural "كمّل من غيرهم".
- Fix: use **"ضيفه وكمّل"** and **"كمّل من غيره"**.

**M4. Two gym names are required.**
- Seen in: the `fast-*` runs, where step 1 stays blocked.
- What is wrong: many gyms have only a Latin brand name.
- Fix: ask for one name. Make the other language optional, falling back to the first.

**M5. The link shows an error before the owner touches it.**
- Seen in: `ar-390-ego_black-06-s1-filled.png`.
- What is wrong: red "اللينك ده متاخد" while he is still typing the name.
- Fix: pick a free link silently, show it with "غيّره", and show red only after he edits it.

**M6. Step 3 does three jobs.**
- Seen in: `ar-390-ego_black-11-s3-full.png`.
- Fix: show one summary line, "مفتوح كل يوم 6 ص لـ 12 بالليل · شيفتين", with "غيّر" to open the details.

## Minor

- **Trainer phone hint:** when adding a كابتن, the hint still says "بيدخل الاستقبال بالموبايل ده." Change it to **"بيدخل بالموبايل ده."**
- **Roles don't match:** the wizard offers 4 roles and the staff editor 6. The editor's title is "الموظف"; use the person's name (`-35-staff-edit.png`).
- **Toggles:** the off state looks disabled, grey on grey (`-11`).
- **Toast:** it covers the day chips and the bottom sheet (`-25`, `-26`).
- **Desk digits:** the desk uses "٦" where the other apps use "6", and its "••••••" placeholder looks already filled in (`desk-ar-EG-390.png`).
- **Dark mode:** the Iron "steel" look ignores dark mode (`grid-member-dark.png`).
- **Wide-logo warning:** it gives no way to add a square version (`grid-look.png`).
- **Copy:**
  - Change "اللوجو والشكل اتختاروا" to **"اللوجو اتضاف وألوان التطبيق اتعملت منه"**.
  - Change "وإنت تأكّد من هنا" to **"وإنت تأكّد إنه دفع من هنا"**.
  - Change "سيشن الليديز" to **"تمرين الستات"**.
- **Input focus:** the focus ring is a faint 10% shadow. Use a 2px solid ring, like the buttons.
- **Mixed-gender requests:** "الرجالة والستات يبعتوا طلبات لبعض" is on by default. For Egypt, default it to off.

## What is genuinely good

- **The look step is best in class:** one upload, no choices, 6 tasteful and readable palettes (Flex and Bella switch to dark text). The explanation ("اللوجو بتاعك غامق، فعملنالك…") builds trust.
- **The defaults are real.** Cash is on, the hours are 6 AM to midnight, shifts are made from the hours, and 4 packages are ready. Most steps need zero decisions.
- **Errors are clear and local:** a wrong phone shows an example, offline shows "مفيش اتصال…" and keeps the data, Arabic-Indic digits work, and a slow connection shows placeholders.
- **The Arabic is mostly natural and warm,** for example "الفلوس بتوصلك على طول، ومش بتعدي على Refka". RTL is correct everywhere.
- **Staff:** the WhatsApp invite and "لسه ما دخلش" status fit the market.

## Benchmark

- **Shopify** asks 3-4 questions, then shows a server-saved setup checklist on the dashboard. Copy it (fixes C1, M1).
- **Glofox and Mindbody** offer concierge migration and a guided first check-in. Add **"ابعتلنا ملف الإكسل على واتساب"** and a test check-in at the desk.
- **Both** set prices in one row per plan. Refka's package editor is closer to an admin panel (C2).
