# Brand Collaboration — points earned at Momentum, spent at a partner

Status: **design, not built.** Nothing in this document is shipped.

## The idea in one paragraph

Momentum partners with N brands. A booking at Momentum credits the customer a
per-brand points balance (5% with Blackberry, 200 flat with a cafe, whatever is
configured). The customer walks into that brand's outlet, and the brand's till —
running our software, beside their existing POS, not replacing it — lets them pay
part of the bill in those points. The brand then owes Momentum an agreed fraction
of what was redeemed.

## Decisions taken (2026-12-20)

| | Decision |
|---|---|
| **Settlement** | Per-brand, three modes: `NONE` / `CASH` / `KIND`, with an uncapped multiplier. First agreed partner is `CASH` at 1.0, inside a 30% total concession. See L1. |
| **Partner till** | A brand surface **inside the Momentum app**, behind a brand login — not a web page on their tablet. |
| **Partner exit** | Points live as long as the partnership. It ends, they expire. Stated in the customer T&C. See L10. |
| **Desk-created earn** | **Still open.** See F2. |
| **GST** | The `CASH` statement is a tax invoice: partner GSTIN, place of supply, CGST+SGST within UP and IGST outside, gapless per-year invoice numbers. Inclusive-vs-exclusive still open. See Part 3a. |

---

## Part 0 — the three findings that change the design

### F1. One booking must mint points for N brands. The existing ledger forbids that.

`RewardTransaction` carries `@@unique([type, bookingId])`. That constraint is the
idempotency key that makes `awardBookingPoints(bookingId)` safe to retry, and it
permits exactly ONE `EARNED_BOOKING` row per booking. Brand points need one row
per (booking, brand).

So the choice is: alter that unique constraint on the live money ledger, or build
a parallel set of tables. **Build parallel tables.** The house ledger handles real
money today and has an invariant (`balance == SUM(ledger)`) that the engine
maintains inside transactions. Changing its primary key and its idempotency keys
to add a dimension it does not need is the kind of migration that breaks
production quietly. The brand tables mirror its *architecture* — immutable ledger,
materialised balance written in the same transaction, FIFO lots, guarded debit —
by reusing its patterns, not its rows.

What gets reused directly, with no new infrastructure:

- `applyGuardedDebit`'s conditional-update pattern (`lib/rewards/balance.ts`) —
  a single `updateMany` with `pointsAvailable >= points` in the WHERE, evaluated
  under a row lock. This is already the answer to the double-spend race.
- The existing `rewards-expire` and `rewards-alerts` crons, extended to sweep the
  brand tables too. **No new cron.** A new schedule would hit the Neon compute
  gate (`docs/NEON-COMPUTE-COST.md`); riding the existing 05:30 sweep is a zero
  delta on `awakeMinutesPerDay`.

### F2. You asked for admin-created bookings to earn. The engine deliberately blocks them.

`lib/rewards/earn.ts:82` and `:164`:

```
if (booking.createdByAdminId) {
  return { awarded: false, reason: "admin-created booking" };
}
```

Your brief says points should accrue for "anything that is booked for a concerned
person from the admin." That is a reasonable product ask — most of your bookings
are made at the desk — but understand what it switches on. With brand points, a
booking created by an admin mints a liability **that a third party pays in cash.**
One staff member plus one friend's account is a money printer pointed at your
partner, and the partner's only remedy is to end the deal and tell people why.

This is survivable, but only with all four of:

1. Earn on **realised payment only** — `payment.amount`, which is what the engine
   already does. A comp booking at ₹0 earns ₹0. A pass-covered slot earns nothing,
   because no cash arrived.
2. A per-user monthly earn cap per brand.
3. Admin-created earns **flagged as such on the brand's own statement**, so the
   partner can see the mix and audit it. Hiding this is how you lose the account.
4. The maturity rule in F3.

### F3. Points must not be spendable before the slot is played.

Book ₹2000 → earn 100 Blackberry points → redeem them at Blackberry that evening →
cancel the booking → take the refund. The brand has handed over goods; you still
have to bill them; the customer paid nothing. The house engine's
`earnToRedeemMinHours` (24h) is a *clock* guard, not a *delivery* guard — it does
not know whether the slot happened.

Brand points mature when the **slot has been played and the cancellation window
has closed**, not N hours after booking. Until then they sit as `pointsPending`
and are visible to the customer as "unlocks after you play".

