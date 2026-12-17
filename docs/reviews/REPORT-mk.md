# Refka owner setup: activation and conversion review

Tested on a 390px phone, from sign-up to the member app. Screenshots: `review2/mk/`.

## Scores

| Area | Score |
|---|---|
| Activation | 6/10 |
| Value shown | 5/10 |
| Sales-demo readiness | 6/10 |
| Trust | 7/10 |
| **Overall** | **6/10** |

## What works
- **Step 2 is the real "aha".** You upload the logo and a branded app preview appears straight away, with colours taken from the logo and a sensible tip about wide logos.
- **Import is strong.** Pasted Excel rows, with package and end date, were read correctly. Smart Manager import is built in.
- **Owner home is the right idea:** the money, expired and ending-this-week cards.
- **Trust copy carries through:** "money goes straight to you" at the payment step.

## Where it breaks

1. **The "aha" stalls after step 2.** Steps 3 to 6 (hours, shifts, four large package cards, team) are admin work. Typing four prices means scrolling four cards of about 15 controls each. Self-serve owners will drop off at steps 3 to 4.
2. **The money moment never fires.** I imported 5 members: 1 expired, 1 ending in 3 days. The review step says only "5 members, Done". The home screen says "Needs you: All clear. Nothing needs you right now" while showing 1 expired member and EGP 0 everywhere.
3. **The live screen is a dead end.** It shows a QR code, Copy and Poster. There is no WhatsApp share (the main channel in Egypt), no "message your 5 imported members", and no "open your app" preview. The URL on the poster is cut off at the bottom.
4. **The member promise is broken at the door.** The website says a member "is in your gym's app right away". The wizard says "the membership is already there". In practice, an imported member who enters a correct name and phone first sees the error "No account with this number and PIN". Next he must type the PIN again, and then he lands on "Waiting for the gym to confirm it's you". Approval is right; the copy is wrong.
5. **The trial is invisible.** The owner app has no trial counter, plan or upgrade path. The owner never learns what he will pay.
6. **Sales-led gaps.** There is no "set up with Refka team" mode, no sample data to demo with, and no hand-the-phone moment. The product assumes the owner is alone.

## Top 7 changes by impact on conversion

**1. Money summary after import (S).** Show the result at step 7 and repeat it on home as the first "Needs you" card.
Copy: *"From your list: 1 membership has expired and 1 ends this week. EGP 1,400 is waiting to be collected. [Send them a WhatsApp reminder]"*

**2. Turn the live screen into "Invite your members" (S).** Add WhatsApp share as the main button, plus a bulk message to imported members. Fix the cut-off URL.
Copy: *"Your 5 members are already inside. Send them the link so they find their membership waiting."* Button: *"Send on WhatsApp"*.

**3. Move the logo preview earlier, and make the rest optional (M).** Order: name, logo (the aha), packages, payment, members, go live. Hours, shifts and team move to "after you go live" cards on home. Show packages as a compact 4-row price table.
Lead copy: *"Four steps to your own app. The rest can wait."*

**4. Fix member-join copy and the first-PIN flow (S).** When the phone matches an imported member, skip the error and go straight to "Choose a PIN".
Copy: *"Welcome back, Mona. Iron House already has your membership. Choose a 6-digit PIN."* Waiting screen: *"Show this at the desk once. After that you go straight in."*

**5. Trial and plan card on home (S).** Show the trial counter on home, linked to Settings > Plan.
Copy: *"Free trial: 23 days left. Your plan: Starter, EGP 799 a month. No card needed until you choose."* On day 25, add: *"Since you started: 14 renewals, EGP 9,800 collected through Refka."*

**6. Demo and assisted-setup mode (M).** Add a "Set up with a Refka advisor" toggle at sign-up, which records the advisor's code and skips to import. Add "Try with sample members" for cold demos. End with a hand-over screen: *"Scan this with your phone to see your members' app."*

**7. A reason to come back tomorrow (M).** Add a daily WhatsApp or push digest to the owner, and a home checklist that ends in visible wins (first check-in, first renewal, first training pair).
Copy: *"Yesterday: 41 check-ins, EGP 2,100 collected, 2 renewals after a reminder."*

## Website vs product
- "Live in an afternoon": true; under 10 minutes.
- "In your gym's app right away": false (see break 4).
- "Free setup with our team": there is no in-product way to request it after sign-up.
- "Pays for itself with one member": holds in Egypt (Starter EGP 799, a 1-month package around EGP 700). Gyms charging EGP 300 to 500 will feel it as two.

## Funnel events to track
`signup_created` · `setup_step_completed{step,secs}` · `logo_uploaded` · `brand_preview_viewed` · `packages_saved{count}` · `payment_method_saved{type}` · `members_imported{source:sm|paste|hand,count}` · `setup_skipped{step}` · `gym_went_live{mins_from_signup,assisted}` · `invite_shared{channel:whatsapp|copy|poster}` · `member_joined` · `member_approved{secs_to_approve}` · `first_checkin` · `first_renewal_after_reminder` · `trial_day_n_active` · `plan_selected` · `trial_converted` · `trial_expired`.

North-star activation: **live, 20 or more members in the app, and 1 renewal after a reminder within 7 days.**
