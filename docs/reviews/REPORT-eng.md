# Refka owner setup v1.4: engineering review

## Verdict
- **Scalability: 4/10.** Schema and indexes would hold 1,000+ gyms; payload shape and images in Postgres would not.
- **Security: 7/10.** Tenant isolation and allow-listed jsonb keys are solid. There are two small leaks and one loose cap.
- **Reliability: 6/10.** The happy paths are tested. Partial failures are swallowed.
- **Maintainability: 5/10.** Clear, commented code, undermined by copy-paste migrations and duplicated helpers.

## Scale: where it breaks
Limits: Free 500 MB DB / 5 GB egress; Pro 8 GB / 250 GB.

- **The logo is in every gym read, and it does not gzip** (base64 JPEG).
  - `member_home` carries brand and logo. It runs again about every 60 s while the QR is visible (m/home.js:102).
  - For a 1,000-member gym, about 300 visits × 3 calls × 65 KB ≈ 1.8 GB a month of logo alone.
  - The server allows a 205,000-char logo (0026:101), more than 3× what the client makes.
  - **Free egress runs out at about 2-3 gyms. 1,000 gyms ≈ 1.8 TB a month.**
- **The desk snapshot grows with members.** At 3,000 members it is ≈1.4 MB of JSON (measured at 460 B a row), plus `owner_members` limit 2000 (desk core.js:91), every 10 minutes per device. About 1-3 GB a month per desk after gzip.
- **Images in Postgres.** Member photos can be up to 60 KB each. 3,000 × 40 KB ≈ 120 MB per gym. **The Free DB fills at about 4 gyms and Pro at about 65. This is the first hard wall.**

## Data model and migrations
- The jsonb design is right for this stage. Validation is strict and tested. Gaps: hours blocks may overlap, and `women_hours` can fall outside `hours`.
- `owner_update_gym` has been pasted whole in 0002, 0007, 0022 and 0026. One missed branch silently drops a feature.
- **Deploy order:** the owner app has no service worker, so a deploy goes live at once.
  - If the front end ships before 0026, the new keys return `bad_input`, and wizard steps 2 and 3 cannot be completed.
  - If 0026 ships first, it is fully compatible. Ego's brand loads as `custom`, and older member and desk clients ignore the new keys.

## Security
- Isolation is good: the new path uses `rf_gym_for(...,'settings')`, and `rf_shift_templates` is revoked.
- `member_home` sends `settings - 'notices'` (0016:440). The staff shift templates therefore reach every member, which `gym_public` was written to avoid. No test checks `gym_public.info`.
- `https://` logos are accepted, and the member CSP allows `img-src https:`. An owner can make members' phones load a tracking URL.
- XSS is clean: text nodes only, and colours are checked with `hexOk`.

## Reliability
- `moveStaff` (owner/js/hours.js:287-312):
  - It pairs old and new shifts **by index**. Delete shift 1, and Morning staff are offered Evening.
  - Each failed upsert is swallowed, but the toast still says all *n* moved.
  - It runs after the settings save, outside any transaction.
- `teamQuick.load()` shows an empty team when the load fails, and that invites duplicates.
- The desk women-hours banner works offline, but it uses the raw device clock and ignores `snap.offset`.
- `owner_update_gym` reads without `FOR UPDATE`, so two tabs can lose each other's update.

## Prioritised fixes

### Must fix before more gyms
1. **Logo out of the JSON.** 0026:101, `rf_gym_json`, `rf_gym_brief`.
   - Fix: store the logo in Supabase Storage and return a versioned `logo_url`. Until then, cap the logo at 70,000 chars.
   - Effort: 1 day.
2. **Lighter QR refresh.** m/home.js:102.
   - Fix: a small `member_qr` RPC for the 60 s refresh. Call the full `member_home` only when the app opens or resumes.
   - Effort: 0.5 day.
3. **Match shifts properly.** hours.js:289.
   - Fix: give each shift a stable `id` and match on it, not on the array index.
   - Effort: 0.5 day.
4. **Honest moveStaff result.** hours.js:310-312.
   - Fix: report "moved X of Y", or use one transactional RPC.
   - Effort: 0.5-1 day.
5. **Deploy order guard.**
   - Fix: apply 0026 before Pages, and add a `schema_version` check in the owner app.
   - Effort: 2 h.
6. **Stop sending shift templates to members.** 0016:440.
   - Fix: send members only `audience`, `hours` and `women_hours`, and add a test.
   - Effort: 1 h.
7. **Move to Supabase Pro** before gym 2.

### Fix before 50 gyms
- Move member photos to Storage. (2 days)
- Make the desk snapshot incremental (`since=`) and drop the limit-2000 side call. (2-3 days)
- Split `owner_update_gym` into `rf_brand_merge`, `rf_settings_merge` and `rf_pay_merge`. Add a test that every key survives. (1 day)
- Add `for update` in `owner_update_gym`. (1 h)
- Make the desk `womenNow` use the server offset. (1 h)
- Add unit tests for the pure functions `looks()`, `palette()`, `suggestShifts()` and `inBlocks()`, and a member hours-card e2e. (1 day)

### Later
- Allow many gyms per owner.
- Check overlapping hours on the server.
- Deduplicate `payloadOf` (team.js, hours.js) and the time helpers (copied 4×).

## What is genuinely good
- All writes go through `security definer` RPCs with RLS on and no policies, applied consistently.
- Every jsonb key is allow-listed, and there are tests that bad input is rejected.
- The client-side logo pipeline is careful and bounds file size and pixel count.
- The offline desk op log uses idempotent op ids.
- `palette()` keeps contrast safe, so an owner cannot make the app unreadable.
- Good `(gym_id, …)` indexes, and a bilingual e2e suite for the new wizard steps.
