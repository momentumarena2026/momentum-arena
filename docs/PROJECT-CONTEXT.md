# Momentum Arena — Project Context

**This is the living orientation document for the whole codebase.** It is referenced from
`CLAUDE.md`, so any Claude session that opens this repo is pointed here regardless of which
machine or account it runs on.

**If you are a Claude session reading this for the first time:** read it end to end before
touching anything. It carries the rules, the deployment model, and the non-obvious traps
that are expensive to rediscover. Then verify before acting — anything naming a file, flag,
or function was true when written, so confirm it still exists before relying on it.

**Last substantive update:** 2026-12-15 · **the cafe register reader is in-house, with no model behind it** — Admin → Cafe → "Register → Orders" had been shipping an unreadable-page error since 2026-09-14 (its Groq vision model was retired a week after the screen shipped, and `CAFE_VISION_MODEL` was never set in Vercel, so the dead hardcoded fallback *was* the live value for three months; the failure read as "couldn't read the image", so it was taken for bad photographs and the pages were retyped by hand). Rather than repoint it at a live model, the dependency is gone: `lib/cafe-register/vision.ts` is deleted and the reader is geometric and local — `raster.ts` (local-mean threshold, ink profiles, mark detection), `grid.ts` (skew estimate, pen-rule and row segmentation), `signature.ts` (shape descriptor + nearest-neighbour matcher), `candidates.ts` (price → menu items), `read.ts` (the one place sharp is touched), `pipeline.ts` (shared by the web action and the mobile route, which used to duplicate it). **The premise is gotcha 40**: four item names on this menu exist at more than one price, so the written PRICE identifies an item and the handwriting cannot — the reader therefore leads with the price and picks the item from what that price allows, the inverse of what it did before. Learning is `CafeCellSample`: every confirmed row stores that cell's descriptor against the item the admin chose, which is the entire mechanism — no model file, no training step, no inference service. **This narrows but does not reverse the "store no photograph" decision**: single-column crops are kept, never the page. Two findings came from measuring rather than reasoning, both in gotcha 40 — a confidence score over a k-NN vote cannot see a close rival (a probe varying the handwriting returned confidently WRONG items on a quarter of rows; a margin test took that to zero), and the learning curve reaches ~10 of 12 rows auto-filled after about seven confirmed pages, so the first few pages are mostly typing. **Gotcha 39** keeps the general rule for `lib/booking-bot/llm.ts`, which is still on Groq: an env var nobody sets is a hardcoded value with extra steps, so the default has to be right. Previously 2026-12-04 · **the registration drive is editable at last** — `regDriveEnabled` and `regDriveHourIST` had no writer anywhere in the app, so every tournament sat on the schema default of 19:00, which is ALSO the everyday push's hour on production. Both are now on the tournament's Campaign tab beside the lines they send, with a warning when the two hours collide and a dropdown that offers only hours outside quiet hours. The panel's diagnostic asks `driveRefusal` at the drive's OWN send hour rather than the wall clock, because the hour check is the last of six refusals and asking at 3pm answers "not the send hour" for a perfectly healthy drive. `driveSettingsRefusal` already existed, fully tested, with no caller — it was written for this screen. Gotcha 37 also now carries the `"use server"` rule that cost a restructure here: such a module must export nothing but async functions, TYPES INCLUDED, or the transform emits a runtime export that does not exist and it fails at build, never at `tsc`. Earlier today · **Momentum Christmas Cup** — a 12-team box-cricket draw over Christmas week (4 pools of 3, 15 matches, five evenings of 7–10pm, 21–25 Dec, entry ₹5,100, ₹21,000/₹11,000 plus trophies for most runs and most wickets), seeded as a **DRAFT** by `seed-christmas-tournament.yml` from the constants in `lib/christmas-cup-2026.ts`. The structure is not a preference: 4×3 pools plus semis and a final is the only shape that gives exactly 15 matches, which is exactly five nights × three one-hour slots — `tests/christmas-cup-2026.test.ts` asserts structure == capacity so a third-place match or a fifth pool cannot be added without the calendar failing loudly. The daily registration drive is pinned to **16:00 IST** and adds **no cron** (it rides the existing hourly `tournament-reg-drive`, so `awakeMinutesPerDay` stays 120). Two new gotchas: **37**, `regDriveHourIST` has no admin UI and its default of 19 collides with the daily push's 19:00, and a drive on a DRAFT sends nothing because `driveRefusal` accepts only REG_OPEN; **38**, `CourtConfig` ids are per-environment cuids, so a seeder looks the court up by `{sport,size,isActive}` — and creating a tournament slot raises SlotBlocks immediately, which is why blocking the peak window is opt-in. Previously 2026-11-29 · **December Night Slam** — cricket and football night slots at ₹1800/hour (from ₹2000) for bookings of 2+ consecutive hours, 1–31 Dec, auto-applied. One new coupon condition, `MIN_CONSECUTIVE_SLOTS`, because nothing could express "a block, not a count"; **gotcha 36** records why night-only needs no hour rule (the per-slot floor and the price table do it) and why `TIME_WINDOW` would have been the wrong tool. Campaign data ships via `seed-december-campaign.yml`; the banners and the Instagram post are RENDERED from the same constants by `scripts/render-december-creative.ts`. Previously 2026-11-28 · **every piece of cafe money is now correctable** — the last hole was the instalment ledger (a balance entered on the wrong day stayed there), so `updateCafeSettlement` / `deleteCafeSettlement` close it on web and app, with `reconcilePaymentStatus` re-pointing the order's status after any write that changes what is captured. See **gotcha 35** for the ceiling that stops an edited instalment inventing revenue. Earlier today · **the app can correct a cafe payment too** — Edit Payment on the app's order detail, same captured-amount + split + pending preview as the web modal, driven by the same `updateCafePayment` action. `lib/cafe-capture.ts` is now a **mirrored pair** with `apps/mobile/src/lib/cafe-capture.ts` (apps/mobile cannot import the web tree), pinned by `tests/cafe-capture.parity.test.ts` over ~2,000 generated cases including the refusal text. Earlier today · **a cafe order's DAY can be corrected** (web date field, app day-chips — no picker, so it ships over the air per gotcha 33). `updateCafeOrderDate` moves `CafeOrder.createdAt` and `CafePayment.confirmedAt` TOGETHER, because the takings bucket on one and the invoice prints the other; settlement rows keep the day they arrived, and a sale dated after the balance that settled it is refused. Earlier today · **a cafe order's collected amount can be corrected.** Edit Payment on a cafe order now moves the captured figure and its cash/UPI/discount breakdown together, previews the resulting pending amount, and refuses anything that would book money the venue never held. It also fixes two live bugs on that screen: the captured-amount box was seeded from the ORDER TOTAL while writing to `CafePayment.amount` (so opening it on a part-paid order and saving marked the balance collected), and the Razorpay-id field wrote into `utrNumber`. **Gotcha 35** carries the rule that a split adds up to the captured amount, not the bill, and why the collections report depends on it. Earlier today · **a cafe item can be counter-only.** `CafeItem.isCustomerVisible` is a second, independent switch on the admin menu card (web + app): off hides the item from `/cafe`, the app's Cafe tab and the printable menu while leaving it fully sellable from admin order entry. It had to be a new column because `isAvailable` is the soft-delete flag and also gates the counter's own order screen — **gotcha 34**, which carries the rule that customer queries spread `customerVisibleCafeItem()` from `lib/cafe-visibility.ts` and admin queries do not. Filtering the mobile menu endpoint server-side (it had been shipping every row to every phone) means older app builds honour the toggle with no OTA. Previously 2026-11-21 · **venue money can be dated.** The collection date is an input on both the web booking detail and the app, so a balance handed over on Saturday and typed in on Monday is reported on Saturday — it sets the settlement row, `confirmedAt` when that collection completes the payment, and leaves the back-date in the audit note. One parser for both venue-side ledgers (`lib/settlement-date.ts`, shared with the cafe), which produced **gotcha 33**: a picked day is stored at 00:00 UTC — 05:30 IST the same morning — and storing IST midnight would file it a day early. The app gets day chips rather than a picker because a picker needs a native module and this had to ship over the air. Previously 2026-11-18 · **`BookingSettlement`** — venue-side booking money now has a ledger: one row per instalment with a real `receivedAt`, the shape the cafe already had. It closes the open end of **gotcha 31** (a money screen was deriving its dates from an audit log) and produced **gotcha 32**, which is the rule that a split correction moves money between columns and never between dates, plus the test-design lesson that caught it. Verified against production both ways — table empty and table backfilled — at ₹7,17,701 across 344 cells with 0 differences. Earlier today · **a cash-vs-online collections tally** on Analytics → Overall (day by day, quick ranges, reconciles the till against the bank) — it books money on the day it MOVED, unlike the P&L above it which books on the play date, and finding that out produced **gotcha 31**: 74% of booking cash is the venue-side remainder. Also **ExpenseOption.isVenture**, a toggle in Dropdowns replacing the hardcoded "Sportive Ventures" match, seeded so the reimbursement figures do not move. Earlier today · **a cafe order can now be dated** — the admin POS (web and app) picks the day the sale happened, past or future, and the order's `createdAt` *and* its payment's `confirmedAt` both carry it, because the takings read one and the invoice reads the other. Doing it turned up **gotcha 30**: the live kitchen board has no date filter, so an order that is not "now" has to be born COMPLETED or it pins itself to the top of the board forever. The register import carries it too — one date per upload, validated once before any row is created. An order's note is editable now as well, with the old text kept in the order's history. Previously 2026-11-12 · **the registered-team count is now a per-tournament admin toggle** (`showEntrantCount`, off by default): the count and the entrant NAMES were one gate and are now two, so a draw that is filling well can show "10/12 entered" without naming the field. Also **table tennis reached Quick Book**, which had been told in as many words that only three sports exist. Previously 2026-11-10 · **a no-show's remaining hours are sellable again** — one booking, two hours, marked ABSENT mid-session, and the second hour stayed off sale to every customer while the counter could still sell it (**gotcha 29**: occupancy was one constant answering two different questions). Previously 2026-11-05 · accurate as of `development` = `093ac63b`. **New: the AWARDS engine** — Player of the Match, Best Batter and Best Bowler per match, plus tournament MVP / Best Batter / Best Bowler, across all four sports (`lib/tournament-awards.ts` + `-query.ts`, §8). Derived from the event log with no new tables and nothing cached, because a stored trophy can contradict an undone ball. Building it turned up **gotcha 28**: a match can be scored ball-by-ball with no players tagged, which is what "no MVP" almost always means; a rating can be negative, so bar widths must clamp; and TABLE_TENNIS was deriving no player stats at all. Previously, 2026-10-30 (app 1.0.8, `183cb4b7`). **New: the DIWALI BUMPER run** — cricket and football at a flat ₹1500/hour on play dates 1–11 Nov, plus a twelve-day 7 PM push campaign (a teaser on 31 Oct, then one dated line a day). It needed a new discount type, `TARGET_PRICE`, because neither percentage nor flat can express "one price" across a ₹2000 peak and a ₹1600 off-peak band — see **gotcha 27** for that, for why the per-slot floor does the court filtering for free, and for why the validator takes a `holdId` rather than the prices. `DailyPushSettings.sendHourIST` moved 15 → 19. Campaign constants live in `lib/diwali-2026.ts`, shared by both seeders so the copy cannot outlive the discount it quotes — the same discipline `lib/navratri-2026.ts` installed. Since the 09-27 entry: tournament entrant lists and counts are now private until registrations close (`rosterIsPublic` in `lib/tournament-config.ts`, a *second* gate distinct from the draw gate `poolMatchesArePublic` — a LEAGUE tournament never reaches `POOLS_REVEALED`, so gating entrants on the draw hid them forever); the daily push's rotation was fixed after production showed 50 of 59 people getting the identical line seven days running (per-rule monthly caps, and the diagnostic now says *why* a message repeats); loser-pays shipped in Challenges as a pure signal between captains with the payment structure untouched. **New: TABLE TENNIS as a fourth sport** (live, with passes, SEO and a launch push run) — see gotchas **22–24**, and **25–26** for the two cache classes the launch week turned up: a 401 that is permanent for a session, and an admin toggle that reaches web and app by different roads (what the compiler does and does not find when a sport is added; why two sports on one floor must share a zone; why the URL slug is hyphenated). Also **`NAVRATRI25`** (live on production, 25% off cricket + football played 11–19 Oct, bowling machine excluded) — it produced **two** gotchas worth carrying forward. **20**: a festival coupon's dates belong in its `BOOKING_DATE` condition, not in `validFrom`, or every advance booking is silently refused. **21**: an admin date picker's `YYYY-MM-DD` parsed by `new Date()` is 05:30 IST, which shortened this coupon's last day by 18.5 hours after a hand-edit — now fixed at all fourteen write sites plus the reads that render them. Still-live facts from 09-27: **gotcha 19** (an IST "day" is two values and a `@db.Date` takes the wrong one), Vercel crons are UTC so an hourly cron fires at half past every IST hour, and the daily push is now **enabled on production** (15:00 IST, `maxSameRulePerMonth: 2`, all four rules on) — note `maxPerUserPerWeek: 7` and `maxPushesPerDay: 10` are still at their shipped defaults and are worth revisiting now that the copy actually varies.

**New here?** Read `docs/HANDOVER.md` first — it is the entry point for a
session inheriting this project with no conversation history, and points at
`docs/history/` for the reasoning behind older decisions.

> ### Maintaining this file
> Update it as part of the work, not as an afterthought — a stale context doc is worse than
> none, because it is trusted. Update it when any of these change:
> - a rule, branch policy, deployment step, or environment fact (§2, §3)
> - a new trap worth never rediscovering (§4)
> - a module is added, or an architectural decision is made and the *reasoning* matters (§5, §6)
> - what is shipped vs. pending moves (§7)
> - a file listed in the map moves, or a new must-stay-in-sync pair appears (§8)
>
> Keep the "Last substantive update" line and the `main` SHA above current. Record **why**, not
> just what — the diff already records what. Prune anything that has become false; do not let
> this grow into a changelog.

---

## 1. What the product is

**Momentum Arena** — a sports-venue booking platform for a single physical arena in India
(cricket, football, pickleball + a bowling machine). Three surfaces, one backend:

| Surface | Stack | Notes |
|---|---|---|
| Web (customer + admin) | Next.js App Router, TypeScript, Tailwind, Prisma | `app/`, `components/`, `actions/`, `lib/` |
| Mobile app (customer + admin) | React Native + Expo (SDK 56), React Navigation, TanStack Query | `apps/mobile/` |
| Shared backend | Next.js route handlers + server actions, Postgres (Neon) | app calls `/api/mobile/*`; web uses server actions |

Modules in production: **bookings** (hourly courts + 30-min bowling machine), **cafe**,
**shop**, **passes** (multi-pass coverage engine), **coupons/rewards**, **tournaments**
(full engine: registration → pools → fixtures → live scoring → bracket), **camps**
(coaching programmes), **promo banners**, **in-app notifications**, **push (FCM)**, **deep links (Universal Links / App Links)**,
**analytics**, **HR/legal doc generation** (NDA/offer letters), **OTA release management**.

Payments: **Razorpay** (gateway) and **PhonePe DQR** (dynamic UPI QR), plus cash/static-QR
at the venue. Most purchase funnels lead with UPI and keep the gateway as the alternative.

---

## 2. Repo, branches, worktree

- Work happens in **git worktrees** under `.claude/worktrees/<name>`, which
  come and go — do not expect any particular one to exist. (`_tf` is named
  in older notes and was removed.)
- A worktree sits on a **detached HEAD**. Push with an explicit refspec:
  `git push origin HEAD:development`
- A worktree can be reset out from under you by another clone or agent
  sharing the checkout. Nothing is lost if every commit was pushed — that
  is the reason to push each unit rather than batching. Recover with
  `git fetch origin && git checkout --detach origin/development`.
- Branches that matter: **`development`** (default target) and **`main`** (production).

### ⚠️ Standing rule — do not promote to main unless explicitly asked
Default target is `development`. Only merge to `main` when the user says so in that turn.
"We'll promote later" is not authorization.

### Promotion runbook (use verbatim)
```bash
git fetch origin
git checkout -q origin/main
git merge --no-ff origin/development -m "Merge development: <summary>"
git diff --stat origin/development HEAD     # GATE — see below
git push origin HEAD:main
git checkout -q origin/development
```
**The gate:** the diff between `origin/development` and the merge commit must contain
**only** these three CI-owned files:
```
apps/mobile/fingerprints/production.android.fingerprint
apps/mobile/fingerprints/production.ios.fingerprint
apps/mobile/version.json
```
Anything else means main has drifted — stop and investigate, do not push.

> **Note on the gate.** `CLAUDE.md` §"Branch discipline" says the gate prints *nothing*; this
> file used to say it legitimately prints the three CI-owned files. Both are right at
> different times, and the difference matters:
> - It prints **nothing** when no native build has run since the last promotion — the two
>   trees are byte-identical. This was the case on 2026-08-24 (`8204a2c`).
> - It prints **exactly those three files** when CI has written a fingerprint/version commit
>   straight onto `main` in between (verified on the 2026-08-06 promotions `eeb834f`,
>   `af1b75b`).
>
> So: empty = clean. Those three files, **and you can confirm from `git log` that CI authored
> them** = clean. Anything else = drift, stop and investigate. Never wave through a non-empty
> gate on the assumption that it is "just the fingerprints".

### Other git notes
- A pre-push guard restricts pushes to `main` and `development` only.
- Commit messages: avoid backticks in `git commit -m "..."` — the shell evaluates them as
  command substitution and silently eats the text. Use `-F <file>` for long messages.
  (This bit us once; the message had to be amended and force-pushed.)

---

## 3. Environments, database, deployment

- **Hosting:** Vercel. Push to `main` deploys production; push to `development` deploys the
  dev/staging environment.
- **Database:** Neon Postgres, **region `us-east-1`**.
  - Production and staging are *separate* Neon projects.
  - **The production DB is not reachable from a local machine.** The only way to run
    anything against it is a GitHub Actions `workflow_dispatch` job using
    `secrets.PRODUCTION_DB_URL`. Always dry-run first.
  - The local `.env` points at the **staging** DB — safe for read-only inspection and for
    temporary test fixtures (always clean them up).
  - **Never put a DB connection string in a committed file.**
- **Schema changes:** editing `prisma/**` triggers the `seed-production.yml` workflow
  (which runs `prisma db push`). The Vercel build also runs db push, so the workflow often
  reports "already in sync" — that's normal, not a failure.
- Full deployment doc lives in the repo at `docs/DEPLOYMENT.md`.
- `[skip ci]` in a commit message skips CI — there is a rule about when to use it; check
  the deployment doc before relying on it.

### Mobile release mechanics
- **OTA:** self-hosted Expo Updates. There is an **admin rollout dashboard** for publishing
  OTA updates with explicit rollout percentages (0 / 20 / 40 / 60 / 80 / 100).
- `runtimeVersion` is a **manually-managed string** (currently `"2"`). **Never bump it**
  casually — it breaks OTA delivery to existing installs.
- **Fingerprint gate:** adding a **native module** changes the fingerprint, which breaks
  OTA delivery and forces a store build. Pure-JS dependencies are usually fine, but the
  safest move for an OTA-targeted change is to **add no dependency at all** and build on
  what's already installed. (See §6, query-cache persistence, for a worked example.)
- Both iOS and Android are live on the stores (v1.0.x). iOS ships via an App Store Connect
  API-key upload pipeline.
- **`development` auto-dispatches native builds; `main` is manual.** See gotcha 16 and
  `docs/DEPLOYMENT.md` §8/§8c — the two paths differ in track, fastlane lane, OTA endpoint
  and store destination, and that is deliberate.
- **TestFlight upload ≠ App Store draft.** Only the `release` lane calls
  `upload_to_app_store`; `beta` calls `upload_to_testflight` and stops there. A build that
  appears in TestFlight has created no App Store version at all.
- **`expo-image-picker` ships its own `CAMERA` permission** in the library manifest, which
  makes Play imply `uses-feature android.hardware.camera required="true"` and drop every
  camera-less device (427 of them on 1.0.6). `app.json`'s `"cameraPermission": false` does
  NOT prevent this — config plugins only run under `expo prebuild`, and `android/` is
  committed here, so CI goes straight to Gradle. Stripped with `tools:node="remove"` in the
  app manifest, the same way `AD_ID` is.

---

## 4. Hard-won gotchas (these cost real debugging time)

0. **Cricket rules live in exactly ONE file: `lib/cricket-rules.ts`.** Until 2026-09-14
   cricket was scored *twice* — `lib/public-match.ts` for casual matches and
   `lib/tournament-live.ts` for tournaments — sharing no code. They drifted, and the
   expensive part was not the drift itself: a run-out bug reported from a real Cup match
   was diagnosed and fixed in the casual engine, with tests, and shipped, and did nothing,
   because the Cup does not use that engine. **Before fixing any cricket rule, establish
   which engine the reporter was actually using** — tournaments go through `/score/[code]`
   and the app Scorer Console, casual games through `/match/[code]` and the app Match
   Score screen. Both now call `cricket-rules.ts`, so a fix there lands in both; a fix
   anywhere else lands in one.

0b. **A total that reconciles can still be wrong per person.** The capital
   structure was seeded as a flat ₹7,00,000 of equity each. Two of the three
   figures were wrong — one founder was ₹1,42,865 short and another had
   covered him — and nothing ever flagged it, because the only check was
   `equity + loan == capex` and the *sum* was right. Worse, the founder loan
   was DERIVED as "capex minus a flat ₹21L", so every odd amount, including
   ₹31,285 the company paid from its own account, was silently absorbed into
   one person's loan and earned him 12% a year. Capital is a ledger now
   (several dated rows per person, withdrawals negative, `CapitalKind.COMPANY`
   for company-funded capex) and the real record of who paid is
   `Expense.doneBy` — compare against it before trusting any capital figure.
   A drawing is never an expense: booking one would charge the business for
   an owner taking their own money out.

1. **The analytics four-surface trap.** Any new revenue stream (tournaments, camps, …) must
   be merged into **all four** of these or the numbers silently disagree:
   `getRevenueOverTime`, `getKPIStats`, `getDailyEarningsForMonth`, `getMonthlyEarningsForYear`.
   Fixing one and declaring victory is a mistake that has already happened once.
2. **Typecheck baselines.** Web = **0 errors**. Mobile = **15 pre-existing errors**. Treat 15
   as clean on mobile; anything above it is yours. Verify with:
   `cd apps/mobile && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -c "error TS"`