---

## Part 1 — the loopholes

Ordered by what they cost you. The first two are commercial, not technical, and no
amount of code fixes them.

### Commercial

**L1 — The lever is the concession split, not a settlement ratio.** An earlier
draft of this document costed the coin discount as *incremental* — a brand at
full price giving 15% off and then also paying us 15% — and concluded that 1:1
was unsignable. That was the wrong frame, and the agreed deal shows why.

Work the numbers in the actual deal: order ₹1,000, customer pays ₹850 cash plus
₹150 in coins, brand pays Momentum ₹150. The brand nets **₹700 — a single 30%
concession, split two ways.** A brand that has already budgeted 30% off is close
to indifferent about which half reaches the customer directly; we capture the
other half as revenue. That is a deal that gets to paper.

So the model is **not** `discount + separate ratio`. It is two inputs, with the
concession falling out:

```
coinPct     = share of their order payable in coins          (15%)
multiplier  = what they settle per ₹1 of coin redeemed       (1.0)

brand's total concession = coinPct × (1 + multiplier)        (30%)
Momentum revenue         = order × coinPct × multiplier      (₹150)
```

The number to negotiate is the **total concession** — what the brand is willing
to give up in all. The split is the second conversation, and it is the one we
care about, because our revenue is entirely in the multiplier.

Three settlement modes, all per-brand, all real cases from the first round of
conversations:

| Mode | What they owe | Notes |
|---|---|---|
| `NONE` | nothing | Pure cross-promotion. We get footfall and data. |
| `CASH` | `coins × multiplier` in rupees | The agreed deal is `CASH` at 1.0. |
| `KIND` | `coins × multiplier` in goods | We hold a store-credit balance with them and draw it down. Not a receivable in money — it needs its own ledger, because it is spent, not banked. |

`multiplier` is **not capped at 1.0.** A brand can offer 2× to buy harder into
the programme, which makes their total concession 45% of order value. Store it
as basis points with no upper bound rather than as a percentage of the coin
value, or the first 2× deal needs a migration.

The thing still worth watching, which is a programme-health question rather than
a blocker: the customer pays ₹850 where a walk-in during a 30%-off sale pays
₹700. If the brand discounts broadly anyway, the coins buy the customer nothing
and the programme quietly stops being a reason to play at Momentum. Worth
checking what their shelf price actually does before launch.

**L2 — Momentum controls issuance; the brand pays the bill.** Nothing in the brief
caps how many points you can mint against a partner. From the brand's side that is
an unbounded liability signed over to a counterparty who benefits from growing it.
Their lawyer will find this in a minute.

Fix, and it must exist before the first pitch: a per-brand **monthly issuance cap**
and **monthly redemption cap**, enforced in software, visible on both dashboards,
with issuance stopping at the cap rather than going negative. Optionally a
pre-funded pool the brand tops up.

### Fraud and abuse

**L3 — Whoever can initiate a debit can drain a wallet.** "He has to simply type in,
choose the brand and press pay" leaves open whose device that is. If the till can
debit by phone number, any outlet employee can empty any customer's balance, and
the first time it happens it is your reputation.

Redemption must be **customer-authorised**. The workable flow on a retail counter:
the till enters the bill, the customer's app shows a rotating 6-digit code (60-90s
TTL, single use, bound to that user+brand), the staff types it, the debit happens.
The customer sees the amount before the code is shown. No bare phone-number debit,
ever.

**L4 — The bill amount is self-reported by the brand.** The 15% cap is computed on
a number only their till knows. A colluding employee can declare a ₹10,000 order
to release 1500 points. Note the incentive runs *their* way — that fraud costs the
brand, since they owe you — so they will police it; but they will blame you and
leave. Capture bill number, outlet, and staff identity on every redemption, cap
per transaction and per customer per day, and reuse the `RewardAlert` pattern for
anomalies.

**L5 — Double-spend across two tills.** Two outlets, same code, same second. This
repo has already shipped four production double-sells in the challenges module.
The answer is the existing one: conditional `updateMany` guarded debit, plus a
unique constraint on the redemption code so a replay collides instead of
duplicating.

**L6 — Retail wifi is bad.** The till submits, the request times out, the staff
retries. Did the first one land? Needs an idempotency key per attempt and a
"look up this code" screen so staff can resolve it without guessing.

