# Momentum Arena — Claude session rules

These are repo-wide policies. They override default Claude Code behaviour.
Re-read this file at the start of every session.

---

## START HERE — project context

**Inheriting this project with no conversation history?** Read
`docs/HANDOVER.md` first. It is the entry point written for exactly that
case: the non-negotiable rules, how work is done here, what has been
verified vs merely typechecked, and the open threads. It points at
`docs/history/` for the reasoning behind older decisions, which is the part
that does not survive in a diff.

**Read `docs/PROJECT-CONTEXT.md` at the start of every session, before planning or
editing.** It is the living orientation document: what the product is, the deployment
model, the environment facts, the traps that are expensive to rediscover, and the
reasoning behind recent architectural decisions. It exists so a session on any machine
or account can pick this codebase up cold.

**Keep it current as part of the work, not afterwards.** A stale context doc is worse
than none, because it gets trusted. When you finish a piece of substantive work, update
it in the same commit if you changed any of:

- a rule, branch policy, deployment step, or environment fact
- a newly-discovered trap worth never rediscovering again
- a module added, or an architectural decision whose *reasoning* won't survive in the diff
- what is shipped vs. still pending
- a file path in its map, or a new pair of files that must stay in sync

Record **why**, not just what — the diff already records what. Prune what has become
false. Do not let it become a changelog. Refresh its "Last substantive update" line and
`main` SHA when you touch it.

Routine work needs no entry: a bug fix that reveals nothing general, a copy tweak, a
dependency bump. Ask "would the next session waste time without this?" — if no, leave it.

---

## Git push policy (installed 2026-05-28)

**Only `main` and `development` may be pushed to `origin`. No exceptions.**

- Do **not** push feature/topic/`claude/*` branches.
- Do **not** bypass the guard with `git push --no-verify`. The whole
  point of the guard is to survive context loss — if you bypass it
  you've defeated it.
- If a workflow seems to require pushing a topic branch (e.g. opening
  a PR via `gh pr create`), **stop and ask the user** how to proceed.
  Do not improvise around the rule.

Technical enforcement: a `pre-push` hook lives at
`.git/hooks/pre-push` (shared across all worktrees via
`core.hooksPath`). It rejects any push whose remote ref is not
`refs/heads/main` or `refs/heads/development`. Branch deletions and
tag pushes are allowed.

If you ever need to inspect or modify the guard, the hook source is at:

    .git/hooks/pre-push

---

## Branch discipline (2026-07)

- **Default destination is `development`.** Promote to `main` only when the
  user explicitly asks ("push to main" / "promote"). Never assume.
- Promotion = merge `origin/development` into `main` with an **empty
  gate-check** (`git diff --stat origin/development HEAD` must print nothing).
  Full procedure: `docs/DEPLOYMENT.md` §4.

## Commit-message tokens (2026-07-02 incident)

Never write `[skip ci]`-class tokens anywhere in a commit message — not even
in prose describing them (GitHub matches the token *anywhere* in the message
and silently skips workflows). The pipeline is path-filtered; tokens are
unnecessary. The one legitimate use is machine-generated fingerprint-baseline
commits created by CI itself.

## Verification (installed 2026-08-24)

Before pushing, and before believing any typecheck result:

```bash
npm install && npx prisma generate   # stale generated code invents phantom errors
npm run typecheck                    # web baseline: 0 errors
npm test                             # parity + money suites
```

`.github/workflows/ci.yml` runs the same three on every push and PR to `main` and
`development`, plus the mobile typecheck against its **15-error baseline** (ratchet
that number down as errors get fixed, never up).

## Database cost gate (installed 2026-11-01)

**Nothing reaches `main` that raises Neon compute cost without explicit
approval.** Neon bills compute TIME, not queries: a job scheduled more often
than the compute's suspend window pins the database awake 24/7 whether or not
it finds work. That took the bill from under $20 to ~$40 in October 2026, from
a change that looked small and was correct on its own terms, and nothing caught
it.

`scripts/check-db-cost.ts` runs as its own CI job and from `npm test`. It
measures **awake minutes per day** from `vercel.json` and compares it to
`.github/db-cost-baseline.json`.

- Going up **fails the build**.
- Going up on purpose = raise `awakeMinutesPerDay` in that file **in the same
  commit**, with `approvedBy`, `reviewedOn` and a real `reason`. That edit is
  the approval and it shows up in review.
- A cron tighter than the suspend window fails on its own terms, even under
  budget. Opt in per path via `allowAlwaysOnCrons`.
- If a change makes it **cheaper**, ratchet the baseline DOWN, like the mobile
  typecheck's error count.

Covers scheduled work only — not real traffic, query weight, or anything
created in the Neon console. Full reasoning: `docs/NEON-COMPUTE-COST.md`.

The suites in `tests/` exist to enforce the "these two files must stay in sync"
pairs that this repo relies on — `lib/public-match.ts` ↔
`apps/mobile/src/lib/match-engine.ts`, and `lib/payment-split.ts` ↔
`apps/mobile/src/lib/payment-split.ts`. **If you add another mirrored pair, add its
parity test in the same commit**, or the rule goes back to being a convention that
nothing checks.

## Module docs

- `docs/HANDOVER.md` — read first when you have no conversation history.
- `docs/PROJECT-CONTEXT.md` — **start here**; whole-codebase orientation (see top of file).
- `docs/history/` — archived session notes. Point-in-time and often
  overtaken; read for *why*, and trust PROJECT-CONTEXT over them on *what*.
- `docs/BRAND-COLLAB.md` — Brand Collaboration (**design only, not built**):
  partner points earned at the arena and spent at a partner's counter. Read
  Part 0 before touching it — one booking must mint points for N brands, which
  the live `RewardTransaction` idempotency key forbids.
- `docs/PASSES.md` — Monthly Passes: schema, pricing bands, court groups,
  purchase/redemption/sharing flows, cash-basis money story, admin ops.
- `docs/TRUSTED-DEVICES.md` — the 5-tap hidden admin entry allowlist
  (device IDs, trust check, registration paths).
- `docs/phonepe-dqr-onboarding.md` — PhonePe Dynamic QR merchant setup.

## Deployment model (read before shipping)

Push = deploy. Vercel builds are schema-atomic (`prisma db push` runs inside
the build); seed workflows are path-filtered to `prisma/**`; mobile OTA
publishes automatically on `apps/mobile/**` changes; native store builds are
auto-dispatched on `development` when the native fingerprint changes and are
**manual-only** for production tracks. Details: `docs/DEPLOYMENT.md`.

---