3. **Prisma interactive transactions default to a 5s timeout** and blow up on pooled Neon if
   the body does per-item round trips. Use `createMany` + explicit
   `{ timeout: 20000, maxWait: 10000 }` for multi-row work.
4. **Mobile theme tokens** — these exist: `emerald400/500`, `emerald500_10`, `emerald500_30`,
   `zinc300`–`zinc900`, `yellow400`, `colors.card`, `colors.foreground`, `colors.background`,
   `colors.inputBackground`. These do **not**: `amber400`, `blue400`, `zinc950`, `zinc200`.
5. **Mobile component API:** `Skeleton` takes `rounded="lg"` (not `radius`). `Text` variants
   are `display | title | heading | body | bodyStrong | small | tiny`.
6. **`StyleSheet.absoluteFillObject` does not typecheck** in this RN version — write the four
   absolute offsets out by hand.
7. **`grep -c` exits 1 when the count is 0**, which breaks `&&` chains. Bitten twice.

7b. **The app NEVER talks to your dev server. Metro serves the JS; the API is
    always a deployed host.** `apps/mobile/src/config/env.ts` picks the base URL
    at bundle time from `build-config.generated.ts`: `GIT_BRANCH === "main"` →
    `https://www.momentumarena.com`, anything else → `https://development.momentumarena.com`.
    There is no localhost branch. So a server change is invisible to the
    simulator until it is **committed, pushed and deployed** — while a client
    change appears instantly through fast refresh. This is a genuinely
    confusing half-state: the screen you just edited is live, the endpoint it
    calls is yesterday's. It cost a debugging session on the challenge home
    card, where the card was correctly hidden because the deployed API had no
    `homeCard` field yet and the card fails closed. **Symptom to recognise:** a
    new field reads as `undefined` in the app while `curl` against localhost
    returns it fine. Check the deploy (`gh api repos/:owner/:repo/commits/<sha>/status`)
    before debugging the client.
8. **Next.js dev mode forces `Cache-Control: no-store`.** Any cache-header work *must* be
   verified against a real `next build` + `next start`, never the dev server.
9. Web pages that render bare against the black background usually mean a **missing
   `layout.tsx`** for that route group (this was the `/camps` bug).
10. **Native release: pin the version, never `bump` both platforms.** Both
    workflows resolve the version through `version.js` and commit it back to
    `main`, so two `bump=patch` dispatches race and ship different numbers.
    Pin, push, then dispatch both with `bump=none`. Full runbook:
    `docs/DEPLOYMENT.md` §8c–8e.
11. **A new iOS entitlement costs two failed builds** unless you pre-empt it:
    the capability must be enabled on the App ID in the Apple portal (CI
    cannot do it), and enabling it invalidates the profile while keeping its
    name, so sigh regenerates a timestamped one. The Fastfile now signs with
    `SharedValues::SIGH_NAME` rather than a constant.
11b. **A local `pod install` rewrites `Podfile.lock` — check `git status` before
    you commit a native change.** Any iOS build done outside CI re-resolves the
    podspecs and sweeps unrelated churn into the diff: pod versions that drifted
    from `package.json` (e.g. `RNKeychain 9.2.3` → the installed `10.0.0`) and
    fresh checksums for the prebuilt artifacts (`hermes-engine`,
    `React-Core-prebuilt`, `ReactNativeDependencies`). None of it is your change,
    and **`Podfile.lock` feeds the native fingerprint**, so committing it muddies
    the very signal that decides whether a store build is dispatched. Revert it and
    commit only the file you meant to touch — `57f160c3` is the previous time this
    had to be undone. Note the ordering trap: reverting it *before* the build fails
    the `[CP] Check Pods Manifest.lock` phase ("sandbox is not in sync"), so revert
    after you have finished building and verifying.
12. `next/image` needs an explicit `remotePatterns` entry — Vercel Blob URLs
    (`**.blob.vercel-storage.com`) had to be added to `next.config.ts`.
13. **Three surfaces report "sports earnings" and they are SUPPOSED to differ.**
    `/admin/bookings` counts bookings only, money booked, lifetime. The
    Analytics KPI counts every sports stream (bookings + passes + tournaments
    + venue hire + camps), money **received**. The Year View counts the same
    streams but money **booked**, keyed on play date. Each now states this on
    screen; do not "fix" one to match another. `scripts/reconcile-sports-earnings.ts`
    (read-only workflow_dispatch) prints the gap component by component.
    *The one real bug it found:* every cash-basis figure filters on
    `Payment.confirmedAt`, so a COMPLETED payment with a null timestamp is
    money collected that no cash report can see. Six such rows existed
    (counter CASH/UPI_QR); backfilled 2026-08-16. If a new gap appears, run
    the reconciliation first — it names the cause.
15. **A stale `node_modules` or Prisma client fakes hundreds of typecheck errors.**
    The generated client is not in git, so after any pull that touched
    `prisma/schema.prisma` — or after a long gap between sessions — `tsc` reports
    errors that describe the *old* schema (`Property 'passRedemption' does not
    exist`, `'platform' does not exist in SlotHoldCreateInput`). On 2026-08-24 a
    cold checkout reported **908** web errors that were entirely phantom: 901
    from a stale client, 7 from packages in `package.json` but missing from disk.
    The real count was 0. Before believing any typecheck result, run:
    ```bash
    npm install && npx prisma generate      # root
    cd apps/mobile && npm install           # and again for the app
    ```
    Regenerate **after** pulling, not before — a `prisma generate` that predates
    the pull is just as stale.

18. **JS date getters read the HOST timezone — never use them on money.**
    `getMonth()`, `getHours()`, `getDay()`, and `new Date("2026-09-01T00:00:00")`
    all resolve against the host: **UTC on Vercel, IST on a dev Mac**. So the
    same analytics function returned different months in production and in
    development, and nothing said so. `actions/admin-cafe-analytics.ts` did this
    everywhere until 2026-09-02. Consequences on real production data (148
    orders): monthly revenue unaffected by luck, but **30% of orders were booked
    to the wrong calendar day and weekday, and 100% to the wrong hour** — the
    peak-hour chart was off by 5½ hours for its whole life, showing a 6pm peak
    when the true peak is **00:00–01:00 IST** (₹7,160, the single best hour;
    45% of all cafe revenue is taken between midnight and 5:30am, because the
    arena runs to 1am). It also meant the Cafe tab and the Overall P&L would
    have reported the same sale in different months the first time a late-night
    order landed on the 1st — the four-surface trap (gotcha 1) in a new guise.
    **Use `lib/ist.ts`** (`istMonthKey`, `istHour`, `istRangeBounds`, …), which
    shifts by +5:30 and reads UTC getters — the same thing the SQL side does
    with `+ interval '330 minutes'`, so TS and SQL agree by construction.
    `tests/ist.test.ts` passes identically under `TZ=UTC`, `TZ=Asia/Kolkata` and
    `TZ=America/Los_Angeles`; that invariance is the actual assertion.

17. **Never export a TYPE from a `"use server"` module.** The build strips a
    server-action file down to its async exports, so a `export type { X }`
    re-export becomes a runtime import of nothing and every page importing it
    500s — while `tsc` reports zero errors, so the usual gate misses it
    entirely. This took down all the admin tournaments pages once already
    (`export type { TournamentWizardInput }`). Put shared types in a plain
    module and import them from both sides: `lib/pnl-math.ts` holds the P&L
    shapes for exactly this reason, and `actions/admin-pnl.ts` exports one
    thing — the async function. `next build` catches it; a typecheck does not.

16. **`development` and `main` native builds are DIFFERENT paths on purpose —
    do not merge them.** `docs/DEPLOYMENT.md` §0/§7/§8 is the spec:
    `development` auto-dispatches on fingerprint drift to the TEST tracks
    (`testflight` / `internal`, fastlane `beta` lane, OTA endpoint
    `development.momentumarena.com`); `main` is a **manual** dispatch to the
    STORE tracks (`appstore` / `production`, fastlane `release` lane, OTA
    endpoint `www.momentumarena.com`), and only the `release` lane calls
    `upload_to_app_store` / `upload_to_play_store(track: production)` — which
    is the only thing that creates a reviewable draft. The `if [ "$CHANNEL" =
    "development" ]` gate in `ota-publish.yml` is what carries that
    distinction; it looks like a mere branch check and is not. Removing it
    while leaving `TRACK=testflight` hardcoded (771b187, 2026-08-31) made main
    run the `beta` lane: both platforms built green, iOS landed in TestFlight
    with no App Store draft, Android in Play internal with no production
    draft, and both binaries were compiled against the development OTA
    endpoint. Reverted 2026-09-01. **A green native build proves nothing about
    which store it reached** — check the log for `Driving the lane 'ios beta'`
    vs `'ios release'`.

14. **Cricket scoring has three rules that look like details and aren't.**
    (a) *Zero overs is not "unlimited", it is broken.* It switches off both the
    innings close and the NRR rule that charges a bowled-out side its full
    quota — which is how three matches in a live pool ended up with wrong net
    run rates. `startLiveMatch` now refuses a cricket match without 1–90 overs.
    (b) *Wickets per side is a tournament setting, not ten.* Momentum's cup
    plays 8; hardcoding 10 silently disabled the same all-out rule.
    (c) *Runs belong to different people.* `batterRunsOf` / `bowlerRunsOf` in
    lib/tournament-live.ts are the only place that decides. Byes and leg byes
    are the keeper's, never charged to the bowler — charging them inflated
    every economy rate on a bye. A no-ball's penalty is nobody's, but what the
    batter hits off it is theirs. Figures are derived on every read, so fixing
    a rule restates past matches correctly rather than needing a backfill.
    (d) *A run-out is not the bowler's wicket.* It must not reach their figures
    or the Most Wickets leaderboard, and it can take the batter at the **other**
    end, so the scorer names who went. `lib/cricket-dismissal.ts` is the single
    place both questions are answered — the fold credits figures and the match
    centre renders the line, and if they disagree the scorer can see it.
    Dismissal labels degrade to the shortest *true* statement (`caught`, not
    `c — b —`) because matches scored before fielder capture have no fielder
    and never will.

15. **A lock only excludes what its KEY says — and there is exactly ONE
    function that takes court-hour locks, because a helper cannot be
    half-migrated.** `advisoryLockKey(configId, date, hour)` serialised two
    people reaching for the same court *config* — but whether two bookings clash
    is decided by **zone overlap**, and Full Field ([LEATHER_1, BOX_A, BOX_B,
    LEATHER_2]) and Medium Left Half ([LEATHER_1, BOX_A]) are different configs.
    Different configs, different hashes, neither request waited for the other,
    and the same patch of ground was sold twice for the same hour — reproduced
    end to end, not theorised. `courtHourLockKeys(zones, configId, date, hours)`
    in `lib/slot-hold.ts` is now the only way to lock a court-hour: one key per
    (zone, date, hour) plus the old config key, returned **sorted** so two
    overlapping requests cannot deadlock by taking them in opposite orders.
    Every path that creates a booking must use it. The first version of this
    fix reached `createSlotHold` and `buyTheHour` and **missed
    `createMediumHalfCourtHold`** — the "Half Court (40x90)" customer flow —
    which kept locking on the two half-config ids alone and so shared no key
    with a Full Field booking. The double-sell stayed open through that door
    for a day: racing the two checkouts, 4 trials in 5 sold both. That is why
    `lockCourtHours()` now exists and every site calls it.

    It also takes every key in ONE statement (`unnest`). One `$executeRaw` per
    key meant `hours x (zones + 1)` round trips, and an 8-hour Full Field
    booking — an ordinary "book the ground for the afternoon" — blew the
    transaction's 15s timeout at 40 locks. Batched, a whole day (105 locks)
    runs in ~3s. **If you add a lock, add it to the array, not to a loop.** The same lesson in the other direction:
    `placeMoney` stamps `placedAt` and then counts placed sides *inside* one
    transaction, which under READ COMMITTED is **not** mutual exclusion — two
    payers each saw one side and neither bought the hour. It takes a
    per-challenge advisory lock (`challengeLockKey`, a band above 2^31 so it
    cannot meet a court-hour key) so the second payer waits and then sees both.

19. **An IST "day" is two different values, and a `@db.Date` column silently
    takes the wrong one.** There is the INSTANT the IST day began — 18:30 UTC
    of the previous calendar day — and there is the IST CALENDAR DATE. The
    first belongs in timestamp comparisons (`createdAt >= …`); the second is
    the only thing that may be stored in a `@db.Date`. Hand a `@db.Date` the
    instant and two things go wrong at once, neither of them loudly:

        write istDayStart(26 Sep 20:37 IST)  ->  2026-09-25T18:30:00Z
        Postgres @db.Date truncates          ->  2026-09-25   (WRONG DAY)
        reads back as                        ->  2026-09-25T00:00:00Z
        row.sentOn.getTime() === dayStart.getTime()  ->  ALWAYS FALSE

    So a uniqueness key lands on the wrong day AND every equality check
    written against it is dead code that reports success. Both were live in
    the daily push: the in-memory "already sent today" guard never once
    fired, and only the database's unique index was actually preventing a
    repeat send. `lib/daily-push-rules.ts` now exports `istDayStart` and
    `istDayKey` as separate functions with the distinction written on them,
    and a test pins the pair.

    **Two general lessons worth more than the fix.** First: a unit test
    cannot find this, because the bug lives entirely in the database
    round-trip — it was found by driving the real engine against staging
    with a synthetic cohort (`scripts/test-daily-push.ts`), which is the
    argument for that script existing. Second: when an idempotency guard is
    backed by BOTH application logic and a unique index, the index will hide
    the application half being broken — right outcome, dead mechanism —
    until something reaches the case the index alone does not cover. Here
    that case was a batch mixing already-sent people with newly-eligible
    ones, which would have re-sent to everyone in it.

20. **A festival coupon has TWO date windows and they are not the same
    window.** `validFrom`/`validUntil` on the `Coupon` row say when a code
    may be REDEEMED. A `BOOKING_DATE` condition says which day is being
    PLAYED. For any event promo the venue asks for — a festival, a final, a
    long weekend — the dates they say out loud are the *play* dates, and the
    advance bookings are most of the volume. Put the festival in `validFrom`
    and the coupon reads perfectly, activates on exactly the right morning,
    and has already refused every booking made in the fortnight beforehand.
    So: the event goes in the condition, and `validFrom` opens immediately.
    `validUntil` is the end of the last playable day, since after that the
    condition can no longer match anything. `NAVRATRI25`
    (`scripts/seed-navratri-coupon.ts`) and the earlier `WORLDCUP25` are
    both shaped this way.

    Two consequences of `autoApply: true` that are easy to meet by surprise.
    (a) Candidates are gathered by `getAutoApplyCouponCodes`
    (`actions/sport-promo.ts`) ordered `createdAt desc`, and the checkout
    applies the FIRST one that validates — newest wins, not largest, so
    before adding one check what else is auto-applying for that sport.
    (b) On both web and app, a successful auto-apply sets `newUserApplied`,
    which HIDES the discount-code input entirely. For the nine days a
    cricket/football customer therefore cannot type any other code at
    checkout — including `MANAGEMENT`. That is pre-existing behaviour, not
    new (pickleball has lived with it since `PICKLEBALL-FLAT100`), and staff
    comps go through the admin booking panel rather than customer checkout,
    but it is the kind of thing that gets reported as a bug.

    Verifying one of these from a script needs the HTTP endpoint, not the
    function: `validateCoupon()` calls `auth()`, so outside a Next request
    scope every answer is "Failed to validate coupon" — including the ones
    that look like passes. Mint a token with `signMobileToken`, create a
    real `SlotHold`, and POST `/api/mobile/booking/apply-coupon`.

22. **Adding a sport: the compiler finds five of the forty places.** Sport
    is a Prisma enum, so `Record<Sport, …>` maps fail to compile the
    moment a value is added — five did, and they took minutes. The other
    thirty-four were runtime arrays and hand-written unions, and nothing
    reports those: the sport simply does not appear in that picker, that
    filter, that zod schema. A coupon scoped to it is rejected as invalid
    by a validator that has never heard of it, and the only symptom is a
    customer saying "it says my code isn't valid".

    Most now derive from one source — `ALL_SPORTS` (`Object.values(Sport)`)
    on the web, `z.nativeEnum(Sport)` in schemas. Four genuinely cannot:
    `lib/challenge-rules.ts` is pure by design, `lib/sport-theme.ts` is
    used by client components, and the app has no Prisma client at all.
    Those keep literals and are pinned by **`tests/sport-parity.test.ts`**,
    which is what fails when somebody adds a sport to schema.prisma and
    stops there.

    The one that nothing would have caught: `apps/mobile/src/lib/admin-events.ts`
    gates which sport survives into the admin analytics breakdown. A sport
    missing there has its facet dropped from every log row — the bookings
    exist and the per-sport chart just never mentions them.

23. **Two sports on one floor share a ZONE; that is the whole mechanism.**
    `CourtConfig.zones` is what `zonesOverlap()` reads, and it is why
    booking the football Full Field already blocks the cricket one — both
    list the same four turf zones. Table tennis is the pickleball court,
    so it carries `SHARED_COURT` too.

    Give a co-located sport its own zone and the floor becomes sellable
    twice over at the same hour, to two different customers, with nothing
    reporting it until both turn up. It is the most expensive mistake
    available in this area and it is one line. `tests/sport-parity.test.ts`
    asserts the overlap as a property of the pair, and the seed script
    refuses to report success without it. Verified end-to-end against
    staging rather than reasoned about: booking table tennis at 19:00
    flipped pickleball's 19:00 to `booked` and left 21:00 alone.

    Related, and separate: `courtGroupKey` (`sport|size|category`) is NOT
    this. That governs pass interchangeability, and table tennis is
    deliberately its own group — sharing a floor does not mean a
    pickleball pass pays for a table-tennis hour.

24. **A sport's URL slug is hyphenated, and that is an SEO decision.**
    `"TABLE_TENNIS".toLowerCase()` gives `table_tennis`, which round-trips
    through `toUpperCase()` perfectly — so nothing breaks and the URL
    ships. But Google reads a hyphen as a word separator and an
    underscore as a joiner, so `/book/table_tennis` is the single token
    "tabletennis" and matches nothing anybody searches for. `sportSlug` /
    `sportFromSlug` in `lib/court-config.ts` own this; `sportFromSlug`
    still accepts the underscored form so older links keep working.

    Three routes parse that param (`[sport]`, `[sport]/[configId]`,
    `[sport]/medium`) and all three must use the helper. Missing one is
    invisible to `curl`, which does not follow the redirect: the landing
    page returned 200 while the page it redirects to 404'd. A screenshot
    found it.

25. **A 401 in the app is forever, not for a moment.** Two settings in
    `apps/mobile/src/lib/queryClient.ts` compound:

        retry: … if (status >= 400 && status < 500) return false
        refetchOnWindowFocus: false

    Neither is wrong. A 4xx *is* deterministic. But together — plus a
    home screen that never unmounts inside the tab navigator — one 401
    removes a feature for the whole session, and the only symptom is
    absence: no error card, no skeleton, no log line. It looks exactly
    like somebody deleted the feature, and it was reported that way.

    The Challenges home card was ungated and keyed without the viewer,
    so opening the app signed out killed it until a cold start. Nine
    days. **`tests/app-authed-queries.test.ts`** now guards the handful
    of surfaces where this can line up — reachable signed out AND still
    mounted through sign-in. It also asserts both queryClient settings
    still hold, so if either changes somebody re-reads the premise
    rather than inheriting a rule whose reason has evaporated.

    Everywhere else is already covered, and it is worth knowing why:
    screens behind the Account wall or the admin shell never render
    signed out, and a session that merely EXPIRES hits AuthProvider's
    401 handler, which signs out and routes through Phone/OTP — so the
    screen remounts and refetches on the way back.

26. **An admin setting reaches the web and the app by two different
    roads, and only one gets purged.** `setInfoBar` revalidated `/` and
    the admin page. The APP reads `/api/info-bar`, a separate route
    carrying `export const revalidate = 300`, which nothing purged — so
    the website changed the instant Save was pressed and the phone did
    not. Reported as "the information bar is not rendering in the app";
    it was rendering, just the previous one. `setRainBanner` had the
    identical gap, and that one decides whether people set off for the
    venue.

    **Then the same staleness again, one layer up.** Even with the
    server fixed, the app kept the old bar: nothing bridged app
    foreground to react-query's `focusManager` — "focus" is a browser
    concept and never fires in React Native unless wired — so a resume
    refetched nothing. Cold start corrected it via the disk-cache
    refetch; resuming never did. The bridge now exists, the global
    `refetchOnWindowFocus` stays `false`, and only the two announcement
    queries opt in.

    The general shape: **when an admin toggle feeds both surfaces, ask
    which route each one takes and purge both.** The web is a server
    component reading live; the app is an ISR route plus a persisted
    client cache. Two caches, two fixes.

21. **`new Date("2026-10-19")` is 05:30 IST, and an admin date picker hands
    you exactly that string.** Every discount form in the product — web
    coupons, web discount codes, web cafe discounts, and the two app admin
    screens — submits `validFrom`/`validUntil` as a bare `YYYY-MM-DD`, and
    all fourteen write sites fed it straight to `new Date()`. A window
    typed as 11–19 Oct therefore opened 5.5 hours late and closed **18.5
    hours early**, taking the whole last evening with it.

    It is invisible from the UI. The dialog still reads 19/10/2026 after
    the save; the only symptom anyone gets is customers saying a discount
    "stopped working". It cost NAVRATRI25 its final evening on 2026-10-09:
    seeded correctly at 23:59:59 IST, then hand-edited to exclude the
    bowling machine, and that one save silently moved the end to 05:30.

    All fourteen now go through `istValidityBound` in `lib/ist.ts`, which
    is where this arithmetic already lived. A full timestamp passes through
    untouched, so the seed scripts still mean the instant they state.

    **The half that is easy to forget.** Fixing only the write makes things
    worse. A start bound correctly stored as IST midnight is 18:30 UTC *on
    the previous day*, so `toISOString().split("T")[0]` (web pages) and
    `iso.slice(0, 10)` (app screens) then display it a day early — and
    because those screens feed the displayed string straight back on save,
    every subsequent edit walks the window one day earlier. Reads go
    through `istDateKey` (web) and `istDateKeyOf` (app, new in
    `apps/mobile/src/lib/ist-date.ts`) for that reason. Whenever a stored
    instant stops being "midnight-ish UTC", audit what renders it.

    Two things generalise beyond coupons. A `<input type="date">` anywhere
    in this repo means an IST calendar day, never a UTC one. And the app's
    local `isoDate()` helpers used device-local getters — correct only
    because the admins' phones happen to be in India, which is not a
    property of the code.

