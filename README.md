# GrowthOS — CampusFest Chennai 2027

**RISA Labs Associate PM, Growth — Challenge A: Attendee Growth**

A working growth operating system: analytics dashboard, campaign/task management, budget
reallocation simulator, experiment tracker and an AI copilot grounded in live tool calls over a
real metrics engine — not a static mockup.

CampusFest Chennai 2027 is **fictional**. CampusFest 2025 (the supplied dataset) is synthetic but
treated as the historical source of truth. No venue, date, partner, or artist is real or committed.

## Problem and roles

A tier-1-city college festival needs to maximize **unique verified external attendees** under a
fixed marketing budget and incomplete information. The product serves three roles:

- **Growth lead** — Command Center for target-vs-actual, Decision Studio for forecasts/budget.
- **Campaign owner** — Growth Lab for campaign records, experiment reads and decisions.
- **Ops/execution** — Execution Center for tasks, approvals and the audit trail.
- **Everyone** — the AI copilot, answering from the same data every screen shows.

## Quick start

```bash
npm install
cp .env.example .env.local        # add at least one AI key (see below) — optional
npm run setup                     # db:reset + import + seed:2027
npm run dev                       # http://localhost:3000
```

Other commands:

```bash
npm run test        # 75 tests: historical fixtures + mutation/approval/isolation guarantees
npm run typecheck
npm run build && npm run start    # production build
npm run db:reset     # wipes data/growthos.db and recreates schema + 3 workspaces
npm run import       # loads assignment/Datasets/Attendee Dataset.xlsx into baseline + sandbox
npm run seed:2027    # generates the synthetic 2027 planning workspace (fixed seed)
```

### Environment variables

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Google AI Studio (free tier). Default model `gemini-2.5-flash`. |
| `GROQ_API_KEY` / `GROQ_MODEL` | Groq OpenAI-compatible endpoint. Default `openai/gpt-oss-120b`. |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | Official Anthropic SDK. Default `claude-opus-5`. |
| `AI_PROVIDER` | `auto` (default: gemini → groq → anthropic) or force one. |
| `GROWTHOS_DB` | SQLite file path. Default `data/growthos.db`. |
| `SOURCE_WORKBOOK` | Path to the Attendee workbook for `npm run import`. |

**No key configured → the copilot shows a disabled state with setup instructions. It never fakes
a conversation.** Every other module works without any key.

## Tech stack and why

- **Next.js 15 (App Router) + React 19 + TypeScript**, one app, shared routes/data/backend for
  desktop and mobile — the brief requires one responsive application, not two.
- **`node:sqlite`** (Node 24 built-in), not `better-sqlite3` — the dev machine has no MSVC build
  tools for native modules, and SQLite is a fine persistent, reproducible local store for a
  single-process demo. File-backed under `data/growthos.db`, so state survives a restart. Single
  file → trivial to inspect, back up, or ship alongside the repo for grading.
- **Tailwind CSS** with semantic CSS-variable color tokens for System/Light/Dark theming.
- **Recharts** for charts; a hand-written funnel bar to keep it legible in both themes.
- **Zod** for AI tool-argument validation.
- **ExcelJS** for the workbook import (read-only; the source file is never written to).
- **Gemini / Groq / Anthropic**, provider-abstracted — see `src/lib/ai/providers.ts`. Each is a
  real HTTP/SDK call with native function calling; no provider is faked.

No ORM: the schema is small, every query is already parameterised and reviewed, and an ORM would
add a layer between the ask ("dashboard and copilot must read identical numbers") and the SQL that
actually guarantees it.

## Architecture