### Correctness

**L7 — Pass-covered and ₹0 bookings.** `coveredSlots` means the customer paid no
cash. Earning on notional value mints liability from nothing. Earn on realised
payment only — the engine's existing convention.

**L8 — Multi-sport bookings.** We just shipped `CP` / `CF` tags on the cafe side
for exactly this: one slot, two sports. If a brand is cricket-only and the booking
is cricket+pickleball, the earn base is ambiguous. Default to **pro-rata by slot
amount**; make it a per-brand flag.

**L9 — Walk-ins with no account.** The desk books for a phone number with no User
row. Points need an owner. Accrue against the normalised phone and release on
signup — this turns the whole module into an app-install hook, and pairs with the
existing `FIRST_APP_BOOKING` coupon condition.

**L10 — A brand exits holding customer balances. DECIDED: the points die with the
partnership.** Points live exactly as long as the partnership does; when it ends
they expire. This must be in the customer-facing T&C from day one, stated plainly
and not buried, and the wallet should show it — a partner balance is a
use-it-soon balance, not a savings account.

Two things this obliges us to build rather than leaving to goodwill:

- `PAUSED` (no new earn, redemption still works) must be distinct from `ENDED`
  (everything stops), so winding a partner down is a two-step with a window
  rather than a switch that strands balances overnight.
- A notice period on `ENDED`, and a push to every holder of a non-zero balance
  the moment the wind-down starts. The policy is defensible; silently zeroing a
  balance someone earned is not, and it is the version that gets screenshotted.

**L11 — Reversals can push a wallet negative.** A disputed redemption that gets
reversed re-credits points the customer may already have spent. Allow the negative,
flag it, block further redemption until cleared.

### Other

**L12 — Regulatory, for your CA, not for me to settle.** Loyalty points generally
stay outside RBI's prepaid-instrument rules while they are *not purchasable with
money, not transferable between users, and not redeemable for cash*. Your design
satisfies all three — keep it that way, because "let me buy 500 points" or "send
points to my friend" changes the regime. Separately, the brand's payment to you is
a service fee and will attract GST; the discount's treatment on their invoice is
their accountant's problem but it will come up in negotiation.

**L13 — N brands on one booking means N push notifications.** Batch into one
"You earned points with 3 brands" message. The redemption push needs a "this
wasn't me" action that opens a dispute.

**L14 — Brand staff is a new auth surface** on a codebase that has already had an
admin-route authorisation class bug (see `mobile_admin_authz_audit`). Brand staff
must be their own table with their own guard, deny-by-default, and must never be
an `AdminUser` row. The tournament scorer-credential pattern is the precedent.

---

## Part 2 — schema