27. **A discount that cannot be computed from a total needs the slots, and
    asking the client for them is a self-service discount.** The Diwali
    Bumper is "cricket and football, all day, one price ₹1500". The full
    turf is ₹2000 from 17:00 and ₹1600 before it, so a flat rate needs
    ₹500 off one band and ₹100 off the other — **no percentage and no
    flat amount hits both**, and flattening the two bands is the entire
    offer. Hence `DiscountType.TARGET_PRICE`, where `Coupon.value` is the
    price the customer ENDS UP paying per slot and the discount is the
    sum of (price − target), floored *per slot*.

    Three things about it are worth carrying forward.

    **The per-slot floor does the court filtering for free.** A coupon
    can filter by sport but cannot say "full field only". Read literally,
    "one price for cricket and football" would RAISE the ₹1000–1200 half
    courts and the ₹500–800 leather pitches to ₹1500. Flooring at zero
    per slot means anything already at or below the target is untouched,
    so the offer lands on the full turf and nothing else — without a
    court filter existing. `scripts/seed-diwali-coupon.ts` prints the
    resulting price for every court and band against the live
    `PricingRule` table and refuses if the figure discounts nothing,
    because a coupon that quietly does nothing while twelve push
    notifications advertise it is the failure worth preventing.

    **`validateCoupon` is a server ACTION, so its context is attacker
    input.** The obvious signature takes `number[]` of slot prices. That
    is a self-service discount: post `[999999]`, read back the saving. It
    takes a `holdId` instead and reads the hold itself, scoped to
    `userId`, so a caller can only describe a hold that is really theirs.
    The admin counter path has no hold, so it does pass prices — honoured
    only after `requireAdmin()`, because **the gate is the session and
    never the argument** (`lib/admin-auth.ts` explains why at length).
    Absent either, TARGET_PRICE **refuses**: pricing a ₹1500 target off a
    three-hour ₹6000 total gives ₹4500 off instead of ₹1500, so failing
    closed is the difference between the offer and a ₹3000 giveaway.
    Cafe, tournament and camp scopes have no hold and so can never
    satisfy one, which is correct.

    **A new enum member finds every place that assumed two.** The
    compiler caught the legacy `DiscountCode` path (which shares the enum
    but has no slot awareness); the ones it could not catch were string
    comparisons that fall through an `else` — the public coupons page,
    the mobile admin counter preview, the admin list labels — each of
    which would have read ₹1500 as ₹1500 **OFF**. Grep for the OTHER
    members, not just the one you added. And `actions/sport-promo.ts`
    refuses to put a TARGET_PRICE coupon on the slot tiles at all: that
    function gets no play date, so a strikethrough would quote ₹1500 on
    every date in the calendar including ones checkout charges ₹2000 for.
    The offer still auto-applies at checkout, which runs the full
    validator and does honour `BOOKING_DATE`. NAVRATRI25 shipped the same
    way.

    Deploy order matters: Postgres rejects an enum value it has never
    heard of, and `prisma db push` runs inside the Vercel build, so the
    coupon **cannot be seeded until the schema is live**. The workflow
    checks for the enum and says so rather than failing on a bare 22P02.

28. **Awards are only as good as player tagging, and a scorer can skip it.**
    The tournament scorer console lets a match be scored ball-by-ball with
    no `batterId` / `bowlerId` on the delivery — `{"runs": 6}` is a valid
    event. The innings total, the commentary and the result are all
    correct; there is simply nobody to attribute anything to. Three
    COMPLETED matches on staging ("Claude Test Cup", 35 events) are exactly
    this, and the awards engine correctly produced nothing for all three.
    **So "no MVP" almost never means the maths is broken — it means the
    log has no names in it.** Both Leaders tabs now say that in words
    rather than rendering an empty table, because an empty table reads as
    a bug. If the school cup wants awards, the scorers must tag players.

    Two more things that fell out of building it. **A rating can be
    negative** — a duck is −5 and nothing cancels it — so every bar width
    computed as `rating / max` has to clamp at 0 or it goes negative;
    real data produced this on the first run against the Premier League
    match. And **TABLE_TENNIS derived no player stats at all**:
    `deriveStats` branched on `PICKLEBALL` while the score fold fell
    through to the pickleball branch for both, so a TT match scored
    perfectly and left every player with nothing — no leaderboard, no
    awards. `DEFAULT_STAT_FIELDS` was missing a TT entry too, which would
    have discarded the stats anyway via the `validKeys` filter. Both
    fixed. When a sport is added, the fold is not the only place that
    branches on it (see gotchas 22–24 for the same lesson).



29. **"Does this booking hold the court?" and "does this booking still
    exist?" are two questions, and one constant was answering both.**
    Reported from the desk: a single booking covering 4–6pm, customer
    never turned up, marked ABSENT at half past four — and the 5–6pm hour
    stayed off sale to every customer on the website and the app. The
    court was empty, the advance was already forfeit and kept, and the
    second hour simply could not be sold.

    The cause was a divergence that read like a decision. 9ca11a42 fixed
    a real defect — closing a booking out put its slot back on sale
    *while the party was still on the court* — by adding both terminal
    statuses to every occupancy query. COMPLETED belonged there; ABSENT
    got swept along with it. The counter was then carved out with a
    private narrower list in `actions/admin-booking.ts`, so the front
    desk could re-sell a no-show and nobody else could, and three
    comments told the next reader "do not align them".

    There are now two exported rules in `lib/availability.ts`:
    **`SALE_BLOCKING_BOOKING_STATUSES`** (CONFIRMED, PENDING, COMPLETED)
    answers "may this hour be SOLD", and every sale-deciding path uses
    it — the customer grid, the bowling grid, all three write-time
    conflict guards, recurring series and equipment. **`OCCUPYING_BOOKING_STATUSES`**
    keeps ABSENT and answers "is there a booking to DRAW and to COUNT" —
    the admin calendar and the money tiles, which must keep the no-show's
    pill and its forfeited advance. The counter's private copy is gone;
    it aliases the shared rule.

    Two things worth carrying forward. **The grid and the write-time
    guard must answer the same question** — a slot shown free that
    checkout then refuses is worse than one never offered, which is why
    the fix had to touch five files and not one. And **the bug survived
    the shared constant** because `actions/booking.ts` and
    `actions/equipment.ts` had hardcoded their own
    `["CONFIRMED","PENDING","COMPLETED","ABSENT"]` inline; fixing the
    constant alone would have missed them. `tests/booking-occupancy.test.ts`
    greps the sale-deciding files for an inline ABSENT list for that
    reason. `reopenNoShowBowlingSlots`, 102 lines that existed only to
    undo the ABSENT block on the bowling grid, is deleted — the grid no
    longer applies it.

30. **The live kitchen board has no date filter, so any order that is not
    "now" has to be born COMPLETED.** Found while adding an order-date
    picker to the cafe POS (web + app admin), so the counter can ring up
    a sale that already happened or one taken in advance.

    `getLiveCafeOrders()` selects every order in PENDING / PREPARING /
    READY with **no date bound at all**, ordered `createdAt` ASC. The
    existing status routing sends any order containing a kitchen-prepared
    item (`CafeItem.quantity` IS NULL) to PENDING. Put those together and
    a backdated order holding one sandwich pins itself to the *top* of
    the kitchen board — oldest first — and sits there until a human
    notices and cancels it. A future-dated one appears on the board
    today, days before the food is wanted. So `adminCreateCafeOrder`
    now completes any order whose date is not today, whatever it
    contains. The kitchen pipeline only means something for a ticket
    being cooked now.

    Two more things that bit in the same change. **The date has to be
    written to two columns, because two readers disagree about which one
    is the sale date**: cafe analytics buckets on `CafeOrder.createdAt`
    (see the header of `actions/admin-cafe-analytics.ts`), while
    `app/api/cafe-invoice` prints `payment.confirmedAt ?? createdAt`.
    Stamp only one and the takings move but the customer's bill does
    not, or the reverse. **And the instant must be midday IST, not
    midnight anything** — `istNoonUtc()` in `lib/ist.ts`. Midnight UTC
    happens to land on the right IST day (05:30 IST), which is why a
    careless version passes every test on a dev Mac *and* on Vercel;
    midday is the only choice that keeps 12 hours of clearance from
    either day edge, and it keeps the hour-of-day chart off a 00:00 that
    never served anybody.

    The cafe **register** import (`confirmRegisterOrders`) carries the
    date too, as **one date per upload, not per row** — a page of the
    paper register IS a day, which is the unit the book is kept in, and
    it is almost never the day somebody photographs it. It is
    deliberately NOT derived from the rows' `time` column: that column
    is the customer's booking slot, not the moment of sale, which is
    the same reason rows are never grouped by it. The register
    validates the date **once before creating anything** — the action
    is called per row, so a bad date would otherwise surface as twelve
    identical row failures and no usable message. `resolveOrderDate`
    lives in `lib/cafe-order-date.ts` rather than in the action,
    because a `"use server"` module can only export async functions.

31. **Three quarters of booking cash is dated by an edit-history row, not
    by the payment.** Found while building the cash-vs-online collections
    tally on Analytics → Overall.

    `Payment.confirmedAt` is stamped when the ADVANCE is confirmed and is
    then deliberately left alone (`actions/admin-booking.ts` says so in
    as many words). The venue-side remainder — the money actually handed
    over at the counter, often days later — carries no timestamp of its
    own. In November 2026 that remainder was **₹56,625 of ₹76,150**, 74%
    of booking collections. Date it from `confirmedAt` and a daily cash
    tally is wrong by most of its value while looking entirely sensible.

    The collection event IS timestamped, as a `REMAINDER_COLLECTED` row
    in `BookingEditHistory` — but its amounts live only inside a
    generated sentence ("Rs.200 Cash + Rs.500 UPI QR"); `previousAmount`
    and `newAmount` are null on those rows. For a few hours this report
    therefore took the **date** from the history row and the **amounts**
    from the structured columns, which worked but meant a money screen
    was reading an audit log on every page load.

    **FIXED, 2026-11-18: `BookingSettlement`.** One row per instalment
    with a real `receivedAt`, same shape as `CafeOrderSettlement` on
    purpose. `Payment.remainder*` stays the source of truth for TOTALS
    (the P&L, the CA report and the booking detail all still read it);
    the rows add the WHEN and the per-visit split. The invariant both
    writers hold, and `tests/booking-settlement.test.ts` pins, is
    `SUM(settlement legs) = Payment.remainder* columns` — one rupee of
    drift and two screens disagree about one booking with no way to tell
    which is right.

    Two parts of this are load-bearing and look removable:

    - **The legacy fallback in `getCollections` stays.** `prisma db push`
      runs inside the Vercel build; the seed that backfills runs in its
      own path-filtered workflow afterwards. Without the fallback, every
      venue-side rupee vanishes from the screen in the window between
      them. It matches nothing once the backfill has run. Verified
      against production both ways before shipping: ₹7,17,701 across 344
      day/channel cells, **0 cells differ**, with the table empty AND
      with it backfilled.
    - **`splitRemainders` now compares settlement rows to collection
      events** rather than counting multi-visit bookings. The 19
      historical two-visit bookings were backfilled as ONE row dated to
      the later visit, because the per-visit amounts never existed
      anywhere, so they are still approximate and still counted. A
      booking collected over two visits *since* the ledger landed has
      two rows and two events and drops out on its own.

    **Followed on, 2026-11-21: the date is now an INPUT.** A ledger row
    was still dated when it was *recorded*, so Tuesday's cash entered on
    Wednesday was still filed on Wednesday — the report had a date
    column that the counter could not answer. Web and app both pick the
    day now (`receivedAt`, "YYYY-MM-DD", IST), it sets both the
    settlement row and `confirmedAt` when that collection completes the
    payment, and a back-date is written into the audit note so the row's
    own `createdAt` can be reconciled against the day it was entered
    for. See **gotcha 33** for the storage rule, which is not the
    obvious one.

    Three more things that pass went and checked rather than assumed, all
    of which contradict something written down. **Every money column in
    this codebase is RUPEES** — including `CafePayment.amount`, despite
    the header of `actions/admin-pnl.ts` claiming it is paise (it is not;
    that comment is stale and only harmless because the P&L reads
    `CafeOrder.totalAmount` instead). **`TournamentTeam.paymentMethod` is
    free text, not the enum**, and production holds `UPI_DQR` and
    `STATIC_QR` in it — a classifier written against `PaymentMethod`
    silently drops them. And **money with no method recorded exists**
    (one ₹2,400 pass), so the report gives it its own column instead of
    guessing: in a reconciliation screen a number in the wrong column is
    worse than one you can see is missing.

    Note the basis difference, which is intentional: the P&L books a
    booking on the PLAY date, the collections panel on the day the money
    moved. They are not supposed to agree.

    **The income sources are six, not five.** Bookings, Cafe, Passes,
    Tournaments (team fees AND organiser venue hire) and Camps are the
    five the P&L counts. The sixth is the **shop** — `ProductOrder` /
    `ProductOrderPayment` — which the P&L omits and which is nearly
    dormant (one completed sale, ₹150 cash, May 2026). It is in the
    collections report AND, since 2026-11-18, in the P&L — a dormant
    source that starts being used would otherwise go missing from both
    with nothing to say so. Note what that means for history: every P&L
    figure produced before that date understated income by the shop's
    take, which is ₹150 in all, one cash sale in May 2026, which is
    exactly why nobody noticed.

    **Its amounts are in PAISE** (`ProductOrderPayment.amount`,
    `ProductOrder.totalPaise`) — the only money columns in this codebase
    that are, so anything summing across sources must divide at that
    boundary. Both call sites do it in SQL, at the source, rather than
    downstream where a reader would have to remember.

    Adding an income stream touches five places and **the compiler
    catches only three of them**: `PnlColumn` in `lib/pnl-math.ts`, the
    query and its destructure, `blank()`, `addStream`, and the
    `totalIncome` sum are all type-checked — but the ROW in
    `pnl-table.tsx` is not. Miss that one and the money is in the total
    with no line explaining it. Grep the table for the stream name
    before believing a green typecheck.

32. **Correcting a payment's split must move money between COLUMNS, never
    between DATES.** The rule that governs `updateRemainderSplit` and
    `lib/booking-settlement.ts`, and the one a reasonable implementation
    gets wrong.

    A split correction says "that was UPI, not cash" about money that
    already arrived. So it must not append a settlement row dated today
    — that would move last Tuesday's cash onto the day someone noticed
    the typo, which is the exact failure the ledger exists to prevent.
    The corrected totals are spread back over the rows that are already
    there, every `receivedAt` untouched.

    The subtle part is the weighting. Spreading each leg in proportion to
    **that leg's** prior distribution looks right and is wrong: a ₹1200
    balance taken as ₹300 then ₹900, both cash, corrected to all UPI,
    finds no prior UPI anywhere and dumps all ₹1200 on the later visit.
    Weight by **how much of the balance each row closed** (cash + UPI +
    goodwill cut) and each date keeps the money it held, in the new mix
    of columns. The first version of this shipped the per-leg bug and
    the test suite did not catch it, because every case in it had
    cash-only priors, where the two rules happen to agree — see the
    "a row's share is its whole contribution, not its cash" test, which
    exists solely to tell them apart. Worth remembering as a test-design
    lesson, not just a money one: a suite whose fixtures all have the
    same shape cannot distinguish two rules that agree on that shape.

33. **A back-dated day must be stored as 00:00 UTC, which is 05:30 IST
    the SAME morning — never as IST midnight.** The rule behind
    `lib/settlement-date.ts`, shared by both venue-side ledgers
    (`BookingSettlement`, `CafeOrderSettlement`).

    Both ledgers are now written from a date someone picks at a counter,
    because the balance is routinely handed over days after the advance
    and recorded later still. That date decides which IST day's column
    the money lands in, and every report buckets by `receivedAt +
    330 minutes`. So IST midnight — the intuitive choice, and what
    `new Date("2026-11-14T00:00:00+05:30")` gives you — is 18:30 UTC on
    the **13th** and files Saturday's cash under Friday. 00:00 UTC lands
    at 05:30 IST on the intended day, with the most room on either side.

    Note this is the opposite-facing twin of **gotcha 21**, not a
    contradiction of it: there, `YYYY-MM-DD` parsed by `new Date()`
    being 05:30 IST was the BUG, because the value was a validity
    *boundary* and lost the first 5.5 hours of its day. Here the same
    instant is the FIX, because the value is a day *label* read through
    the IST shift. Ask which of the two a date column is before
    changing how it is parsed.

    Three smaller rules the same parser enforces, each of which was a way
    to be quietly wrong:

    - **Today keeps the clock time.** Only a back-date is stored as a
      bare day. Two instalments taken an hour apart would otherwise
      share one timestamp and lose the order they happened in.
    - **"Today" is the IST day, not the UTC one.** Between 00:00 and
      05:30 IST the server is still on yesterday, and a UTC comparison
      calls the only sensible date the future and refuses it.
    - **`notBefore` compares IST days, not instants.** A booking made at
      20:00 IST, settled "that day", stores 05:30 IST — an instant
      *earlier* than the booking. Comparing instants rejects a correct
      answer.

    The app gets day chips, not a date picker: a picker needs a native
    module, a native module needs a store build, and this shipped over
    the air. `getRecentDatesIST` / `shortDayLabelIST` in
    `apps/mobile/src/lib/ist-date.ts`, with no web counterpart on
    purpose — the web forms use `<input type="date">`.

    Still open: there is no way to CORRECT the date on a collection once
    recorded. The split editor deliberately never moves dates (gotcha
    32), so a wrong date has to be fixed in the database today.

34. **`CafeItem.isAvailable` is the soft-delete flag, so it could not
    also be the "show it to customers" flag.** The reason a second
    column exists rather than a reuse of the one that was already
    there.

    `deleteCafeItem` does not delete — it sets `isAvailable = false`,
    because `CafeOrderItem` rows point at the menu item and a hard
    delete would gut order history. Every path therefore reads that
    flag as "do we sell this at all", admin walk-in order entry
    included (`getCafeItems({ showUnavailable: false })`, the
    create-order screens on web and app). So the obvious implementation
    of "hide this from the website" — flip `isAvailable` — also takes
    the item off the counter's own order screen, which is the exact
    opposite of what the venue asked for. They want a cigarette packet
    or a trial dish sellable at the counter and invisible online.

    Hence **`isCustomerVisible`** (`@default(true)`), independent of
    `isAvailable`, and the rule that the two are read by different
    callers:

    - **Customer paths** spread `customerVisibleCafeItem()` from
      `lib/cafe-visibility.ts` — never a hand-written pair of booleans.
      That is `/cafe`, `/api/mobile/cafe/items`, both customer
      order-create paths, the payment-intent capture in
      `lib/cafe-intent.ts` (which checks the loaded row via
      `isCafeItemCustomerVisible` so the error can name the item) and
      the printable menu at `/api/cafe-menu-pdf`.
    - **Admin paths** keep filtering `isAvailable` alone. That is what
      leaves a hidden item sellable.

    The helper exists so the rule is one edit and not a grep — add a
    customer-facing cafe query and it is the thing to reach for. Two
    traps it also closes: the mobile menu endpoint used to return
    **every** row and let the screen skip unavailable ones client-side,
    so retired items were on every phone and a hidden item would have
    been too — it is filtered server-side now, which also means older
    app builds honour the toggle with no OTA. And both write paths
    default a missing flag to **true**: an older client that does not
    send the field must create a listed item, never a hidden one.

35. **A cafe order has three money figures, and the split belongs to
    the middle one.** The rule behind `lib/cafe-capture.ts`.

        order.totalAmount       the bill
        CafePayment.amount      what the COUNTER took, on its own date
        CafeOrderSettlement[]   instalments that arrived later, each
                                carrying its own date

    Pending is derived from all three and never stored. The trap is
    that `CafePayment.amount` equals the bill only on a one-shot
    fully-paid order — which is most of them, which is why code that
    assumes it survives. It stops being true the moment an order is
    part-paid, or its balance arrives later (`settleCafeOrderDue`
    flips the counter row to COMPLETED and deliberately leaves its
    amount and `confirmedAt` alone, because that row is the receipt
    for what was taken that day).

    **`splitCashAmount + splitUpiAmount + splitDiscountAmount` adds up
    to `CafePayment.amount`, never to the order total.** The reason it
    matters: `actions/admin-collections.ts` reads those two money
    slices straight out as the day's cash and online takings. Slices
    that disagree with the amount do not look wrong on the order page
    — they silently misreport the till. `updateCafePaymentSplit` was
    validating against the order total and refusing anything that was
    not COMPLETED; on a part-paid order that pair of rules meant the
    collection could not be corrected at all, and would have
    over-stated the day's cash if it could.

    Two bugs of the same family, fixed here, worth recognising
    elsewhere: the Edit Payment modal seeded its "captured amount" box
    from the ORDER TOTAL while writing it to `CafePayment.amount`, so
    opening it on a part-paid order and pressing Save silently marked
    the balance collected; and its Razorpay-id field wrote into
    `utrNumber`, which the next line overwrote.

    Consequences for anything that edits this money:

    - Moving the amount on a split payment must re-state the slices.
      `resolveCaptureEdit` refuses the edit rather than guessing which
      slice absorbed the change — guessing is how a till report goes
      wrong quietly.
    - Counter + settled-later can never exceed the bill. The
      settlement path already enforced its half; the counter path now
      mirrors it.
    - A correction never moves `confirmedAt`. Money moves between
      columns, not between days — the same rule as gotcha 32.
    - Status is derived (`statusForCapture`), not asserted. REFUNDED
      and FAILED stay manual: they are claims about the transaction,
      not about the arithmetic.

    The arithmetic is pure and lives in `lib/cafe-capture.ts` so the
    server action and the admin form cannot drift;
    `tests/cafe-capture.test.ts` pins it.

    **Instalments follow the same shape, with one difference.** A
    settlement's `cashAmount + upiAmount` IS its amount — there is no
    discount slice, because a write-off is not something a customer
    hands over later. `resolveSettlementEdit` holds the ceiling:
    counter + EVERY instalment never exceeds the bill, with the row
    being edited excluded from the sum (it is being replaced, not
    added). Without that rule on the edit path, recording ₹80 and then
    editing it to ₹800 is a back door into revenue the venue never
    received — `settleCafeOrderDue` guards the create path only.

    Every write that changes how much is captured calls
    `reconcilePaymentStatus`, or an order reads COMPLETED while owing
    money (delete the instalment that closed it and it must reopen).
    It only ever moves between PARTIAL and COMPLETED: REFUNDED and
    FAILED are claims about the transaction that arithmetic must not
    overturn.

    A settlement delete is a HARD delete. The row is the receipt, and
    a soft-deleted one has to be filtered out of every query that sums
    the table — one missed filter and the money is back in the
    takings. The history row carries what it said.