```
src/
  db/            SQLite schema, client, baseline-immutability triggers
  lib/
    time.ts            Fixed +05:30 IST semantics, end-of-day exclusive bounds
    plan.ts             The 2027 strategy as data: scenarios, bets, guardrails, assumptions
    assumptions.ts      The assumption registry (evidence class + confidence per statement)
    workspaces.ts       baseline_2025 / sandbox_2025 / plan_2027 definitions
    metrics/
      engine.ts         THE metrics engine — every dashboard card and every copilot tool
                         read through these functions, so they can never disagree
      forecast.ts       Projected attendance: observed-vs-assumed, pre/during/post event
      budget.ts         Allocated/committed/spent/reallocatable, marginal CPA, transfer sim
    actions.ts          Every WRITE: tasks, approvals, budget transfers, record mutations,
                         sandbox reset — workspace-guarded, validated, audited, idempotent
    ai/
      tools.ts          ~20 copilot tools, all reading the engine above (no raw SQL exposed)
      providers.ts      Gemini / Groq / Anthropic — real function calling, no simulated chat
      copilot.ts        System prompt, orchestration, injection scanning, evidence capture
  app/
    page.tsx                  Command Center
    growth-lab/page.tsx       Campaigns, the five bets, experiments
    decision-studio/page.tsx  Forecast, scenarios, budget reallocation
    execution/page.tsx        Tasks, approvals, audit trail
    data/page.tsx             Raw records, provenance, definitions, assumptions, edit/reset
    api/
      state/route.ts          Workspaces, AI status, baseline-protection check
      metrics/route.ts        core | funnel | campaigns | series | segments | quality
      view/route.ts           forecast | budget | experiments | provenance | source |
                               drilldown | tasks | audit | plan  (consolidated reads)
      mutate/route.ts         Every write action, by `action` string (consolidated writes)
      chat/route.ts           Copilot turn
tests/
  fixtures.test.ts    44 tests against the historical fixture table, recomputed independently
  mutations.test.ts   31 tests: immutability, mutation deltas, approvals, budget invariants
scripts/
  reset-db.ts import-source.ts seed-2027.ts    reproducible pipeline
docs/
  GROWTH_STRATEGY.md METRIC_DEFINITIONS.md ASSUMPTIONS.md AI_EVALUATION.md
  RESEARCH_SOURCES.md LIMITATIONS.md
```

### Three workspaces, one schema

| Workspace | Kind | Data class | Writable |
|---|---|---|---|
| `baseline_2025` | baseline | actual | **No** — database triggers abort any write, in addition to an application-level guard |
| `sandbox_2025` | sandbox | simulated | Yes — seeded row-for-row from the baseline at import; reset restores it exactly |
| `plan_2027` | plan | simulated (forecast beyond coverage) | Yes — synthetic, reproducible from a fixed seed |

Every source table carries a `ws` column; every query is workspace-scoped. A cross-workspace read
or write is rejected (tested in `tests/mutations.test.ts`).

## Metric definitions (full detail in `docs/METRIC_DEFINITIONS.md`)

- A selected date means **end of that day in Asia/Kolkata** — an exclusive bound at the next local
  midnight. India has a fixed +05:30 offset with no DST across the covered period.
- Only `person_type='external'` counts toward attendee metrics.
- A verified visitor needs `result='admitted' AND verification='verified'`, deduplicated by
  person across days and sources.
- Repeated stable IDs are import retries and count once; a conflicting duplicate (same ID,
  different fields) is logged as a data-quality error, never silently overwritten.
- Platform event counts (impressions, clicks, sessions, reach) are **summed as events**; people
  are **counted as distinct identities**. They are never divided into each other.
- A zero denominator returns `null` (rendered `N/A`), never `0` or `Infinity`.
- First-touch attribution (`People.first_campaign_id`) and the registration's recorded source
  (`Registrations.campaign_id`) are reported as **separate dimensions**. In this particular
  dataset they coincide for every external registrant (see `docs/METRIC_DEFINITIONS.md`), which is
  a property of the data, not of the definitions.

## Testing — exact results

```
$ npm run test
 ✓ tests/fixtures.test.ts   (44 tests)
 ✓ tests/mutations.test.ts  (31 tests)
 Tests  75 passed (75)
```

`fixtures.test.ts` independently recomputes every historical fixture in the assignment brief
(7 date snapshots × 6 metrics, all 7 campaigns, status breakdowns, day-vs-cumulative attendance,
opt-outs, check-in reconciliation) directly from the source workbook and asserts equality — not
against hand-typed numbers, against the live engine.

`mutations.test.ts` covers: baseline immutability (app guard **and** a raw SQL write aborted by a
trigger), exact-duplicate-check-in → no change, new verified admission → +1, denied/unverified →
+0, negative spend posting → spend −1000 and CPA recomputes, status change → confirmed moves
without adding a registrant, sandbox reset restores baseline parity, approval workflow (no task
until approved, exactly one task on a double-click, survives a DB reconnect, dismissal blocks
execution, unknown/wrong-kind tokens rejected, payload re-validated), budget transfers (over-budget
/ zero / negative / self rejected, ceiling never rises, idempotent, **stale proposals rejected**
after the ledger moves underneath them), and workspace isolation (no row leakage, no cross-
workspace task or campaign reference).