```prisma
enum BrandStatus      { DRAFT ACTIVE PAUSED ENDED }
enum BrandEarnMode    { PERCENT FIXED }
enum BrandEarnBase    { BOOKING CAFE TOURNAMENT }
enum BrandPointTxnType {
  EARNED_BOOKING EARNED_CAFE EARNED_TOURNAMENT EARNED_ADJUSTMENT
  MATURED                    // pending -> available, after play
  REDEEMED REVOKED EXPIRED ADJUSTMENT_DEBIT ADJUSTMENT_REFUND
}
enum BrandRedemptionStatus { PENDING CONFIRMED REVERSED EXPIRED }
enum BrandStatementStatus  { DRAFT ISSUED PAID DISPUTED }
/// NONE = pure cross-promotion. CASH = rupees. KIND = store credit we
/// draw down at their outlets, which is spent rather than banked and so
/// needs its own ledger, not an invoice.
enum BrandSettlementMode   { NONE CASH KIND }

model Brand {
  id       String      @id @default(cuid())
  name     String
  slug     String      @unique
  category String?
  logoUrl  String?
  status   BrandStatus @default(DRAFT)

  // EARN — how customers accrue at Momentum
  earnMode                 BrandEarnMode  @default(PERCENT)
  earnRateBps              Int            @default(0)   // 500 = 5%
  earnFixedPoints          Int            @default(0)
  earnBases                BrandEarnBase[]
  enabledSports            Sport[]                      // empty = all
  proRataMultiSport        Boolean        @default(true)
  earnOnAdminBookings      Boolean        @default(false) // see F2
  minBillPaiseToEarn       Int            @default(0)
  maxPointsPerTxn          Int            @default(0)
  maxPointsPerUserPerMonth Int            @default(0)

  // ISSUANCE CAP — protects the BRAND (L2)
  monthlyIssueCapPoints  Int @default(0)
  monthlyRedeemCapPoints Int @default(0)
  capsUncappedAck        Boolean @default(false) // explicit opt-out

  // REDEEM — how points are spent at the outlet
  maxRedeemPctOfBill          Float @default(15)
  maxPointsPerRedemption      Int   @default(0)
  maxRedemptionsPerUserPerDay Int   @default(1)
  minPointsToRedeem           Int   @default(50)

  // MONEY — see L1. The multiplier is what they settle per Rs.1 of coin
  // redeemed; it is NOT capped at 1.0 (a brand may offer 2x), so it is
  // basis points with no upper bound.
  pointValuePaise         Int                @default(100) // 1 point = Rs.1
  settlementMode          BrandSettlementMode @default(NONE)
  settlementMultiplierBps Int                @default(0)   // 10000 = 1:1

  // LIFECYCLE
  pointExpiryMonths    Int     @default(6)
  earnMaturesAfterPlay Boolean @default(true) // see F3
  contractStartsOn     DateTime?
  contractEndsOn       DateTime?

  outlets      BrandOutlet[]
  staff        BrandStaff[]
  balances     BrandPointBalance[]
  transactions BrandPointTransaction[]
  redemptions  BrandRedemption[]
  statements   BrandSettlementStatement[]
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}

model BrandOutlet {
  id       String  @id @default(cuid())
  brandId  String
  brand    Brand   @relation(fields: [brandId], references: [id], onDelete: Cascade)
  name     String
  address  String?
  city     String?
  lat      Float?
  lng      Float?
  isActive Boolean @default(true)
  @@index([brandId, isActive])
}

/// Outlet-level login. NOT an AdminUser — see L14.
model BrandStaff {
  id           String   @id @default(cuid())
  brandId      String
  brand        Brand    @relation(fields: [brandId], references: [id], onDelete: Cascade)
  outletId     String?
  name         String
  username     String   @unique
  passwordHash String
  isActive     Boolean  @default(true)
  lastLoginAt  DateTime?
  @@index([brandId, isActive])
}

/// Materialised per (user, brand). Never written outside a transaction
/// that also inserts the ledger row — same invariant as RewardBalance.
model BrandPointBalance {
  userId          String
  brandId         String
  user            User   @relation(fields: [userId],  references: [id], onDelete: Cascade)
  brand           Brand  @relation(fields: [brandId], references: [id], onDelete: Cascade)
  pointsAvailable Int    @default(0)
  pointsPending   Int    @default(0)  // earned, not yet matured (F3)
  lifetimeEarned   Int   @default(0)
  lifetimeRedeemed Int   @default(0)
  lifetimeExpired  Int   @default(0)
  lifetimeRevoked  Int   @default(0)
  lastTransactionAt DateTime?
  @@id([userId, brandId])
  @@index([brandId, pointsAvailable])
}

model BrandPointTransaction {
  id               String             @id @default(cuid())
  brandId          String
  userId           String
  type             BrandPointTxnType
  points           Int                // signed
  pointsValuePaise Int

  bookingId        String?
  cafeOrderId      String?
  tournamentTeamId String?
  redemptionId     String?

  sourceTxnId String?   // FIFO attribution
  maturesAt   DateTime? // F3 — null once matured
  expiresAt   DateTime?
  reason       String?
  actorAdminId String?
  createdAt    DateTime @default(now())

  // Idempotency: one earn row per (brand, type, source).
  @@unique([brandId, type, bookingId])
  @@unique([brandId, type, cafeOrderId])
  @@unique([brandId, type, tournamentTeamId])
  @@index([userId, brandId, createdAt])
  @@index([maturesAt])
  @@index([expiresAt])
}

/// A single spend at an outlet. Immutable once CONFIRMED; a dispute
/// writes a REVERSED row rather than editing this one.
model BrandRedemption {
  id         String  @id @default(cuid())
  brandId    String
  outletId   String?
  staffId    String?
  userId     String

  points      Int
  valuePaise  Int     // points * pointValuePaise at time of redemption
  billPaise   Int     // what the brand's till declared
  billRef     String? // their receipt number — the audit anchor (L4)

  status      BrandRedemptionStatus @default(PENDING)
  /// Idempotency for a retrying till on bad wifi (L6).
  idempotencyKey String  @unique
  statementId    String?
  createdAt      DateTime @default(now())
  confirmedAt    DateTime?
  reversedAt     DateTime?
  reversalReason String?

  @@index([brandId, createdAt])
  @@index([userId, createdAt])
  @@index([statementId])
}

/// Short-lived customer-presented code. The only thing that authorises
/// a debit (L3).
model BrandRedemptionCode {
  code      String   @id          // 6 digits, unique among LIVE codes
  userId    String
  brandId   String
  expiresAt DateTime
  usedAt    DateTime?
  usedById  String?
  @@index([expiresAt])
}

model BrandSettlementStatement {
  id              String   @id @default(cuid())
  brandId         String
  periodStart     DateTime
  periodEnd       DateTime
  pointsRedeemed  Int
  grossPaise      Int
  multiplierBps   Int
  mode            BrandSettlementMode
  amountOwedPaise Int   // CASH: rupees owed. KIND: value of goods owed.

  // GST breakdown — CASH only. Either (cgst+sgst) or igst is non-zero,
  // never both. See Part 3a.
  taxableValuePaise Int     @default(0)
  cgstPaise         Int     @default(0)
  sgstPaise         Int     @default(0)
  igstPaise         Int     @default(0)
  totalPayablePaise Int     @default(0)
  placeOfSupply     String?
  /// Consecutive per financial year, and gapless. A tax invoice number
  /// cannot be a cuid and cannot skip.
  invoiceNo         String? @unique
  status          BrandStatementStatus @default(DRAFT)
  issuedAt        DateTime?
  paidAt          DateTime?
  @@unique([brandId, periodStart])
}

/// KIND settlement only: the store credit a partner owes us, and our
/// draw-downs against it. A receivable in goods is spent, not banked, so
/// it cannot live as an invoice amount on the statement.
model BrandKindCredit {
  id        String   @id @default(cuid())
  brandId   String
  paise     Int      // positive = they owe us goods, negative = we drew down
  reason    String
  statementId String?
  actorAdminId String?
  createdAt DateTime @default(now())
  @@index([brandId, createdAt])
}

/// Points earned by a phone number with no User row yet (L9).
model BrandPendingAccrual {
  id        String   @id @default(cuid())
  phone     String
  brandId   String
  points    Int
  bookingId String?
  claimedAt DateTime?
  claimedBy String?
  expiresAt DateTime
  @@index([phone, claimedAt])
}
```