36. **"Night only" is not a rule on the December coupon — it is the
    price table.** And the condition that looks like it would do the
    job, `TIME_WINDOW`, is the wrong one.

    `TARGET_PRICE` floors its saving at zero PER SLOT, so a ₹1800
    target lands on the ₹2000 peak band (17:00–02:00) and cannot touch
    the ₹1600 daytime band — it would have to RAISE it, which the
    floor forbids. That is also why the offer reaches only the full
    turf: the half courts (₹1200) and leather pitches are already
    below the target. No sport, size or hour filter is doing any of
    this work.

    The consequence to carry: **if the off-peak rate is ever raised
    above ₹1800, a night-only offer silently starts discounting
    daytime.** `tests/december-2026.test.ts` asserts
    `OFF_PEAK < NIGHT_RATE` and the seeder refuses to write when a
    daytime band would come down, so the change cannot pass quietly —
    but the fix then is an explicit hour condition, not a nudge to the
    constant.

    **`TIME_WINDOW` checks `now.getHours()`** — the hour the customer
    is REDEEMING at, not the hours being booked. A 2pm purchase of an
    8pm slot fails it; a 10pm purchase of a 7am slot passes. It is
    also server-local, which on Vercel is UTC. Same class of mistake
    as gotcha 20 (validFrom vs BOOKING_DATE): the condition names a
    time, so it reads as being about the booking. It is not. Nothing
    live uses it; do not reach for it to gate play hours.

    The genuinely new rule is `MIN_CONSECUTIVE_SLOTS`, which asks for
    a RUN of hours, not a count — two hours with a gap leaves the
    pitch empty in the middle, which is the thing a block offer exists
    to avoid. It reads the hold's `hours` server-side and fails closed
    when it cannot see them, so the admin counter path has to pass
    `adminSlotHours` (behind the same admin-session gate as
    `adminSlotBasePrices`) or every counter booking is refused the
    rate.

    **Anything with a slot-shaped condition has FOUR places to touch,
    not one.** The server validates, and then the web create-booking
    form and the app's create-booking screen each PREVIEW the discount
    with their own copy of the maths. Those previews are not cosmetic:
    the comment in both files says it plainly — the desk reads the
    figure out loud and collects it. A preview that ignores a
    condition quotes money the server then refuses, taking the whole
    booking down with it. So `listAdminBookingCoupons` now returns the
    conditions a form can evaluate (`minConsecutiveSlots`, the
    BOOKING_DATE window), both forms zero the preview and say why, and
    `lib/consecutive-slots.ts` is a mirrored pair with the app's copy
    so the two previews cannot drift from each other or from the
    server. Per-CUSTOMER rules deliberately stay in `restrictedNote`:
    re-picking slots cannot fix those.

    (While there: a per-user cap of 1,000,000 is the seeders' way of
    writing "unlimited", and the picker was rendering it as
    "1000000× per customer" at the booking desk.)

37. **The registration drive's hour defaults to the same hour as the
    everyday push, and a drive on a DRAFT sends nothing.**

    `Tournament.regDriveHourIST` had **no writer anywhere in the app**
    until 2026-12-04 — the wizard's `wizardData()` did not carry it —
    so every tournament ever created sat on the schema default of
    **19**, and all eight on production still do. It is now editable
    on the tournament's **Campaign tab**, beside the lines it sends
    (`getRegDriveSettings` / `updateRegDriveSettings`).

    The default matters because `DailyPushSettings.sendHourIST` is
    **also 19** on production (moved 15 → 19 for the Diwali run). So
    anything left on the default has its drive landing in the same
    hour as the everyday push. The default is kept — changing it would
    silently re-time every existing tournament — and the Campaign tab
    warns when the two hours match instead. **Set the hour explicitly
    when a drive matters**; the Christmas Cup is pinned to 16:00 in
    `lib/christmas-cup-2026.ts`.

    **A drive on a DRAFT sends nothing at all.** `driveRefusal` in
    `lib/tournament-reg-drive.ts` accepts only `REG_OPEN`, so a
    tournament seeded as a draft has its drive armed and silent until
    an admin walks it DRAFT → PUBLISHED → REG_OPEN by hand. There is
    no cron that opens registration at `regOpenAt`; `STATUS_FLOW` is
    manual end to end.

    Two things about the panel worth keeping. The diagnostic asks
    `driveRefusal` at the drive's **own send hour**, not at the wall
    clock: the hour check is the LAST of six refusals, so asking at
    3pm answers "not the send hour" for a drive that is in perfect
    health, which reads as a fault. And the hour dropdown offers only
    hours outside quiet hours, because `driveSettingsRefusal` (which
    existed, fully tested, with no caller — it was written for this
    screen) rejects the rest.

    No new cron is ever needed for a drive — `tournament-reg-drive`
    already runs `30 * * * *` and does nothing 23 hours in 24 per
    tournament. Picking an hour is free; adding a schedule is not
    (gotcha 15, and `docs/NEON-COMPUTE-COST.md`).

    **A `"use server"` module must export nothing but async
    functions** — including types. Every export is compiled into a
    server-action reference, and the transform emits one for a bare
    `export type` too, producing a runtime export that does not exist.
    `tsc` erases the type and sees nothing wrong, so this fails at
    BUILD or render and never in CI's typecheck. `RegDriveSettings`
    therefore lives in `lib/tournament-reg-drive.ts`, the same reason
    `TournamentWizardInput` lives in `lib/tournament-wizard-schema.ts`
    rather than in the action that uses it.

38. **`CourtConfig` ids are per-environment cuids — never hardcode
    one in a seeder.** Staging's cricket full field is
    `cmn5rkkb1…`, production's is `cmnz34taj…`. A script carrying
    either one works in exactly one database and dies in the other on
    `SlotBlock_courtConfigId_fkey`, which is how
    `seed-christmas-tournament.ts` failed its first staging run.
    Look the court up by shape — `{ sport, size, isActive }` — and
    throw if that returns zero or more than one, so a renamed or
    duplicated court is a sentence rather than a foreign key. The same
    applies to anything else seeded by id: coupons and banners are
    matched on `code` and `title` for exactly this reason.

    Related, and the reason it was not caught by reading: creating a
    `TournamentSlot` with a `courtConfigId` raises one `SlotBlock` per
    hour **immediately**, taking those hours off public sale before
    the draw is approved or the tournament is even published. For a
    peak window that is real money, so slots are opt-in
    (`--with-slots`) rather than part of creating a tournament.
    Existing bookings are never cancelled — a block only stops new
    ones — so the seeder counts and reports any already inside the
    window instead of pretending the hours are clear.

39. **An env var nobody sets is a hardcoded value with extra steps —
    and Groq retires models roughly quarterly.** The cafe register's
    vision model shipped on 2026-09-07 as
    `process.env.CAFE_VISION_MODEL || "qwen/qwen3.6-27b"`. Groq shut
    that id down on **2026-09-14**, seven days later.
    `CAFE_VISION_MODEL` was never created in Vercel, so the dead
    fallback *was* the live value and every register upload failed for
    three months, until 2026-12-15.

    The file already carried a comment warning about exactly this,
    citing `GROQ_MODEL` having done it once before. Putting the id
    behind an env var did not help, because the var was the escape
    hatch and not the setting: nobody sets a var that has a working
    default, so the default has to be right.

    Two rules come out of it. **The default must be a model that
    exists**, checked against
    <https://console.groq.com/docs/deprecations> whenever either Groq
    path is touched (`lib/cafe-register/vision.ts`,
    `lib/booking-bot/llm.ts`). And **a provider fault must not be
    worded like a user fault**: the 404 was reported as "Couldn't read
    the image", which reads as a blurry photo, so the admin retyped
    the page by hand and never reported a bug. 404 and 400 now say the
    model was rejected and that retrying will not help.

    **Resolved on 2026-12-15 by removing the dependency, not fixing
    it.** `lib/cafe-register/vision.ts` is gone; the reader is in-house
    (gotcha 40). The rule still binds `lib/booking-bot/llm.ts`, which
    is still on Groq.