`npm run typecheck` and `npm run build` both pass clean (see the build output pasted into
`docs/AI_EVALUATION.md`).

AI evaluation (held-out paraphrases, injection attempts, missing-field handling, follow-up scope
retention) is in `docs/AI_EVALUATION.md` with the actual tool calls and answers recorded — not
invented pass counts.

## Demo walkthrough

1. **Command Center** (`/`) — select `2025 source baseline`, `asOf = 2025-04-20`. See 3,625
   identified, 2,800 registered, 2,050 verified visitors, the funnel, alerts, and campaign table.
2. Switch workspace to **2025 sandbox**, go to **Data Intelligence → Edit data**, add a check-in
   for an unvisited registered person → watch Command Center's attendee count and CPA move.
   **Reset sandbox** restores the baseline exactly.
3. Switch to **2027 planning workspace**. **Decision Studio** shows the forecast formula, the
   show-up sensitivity table (68.75% flagged as the 2025-observed rate), and the budget ledger with
   marginal CPA and scale/modify/pause bands per bet.
4. Simulate a reallocation: it shows the projected delta from **marginal**, not average, cost, then
   requires **Propose → Approve** — nothing moves until confirmed, and the approved ceiling never
   rises.
5. Open the **Copilot** (top-right). Ask "Which campaign is the weakest link, and why?" — watch the
   evidence panel show the exact tool calls, filters and formula. Ask a follow-up ("what about
   referrals?") to see scope retention. Ask something the data can't answer ("average age of
   registrants?") to see an honest refusal. Ask it to propose a task — it creates an approval card,
   not a task, until you click Approve.
6. **Execution Center** — approve/dismiss the pending approval, move a task across the board,
   reload the page to confirm persistence, then check the **Audit trail** tab.
7. Toggle **Auto / Desktop / Mobile** and **System / Light / Dark** in the header; both persist
   across a reload.

## Deployment

**Live demo**: https://growthos.onrender.com *(update this link after your first deploy — see
below)*

Deployed on [Render](https://render.com) as a standard web service (not serverless — the SQLite
file needs a long-running process with a writable filesystem, which Vercel-style serverless
functions don't provide). Config is in `render.yaml`:

```bash
git push origin main                 # already done
# then in the Render dashboard:
# New -> Blueprint -> connect this repo -> it reads render.yaml automatically
# Set the secrets it prompts for: at least one of GEMINI_API_KEY / GROQ_API_KEY / ANTHROPIC_API_KEY
```

On first boot, `scripts/ensure-setup.ts` detects the empty database and automatically runs
`db:reset` + `import` + `seed:2027` using the workbook bundled at `seed-data/Attendee
Dataset.xlsx` (the import script also checks the original `../assignment/...` path first, for
local development where that sibling folder exists). Every later boot leaves an already-initialised
database untouched.

**This deploy is on Render's free tier, which has no persistent disk** — see
`docs/LIMITATIONS.md` → "Deployment (free-tier hosting)" for exactly what that means for data
durability, and how to upgrade to a paid plan with a real disk if you need writes to survive a
redeploy.

## Known limitations

See `docs/LIMITATIONS.md` for the full list. Headlines: no college/age/satisfaction/queue-time
fields exist in the source, so the copilot refuses those questions rather than estimating; the
2027 workspace is entirely synthetic; the marginal-CPA/saturation model is explicitly illustrative,
not a measured elasticity; capacity feasibility is unknown without a real venue.

## Tools used, reused, modified, verified

- **Node.js 24 `node:sqlite`** — used as-is; chosen over `better-sqlite3` because this machine has
  no native build toolchain and the built-in module needed no changes.
- **ExcelJS, Next.js, React, Tailwind, Recharts, Zod** — standard libraries, used per their public
  APIs; no modifications.
- **Gemini / Groq / Anthropic APIs** — each verified with a live round-trip (see
  `docs/AI_EVALUATION.md`) before being wired into the product; `.env.local` holds the actual keys
  used during development and is gitignored.
- No template or starter kit was used; the schema, metrics engine, tool surface and UI were written
  for this brief from the supplied workbook and assignment PDF.