---

## Part 3 — the flows

### Earn

1. Booking confirms (or remainder collected, or cafe order paid).
2. For each `ACTIVE` brand whose `earnBases` includes this event and whose
   `enabledSports` admits the sport: compute points on **realised payment**.
3. Multi-sport: pro-rata by slot amount unless the brand says otherwise.
4. Apply per-txn and per-user-per-month caps, then the brand's **monthly issuance
   cap** — at the cap, earn stops and an admin alert fires.
5. Insert ledger row with `maturesAt` = slot end + cancellation window, `expiresAt`
   = now + `pointExpiryMonths`. Credit `pointsPending`.
6. One batched push listing every brand credited.

### Maturity and expiry — no new cron

The existing 05:30 `rewards-expire` job gains a brand pass: move `maturesAt <= now`
from pending to available (writing a `MATURED` row), and expire
`expiresAt <= now` FIFO. The existing `rewards-alerts` job gains the brand anomaly
checks. `awakeMinutesPerDay` is unchanged, so `scripts/check-db-cost.ts` stays green.

### Redeem at the outlet

1. Staff opens the till, enters bill amount and receipt number.
2. Till shows `min(bill × maxRedeemPctOfBill, maxPointsPerRedemption)`.
3. Customer opens Momentum → the brand card → **Show code**. A 6-digit code,
   90-second TTL, single use.
4. Staff types the code. Server validates: code live, brand matches, caps not
   exceeded, daily limit not hit, balance sufficient.
5. **Guarded debit** — one conditional `updateMany`. Loses the race or wins it;
   never both.
6. `BrandRedemption` CONFIRMED, push to the customer with a "this wasn't me" action.
7. Till prints/shows: bill ₹1000, points ₹150, collect ₹850.

### Settle