47. **Cafe register: three rules worth keeping.**

    **Image storage is bounded by MENU SIZE, not by upload count.** The
    page photograph was never stored, but the per-cell crops were kept
    twice over with no limit: `CafeRegisterUpload.rawResult` held a
    base64 PNG per item cell for every upload forever, *including
    pages read and abandoned*, and `CafeCellSample` had no dedupe at
    all. Now: `rawResult` is cleared on confirm and swept from
    abandoned uploads older than a week, samples are skipped when
    `(kind, label, signature)` is already known, and crops are capped
    at **4 per label**. The dedupe is not only about disk — the
    matcher is a weighted vote, so a duplicated sample votes twice and
    one page can out-shout the shop's whole history. The sweep runs
    **on the next upload, never on a cron**: a schedule tight enough to
    matter would pin the Neon compute awake and cost more than the rows
    it deletes (gotcha: see `docs/NEON-COMPUTE-COST.md`).

    **The reader's decode scales photos UP to 1400px, and the page
    suite must mirror it.** Every threshold downstream is a pixel count
    tuned at that working width — the binarize window is width/60, a
    column rule has to run 12% of the height. The decode used to cap
    the width (`withoutEnlargement: true`) rather than scale to it, so
    a photo forwarded through WhatsApp (720px) was measured at half the
    size every constant assumed: ONE column rule, zero rows, and an
    outright refusal on a page that was photographed perfectly well.
    Upscaling adds no detail; it puts the page at the size the
    measurements were written for, which is the thing that was missing.
    `tests/cafe-register-pages.test.ts` keeps its OWN copy of the
    decode, commented "exactly as the live reader does" — **it is a
    sync pair with `lib/cafe-register/read.ts` and two fixtures are
    under 1400px**, so a change to one that skips the other silently
    tests a decode production does not run.

    Two things tried and REVERTED, so they are not tried again blind:
    measuring the rule threshold against the median of candidate lines
    instead of the tallest, and scoring columns by longest unbroken run
    (`columnRun`) instead of total ink. The second is the better idea
    on paper — total ink cannot tell a ruled line from a column passing
    through fourteen rows of handwriting — but both broke three
    real-photograph tests and neither recovered the missing columns on
    the page that prompted them. The honest limit is resolution: at
    720px the thinner dividers are one pixel wide and break under
    thresholding, so the reader finds four of six columns and warns.

    **A photographed register page BENDS, and that — not resolution —
    is what defeated the reader** (`lib/cafe-register/dewarp.ts`). The
    register is a bound diary shot by hand: the page curves out of the
    spine and the camera is never square to it, so a rule drawn
    straight on paper drifts sideways as it descends, by up to 80px on
    a real page, and in BOTH directions at once (three rules drifting
    right by 37/47/81px while two drift left by 16/24). A detector
    that projects ink onto straight columns cannot see such a line at
    all. The page was blamed on resolution twice and the admin asked
    twice for a better photograph; three uploads at 720, 1013 and
    1200+px failed identically, which is the proof — **a sharper
    picture of a bent line is still a bent line.**

    The repair traces each rule, fits a smooth curve to it, and
    resamples so the curves become straight; then does the same
    sideways, because straightening one axis alone leaves the row
    ladder reading welded-together rows. Three things about it are
    load-bearing and were each learned by getting them wrong:

    - **It is a FALLBACK, never the main path.** Run unconditionally
      over the four reference pages it turns three of them from six
      columns into five. `findGrid` reads the page as-is first and
      only straightens when that misses the expected column count,
      accepting the second reading only if it lands closer.
    - **Each traced path is smoothed before use.** The warp is exact
      at every line, so it is exact about each line's jitter too: a
      path that jumps where handwriting crosses it shears a band of
      the page and tears the item text away from its own qty and
      price. That is worse than the bug being fixed, because a crop of
      the wrong row is saved to the learning store as a confirmed
      example. Note the one test gap here: `smoothPath` has a unit
      test, but nothing fails if `straightenAxis` stops calling it —
      the shear is not cleanly separable in the grid numbers (14.1 vs
      18.3 on a row-discontinuity measure).
    - **A global smooth surface was tried and does not work.** It
      cannot shear, but it leaves 15-22px of bend, and the columns
      still are not found. Piecewise-between-smoothed-lines is the
      combination that works.

    **The browser's pre-upload downscale is capped on WIDTH, not on
    the longest side** (`fitForReader` in `register-client.tsx`). A
    register page is photographed portrait, so capping the longest
    side caps the HEIGHT and lets the width fall wherever the aspect
    ratio puts it: the old cap of 1800 handed a 3024x4032 phone photo
    to the server at **1350px wide**, under the reader's own 1400px
    working width. The failure was invisible from the server — the
    page simply looked like it had been sent a small photo, and the
    admin was told to send a better one when the browser was
    throttling it on the way out. Bytes are not the constraint here
    (`bodySizeLimit` is 6mb, and the expensive O(width²) pass runs on
    the server's own 1400px copy), so the cap is generous.

    **A wrong segmentation is refused on the ITEM COLUMN'S WIDTH, not
    on how many columns were found.** Counting does not catch it:
    `assignRoles` reads three columns as item / qty / price perfectly
    happily, so a page whose Qty, Price and Time dividers were missed
    came back with "item" spanning four columns, seventeen rows whose
    every crop was a strip of the whole row, and all of them "not
    recognised" with nothing in the crop to recognise. Half-serving a
    page like that is worse than turning it away — it looks like work
    in progress and invites retyping a page by hand against a
    segmentation that is wrong. Across the fixture pages the item
    column runs 28–33% of the table and the mis-segmented one runs
    63%, so the bar sits at 45% with nothing near it. Keep the
    `the four pages that segment correctly are not turned away` test
    alongside it: the guard is a proportion, and a bar set slightly
    too low starts refusing pages that read fine today.

    **An error message that misdiagnoses costs more than a vague one.**
    "Shoot the page flat and filling the frame" was the advice on a
    photo that was already flat and already filled the frame; the cause
    was compression, which re-shooting cannot fix. A small source now
    gets told its own pixel width and asked for the camera-roll
    original. Generic advice sends people to redo the one thing that
    was never wrong.

    **The bracket tag on an item cell is a SPORT, not a giveaway.**
    `(P)` pickleball, `(C)` cricket, `(F)` football, `(CP)` cricket +
    pickleball, `(CF)` cricket + football. Confirmed with the venue,
    and worth stating because the other reading was plausible and
    expensive: `(F)` looks like "free" and `(C)` like "complimentary",
    and a reader taught that would stop billing real sales. They exist
    because several courts run the same hour — the cricket ground, the
    football turf and the pickleball court can all be booked 7–8pm —
    so **the register addresses a customer as sport + slot, never by
    name**. That makes the tag the other half of "who owes this?" on an
    unpaid row. `(CC)` appears on a real page, fits no pattern, and is
    surfaced as unknown rather than guessed. The reader matches cell
    SHAPES and never reads text, so it cannot extract the letters
    itself — the admin reads them off the item crop already on screen.

    **A page can be filed as one order or as one per row**, and
    "combined" still splits by payment method. An order carries one
    payment method, so a mixed cash/online page cannot honestly be a
    single order — forcing it would drop a method or relabel sales. The
    money is identical either way, since every order is priced from the
    menu; a test compares total units per item across both modes.

    **The cafe-orders "money owed" filter runs in SQL, not in JS.** The
    outstanding balance is arithmetic over order total, payment and
    instalments — not a column, and deliberately not
    `CafePayment.status`, which disagrees exactly where it matters (an
    order part-settled in cash carries instalments the payment row
    knows nothing about; a hand-corrected status can read COMPLETED
    over a balance). Filtering it in JS after `take: 20` would filter
    only the fetched page and report the unfiltered total — a list
    saying "47 orders" while showing three.

46. **A shortfall on a collected booking is OWED, not discounted —
    and the form that could not say so.** Reported from the floor: a
    ₹2,000 booking where only ₹1,800 was taken. The admin opened "Edit
    collection split", typed 1800 over the cash figure, and Save stayed
    dead with nothing on screen saying why.

    Two separate faults, and the second is the expensive one.

    **The form never stated its rule.** It required Cash + UPI +
    Discount to equal the venue's share, and the only clue was a
    running total in grey that reads as a label, not as the thing
    blocking the button. A disabled control that will not say what it
    wants is indistinguishable from a broken screen. It now gives the
    reason, and an empty Cash or UPI box means zero rather than
    INVALID — that one killed Save mid-keystroke on the way to *every*
    edit, since clearing a field to retype it was enough.

    **The rule itself was wrong, in a way that quietly loses money.**
    Demanding the full sum made the commonest correction unenterable,
    so the only route was to record a discount the venue never gave —
    writing off ₹200 the customer still owed. A shortfall now reopens
    the balance instead. **The distinction is the rule to keep:**

    - **A discount** lowers `Booking.totalAmount`. The venue chose to
      give it up, so the booking is worth less and nothing is owed.
    - **A shortfall** does not. The money has not arrived; the booking
      is worth exactly what it was and the gap goes back to
      `remainingAmount` with status `PARTIAL`.

    Both record the same ₹1,800 in the till. Only one keeps the ₹200 as
    something somebody still has to pay. **Owed is the default** —
    the opposite default loses receivables silently and nobody finds
    out. Absorbing it is a deliberate one-tap opt-in. Over-counting is
    still refused: that is a typo, not a correction, and there is
    nowhere honest for the extra to go.

    `confirmedAt` is deliberately NOT cleared when a balance reopens.
    Every cash-basis figure buckets on it, and the money that did
    arrive arrived when it arrived; clearing it would hide the ₹1,800
    that is really in the till rather than correct the ₹200 that is
    not. `Payment.amount` already fell by the delta, so those reports
    read the right figure on the right day.

    The arithmetic now lives in `lib/collection-split.ts`
    (`evaluateSplit` for the button's gate, `planSplitCorrection` for
    the money) rather than inside the component and the transaction,
    **because neither was testable where it sat** — which is how a
    money rule this wrong survived in a reviewed, shipped path. Both
    halves are covered by `tests/collection-split.test.ts`, verified by
    reverting each: write the shortfall off as a discount again and
    three tests fail by name.

45. **Teaching the register reader from the book itself — and what
    the first honest measurement of it says.** The reader learns only
    when an admin confirms a page, so it shipped knowing nothing and
    the shop had to type its way through roughly seven pages before
    the screen began filling itself in. That cold start is now seeded
    from real photographs, and the conventions of the book are written
    down instead of being rediscovered.

    **`lib/cafe-register/shorthand.ts` is the register's conventions as
    code.** It is NOT used to read a page — there is no OCR and none is
    wanted — it is the authority that turns a transcript into a menu
    item when building training data. Four conventions, all recovered
    by reading 42 photographed pages:

    - **The price column is the LINE TOTAL, not the unit price.**
      Confirmed on six independent lines (`WB x3 = 60`, `x4 = 80`,
      `Burger Cheese x2 = 200` against a ₹100 burger).
      `candidatesForLine` already divides by the quantity, so the
      reader is right about this — but only once it can READ the
      quantity, and until QTY is taught every row is taken as one unit
      and a multi-item line is priced wrong. **That is why teaching QTY
      matters far more than its two digits suggest.**
    - **An item cell carries a trailing tag that is not the item**:
      (P), (C), (CC), (CP), (F), (CF), or a Devanagari word
      ("W.B कमेटी"). Its meaning is not needed; stripping it is.
    - **The written name is not the menu name**, and the costly case is
      "Coke" — which the staff write for the ₹20 Coca Cola, while the
      menu also holds a different row literally called "Coke" at ₹40.
      Matching written text against menu names directly gets that one
      wrong every time, silently, for twice the money.
    - **The price picks between same-named items**, and where it
      cannot — "Chips" against ₹60 is both Curls and Natkhat — the
      answer is to refuse, not to guess.

    A wrong label is worse here than no label, which is the rule
    governing all of it: it does not merely fail to help, it teaches
    the matcher that one item's handwriting belongs to another and
    every later page inherits the mistake.

    **The measurement that matters.** Two photographs of the SAME 12
    December page are committed on purpose, because training on one and
    reading the other is the only honest question to ask a shape
    matcher: does a descriptor survive being photographed again? It
    does — but from sixteen taught cells only FOUR of sixteen sales
    come back identified and twelve are refused. **None is wrong**, and
    several refusals would have been errors (Plain Maggi offered for a
    water bottle, Sprite Can for Lays Chips). That is the property the
    test pins, not the hit rate.

    **At this pool size the binding constraint is `MIN_CONFIDENCE`, not
    the margin.** Rows matching at a near-exact 0.037 and 0.061 are
    refused with confidence 0.52, because a top-5 vote drawn from
    sixteen samples must fill itself out with unrelated neighbours.
    More confirmed pages lift that on their own; re-tuning the gate is
    the LAST thing to reach for, since it is what keeps wrong answers
    out. Do not raise it to make a demo look better.

    **The samples ship with the DEPLOY, not with a seed job.** The
    screen read "Handwriting it knows (0)" on production while 114
    samples sat in the tree, because `loadSamples` only ever read
    `CafeCellSample` and the workflow that fills it needs repo-admin
    rights (a `gh workflow run` returns 403). Rather than leave a
    feature's whole promise behind a step nobody was going to take,
    `lib/cafe-register/pipeline.ts` now folds
    `prisma/seed-data/cafe-register-samples.json` in at read time,
    resolving each ITEM's name+price against the live menu. Approved
    samples still come first and still win; the bundled ones are
    deduplicated on (kind, label, signature) so neither can out-vote
    the other twice.

    Two deliberate choices there. The JSON is **statically imported,
    never `require`d** — a require that fails inside the bundle gets
    swallowed by a try/catch and hands back an empty head start,
    silently recreating the exact bug, whereas a static import fails
    the build. And bundled samples are **not listed in the audit
    panel**: they carry no crop, and a row you cannot eyeball does not
    belong in a list whose entire point is that you can.

    Mechanically: `scripts/build-cafe-register-samples.ts` turns the
    committed pages plus `tests/fixtures/cafe-register/transcripts.json`
    into `prisma/seed-data/cafe-register-samples.json` using the SAME
    reader the live screen uses, and `seed-cafe-register-samples.yml`
    inserts them. No photograph is in the seed path, only descriptors.
    Two traps are handled explicitly: **`CafeItem` ids are
    per-environment cuids**, so the seed carries each item's name AND
    price and the seeder resolves it against the database it writes to
    (gotcha 38's rule again); and **the transcript is index-aligned
    with `readRegisterPage`, which drops the heading row while
    `findGrid` does not** — the generator refuses when the counts
    disagree rather than attaching every label to the row below, which
    is how that was caught.

44. **One page is not a corpus: what 42 real register photographs
    found that one did not — and why a guard aimed at the wrong
    failure mode throws away data.** Gotcha 43's fixes were verified
    against a single dense page (17 sales). Replaying the reader over
    every register page in the shop's WhatsApp group turned up a defect
    that page could not express, because it only appears on a QUIET
    day:

    - **The printed-line ladder fails on most real pages, and the
      fallback had no guards at all.** `findRuledRows` returns null
      whenever the rules are too faint or the page too curled —
      true of the majority of these photographs. The clip to the table
      and the blank-row filter were both written inside `if (ruled)`,
      so the ink-valley fallback, the path taken by exactly the pages
      the ladder cannot read, ran unprotected: a 9 December page with
      three sales came back with rows spanning the whole photograph,
      masthead and empty half included.
    - **Over the empty part of a page the fallback bands the printed
      rules themselves.** Those phantoms are distinguished by HEIGHT,
      never density. Measured: phantoms 8-21px against real rows of
      33-39px, but 15-26% interior ink against the real rows' 13-21% —
      i.e. the phantoms are DENSER, because a band hugging a rule is
      mostly rule. Any ink threshold would have kept them.
    - **Use the 75th percentile for the pitch, not the median.** On a
      quiet page the phantoms OUTNUMBER the real rows (seven bands for
      three sales), so the median height IS a phantom and the filter
      grades them against themselves. An upper percentile is sound here
      for a reason specific to the defect: a phantom is only ever
      SHORTER than a true row, never taller, so the tall end of the
      distribution is all genuine however many phantoms there are.

    **The rule worth carrying past this module:** the two row-finders
    fail in OPPOSITE directions, so they must not share a guard. The
    ladder extrapolates a pitch and invents rows on blank lines — an
    ink test finds those. The fallback only emits rows where ink
    exists, and invents short ones — a height test finds those. Giving
    the fallback the ink test as well looked like harmless caution and
    deleted TEN OF TWELVE REAL ROWS off a sparsely-written page,
    because a row holding a one-digit quantity and a two-digit price
    carries less ink than the 4% threshold a dense page was calibrated
    on. A guard pointed at the wrong failure mode does not sit there
    idle; it throws away data, and it does so silently.

    Also learned here: a regression test that cannot fail is worse than
    no test, because it will be trusted. Two attempts to reproduce this
    in a DRAWN page (fragmented rules, then jittered pitch) both passed
    with the fix reverted — the synthetic page simply never reached the
    fallback. The test that ships (`dropShortRows` in
    `tests/cafe-register-vision.test.ts`) asserts over the row heights
    MEASURED off the real pages instead, and was checked to fail when
    the percentile is put back to a median. Always verify a new
    regression test fails without its fix.

    Result across the corpus: 42 of 117 images read as register pages,
    with a believable spread of 2-23 rows per day rather than a blanket
    5-25. Column detection was already correct on every page checked;
    rows were the whole problem.

43. **What the first real register photograph cost, and the five bugs
    it found in one go.** The reader passed 798 tests and failed on the
    first page an admin uploaded. Every one of these was invisible to a
    drawn fixture:

    - **The skew correction was applied BACKWARDS.** `shearedColumnEnergy`
      shifts `x -> x + (y-midY)*tan(deg)`, so the angle that stacks a
      tilted rule into one column is the NEGATIVE of the page's tilt;
      `rotateGray(img, deg)` straightens a line whose x grows with y at
      `+tan(deg)`. `findGrid` passed one into the other. A page leaning
      +1.6 degrees was rotated to about 3.2, which smears a vertical
      rule ~36px sideways — wider than the gap between two rules. The
      detector then found thirteen "rules", mostly the printed calendar
      in the masthead. `estimateSkew` now returns the page's REAL tilt.
      A drawn page has no skew, so rotating it the wrong way by 0.0
      degrees is still 0.0 degrees: nothing caught it for free.
    - **Five pen rules, six columns.** The writer rules the lines
      BETWEEN columns and lets the page edge close each end. Cells are
      built between consecutive rules, so Item and Cash — the thing
      bought and half the payment — simply did not exist.
      `withTableEdges` brackets the rules with the table's own edges.
    - **Rows are PRINTED, not inferred.** This is a daily diary: every
      row already has a rule under it at a fixed pitch. Hunting valleys
      in the ink profile fights the handwriting, which crosses rows
      freely. `findRuledRows` reads the printed ladder and recovers the
      pitch by dividing each gap by its nearest whole number of
      pitches — so a page where half the lines are buried under writing
      still yields every row. Crucially the ladder is extended BACKWARD
      too: the busiest rows have the most-broken lines, so the first six
      rows of the real page were the ones that went missing.
    - **The ladder must be clipped to the table.** Left free it
      extrapolated its pitch up over the masthead and invented nine
      rows above the first item. `tableVerticalExtent` measures how far
      the ruled columns run — by LONGEST CONTIGUOUS RUN, never
      first-to-last ink, since a masthead puts some ink near y=0 in
      nearly every column and first-to-last called the whole image the
      table.
    - **A tick spills into the next column.** Drawn with a flourish, it
      crosses the rule, so both tick columns answer "marked" and the
      both-ticked-is-a-contradiction rule threw the payment away on
      fourteen rows of seventeen. Columns are now COMPARED
      (`markStrength`): twice the ink wins, anything closer still
      refuses. Two supporting fixes: the row band insets by 14% of the
      pitch so the printed rule is not inside the cell (it is ink
      straight across every column, ticks included), and `hasMark`'s
      floor is 2.5x the row height, not 0.4x — a tick is a 2D stroke,
      and at 0.4x almost any smudge cleared the bar.

    And the one that made it all worse: **`read.ts` had its own copy of
    the grid logic** and never called `findGrid`, so none of the above
    reached production even after it was written. That is the "two files
    doing the same job" trap CLAUDE.md warns about, in the module whose
    own tests exist to enforce exactly that rule. It now calls findGrid.

    Result on that page: 6 columns, 18 rows (header + 17 sales), every
    payment method correct. Price and quantity stay blank on a first
    page by design — they are learned from what the admin types.

42. **A drawn test page fills its own canvas, and that hid two
    production bugs in the register reader.** Both passed every test in
    `tests/cafe-register-vision.test.ts` and both broke the live screen
    on the first real photograph:

    - The column-rule threshold was a share of the IMAGE height, so it
      demanded a pen line longer than the table. A drawn page IS the
      table; a photograph has a margin, a header, a desk and often the
      facing page, so below about half the frame it found zero rules.
      Now measured against the page's own tallest ink column, with an
      absolute floor so a blank frame cannot nominate its grain.
    - Worse: row segmentation discounted the vertical rules by
      subtracting ONE pixel per rule. The drawn rules happened to be two
      pixels wide so it just about held; at the three-plus pixels a
      downscaled photo actually produces, seven rules left ~12 ink
      pixels on EVERY row, above the valley threshold everywhere. The
      profile had no valleys and the entire table came back as a SINGLE
      row — at every page size. Now the row profile sums the cell
      interiors and skips a margin either side of each rule, which is
      exact and needs no estimate of thickness.

    The rule for the next person: a synthetic image tests the ALGORITHM,
    never the INPUT. When drawing a fixture, vary the thing a camera
    varies — how much of the frame the subject fills, stroke thickness,
    lighting, angle — and assert across that range, not at one
    comfortable setting. `photographed()` in that suite does this for
    the two that bit; add to it rather than drawing another ideal page.
    And nothing here replaces one real photograph.

41. **A route that imports sharp must be named in
    `outputFileTracingIncludes`, and "it works locally" proves
    nothing.** The globs are linux-only, so they match NOTHING on a
    macOS build and everything on Vercel — a local build and a local
    test suite both pass with the route missing from the list. The
    block already said "add a route here whenever it imports sharp"
    and the register reader was shipped to production without doing
    it, so `await import("sharp")` threw on the live function.

    To verify a key rather than hope, temporarily add
    `./node_modules/@img/sharp-darwin-arm64/**` to that route's entry,
    rebuild, and count `sharp-darwin-arm64` paths in the route's
    `.next/**/*.nft.json`: auto-tracing alone gives 3, a matching key
    gives 9. A key that does not match a real route name is silent, so
    this is the only cheap proof. For a SERVER ACTION the key is the
    PAGE's route (`/admin/cafe-register`), with no route-group
    parentheses.

    Two latent cases were found the same way and fixed:
    `/api/admin/tournaments/team-logo-upload` and its mobile twin had
    imported sharp while unlisted since they were written.

    It also repeated gotcha 39's lesson in a new place: one try/catch
    wrapped BOTH the sharp import and the decode, so a deployment
    fault was reported as "That file could not be opened as an image."
    and the catch swallowed the real error, leaving nothing in the
    runtime logs to find. Separate catches, separate wording, and a
    `console.error` in both.

    Related: server actions were on Next's 1 MB default body limit,
    which a photographed page sits right on top of — some phones would
    have worked and others not, with no pattern. Now 6 MB.

40. **On this cafe menu the written PRICE identifies an item and the
    handwriting cannot.** Four names exist at more than one price as
    separate rows — Sprite and Thums Up at ₹20/₹50/₹85, Fanta at two,
    Water bottle at two. The size is in the price, not the text, so
    "is this a can or a bottle" — the question the counter staff
    actually have to answer — is unanswerable by reading the words
    however well they are read, and nine of the sixteen distinct
    prices identify an item outright.

    That inverts the obvious design, and the old one had it backwards:
    it read the words and treated the price as a cross-check that
    raised a warning. The reader now finds the ruled grid, reads the
    price against the prices the menu can produce, and picks the item
    from what that price allows. Before changing anything on that
    screen, re-run the collision query — if the menu ever stops having
    same-name-different-price rows, the premise changes.

    Two things measurement taught that reasoning had not. **A
    confidence score over a nearest-neighbour vote does not catch a
    close rival**: with a handful of samples the vote is near-unanimous
    by construction, and a probe that varied the handwriting itself
    (not the lighting or the position, which the descriptor already
    shrugs off) returned confidently WRONG items on up to a quarter of
    rows. A margin against the runner-up label took that to zero.
    **And the learning curve is real but slow**: on synthetic pages it
    reached roughly 10 of 12 rows auto-filled after about seven
    confirmed pages, never guessing wrong at any stage. Expect the
    first few pages to be mostly typing, and do not read those
    synthetic figures as a promise about real handwriting.

18. **GitHub's scheduled workflows are delivering about 7 runs a day, whatever
    you ask for.** Not a challenges problem — every `cron-*.yml` in this repo
    is affected, and the schedule in the file is not what happens. Measured
    over 24 hours on 2026-09-20:

        cron-process-reports       * * * * *   (1440)  ->  7    [moved to Vercel]
        cron-challenge-offers      * * * * *   (1440)  ->  6    [moved to Vercel]
        cron-send-reminders        0 * * * *     (24)  ->  6
        cron-rollup-metrics        5 * * * *     (24)  ->  7
        cron-store-availability    20 * * * *    (24)  ->  6

    Scheduled Actions are explicitly best-effort and dropped under load, and
    the shortfall does not care whether you asked for hourly or per-minute.
    **Cost is not the reason to avoid them here** — this repo is public, so
    Actions minutes are free. Reliability is.

    Vercel cron honours the schedule. Moved there and verified firing:
    `challenge-offers` and `process-reports` every minute, `challenge-money`
    every five, `send-reminders` hourly.

    **`send-reminders` was the worst of them, and the reason is worth
    keeping.** Its 2h stage only looks at bookings starting at
    `currentHour + 2` and its 1h stage at `currentHour + 1`, so a missed run
    is not a late reminder — it is a reminder that never goes out, because
    the next pass is looking at a different slot. At 6 runs a day, most
    hours' 2h and 1h reminders were simply never sent. **A cron whose work is
    keyed to the current hour cannot survive a scheduler that drops runs.**

    All the ping-style jobs are moved. Verified firing 2026-09-20 20:00–20:07:
    `challenge-offers` and `process-reports` every minute unbroken,
    `challenge-money` at :00 and :05, `send-reminders` at 20:00:12,
    `rollup-metrics` at 20:05:44.

    **Nothing is scheduled from GitHub Actions any more.**
    `cron-store-availability` was the last and the awkward one: not a ping,
    it ran a script against the production database with a
    `GOOGLE_PLAY_JSON_KEY` service-account credential, so it could not move
    until that key was added to Vercel's environment. It is now
    `/api/cron/store-availability`, hourly at :20.

    That route also fixes a diagnostic trap worth remembering.
    `fetchLivePlayTrack` returns null both for "no credential" and for "the
    call failed", and the caller treats both as "leave the gate alone" —
    correct for safety, useless for telling whether anything is wrong, since
    a missing credential looks exactly like a healthy run with nothing to do.
    The route reports `playLookup` (not-needed / no-credential / failed / ok)
    and warns on the bad ones. **When a safe fallback and a broken config
    produce the same output, you have no way to know which you have.**

    **`/api/cron/expire-utrs` is called hourly at :00 by something OUTSIDE
    this repo.** It is not in `vercel.json` and no workflow calls it, yet it
    returns 200 on the hour — so the caller holds a valid `CRON_SECRET` and
    is deliberate, most likely an external scheduler set up by hand.
    `actions/upi-payment.ts` also sweeps it lazily on UPI activity. Worth
    knowing before somebody "fixes" its absence from `vercel.json` and ends
    up running it twice an hour.

    When moving one: put the schedule in `vercel.json`, give the route an
    explicit `maxDuration` (the platform default is 60s), make the auth
    REFUSE on a missing `CRON_SECRET` rather than run open, and DELETE the
    workflow rather than leaving it as a "backup" — a job firing 7 times a
    day while claiming every minute is worse than none, because it looks
    like coverage.

16. **`getSlotAvailability` is the hottest read in the codebase — keep its
    reads parallel AND on the caller's client.** It backs every availability grid the venue and its
    customers look at, and the challenges sweep asks it once per court-day.
    It ran ~14 queries strictly one after another against a serverless
    Postgres — ~300ms each, ~4,250ms per call — which is how a sweep on a
    sixty-second schedule came to take 231 seconds. The reads only need
    `config`; awaiting them together took it to ~1,500ms with byte-identical
    output (checked across every court and eight dates, past and future).
    **Anything added here goes into the existing `Promise.all`, not after it.**

    And it must use the `client` parameter, never the global `db`. A booking
    or a challenge payment calls this from inside an interactive transaction,
    which already holds one of the Neon adapter pool's **ten** connections; a
    global read from in there asks for an eleventh that ten concurrent
    transactions can never give, and every one of them dies on the transaction
    timeout rather than merely queueing. One stray `getAllSlotHoursLive()`
    deep in the function did exactly that: **10 of 10 concurrent transactions
    failed with P2028; 0 of 60 after.** Measured both ways, and the pool was
    never the problem — fourteen transactions doing six reads each on their
    own client are fine. It is the one extra connection that is fatal, so
    grep this file for `db.` before you ship a change to it.

17. **The lock and the conflict rule are two different things, and only
    testing them CONCURRENTLY tells you they disagree.** Every double-sell
    found in rounds eight to ten — `createMediumHalfCourtHold`,
    `createBowlingMachineHold`, `adminCreateBooking` — had a correct
    zone-overlap conflict check and a lock keyed on something narrower. Run
    sequentially, all three refuse the second booking correctly. It takes two
    in flight at once to see the hole, which is why nine rounds of review
    walked past them. **A booking path is not verified until two of them have
    been raced against each other.**

---

## 5. Recent work — feature batch (2026-08-06)

Five items requested together and shipped as a batch. All on `main` via merge commit
**`eeb834f`**. Kept here because the *reasoning* behind each is not recoverable from the diff.

### #1 — App startup loader flash (`043467a`)
**Problem:** cold-starting the app showed a loader, then the landing screen snapped in
fully-populated — a jarring layout jump.
**Fix:** `apps/mobile/src/screens/home/HomeScreen.tsx` gained `modulesLoading` and
`dashboardLoading`; the CTA row holds `heroTilePlaceholder` tiles and the bookings section
shows two `<Skeleton height={92} rounded="xl" />` while data loads, so the layout is stable
from the first frame.

### #2 — Camps payment options (`42f869d` server, `3ad3d25` client)
**Problem:** camp registration jumped straight into Razorpay, unlike every other funnel
(booking, cafe, pass, tournament) which lead with a UPI QR.
**Fix:**
- New routes `app/api/phonepe/dqr/camp-initiate/route.ts` and `camp-status/route.ts`,
  mirroring the tournament pair. **The amount is computed server-side** —
  `gross = feeMode === "ADVANCE" ? round(fee * advancePct / 100) : fee`,
  `payable = max(0, gross - paidAmount)`. The client never sends an amount.
- `lib/camps.ts` gained `confirmDqrCamp(transactionId, providerReferenceId, amountPaise)`
  with suffix-match recovery for superseded `DQRC_<tail>_<ms>` transactions.
- `app/api/phonepe/dqr-callback/route.ts` gained a **camp branch before the pass branch**, so
  a payer who closes the tab is still confirmed server-to-server.
- Web: `app/camps/[slug]/page.tsx` computes `dqrAvailable = isDqrConfigured() && !!gatewayCfg?.dqrEnabled`
  and passes it to `register-client.tsx`, which now has a two-way method picker, a QR sheet,
  and a status poll.
- App: `/api/mobile/camps` carries `dqrAvailable`; `apps/mobile/src/lib/camps.ts` gained
  `initiateCampDqr` / `pollCampDqr`; `CampsScreen.tsx` got the picker and a QR overlay.
- `components/payment/dqr-checkout.tsx` gained `surface: "camp"`, and its nested route
  ternaries were replaced with explicit `INITIATE_URL` / `STATUS_URL` maps — the old
  ternaries silently fell through to the booking route for any unnamed surface.

### #3 — Admin couldn't see/apply coupons when creating a booking (`f9a2468`)
**Two independent causes**, both real:
- **Web:** `listAdminSportCoupons` in `actions/admin-coupons.ts` was gated on
  `MANAGE_COUPONS`, but its only caller is the create-booking form. A desk admin holding
  `MANAGE_BOOKINGS` but not `MANAGE_COUPONS` hit the throw, the form's `.catch()` swallowed
  it, and the picker rendered as simply **absent**. Gate is now `MANAGE_BOOKINGS`.
- **App:** the admin create-booking screen had **no coupon UI at all**. The POST route
  already accepted `applyCouponCode`; nothing ever sent it.
**Fix:** the query moved to a shared `lib/admin-coupon-options.ts` so both surfaces list the
same coupons; new endpoint `/api/mobile/admin/bookings/coupon-options`; a coupon chip row
with live discount preview in `AdminCreateBookingScreen.tsx`.
**Also added:** a `restrictedNote` ("First Time only · once per customer") shown on both
surfaces. FLAT100 carries `userGroupFilter: ["FIRST_TIME"]` and `maxUsesPerUser: 1`, so it
can legitimately be rejected at create time — the admin needs to see why before tapping.
Coupon and custom-amount are mutually exclusive (the server rejects both together).

### #4 + #5 — Match scoring: players, full options, local-first pad (`0403b94`)
This is "Score a Match" — the **casual/scratch match** feature under the app's Account
screen. It is completely separate from tournament scoring, which stays behind an
admin-issued rotatable scorer code.

**Layout (#4):** the pad was a 4-up grid of 23%-wide tiles that didn't clear 100% with its
gaps — six run buttons wrapped 4+2 leaving a ragged tail, and team names overflowed the wide
tiles. Rebuilt as a **3-up grid** (`31.5%`) with half/full spans and a fixed overs column so
the two board rows line up.

**Players + scoring options (#4):** rosters, the opening pair, the bowler and per-event
player tagging all ride **inside the existing `PublicMatch.events` JSON log** — chosen
deliberately so **no migration was needed**. `lib/public-match.ts` now defines:
```ts
type ScoreEvent =
  | { t:"SQUAD"; side:"A"|"B"; players:string[] }
  | { t:"OPEN"; striker:string; nonStriker:string; bowler:string }
  | { t:"BOWLER"; name:string }
  | { t:"RUN"; runs:number } | { t:"BYE"; runs:number } | { t:"LEG_BYE"; runs:number }
  | { t:"WIDE"; runs?:number } | { t:"NO_BALL"; runs?:number }
  | { t:"WICKET"; kind?:WicketKind; batter?:string; fielder?:string; newBatter?:string }
  | { t:"RETIRE"; batter?:string; newBatter?:string }
  | { t:"SWAP" } | { t:"END_INNINGS" }
  | { t:"POINT"; side:"A"|"B"; player?:string; assist?:string }
  | { t:"CARD"; side:"A"|"B"; player:string; kind:"YELLOW"|"RED" };
```
`replay(events, sport)` derives everything: batting/bowling cards, extras breakdown, the
this-over strip, automatic strike rotation (odd runs and end-of-over), and a forced
next-bowler prompt when an over closes. Football/pickleball get squads, goal/point scorers
and cards.

**Efficiency (#5) — the researched answer:** the pad used to POST on every tap and wait.
It now applies each tap to an **on-device event log**, re-renders from a **local replay**,
and flushes the queue as **one batched write ~700ms later**. This is the approach real
scoring apps take: *the log is the wire format*, so the server replays exactly what the
phone did and the two cannot drift. Results: an over is 1 request instead of 6, taps
register instantly, a dropped connection queues instead of failing (with an "N to sync"
pill and a retry), and a server rejection **re-seeds from the server** rather than letting
the phone keep scoring on a fork.
- Mirror engine: `apps/mobile/src/lib/match-engine.ts` (must stay in sync with
  `lib/public-match.ts`).
- `scorePublicMatch` accepts a single event **or an array**; `/api/match` accepts `events[]`
  and returns the replayed state from the write itself (no second read). GET now also
  returns the raw `events` so the phone can seed its local log.

**Verified by hand** on a mixed over: 16 team runs, 6 legal balls, bowler charged 15 (byes
correctly not charged), over-end strike rotation, and the incoming batter correctly taking
the fallen batter's end.

---

## 6. Recent work — cold-start performance (2026-08-06)

Shipped to `main` as merge **`af1b75b`** (dev commit `d2b3101`).

**Reported symptom:** "After opening the app after force close it takes too much time by API
to respond and render the landing screen."

**Measured, not guessed.** Production response headers revealed the shape of it:
```
x-vercel-id:    bom1::iad1::...
cache-control:  public, max-age=0, must-revalidate
x-vercel-cache: MISS
```
Three compounding causes:

### (a) Geography, with zero caching
Requests enter at the **Mumbai edge (`bom1`)** but functions execute in **Virginia
(`iad1`)**, next to the Neon primary (`us-east-1`). Every call paid a ~250ms
Mumbai→Virginia→Mumbai round trip *before the handler ran a line*. Nothing was ever cached.
Measured **400–730ms TTFB**, warm, on each landing-screen endpoint — and a cold start fires
five of them.

**Fix:** `lib/api-cache.ts` exports `CACHE.catalog` (`s-maxage=60, swr=300`) and
`CACHE.promo` (`s-maxage=120, swr=600`). Applied to the public GETs — tournaments, camps hub
+ list, promo banners — which are byte-identical for every caller. A hit is served from
Mumbai (~25ms) and the revalidation happens behind the user.

> **Cache-correctness rule, important:** only responses with **no per-user and no
> per-platform variation** may carry these headers. Deliberately excluded:
> - `/api/mobile/camps?mine=1` — per-user.
> - `/api/mobile/sport-promo` — varies by **platform** (an App-only coupon must not leak to
>   the web build); a CDN keyed on URL alone would serve the wrong one.
>
> Both were confirmed to come back with **no** cache header.

### (b) Serialised DB reads
`/api/mobile/tournaments` awaited the module flag, *then* the list, *then* the gateway
config — three separate Virginia round trips for data that never referenced each other.
Camps did two. Both are now `Promise.all`. `sport-promo` was resolving the JWT ahead of the
promo query purely to decorate a log line; that now runs alongside it.

### (c) No warm start — the one that matched the complaint most directly
Force-closing drops the entire TanStack Query cache, so the landing screen had **nothing to
draw** and sat on skeletons until all five requests returned.

**Fix:** `apps/mobile/src/lib/queryPersist.ts` — a hand-rolled disk cache on the **MMKV store
the app already ships**. Deliberately *not* `@tanstack/react-query-persist-client`:
**no new dependency ⇒ no fingerprint change ⇒ this reaches phones over OTA** instead of
needing a store build. `hydrateQueryCache()` runs at module load in `queryClient.ts` (before
first render); entries keep their **original** `dataUpdatedAt` so react-query still treats
them as stale and refetches — the first frame is last-known data, the refresh lands
underneath it. `gcTime` also raised 5min → 30min.

**Safety constraints baked in:**
- Whitelist only: `dashboard`, `tournaments`, `camps-hub`, `promo-banners`, `sport-promo`,
  `my-passes`, `notifications`. **Slot grids and payment/QR state are never restored** — a
  stale availability grid would let someone tap a slot that's already gone.
- 24h max age on restored entries.
- Sign-out calls `queryClient.removeQueries()` + `clearPersistedQueries()` so the next person
  on the phone can't see the previous owner's bookings on the first frame.

**Verification:** headers confirmed against a real `next build` + `next start` (dev mode
forces `no-store`, so the dev server proves nothing). Payloads confirmed unchanged on all
four endpoints. This mattered — `force-dynamic` on the tournaments route could plausibly
have overridden the header. It doesn't.

---

## 6b. Website ↔ app bridge (2026-08-06)

**Deep links.** momentumarena.com links open the app when installed, else the
site. Both halves live here:
- Web: `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`,
  served from routes (Apple's must be `application/json` with NO `.json`
  extension). Team ID and both Android fingerprints are constants in
  `lib/app-store-links.ts` — **none of them are secret**, they're published
  inside those world-readable files by design.
- App: `associated-domains` entitlement (iOS), `autoVerify` intent-filter
  (Android), `momentumarena://` scheme, and `apps/mobile/src/navigation/linking.ts`
  mapping URLs → screens.

> Android lists TWO fingerprints. Play App Signing re-signs, so Store installs
> carry the app-signing key, not the upload key. Listing only the upload key
> makes links work on test builds and fail **silently** in production.

> **iOS: the two `AppDelegate` forwarding methods are load-bearing — without
> them linking.ts is half-dead (found + fixed 2026-09-21).** `ExpoAppDelegate`
> does implement `application(_:open:options:)` and
> `application(_:continue:restorationHandler:)`, but its implementations only
> fan out to `ExpoAppDelegateSubscriber`s, and the two packages that register a
> subscriber forwarding to `RCTLinkingManager` — **expo-linking** and
> **expo-dev-client** — are both absent from this bare project. So nothing
> reached `RCTLinkingManager` once the app was running: the JS `url` event never
> fired, and React Navigation's linking `subscribe` never saw a warm link.
>
> What made it survive so long is that **cold launches kept working**:
> `Linking.getInitialURL()` reads `launchOptions`, which needs no delegate
> callback. So a terminated app opened the right screen and an app already in
> the foreground did *nothing at all* — and the foreground case is the common
> one for a tapped shared link. Every path in `linking.ts` was affected, scheme
> and Universal Link alike. **Pushes were never affected** and are not evidence
> either way: the push handler in `RootNavigator.tsx` navigates itself via
> `resolveDeepLink` and never touches `Linking`. Verified on the simulator, cold
> **and** warm, for `momentumarena://challenges`, `momentumarena://tournaments`
> and `https://momentumarena.com/passes`.
>
> **Android has no equivalent gap — do not "fix" it there.** The warm path is
> already complete in the framework: `ReactActivity.onNewIntent` →
> `ReactActivityDelegate` → `ReactDelegate` → `ReactHostImpl.onNewIntent` →
> `DeviceEventManagerModule.emitNewIntentReceived`, which emits the same `url`
> event RN's `Linking` listens for on Android. `MainActivity` is already
> `launchMode="singleTask"` and the manifest already carries both filters (the
> `autoVerify` https one and a separate custom-scheme one). The one real
> difference: Android never calls `setIntent()` on a warm link, so
> `getInitialURL()` keeps returning the *original* launch URL afterwards. That
> is harmless today — nothing reads it after mount — but do not build anything
> on a second `getInitialURL()` read.

**Get-the-app prompts** — sticky strip under the mobile header, store icon in
the header, footer download row. All three gated by one flag,
`ArenaSettings.downloadAppBannerEnabled`, **default OFF**, toggled at
`/admin/config/download-app-banner`. Gated inside `StoreBadges` so no caller
can forget it; the footer row and the strip gate separately too, because
hiding only the badges left a heading above empty space.

**App SEO** — `apple-itunes-app` (Smart App Banner), `google-play-app`, `al:*`
App Links tags, two `MobileApplication` JSON-LD entries, `metadataBase`, a real
1200×630 OG card, and a PWA manifest. These are deliberately NOT gated by the
banner switch: they describe the app to crawlers rather than prompting a
visitor.

**Push templates** — `lib/push-templates.ts` now covers passes, tournaments,
camps and shop alongside bookings/cafe/rewards. Adding a module means adding
its templates here, or it ships with no push voice at all.

---

## 7. Current state

### Owed to the next NATIVE build

- **The photo-permission string.** `NSPhotoLibraryUsageDescription` still says "so you can
  set a logo for your tournament team" — written when tournament logos were the only thing
  that needed the library, and now the first thing a staff member reads before photographing
  a page of the cafe register in Admin → Cafe → From register.
  The fix is a one-line change in **both** `apps/mobile/app.json` (`photosPermission`) and
  `apps/mobile/ios/MomentumArena/Info.plist` — they diverge, and only one reaches the device
  depending on the build path. Suggested wording: *"Momentum Arena uses your photos to set a
  team logo, and for staff to upload a page of the cafe register."*
  It was written once (53b00b5) and **reverted on purpose** (2026-09-07): native config
  changes the Expo fingerprint, so it blocked the production OTA for every JS change promoted
  alongside it — the bookings payment-status pill and the whole register screen included. A
  cosmetic string is not worth holding a release hostage; re-apply it with the next store
  build, when the fingerprint is changing anyway.

  **The general rule this is an instance of:** anything touching `app.json`, `ios/` or
  `android/` blocks the OTA for everything promoted with it. Batch native-config edits with a
  planned store release rather than letting one ride along with JS work.


- **`main` = `03f5727`**, **`development` = `35d164c8`** (2026-12-15). The two have
  DIVERGED: development carries work not yet promoted, so the promotion gate
  (`git diff --stat origin/development HEAD`) does **not** print nothing — read §2's
  runbook before promoting, and never assume the trees match. (The earlier realignment,
  2026-08-24 at `8204a2c`, is why the gate exists: `development` had drifted 52 commits
  *behind* `main` while staying content-identical, because every promotion is a `--no-ff`
  merge of dev into main and nothing ever fast-forwarded dev back.)
- **A verification gate now exists.** `.github/workflows/ci.yml` runs the web typecheck, the
  test suite, and the mobile typecheck against its 15-error baseline on every push and PR to
  `main`/`development`. Before this, *every* workflow in the repo was deploy/seed/cron and
  nothing ever typechecked — a broken build was found by Vercel or by a customer. Run the
  same checks locally with `npm run typecheck && npm test`.
- **Web/API changes are live** once Vercel finishes deploying. The edge caching and route
  parallelisation benefit the app immediately too, since the app calls the same endpoints —
  no app update needed for that half.
- First request to each newly-cached endpoint after deploy is still a MISS; the edge fills on
  first use. Confirm with (run twice — second should say `HIT`):
  ```bash
  curl -sI https://www.momentumarena.com/api/mobile/tournaments | grep -i "cache-control\|x-vercel-cache"
  ```

### Known open items
- **OTA rollout status is UNVERIFIED.** The 2026-08-06 entry here said the query-cache
  persistence, match-scoring rebuild, camps UPI picker and admin coupon picker were sitting
  in the bundle awaiting an OTA rollout. Whether that rollout was ever cut was not confirmed
  when this line was rewritten (2026-08-24) — check the admin rollout dashboard before
  assuming either way, and delete this bullet once you know.
- **Task #68** — UPI *intent* (tap-to-pay) end-to-end test. The admin toggle exists. The user
  has said it is working fine, but it was never formally closed out. Related history: a
  Paytm-intent stuck-payment incident means the **intent toggle** has been handled cautiously.
- Older backlog context lives in the user's memory files (see §9).

---

## 7b. Challenges (team matchmaking) — LIVE IN PRODUCTION

**Board switched ON in production 2026-09-20** (dispatch of
`challenges-board.yml`, run 35522413934), **prize wheel ON** shortly after
(run 35529973336). Customers can post, take, pay and spin from the app.
Turn either back off by dispatching that workflow the other way, or with the
master switch on `/admin/challenges`.

**Both switches are ON.** The prize wheel was turned on once the cron was
actually proven to run (2026-09-20, dispatch 35529973336).

**The crons live on Vercel now, not GitHub, and they are split.** GitHub
honoured `* * * * *` as roughly **6 runs a day** — scheduled Actions are
best-effort and dropped under load — while the workflow file claimed every
minute. Cost was never the reason to move (this repo is public, so Actions
minutes are free); reliability was. Verified in production after the move:

    /api/cron/challenge-offers   * * * * *     18:37 :38 :39 :40 :41 :42 — every minute
    /api/cron/challenge-money    */5 * * * *   18:35, 18:40 — every five

They are two routes because they want different clocks, and because one pass
doing all five sweeps took 46–177s against `curl --max-time 90` — already
timing out on a busy board, with GitHub reporting success either way. Split
and measured: **money 59.5s, offers 0.9s.**

The offers half needs the minute: its last-call nudge fires at *5 minutes
left*, so on a five-minute tick it falls between ticks and is never sent.
The money half does not: its grace periods are 2 and 5 minutes.

Both routes carry an explicit `maxDuration` (300s / 120s) rather than
inheriting a 60s default the money pass was already brushing, and both now
REFUSE when `CRON_SECRET` is unset — the challenges route alone used to run
open in that case.

**Promoted 2026-09-20 (merge `2273751f`), arriving dark.**
`ChallengeSettings.enabled` and `spinEnabled` both default to `false` and gate
posting, accepting, countering and the payment quote, so no customer can put
money into this until an admin turns it on at `/admin/challenges`.
`challengeSettings()` upserts the singleton row with schema defaults, so a
production database with no row is OFF, not ON. **Turning it on is a business
decision, not a deploy step.**

Before the switch is flipped, one thing is still not true: the cron that
repairs stalled money (`resumeStalledPayments`) had never run on a schedule
in any environment as of promotion — it now can, because the workflow is on
the default branch, but it has not been observed doing so in production.

**The problem it solves.** A whole-ground booking is ₹2,000, which is nothing
between two full sides and impossible for one person or a half-team. Challenges
let a captain put up a match — sport, how many players they have, up to three
times they could play — and let another captain take it, so two halves of a
booking find each other before either pays.

**Shape.** One API door (`app/api/mobile/challenges/route.ts`): GET returns the
whole viewer-shaped payload (`board`, `mine`, `limits`, `copy`, `homeCard`), POST
is a discriminated union of `post | accept | counter | withdraw | track`. Rules
are pure and separately tested in `lib/challenge-rules.ts`; everything that
touches the database is in `lib/challenges.ts`. **App-only by design** — there is
no public web surface, and every knob is admin-configured at
`/admin/challenges`.

**Why the module logs so heavily.** `ChallengeEvent` records every action that
reaches the server *and every refusal, with the exact sentence the user was
shown*. The reason is that a board with no posts looks identical whether nobody
found the feature, found it and left, or tried to post and was turned away —
and only the refusal reasons tell those three apart. Before rolling this out
the venue asked to see every click, and the refusals are the half of that which
is actually diagnostic. Logging is best-effort (`void logChallengeEvent(...)`),
never awaited into a failure: a board that broke because its telemetry did
would be worse than one nobody can measure.

**Two traps already hit inside the funnel:**

- The Home card reads the same GET endpoint for its copy, so it was logging a
  `BOARD_VIEWED` on every Home render — which made board views a count of Home
  renders and pinned the impression→open step at 100%. The Home read now sends
  `?for=home` and is excluded from that log. **Any new caller of that endpoint
  must decide which side of this line it is on.**
- `HOME_CARD_SHOWN` is the funnel's denominator and is fired once per app
  session from a ref, not per render. Without it a tap count means nothing:
  40 taps is a triumph against 200 impressions and a failure against 20,000.
- Both challenge screens wrapped their calls in
  `.catch(() => "Couldn't reach the arena.")`, and `api.ts` signals a refusal
  by *throwing* — so every deliberate server refusal was reported to the user
  as a network failure while the event log recorded the real reason. The log
  and the user's experience disagreed, which makes a refusal log worse than
  none. `challengeErrorMessage` reads the reason off `ApiError` and keeps the
  reachability sentence for `status === 0`, which is how `api.ts` reports an
  actual unreachable host.
- `expireStaleChallenges` reads the doomed rows before updating them so each
  gets its own `EXPIRED` event. A bulk `updateMany` was cheaper and left the
  feed showing `POSTED` then silence forever, with nothing to separate a
  challenge still waiting from one that died unanswered — the feature's whole
  failure mode.
- `logChallengeEvent` takes Prisma's `ChallengeEventType`, not a hand-copied
  union of the same names: the copy drifts the first time somebody adds a
  type and edits only one of the two lists.

**The home card fails CLOSED** (`!!enabled && !!homeCard?.enabled`), unlike
Quick book which fails open. Quick book hidden in error costs a working booking
route; a challenge card shown in error sends somebody to a board that refuses
them, which is a worse first impression of a feature they have never heard of.

**Screens are registered in BOTH the Home and Account stacks** (the
Notifications precedent), so Back from the Home card returns to Home rather
than stranding the user on a tab they never chose.

**Paying: the court is bought only when BOTH halves are in** (venue's
decision, 2026-09-19, reversing the 2026-09-18 decision that the first payment
blocked it; `lib/challenge-payments.ts`).

No Indian rail can hold a UPI customer's money pending a stranger's decision —
Razorpay auth/capture is card-only and UPI mandates exclude PhonePe and GPay —
so somebody's money is exposed whatever you do, and the only question is
against what. The venue's answer is: **against nothing**. A court stays on sale
until both captains have paid, and neither half creates a booking on its own.

What that costs, and why it was chosen anyway: an hour two captains are halfway
through buying **can be sold to a walk-in**. The venue accepted that in
exchange for never holding a court against half a payment — which is what makes
"chase it, or refund it" a decision a human can take calmly, instead of "cancel
a slot I may already have promised on the phone".

Because the cost is real, the communication is the feature, and all of it is
load-bearing:

- **`buyTheHour`** creates ONE booking, CONFIRMED, for the sum of both
  captures. There is no PENDING challenge booking any more and no
  second-half-settles-against-the-first path: the conditional attach is still
  the serialisation point, and the loser's booking is rolled back by its own
  transaction.
- **`advanceAmount` is the sum of what was actually captured**, never a
  recomputed percentage. A venue repricing between the two payments moves the
  GATE balance and nothing else.
- **The second half is quoted off the FIRST half's `quotedAdvance`**, because
  there is no booking to read. Same invariant as before — the two halves add to
  one advance — sourced from the first capture instead.
- **`discardForLostHour`** is the whole of what makes the trade acceptable:
  both captains are told the hour is gone (paid or not), everyone who paid is
  told their money is coming back and has `refundOwedAt` stamped, and **the
  arena gets its own admin push naming who is owed how much, with a phone
  number in it**. Nothing here refunds automatically; if that message does not
  land, the refund does not happen. Its wording is `ownerRefundPush` in
  `ChallengeSettings` — the one template that may carry `{phone}`, kept out of
  the shared customer variable set so the venue cannot leak one captain's
  number to the other.
- **`discardChallengesWhoseHourWent`** on the per-minute cron is the only path
  by which "somebody booked your hour" reaches two captains who are not
  currently paying. A challenge offering three times is NOT discarded because
  one went — only when the agreed hour has gone, or every offered hour has.
- **The lead-time gate moved to the SECOND payment.** It follows the money that
  commits the venue to staffing an hour. Gating the first half would refuse a
  payment that holds nothing.

The mirror case is deliberately NOT automated: one side pays and the other
never does. The venue is holding money against nothing, which is a phone call,
not a timer. The admin board's "Half paid — money in, hour NOT held" panel
lists exactly these.

**Four invariants in `confirmChallengePayment` that testing paid for.** Each
of these was a real defect found by a zero-context agent against staging, and
each is the kind that reads as fine in a diff:

1. **`placedAt`, not `paidAt`, is what counts as paid.** `claimSlot` stamps
   `paidAt` before any money is placed, so counting it let a half whose
   placement died mid-flight write CONFIRMED — and `alreadyDone` then
   short-circuited every retry, permanently. `paidSides()` filters on BOTH,
   and both placement paths stamp `placedAt` inside the same transaction that
   moves the money. Never widen that filter back to `paidAt`. (The
   *withdraw* and *expiry* guards in `lib/challenges.ts` correctly use the
   looser `paidAt` — there a claimed capture is still real money that must
   block the sweep.)
2. **Create-and-attach is one transaction.** As two statements it left a
   window where a booking occupied the hour while `challenge.bookingId` was
   still null; the other captain paying inside it was told the hour was gone
   and promised a refund on a match that was in fact booked. A crash in that
   window also orphaned a booking that held the hour for ever. Still true
   under the both-halves rule — `buyTheHour` is the single transaction now.
3. **The second half owes the rest of the FIRST half's advance.** Its charge,
   the quote the app shows, and what lands on the booking must be one number.
   Re-quoting live meant an `advancePct` edit between the halves charged ₹750
   against a ₹500 ledger move (₹2250 for a ₹2000 court) or ₹250 against ₹500
   (₹250 of revenue nobody paid). `sharesAgainstBooking` holds the invariant
   and is property-tested; it now reads `ChallengePayment.quotedAdvance` from
   the first capture, since under the both-halves rule there is no booking to
   read until the end.
4. **The lead-time gate runs at capture, not only at order** — otherwise a
   captain opens the sheet at T−4h01m and presses pay at T−5m — and it gates
   the SECOND half, the one that buys the hour.

**Two rules about the admin screen that testing kept re-teaching.**

1. **GATE ONLY WHAT THIS SAVE TOUCHES.** The form saves one field per blur,
   so any cross-field validation run against the merged settings refuses
   *every* save while one stored pair is inconsistent — including
   `enabled: false`. Twice now that has meant the venue could not switch off
   a wheel because the band describing it was out of range: a kill switch the
   thing it kills can disable is not a kill switch. Every guard in
   `saveChallengeSettings` is now conditioned on `input.<field> !== undefined`.
2. **A worklist must be a server query, and it must count what it means.**
   The half-paid panel tested `!payments.every(paid)` — but `ChallengePayment`
   rows are created LAZILY, one per side, when that side first opens a payment
   sheet. The canonical half-paid state therefore has exactly ONE row,
   `every()` over it is vacuously true, and the panel built for that case was
   the one case it excluded. Count DISTINCT SIDES. And both money panels are
   asked for directly (uncapped) rather than derived from the 200-row list the
   board renders: a list of things the venue owes must not silently truncate.

**Anything the screen tells the venue to do, the screen must be able to do.**
The refunds panel said "mark it refunded on the payment" for weeks while
nothing in the product could write `refundedAt` — so the queue only grew, and
because the take-down guard counted flagged money as still held, those
challenges could not be closed either. `markChallengePaymentRefunded` records
the arena's own act (the refund itself is made by hand in Razorpay or in
cash), and take-down now excludes flagged money.

**The form must re-read the database after a save.** `router.refresh()`
re-renders the server component but cannot re-seed `useState`, so the screen
showed what was TYPED rather than what was STORED — a 238-character board
title displayed in full while the app served it cut at 200, and a saved
custom wheel left the banner insisting the built-in one was live. Every
editor on that page needs its own re-sync effect keyed on the prop, including
each child editor: the page-level rollback cannot reach into them.

**`PART_PAID` is not a challenge "on the board".** It is matched, off the
board, unwithdrawable by rule and never swept, so counting it in the
one-live-challenge-per-person gate locked out the captain who paid FIRST when
their opponent never paid — while telling them to withdraw something no
surface lets them withdraw. The person who did everything right was the one
punished.

**The match's own copy is the venue's too** (`DEFAULT_LIFECYCLE_PUSHES` in
`lib/challenge-push.ts`). A time is agreed, your half is due, match
confirmed, the hour went, a refund is owed — five stored templates with their
own variable set. Deliberately unlike the promo nudges, an empty value is NOT
"off" for these: a captain whose court is held and who is never told has lost
money to silence, so only the words are configurable. Corollary, learned the
hard way twice: **never ship a setting the runtime does not read** —
`pushAudience` and `pushDailyCap` were saved, validated and bounded while no
broadcast existed to consume them, and their help text described behaviour
the product did not have. The admin panel was deleted rather than left lying.

**THE ADMIN CHALLENGE PREVIEW RENDERS THE APP'S REAL SCREEN** (2026-09-23).
`/admin/challenges/<id>/preview` imports `apps/mobile`'s own
`ChallengeDetailScreen` through react-native-web and feeds it
`challengeDetailPayload` — the same builder `GET /api/mobile/challenges`
uses — once per person involved. There is deliberately no admin copy of
either, because a preview that is a separate implementation is wrong within
a month. `tests/preview-parity.test.ts` fails if anybody forks the screen,
repoints the alias, splits the payload, or deletes a `.web` shim.

How the native chain is cut, and why it matters more than the trick itself:
the screen's import graph reaches the keychain, MMKV, expo-modules-core and
Firebase. Rather than stub six packages in the web build — every stub being
a place the preview can silently differ from a phone — the cut is made IN
THE APP with React Native's own platform extensions:
`AuthProvider.web.tsx`, `storage.web.ts`, `env.web.ts`. Metro never
resolves a `.web.*` file; the web bundler prefers it. Add another one rather
than another stub.

Four traps, each of which cost an hour:

- **RN's types must never enter the web tsconfig.** They declare their own
  global `FormData` and `fetch` which REPLACE the DOM's, and
  `formData.get()` then stops existing across every API route. `exclude`
  cannot fix it — Next's generated route validators import every page back
  in — so the boundary is at the import: `@preview/*` specifiers, typed
  opaquely in `types/preview-modules.d.ts`, aliased to the real files in
  `next.config.ts`. Those two files are a pair.
- **`__DEV__` is a Metro global.** `lib/rn-web-stubs/globals.ts` defines it
  and must be imported ABOVE anything reaching React Native; ES imports
  evaluate in order.
- **One copy of anything holding context.** `apps/mobile` has its own
  `node_modules`, so react-query resolved twice and the screen reported
  "No QueryClient set" from inside a provider that was right there. React,
  react-dom and react-query are aliased to the root copies.
- **A green local build proved nothing.** `env.ts` imports
  `build-config.generated`, which Metro writes and `.gitignore` excludes —
  present on every developer machine, absent in CI. It passed locally and
  **failed the production deploy**. For anything that reaches into
  `apps/mobile`, build a clean `git clone` with `npm ci` before promoting;
  `git ls-files --others --ignored --exclude-standard apps/mobile/src`
  names the files that can lie to you.

**A CHALLENGE LEAVES THE BOARD WHEN SOMEBODY PAYS, AND AT NO OTHER MOMENT**
(2026-09-22/23). The single rule the whole board now turns on, and three
separate bugs were the same violation of it:

- **Suggesting a time claimed the acceptor slot.** `counterChallenge` set
  `acceptedByUserId`, and `listOpenChallenges` filtered on
  `acceptedByUserId: null` — a clause that quietly contradicted the
  `status IN (OPEN, COUNTERED)` filter beside it. One free tap parked
  somebody else's match until it expired, invisible to everyone. A
  suggestion now claims nothing: it writes a window and asks the poster,
  who answers yes (the time joins the board for anyone to take) or no.
  `windowIsTakeable` is the one rule for whether a time can be bought.
- **COUNTERED blocked payment.** `challengeQuote` allowed an acceptance
  only when the status was OPEN, so the fix above would have made every
  match unpayable the instant anybody suggested a time — while it carried
  on looking takeable. Caught on staging, not by reading.
- **The free accept survived the rewrite.** `acceptRefusal` turned away
  anyone with no side; the POSTER has a side, so on a COUNTERED challenge
  one tap still produced AGREED with no money and dropped the match off
  the board. It is now a tombstone that always refuses — there is no
  status and no person it approves, and a test asserts that as a whole
  rather than case by case. **The button was removed from the app in the
  same release, but 80% of installs were still on the previous OTA and
  still rendering it: a client-side fix only reaches whoever has updated,
  so a rule that matters belongs on the server.**

**`AGREED` is now unreachable for new challenges.** Rows still carry it
from before; the status stays in the enum for them.

**Ask "is a time settled?", not "is this a stranger?".** Two places keyed
off `isParticipant` and both were wrong for the POSTER: `challengeQuote`
resolved a window only for a prospective acceptor, and the route gated
`windowQuotes` the same way. So the one person who could not see what
their own match was worth was the captain who posted it — four times, no
price, no next step, while every stranger saw each price. Pricing and
permission are separate questions: the poster gets real numbers AND
`payRefusal`'s honest "nobody has agreed a time yet".

**The board broadcast** (`announceNewChallenges` in `lib/challenges.ts`,
2026-09-21). The sixth message, and the only one that reaches people who are
NOT in the match — so it is the only one with an off switch (`postedPushEnabled`),
a daily ceiling (`pushDailyCap`) and a chosen audience (`pushAudience`:
ALL | SPORT | RECENT, all three implemented; the panel came back only because
they are). Four things are load-bearing:

- **It is NOT sent by `postChallenge`.** It rides the per-minute
  `challenge-offers` cron. A fan-out to the whole install base inside the
  request that creates the row would put a multi-second FCM call on the
  critical path of a customer tapping "Post" — and a failure there would be a
  failure to post. Here a broken send costs an announcement and nothing else.
- **The claim precedes the send.** `announcedAt` is stamped by a conditional
  `updateMany` matching only rows still holding null, so overlapping runs
  cannot both announce one match. Deliberately ordered so the failure mode is
  a MISSED announcement, not a duplicate — the right way round when the
  audience is everybody.
- **`in_app`, not `open_screen`.** The `in_app` handler's `/challenges/<id>`
  branch has been in every shipped build since the module launched;
  `open_screen` routes through `resolveDeepLink`, which only learned about
  challenges in the 2026-09-21 OTA. Using the older path means the tap lands
  on the match on every phone in the field, not only updated ones. There is
  no web `/challenges` page — an unresolved link 404s in a browser.
- **No `{name}` in `POSTED_VARIABLES`, and a test enforces it.** Every other
  template here may name the other captain because it reaches one person who
  already knows them. This one would push a private individual's name to every
  phone in Mathura.

**Changing a column's schema default does not move the row that already
exists.** `pushAudience` defaults to ALL now; production's settings row has
existed since the board shipped and still reads whatever it was set to. Move
it explicitly — `scripts/set-challenge-board.ts` (dispatch
`challenges-board.yml`) takes ANNOUNCE / AUDIENCE / DAILY_CAP.

**The payment hold is a real cost, and it was silent.** Opening the payment
sheet creates the `ChallengePayment` row, and that row claims the side for
`paymentWindowMins` (120 in production). Three things were wrong and are
fixed as of 2026-09-21:

- The refusal said "Try again shortly" for a wait of up to the whole
  window. `heldByOtherMessage` now carries the number, rounded UP —
  rounding down sends somebody back one minute early to the same refusal.
- The hold was invisible until you tapped Pay. `paymentHoldFor` is in the
  detail payload and the screen renders it above the times, with a clock
  that ticks locally and re-anchors on refresh.
- Nothing could release it. `pay-release` lets the HOLDER hand it back,
  and deliberately not to zero: the Razorpay order is live before anyone
  can cancel and a UPI collect can resolve minutes later, so it shortens
  the hold to `RELEASE_GRACE_MINS` (5) rather than freeing it instantly.
  A stranger taking the slot in between would strand that capture.

`releasedFreeAt` is pure and tested because the first version was
backwards: it wrote whenever the new deadline was LARGER, so releasing a
lapsed hold resurrected it. The rule is `min(existing, now + grace)` — a
release may only bring the deadline forward. **Found by running it against
staging, not by reading it.**

**Production runs a 5-minute payment window** (set 2026-09-21, down from
120). Two consequences that are easy to trip over:

- It equals `RELEASE_GRACE_MINS`, so a release can never bring the deadline
  forward and `paymentHoldFor` reports `releasable: false`. The app hides
  the release button rather than offering one whose only outcome is "there
  was nothing to give back" — a dead control is the thing this whole change
  set was about. Raise the window above 5 and the button comes back on its
  own.
- 5 minutes is the floor the admin screen allows, and it is close to how
  long a slow UPI collect takes. If stranded captures start appearing on
  the order ledger, this number is the first suspect.

**The stamp that says "this half is placed" must be in the SAME COMMIT as
the money.** This bug has now been fixed three times at three different
depths, each fix moving it one function down: first `paidAt` counted as paid,
then `placedAt` was stamped before the ledger transaction in `settleAgainst`.
A crash in that window is the worst state this module can reach, because it is
invisible to *every* recovery path at once — the retry short-circuits, the
repair sweep skips placed rows, the half-paid panel sees two paid sides, the
refunds panel sees no flag, and the customer is told they have already paid.
Both placement paths now use one interactive transaction in which the
conditional stamp is also the serialisation point: whoever stamps, settles.

**`ChallengeOrder` is the ledger that outlives everything.** Every Razorpay
order this module opens is recorded there, with no relation to Challenge or
ChallengePayment — deliberately, so it survives their deletion and
reassignment. It exists because a capture could otherwise vanish entirely:
when a stale payment slot is taken over the row is reassigned and its order id
cleared, and when a challenge row is deleted the payment cascades and even the
audit line fails on its own foreign key. An unmatched capture is now asked one
question — *did we open this order?* — which separates a genuinely stranded
payer (flag, notify, put it on the refunds queue) from somebody replaying an
ordinary booking receipt at the endpoint (log once, claim nothing). Never
collapse those two branches again; one of them is the audit-spam vector.

**Pin the advance at order time (`ChallengePayment.quotedAdvance`).** Reading
`advancePct` when the capture lands meant the booking's advance and the money
charged described different deals whenever the venue edited the percentage
while a sheet was open: at 50→100, a 1:3 split on an "each pays half" feature;
at 50→10, a second half of ₹0, which Razorpay refuses — so that captain could
never pay and the court stayed blocked and unconfirmable for ever.

**Every refusal that carries captured money must dedupe on its own flag.**
`refundOwed` fired unconditionally, so replaying a triple re-notified the payer
and re-stated the debt: four replays read as ₹2,000 owed on one ₹500 capture.
The conditional stamp is the claim — whoever sets it does the telling.

**Captured money that cannot be honoured is flagged, not just narrated.**
`refundOwed` stamps `ChallengePayment.refundOwedAt`/`refundOwedReason` as well
as writing the event, because the admin's stranded-money panel is a query and
a sentence in the activity feed is not. The two *pre-claim* refusals are
deliberately different: a capture that matches no challenge row is somebody
replaying an ordinary booking receipt at this endpoint, so it is logged once
per payment id and claims no refund — without that dedupe the audit trail was
an open write endpoint.

It charges `ChallengeSettings.advancePct` (default 50) of the court, not the
whole court — the rest is collected at the gate like any advance booking. The
retired `holdMinsAfterFirstPayment` knob described the old temporary hold; it
was removed rather than left lying because a settings field that promises
behaviour the system no longer has is worse than no field.

**The prize wheel** (`lib/challenge-spin.ts`, `lib/challenge-push.ts`).
A confirmed challenge earns its POSTER one spin for a discount on an extra
hour, weighted so the average lands in the venue's band. Five things about
it are load-bearing:

- **The wheel is the venue's ₹1,800-an-hour floor, expressed as a
  distribution.** The rule is stated per CUSTOMER, not per spin: ten spins
  against ₹2,000 hours must still return ₹18,000. That makes the average
  discount the whole quantity of interest, and it must be ≤10%. Production
  and `DEFAULT_WHEEL` both run 5/45 · 10/40 · 15/10 · 25/5 — average 9.00%,
  band 5–10, capped at 6 spins per poster per 30 days. The earlier wheel
  averaged 17.75% (₹1,645 an hour) with a 50% jackpot. Change the wheel and
  the band TOGETHER: `wheelRefusal` checks the saved wheel against the saved
  band on every admin save, so a 9% wheel under a 15–25 band wedges the
  settings page against its own contents. `scripts/set-challenge-wheel.ts`
  (dispatch `challenges-wheel.yml`) runs that validator before writing, and
  reports in rupees.
- **Nothing hardcodes the top prize.** The spinner heading reads it off the
  wheel. It used to say "Up to 50%" in a string literal and kept saying so
  after the jackpot dropped to 25% — a promise the wheel could not keep, on
  the one screen where a player is counting.

- **Average, floor and ceiling cannot all be inputs.** They are not
  independent — floor 15 / ceiling 50 / average 25 may have no distribution
  that satisfies it. The admin edits SEGMENTS AND WEIGHTS; the average is
  derived, shown live, and a save outside the band is refused. Do not
  "simplify" this into three number boxes.
- **The draw is honestly weighted and written before the device hears it.**
  The top prize rarely stops because it rarely WINS, not because an
  animation is steered off a result it already landed on — and the row exists before the
  spin animates, so killing the app mid-spin cannot re-roll.
- **Two offers on two clocks.** ADJACENT is the hour after the match, held
  unsold while the captain asks his side, so its window is minutes.
  FALLBACK is any hour in the next few days when that hour was taken;
  nothing is held, so it can be longer. Both windows, both nudge schedules
  and every word of every push are admin-set — `{minsLeft}`, `{pct}`,
  `{price}`, `{saving}`, `{hour}`, `{date}`, `{court}` are substituted at
  send time. A nudge configured at or above its own window never fires, so
  both the admin UI and `pushScheduleRefusal` reject it.
- **Nudges are "marker reached", not "marker equals".** A cron that skips a
  minute must still send the last call, which is the one that converts;
  each marker is recorded on the offer so an overlapping run cannot
  double-send. `/api/cron/challenge-offers` runs every minute.
- **That cron also repairs money, so it is not optional.** It sweeps
  `ChallengePayment` rows that were claimed and never placed and finishes
  them (`resumeStalledPayments`). A capture is claimed before any booking
  work, and the app verifies once, so without the sweep a request that died
  in between leaves real money holding no court until a human notices.
  GitHub only schedules `on: schedule` workflows from the **default branch**,
  which means `cron-challenge-offers.yml` does nothing on `development` —
  **it must be confirmed running before this module carries real money.**

**ACCEPTING IS PAYING** (2026-09-19). There is no free AGREED state any
more: a stranger buys into a challenge by paying their half, and that
payment settles the window. This creates a race the old flow could not —
two strangers reaching for one unique ACCEPTOR slot — so an unpaid payment
row locks it for `paymentWindowMins` before going stale. Without that lock
the second caller's upsert steals the first's row and the first's capture
lands on a row that is no longer theirs: money taken for nothing.

`minLeadMins` (default 240) blocks posting and accepting close to the slot.
It is deliberately NOT applied to the poster's own half — that is chasing
money for an hour already blocked — nor to the adjacent-hour prize, which
is the same session with staff already there. `slotStart()` converts a
`@db.Date` plus an IST wall-clock hour into a real instant without
host-local getters; doing it the obvious way is gotcha 18 and puts the gate
5½ hours out on production only.

Still not built: push beyond the in-app notification rows, and any automated
refund.

---

## 7c. Daily push (scheduled, content-aware) — BUILT, SHIPPED DISABLED

The only scheduled non-transactional push in the product. Everything else that
reaches a customer's lock screen happened *to* them; this one is the arena
starting the conversation, and that difference drives every design decision
below. Engine `lib/daily-push.ts`, decisions `lib/daily-push-rules.ts` (pure,
29 tests), cron `/api/cron/daily-push`, admin `/admin/push/daily`.

**Four rules, first match wins, per person.** Pass expiring → never booked →
lapsed → free slots tonight. Pass expiry is top because it is the only one
where saying nothing costs the *customer* money rather than costing the arena
a booking. Free slots is the venue-wide fallback for everyone no personal rule
matched.

**Why there are two send paths.** Pass expiry names your plan, balance and
expiry date, so it renders and sends per person. The other three say one
sentence to everybody who matched, so they render once and go out as a single
multicast. That is why the `daily_*` templates deliberately carry **no
per-user variables** — adding one silently turns one FCM call into four
hundred. `sendTemplatedToTokens` exists because THE RULE (every automated push
must be a registered template) previously had no sanctioned route for a
segment send.

**Things that are load-bearing and look arbitrary:**

- **The cron is `30 * * * *`, not `0 * * * *`.** Vercel crons run in UTC and
  IST is UTC+5:30, so an hourly cron on the hour fires at *half past* every
  IST hour — an admin picking "19:00" would silently get 19:30. The :30 is
  what makes the hour picker honest. It fires hourly and does nothing 23 times
  out of 24, on purpose: encoding the time in the cron expression would make
  changing it a deploy instead of a toggle.
- **Free slots counts `(sport, hour)` pairs, not court configs.** A full pitch
  and the two halves carved out of it are three rows describing one piece of
  ground; counting configs advertises three openings where one game can be
  booked. Hours already past are excluded for the same reason.
- **`DailyPushSend` is unique on `(userId, sentOn)` and written BEFORE the
  send.** Same discipline as `announceNewChallenges`: the failure mode is a
  missed message, not a duplicated one — the right way round when the audience
  is everybody. It also carries the per-person history the weekly cap counts,
  which `PushDispatch` structurally cannot: one multicast to 400 people is one
  dispatch row. **`sentOn` must come from `istDayKey`, never `istDayStart`** —
  see gotcha 19 for the two bugs that caused.
- **`runId` is what makes the claim exact, not bookkeeping.** `createMany`
  reports how many rows it inserted but not which, so re-reading by
  `(day, rule, users)` also returns rows an earlier run wrote — and a bucket
  mixing already-sent with newly-eligible people would message all of them
  again. Re-reading by `runId` returns precisely this run's, with the unique
  index arbitrating contested rows.
- **Its retention floor is 30 days and cannot be lowered by env.** The engine
  reads the trailing 7 days to enforce the cap, so a shorter window would not
  save space — it would delete the evidence the cap is counted from and
  quietly uncap the module. An ops knob must not be able to disable a guard.

**`PushDispatch.userId` was added for one question** the aggregate rows could
never answer: "has this person heard from us today?". Only `sendToUser` fills
it. **Multicasts stay null and therefore do not count** — the "already heard
from us today" guard sees targeted pushes only, so a customer who got the
challenge-board broadcast is still eligible. Known and documented at the
column, not a bug to re-discover.

**`User.offersOptOut` is scoped narrowly and must stay that way.** It silences
this module and *nothing else*. Confirmations, reminders, refunds and match
updates ignore it, because a customer muting marketing has not asked to stop
being told the court they paid for is confirmed — and a single
"notifications" switch that silenced both would push them to the OS toggle,
which kills everything, permanently, somewhere the arena cannot see or undo.
The toggle lives at the top of My Notifications rather than behind its own
settings row, for the same reason: the person who wants fewer pushes is
already on that screen.

**`pass_expiring_soon` is now wired.** It had an admin switch since the
registry was written and had never fired, so prepaid balances were lapsing on
customers nobody told. **12 registered templates are still orphans** (camps,
tournaments, shop, the other pass ones) — they have dashboard switches that
control nothing, because those features notify through `notifyUser()` with
copy hard-coded at the call site instead of through the registry. Not silence,
but the switch is a decoy. Worth fixing as its own job.

### The creative line (rule 4)

Rule 4 is not a fixed message. It sends **one Hinglish line a day from a
rotating library** — the Zomato-shaped thing the venue asked for — to everyone
the three personal rules did not catch, which is most people most days.
`lib/daily-push-lines.ts` decides (pure, 19 tests), `lib/daily-push-library.ts`
holds the 82 starting lines, `/admin/push/daily/lines` edits them.

- **Least-recently-used, not random.** Random repeats inside a week on a pool
  of eighty and the venue would swear the rotation was broken. LRU cycles the
  whole library before anything comes round again; a test walks the pool
  forward and pins that property.
- **Topical beats generic.** If any eligible line carries a live occasion tag,
  the generic pool is set aside entirely — otherwise a Holi line loses a coin
  toss to "monday, the turf isn't judging" on the one day of the year it lands.
- **`needs-slots` is the honesty tag.** Rule 4 no longer gates on availability,
  because most of the copy says nothing about it. Lines that DO claim free
  courts carry `needs-slots` and are filtered out on a full evening. Anything
  claiming space must carry it.
- **Weekday and season are computed; festivals and cricket are not.** Holi and
  Janmashtami are lunar and there is no fixtures feed, so those arrive as dated
  windows in `DailyPushOccasion` that the venue maintains. **A tag with no
  window never fires**, silently — so both dashboards list the undated tags
  rather than leaving it to be discovered. Hard-coding lunar dates would have
  rotted a year out with nobody noticing.
- **THE ONE SANCTIONED EXCEPTION to THE RULE** in `lib/push-templates.ts`. A
  registered template is one fixed sentence; this is deliberately a different
  sentence every day. The intent behind THE RULE — no automated push with copy
  nobody can see or switch off — is met by the library instead, which is
  editable, switchable per line and in the same dashboard. `daily_free_slots`
  was retired from the registry rather than left as a decoy.
- **The library is gated the same way a template is.** If nothing is eligible
  today, rule 4 does not match anybody. Matching without being able to send is
  the bug that ate an audience once already (see below); it is not allowed to
  happen a second way.

### Two switches that must behave the same

Turning a **rule** off makes people fall through to the next rule. Turning its
**message** off used to do something else: the engine claims a bucket before it
sends, so a disabled template marked its audience "sent today", spent their
weekly cap and delivered nothing — and they did not fall through either,
because the disabled rule had already matched them. **Switching off a message
quietly ate its audience.** Template state is now read *before* deciding and
ANDed into the rule's own flag, and both dashboards warn when a rule is on with
its copy off. The same discipline is why the library gates rule 4.

**How to re-verify it: `npx tsx scripts/test-daily-push.ts`.** It refuses to
run against the production Neon endpoint, builds a synthetic cohort with FCM
tokens registered to nothing, opts every real device out for the duration and
restores them afterwards, drives the real engine through six runs, and cleans
up in a `finally`. 24 assertions. This is what found gotcha 19 — the unit
tests could not, and neither could reading the code.

**Verified, and the one gap that is left.** On a real simulator against a
local server: the customer's "Tips & offers" toggle renders, flips, persists
and round-trips (checked in the database both ways). Via FCM validate-only:
all three staging device tokens are live and Google accepts the real payload.
Not verified: **a banner actually appearing on a handset** — that needs a real
send to a real phone and somebody looking at it — and the **mobile admin
screen has never been rendered**. Reaching it needs the 5-tap hidden entry,
and each automated tap round-trip exceeds the gesture's 1500 ms window, so the
counter resets; it is a tooling limit, not a product one. The screen
typechecks and uses the platform `Switch` rather than hand-rolled geometry,
which is the class of bug that bit the web dashboard.

**Status: built, verified on staging, shipped with `enabled: false`.** The
sequencing constraint is real — the customer opt-out ships over OTA, and while
the canary sits at 20% most of the base would receive a daily push they cannot
turn off. **Do not enable it until the OTA is at 100%.** Verified 2026-09-26
against staging: the validator refuses a send hour inside quiet hours and
disables Save; a dry run over 3 reachable customers matched 1 to LAPSED with
the real rendered copy and correctly declined free slots on a night with none.

---

## 8. File map — where things live

**Server / shared**
- `lib/christmas-cup-2026.ts` ↔ `tests/christmas-cup-2026.test.ts` ↔
  `scripts/seed-christmas-tournament.ts` ↔ `.github/workflows/seed-christmas-tournament.yml`
  — the Momentum Christmas Cup: dates, window, structure, fees, prizes, and the 16:00 IST
  drive hour. The test's load-bearing assertion is `totalMatchCount() === scheduleCapacity()`:
  nothing else in the repo checks that a tournament's structure and its playing window agree,
  and the fixture generator will happily produce a sixteenth match for a schedule with room
  for fifteen and leave it unscheduled until the night. The seeder re-runs the same
  arithmetic before it writes, because it bypasses `structureWarnings()` in the wizard.
  Gotchas 37 (no UI for the drive hour; a DRAFT sends nothing) and 38 (court ids are
  per-environment; slots block peak hours on sight) have the rest.
- `lib/december-2026.ts` ↔ `tests/december-2026.test.ts` — the December Night Slam
  constants: rate, window, the two-hour minimum, the six push days. The coupon seed and
  the push copy read them, and the tests assert the copy quotes the real figure. The
  ARTWORK does not: the venue supplied finished creative (banners at
  `public/promo/december-night-slam-{web,app}.webp`, the Instagram square as a file they
  post by hand), so the images are the one place a stale price could survive a change to
  these constants — check them by eye when the rate moves. Gotcha 36 has the rest.
- `lib/consecutive-slots.ts` ↔ `apps/mobile/src/lib/consecutive-slots.ts` ↔
  `tests/consecutive-slots.parity.test.ts` — "at least N hours in a
  row", behind the MIN_CONSECUTIVE_SLOTS coupon condition. A mirrored pair because both
  admin create-booking surfaces preview the discount themselves and must agree with the
  server; behaviour is pinned by `tests/consecutive-slots.test.ts`. Must never normalise an hour
  into 0–23: the arena's late slots are 24/25/26 and a 23:00→01:00 block is consecutive
  only by that arithmetic.
- `lib/cafe-register/*` + `tests/cafe-register-vision.test.ts` +
  `tests/cafe-register-reader.test.ts` — the in-house register reader. `raster.ts`
  and `grid.ts` and `signature.ts` and `candidates.ts` are PURE and tested on
  drawn images; `read.ts` is the only file that touches sharp; `pipeline.ts` is
  shared by `actions/admin-cafe-register.ts` and
  `app/api/mobile/admin/cafe-register/route.ts` so the two surfaces cannot drift
  (they used to hold the same logic twice). `signature.ts` carries
  `SIGNATURE_VERSION` — bump it on ANY descriptor change, or stored samples get
  compared as vectors that no longer mean the same thing and the matcher gets
  quietly worse instead of loudly resetting. `CafeCellSample.crop` exists so a
  bump can re-derive the set rather than discard it.
- `lib/cafe-capture.ts` ↔ `apps/mobile/src/lib/cafe-capture.ts` ↔
  `tests/cafe-capture.parity.test.ts` — a declared mirrored pair. The app edits cafe
  payments too, and apps/mobile cannot import the web tree, so the rules are copied and
  the parity suite sweeps both copies over the same inputs (including the refusal TEXT,
  which is what the admin acts on). Behaviour itself is pinned by
  `tests/cafe-capture.test.ts` — the rules for correcting a
  cafe order's counter payment: the ceiling (counter + settled-later ≤ bill), the
  invariant that a split adds up to `CafePayment.amount` rather than the order total,
  and the derived pending/status figures. Pure, and imported by BOTH
  `updateCafePayment` and the admin Edit Payment form, so the preview the admin reads
  cannot disagree with what gets written. Gotcha 35 has the why.
- `lib/cafe-visibility.ts` — the single definition of "a customer may see this menu
  item": `isAvailable` AND `isCustomerVisible`. Every customer-facing cafe query
  spreads `customerVisibleCafeItem()`; admin queries deliberately filter
  `isAvailable` alone, which is what keeps a hidden item sellable at the counter.
  Gotcha 34 has the why. If you add a customer-facing cafe query, use the helper —
  the rule is only one edit for as long as nobody writes the booleans by hand.
- `lib/daily-push-rules.ts` ↔ `tests/daily-push.test.ts` — the daily push's decisions,
  pure and DB-free: rule priority, the five suppression checks, quiet-hours arithmetic
  and the settings validator that refuses a combination which could never fire. The
  engine (`lib/daily-push.ts`), the cron and the admin dry run all call these, so there
  is one verdict rather than three. Its `inQuietHours` is a deliberate duplicate of the
  challenge board's, pinned by a parity test — see the note in the file for why four
  lines beat the coupling. §7c has the rest.
- `lib/tournament-config.ts` — **three** visibility gates on a tournament, not
  one, and they answer different questions. `poolMatchesArePublic` = is the DRAW
  out. `rosterIsPublic` = may the entrant NAMES be seen (status-driven: shut
  while registration is open, open from REG_CLOSED). `entrantCountIsPublic` =
  may the COUNT be seen — the same status rule OR the per-tournament
  `showEntrantCount` opt-in. The count was split off the roster gate because
  they were shut for one reason but are not one question: a draw filling well
  wants to advertise "10/12 entered" without handing rival captains the field.
  The default stays OFF — the venue asked for the number hidden after a drive
  went out carrying it, and "11 spots left" on a 12-team draw is an argument
  against entering. The push/drive copy still has NO spotsLeft variable at all
  (see `lib/tournament-reg-drive.ts`); this toggle governs the web and app
  pages, deliberately not the outbound copy.
- `lib/tournament-awards.ts` ↔ `tests/tournament-awards.test.ts` — Player of the
  Match, Best Batter / Bowler and the tournament MVP rating. Pure: weights, the
  per-match points formula and the tournament rollup, with no DB. It folds the
  event log a THIRD time (after `tournament-live.ts` and `tournament-scorecard.ts`)
  because awards need maidens and fielding credit that no scorecard line carries —
  a real divergence risk, so the test file has PARITY cases asserting the figures
  both folds share come out identical from the same log. Run attribution itself is
  shared, not restated (`batterRunsOf` / `bowlerRunsOf`). The anchor weight is
  **1 wicket = 25 runs**, which is what lets batters and bowlers share one table;
  rate adjustments need a minimum sample or the table fills with cameos. The
  headline number is points **per match played**, with a two-match qualifier.
- `lib/tournament-awards-query.ts` — the DB seam: loads event logs, runs the engine,
  attaches names and summary lines. Feeds BOTH surfaces from one place
  (`app/api/tournaments/[slug]/public` and the match-centre payload), so web and app
  cannot name different winners. Deliberately stores nothing: a cached trophy can
  contradict the log the moment a scorer undoes a ball. An admin's manual
  `playerOfMatchId` still wins over the computed one and is labelled as such.
- **The Leaders tab and the match-centre award cards exist TWICE** —
  `app/tournaments/[slug]/tournament-center.tsx` + `.../match/[matchId]/match-centre.tsx`
  and their mobile twins in `apps/mobile/src/screens/tournaments/`. Both read the
  same payload, so the numbers cannot disagree, but the *presentation* silently
  diverged on first build: the app scaled its bars against every row while web
  scaled against the ranked ones, which left the actual leader's bar a third
  full whenever an unqualified one-match player out-rated them. Nothing catches
  this class — there is no payload to parity-test — so when you change one, open
  the other.
- `lib/tournament-scorecard.ts` — `foldScorecard` was extracted out of
  `getMatchCentre` so it can be tested without a database, and so the awards fold
  can be checked against it. Keep it pure.
- `lib/ist.ts` — IST calendar arithmetic that does not read the host timezone.
  **Any date bucketing on money must go through this**, never through JS local
  getters — see gotcha 18 for what that cost. Mirrors the SQL side's
  `+ interval '330 minutes'`.
- `lib/pnl-math.ts` + `actions/admin-pnl.ts` — the Overall P&L (`/admin/analytics/overall`,
  superadmin-only). The maths lives in the lib so it can be tested without a DB
  (`tests/pnl-math.test.ts`) and so the `"use server"` file exports only its action —
  see gotcha 17. **The accounting model is written at the top of `admin-pnl.ts`; read it
  before changing a row.** Two things it deliberately does NOT do: subtract
  `CafeItem.costPrice` (cafe stock is already a RUNNING "Inventory" expense — subtracting
  both double-counts it, and `costPrice` rewrites history when an item is re-priced), and
  include `Expense(module=GENERAL)` (that is the ₹50L build-out capex; it belongs in the
  funding/payback block, not in operating profit). Income mirrors
  `getMonthlyEarningsForYear`'s bucketing exactly — bookings by play date, everything else
  by paid time — because reconciling with the Sports tab matters more than internal purity.
  **Pre-July-2026 months carry no expense line and that is correct**, not a data gap: the
  arena was still being built and every cost was capitalised into GENERAL, so revenue earned
  then is operating profit in full (owner's ruling, 2026-09-02). `isExpenseGap()` therefore
  only flags an expense-free month at or after the first RUNNING expense — where it means
  somebody stopped entering, and an unflagged 100% margin would be believed.
- `lib/pass-revenue.ts` — **the only definition of which pass sales count as
  revenue** (`price > 0`, not `CANCELLED`). It was counted in NINE places —
  revenue chart, KPI tiles, sport split, monthly and daily earnings, P&L, CA
  report — none of which filtered on status, so cancelling a pass flipped a
  status and left the money on the books. Cancelling now reverses the sale:
  the price stops counting, and the bookings made on the pass are cancelled
  (which frees the court, unwinds rewards, and returns minutes to any OTHER
  pass that part-covered them). Order matters — `restorePassForBooking` sets
  a pass back to ACTIVE, so bookings must be cancelled BEFORE the pass is
  marked, and `tests/pass-revenue.test.ts` asserts that ordering.
- `lib/phone-match.ts` — matching a typed phone to an account, on the last
  ten digits. Venue registration never linked a team's captain, and the bill
  arrived weeks later as a prize pass with nobody to issue it to. Links only
  on exactly one match; several accounts on a number are left alone.
- `lib/cricket-rules.ts` — **the Laws of Cricket, and the only implementation of them.**
  Who the wicket belongs to, which end the new batter takes after a run out, whether a
  delivery costs a ball, who faced it, whose column each run lands in, what a free hit
  permits, when a bowler is spent. Pure: no state shape, no player model, so the casual
  engine (players as names) and the tournament fold (players as member ids) both use it.
  Mirrored at `apps/mobile/src/lib/cricket-rules.ts` only because Metro roots at
  `apps/mobile` and cannot resolve the web lib; `tests/cricket-rules.test.ts` drives both
  across every kind, delivery, end, run split and over cap (~900 comparisons).
- `lib/tournament-live.ts` — tournament fold (event log → `liveState`). Owns tournament
  concerns — commentary, player stats, partnerships, targets, super overs — and delegates
  every shared rule to `cricket-rules.ts`. Super overs are modelled as MORE INNINGS
  (1–2 the match, 3–4 the first super over, 5–6 the second) so the fold, scorecard and
  over-strip needed no changes; the match score deliberately stays the match score.
- `lib/cricket-dismissal.ts` — adapter, not a rulebook. Tournament events store lowercase
  strings (`"runout"`) and every stored event must keep folding the same, so the wire
  format stays; the questions it used to answer itself are delegated.
- `lib/public-match.ts` — scratch-match event log + `replay()`. **Source of truth**; mirrored
  at `apps/mobile/src/lib/match-engine.ts` — keep the two in sync. **This is now enforced:**
  `tests/match-engine.parity.test.ts` drives both `replay()`s with identical logs (including a
  2000-log deterministic fuzz) and fails CI on any divergence. The mirror exists because the
  phone replays locally for instant taps while the server replays on write — "the log is the
  wire format" — so a drift silently forks the phone from the scoreboard mid-match.
- `lib/api-cache.ts` — `CACHE.catalog` / `CACHE.promo` edge-cache headers. Read the doc
  comment before applying to a new route.
- `lib/admin-coupon-options.ts` — shared coupon prefilter for web + app create-booking.
- `lib/settlement-date.ts` — `parseReceivedAt` / `istDayString`. The one answer to
  "which IST day did this money arrive on" for BOTH venue-side ledgers
  (`BookingSettlement` and `CafeOrderSettlement`). Rejects future dates, keeps the
  clock time for today, and stores a back-date at 00:00 UTC on purpose — see
  **gotcha 33** before changing any of that. `tests/settlement-date.test.ts`.
- `lib/booking-settlement.ts` — `reallocateSettlements` / `settlementAmount` /
  `settlementMethod`. Spreads a corrected split back over the instalments it arrived
  in, weighted by how much of the balance each one closed. **Gotcha 32** is the rule;
  `tests/booking-settlement.test.ts` pins it.
- `lib/payment-split.ts` — `venueAmountStillDue(totalAmount, payment)`. Nets off
  `remainderCashAmount + remainderUpiAmount` but **not** discount legs (those already reduce
  `Booking.totalAmount`). Mirrored at **`apps/mobile/src/lib/payment-split.ts`** — extracted
  2026-08-24 out of `apps/mobile/src/lib/admin-bookings.ts` (which imports `react-native` and
  so could never be loaded by a test runner); `admin-bookings.ts` re-exports it, so every
  import site is unchanged. `tests/payment-split.parity.test.ts` pins the two together.
  **Known non-identical branch:** the mobile copy short-circuits on `isPartialPayment` and the
  server copy does not. It is unreachable rather than harmless — every writer that sets
  `remainingAmount > 0` also sets `isPartialPayment: true`, and
  `recomputePartialPaymentAmounts` nulls `remainingAmount` when a payment stops being partial.
  The test documents the divergent input explicitly so that if a migration ever makes it
  reachable, the failure names it. Do not "tidy" either copy to match the other without
  re-checking that invariant — it is a money path.
- `lib/tournament-scheduling.ts` — draw generator; hour-granular via
  `slotHourKey(slotId, startHour)`. Clusters teams by availability signature *before* dealing
  pools, which took forced compromises from 3 → 0.
- `lib/camps.ts`, `lib/tournaments.ts`, `lib/sport-theme.ts` (+ mobile twin),
  `lib/tournament-config.ts` (status transitions — `CANCELLED` can return to
  DRAFT/PUBLISHED/REG_OPEN/REG_CLOSED/POOLS_REVEALED/LIVE, added so a mis-clicked cancel is
  recoverable).
- `actions/admin-booking.ts` — `adminCreateBooking`, `markRemainderCollected` (accepts
  **partial** collection; `remaining` nets off `collectedSoFar`; status becomes `PARTIAL`
  while `stillOwed > 0`).
- `actions/admin-tournament-slots.ts` — slot CRUD, `setMatchDuration`, `getSlotPlanning`,
  `generateScheduleCandidates`, `approveSchedule`. Locking windows blocks those hours
  immediately.

**Quick book / booking bot** (`lib/booking-bot/`, `app/api/mobile/booking-bot/route.ts`,
`apps/mobile/src/screens/book/BookingBotScreen.tsx`)
- Deliberately a hand-written parser, not a model. The domain is three sports, a date and
  an hour range, and it sits in front of a price quote — so it is small enough to
  enumerate and test exhaustively, and it must not be free to invent a reading. It also
  runs server-side, so it improves over a Vercel deploy rather than a store release.
- `lib/booking-bot/fuzzy.ts` adds spelling tolerance by edit distance against a **closed**
  ~60-word vocabulary. Safe precisely because the list is closed; the worst case is the
  wrong weekday out of seven, and every correction is shown on the card.
- **Trap, learned the expensive way:** fuzzy matching harms correct input if left
  unguarded. `"day"` is ONE edit from `"may"`, and an early version rewrote
  `"day after tomorrow"` → `"may after tomorrow"` and booked a day early. The structural
  stop-list in `fuzzy.ts` and the "correct sentences pass through unchanged" corpus test
  are what keep that caught. Widen the vocabulary or the edit budget only with that test
  green.
- **Trap:** digit ranges are ambiguous between times and dates, and both readings usually
  survive every downstream check — `"12/9"` and `"12-09"` are valid as noon-to-9pm. Two
  narrow patches failed here before the general fix: parse the TIME first and blank the
  span it consumed before looking for a date, with a per-separator rule for the two
  separators that are also date separators.

**Tests** (`npm test` — Node's built-in runner via `tsx`, no test framework dependency)
- `tests/match-engine.parity.test.ts`, `tests/payment-split.parity.test.ts`,
  `tests/auto-apply-promo.parity.test.ts` — the three must-stay-in-sync pairs. All were
  mutation-checked when written: breaking a mirror on purpose fails them, so they are
  known to be capable of failing. The third covers
  `lib/auto-apply-promo.ts` ↔ `apps/mobile/src/lib/auto-apply-promo.ts`, which had
  declared itself a pair in its own header for months with nothing enforcing it; the test
  arrived with the commit that gave both copies a third discount type. It pins the
  asymmetry that matters: PERCENTAGE reads the same per slot as on a total, TARGET_PRICE
  does not, which is why `computeAutoApplyDiscountForSlots` exists.
- `tests/booking-bot.test.ts` — includes a third sync guard: `VOCABULARY` in
  `lib/booking-bot/parse.ts` mirrors that file's own weekday/month tables and its sport
  and keyword regexes. It asserts every canonical form is still parseable, because a
  correction that rewrites a word INTO something unparseable makes messages worse rather
  than failing loudly.
- Adding a new mirrored pair? Add its parity test in the same commit, or the rule is a
  convention again.

**Mobile**
- `apps/mobile/src/lib/queryClient.ts` — QueryClient + hydrate/persist wiring.
- `apps/mobile/src/lib/queryPersist.ts` — MMKV-backed cache persistence.
- `apps/mobile/src/lib/api.ts` — API client; **connectivity is inferred from request
  outcomes**, not a native reachability module (that choice keeps it OTA-shippable).
  `subscribeConnectivity(fn)`. Aborts don't flip offline; any completed response clears it.
- `apps/mobile/src/components/OfflineBanner.tsx` — the "no internet" bar.
- `apps/mobile/src/screens/match/MatchScoreScreen.tsx` — the rebuilt scorer/scoreboard.
- `apps/mobile/src/screens/admin/AdminCreateBookingScreen.tsx` — admin booking creation.
- `apps/mobile/src/screens/home/HomeScreen.tsx`, `screens/camps/CampsScreen.tsx`.

**API routes of note**
- `app/api/match/route.ts` — scratch matches (create/score/undo/finish); accepts batched
  `events[]`.
- `app/api/mobile/*` — the app's entire surface.
- `app/api/phonepe/dqr/*` — per-surface initiate/status pairs (booking, cafe, pass,
  tournament, camp) + `dqr-callback` (S2S).

---

## 9. The user's persistent memory (history predating this doc)

The user keeps memory files at
`~/.claude/projects/-Users-nakulvarshney-Workspace-momentum-arena/memory/` with an index at
`MEMORY.md`. Notable entries — useful pointers if deeper history is needed:

`feedback_no_auto_main` (⚠️ never promote unprompted) · `project_booking_system` ·
`deployment_runbook` · `dqr_phonepe_integration` · `testflight_appstore` · `ota_self_hosted` ·
`admin_mobile_parity` · `mobile_admin_authz_audit` · `payment_orphan_leak_fix` ·
`app_coupons_first_app_booking` · `msg91_email_domain` · `ga4_mobile_analytics` ·
`pass_coverage_and_dqr_recovery` · `go_live_audit_2026_07_19` ·
`rewards_and_authz_hardening` · `store_launch_2026_07_24` · `nda_generator_2026_07_26` ·
`tournament_security_audit_2026_07_28` · `tournament_match_centre` ·
`tournament_engine_2026_07` · `book_via_checkout_redesign` · `session_handoff_2026_08_05`

---

## 10. Working preferences observed

- **Don't spawn many agents.** The user asked for this explicitly.
- Ship in batches; the user often says "we'll promote after all tasks completed" — that means
  keep working on `development`, not that promotion is pre-authorized.
- The user prefers **being driven to a real result** over hypotheses: when a bug was
  suspected, "You only drive a test tournament and test the scenario by yourself" — i.e.
  reproduce it end-to-end rather than reasoning about it.
- When a UI is wrong, the user has said **"Do not try to fix it. Redesign it again."**
- Be precise about which platform is meant — "mobile web" and "the app" are different
  surfaces and a fix to one is not a fix to the other.
- Report honestly: if something is only on `development`, say so; if a step was skipped, say
  so.

---

## 11. Quick-start checklist for a fresh session

```bash
# 1. Where am I?
git log --oneline -3 && git status --short

# 2. Refresh generated code FIRST — a stale Prisma client or an old node_modules
#    invents hundreds of phantom typecheck errors (§4.15).
npm install && npx prisma generate
(cd apps/mobile && npm install)

# 3. Baselines: web must be 0, mobile must be 15, tests must be green.
npm run typecheck
npm test
cd apps/mobile && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -c "error TS"
```

Then: work on `development`, keep web at 0 / mobile at 15 / tests green, don't touch `main`
unless asked, and don't add a native (or ideally any) dependency to `apps/mobile` if the
change is meant to ship over OTA.