Month end, on demand, no cron: sum CONFIRMED redemptions per brand, apply
`settlementRatioBps`, produce a statement. Admin-created-booking earns are broken
out as their own line (F2.3). Brand sees the same numbers on their dashboard.

---

## Part 3a — GST on the settlement

**This is structure, not tax advice. Your CA confirms the SAC code and the
inclusive/exclusive question before the first invoice goes out.**

When a partner settles in `CASH`, we are not discounting anything — we are
supplying them a service and billing for it. That makes the monthly statement a
**tax invoice**, not a summary, and it carries obligations the current design
did not have.

**Our GSTIN is `09AFWFS2503M1ZB`, and it is hardcoded in two places already** —
`app/api/invoice/route.ts:20` and `app/api/cafe-invoice/route.ts:12`. Brand
statements would make it three. Extract it to one constant (or an
`ArenaSettings` row) in the same commit that adds the third use, or the next
time the registration changes someone finds two of the three.

### Intra-state or inter-state, and why the prefix matters

`09` is Uttar Pradesh. The split follows the **place of supply**, which for a
service to a registered business is their registered location:

| Partner's state | Tax |
|---|---|
| Uttar Pradesh (`09…`) | CGST 9% + SGST 9% |
| Anywhere else | IGST 18% |

Both come to 18%, so the total is the same and it is tempting to skip the
distinction. Don't — they are different ledgers in the return, and a year of
invoices filed under the wrong head is an unpleasant correction. Derive it from
the partner's GSTIN prefix, store it on the statement, and never recompute it
from today's config when reprinting an old invoice.

### The ₹18 question that belongs in the contract

The agreed deal says the partner settles ₹150 on ₹150 of coins redeemed. **Is
that ₹150 inclusive or exclusive of GST?**

| | Inclusive | Exclusive |
|---|---|---|
| Partner pays | ₹150.00 | ₹177.00 |
| We keep | ₹127.12 | ₹150.00 |
| We remit | ₹22.88 | ₹27.00 |

Nearly ₹23 per ₹150 — about 15% of the revenue — turns on a sentence nobody has
written yet. The existing cafe and booking invoices are **inclusive**, so that is
the house convention and the sensible default, but a B2B counterparty who can
claim input credit will usually expect exclusive and will not think to say so.
Settle it in writing per partner; store it as `gstInclusive`.

`KIND` settlement is not simpler, it is harder: a barter of services is still two
taxable supplies, each side invoicing the other. If a partner wants `KIND`, get
the CA involved before signing, not after.

### Invoice numbering

A tax invoice number must be **consecutive within the financial year and
gapless**. A cuid will not do, and neither will "statement id". That means a real
sequence (`MA/BRD/26-27/0001`), allocated only when a statement moves from
`DRAFT` to `ISSUED`, never at draft time — otherwise an abandoned draft burns a
number and leaves a hole. Cancel by credit note; never delete and never reuse.

---

## Part 4 — build order

| Phase | Scope | Why here |
|---|---|---|
| 0 | Schema + engine (`lib/brand-points/`) + unit tests | Nothing else can be tested without it |
| 1 | Admin: brand CRUD, caps, outlets, staff | Needed to configure anything |
| 2 | Earn hooks into booking/cafe/tournament + maturity in the existing cron | Points start accruing |
| 3 | Customer wallet: per-brand breakdown, code display | Customer can see value |
| 4 | Brand surface **in the Momentum app**: brand login, redeem, today's list | The money moves |
| 5 | Settlement statements, GST tax invoice, liability dashboard | You get paid, and legally |
| 6 | Alerts, disputes, reversals | Hardening |

Each phase ships to `development` and is promoted only on request.

### Tests that must exist before phase 4 ships

- Concurrent redemption of the same code from two tills → exactly one succeeds.
- Retry with the same idempotency key → one `BrandRedemption`, not two.
- Refund after redemption → wallet handled, statement still bills the brand.
- Monthly issuance cap → earn stops at the cap, does not go negative.
- Pass-covered booking → zero earn.
- Multi-sport pro-rata split.

---

## Open questions for the user

1. **Admin-created bookings** — see F2 and the reconciliation note there.
2. **Is the settlement multiplier GST-inclusive or exclusive?** Part 3a. Worth
   about 15% of the revenue and it belongs in the partner contract, not in code.
3. **Desk-created bookings** — see the note below; your call.
