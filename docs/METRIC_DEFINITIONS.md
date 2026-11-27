# Metric definitions

Canonical implementation: `src/lib/metrics/engine.ts`. Every figure on every screen and every AI
tool call reads through these functions — there is no second calculation path.

## Time semantics

- All source timestamps are Asia/Kolkata wall-clock with a literal `+05:30` offset. India has had
  a fixed offset with no DST across the whole covered period (and through 2027), so a fixed-offset
  implementation (`src/lib/time.ts`) is exact, not an approximation.
- **A selected date means the END of that day.** Every "as of DATE" filter is
  `occurred_at < (DATE + 1 day) 00:00:00 +05:30` — an exclusive bound at the next local midnight.
- An out-of-coverage date is **labelled**, not silently zeroed: before the window start it's
  flagged "before coverage"; after the window end it's flagged "figures shown at last covered
  date, anything later is forecast."

## Identity and eligibility

- `identified_external_people` = `COUNT(DISTINCT person_id)` where `person_type='external'` and
  `first_seen_at` is before the cut-off. Internal, staff and test identities are excluded from
  every attendee metric (60 of 3,685 rows in the 2025 baseline).
- A person's name is a display label, not a key; `person_id` is the identity. Two different
  people may legitimately share a name (3,682 distinct names across 3,685 people).

## Registration and status

- `registered_external_people` = distinct external people with ≥1 registration, **regardless of
  latest status** — a cancellation does not remove the registration.
- Latest status = the `registration_history` row with the greatest `effective_at` before the
  cut-off, for each `registration_id` (ties broken by `history_id`). "No later outcome appears in
  an earlier snapshot" is enforced by this same `effective_at < cutoff` filter.
- A new status version (e.g. a reconfirmation) updates the same registration/person — it is never
  a new registrant. (Tested: `tests/mutations.test.ts` "a status change moves the confirmed count
  without adding a registrant".)

## Attendance

- A **verified visitor** requires `result='admitted' AND verification='verified'`, for an
  external person, deduplicated by `person_id` across days and across scanner/manual sources.
  Denied, pending and unverified rows never count.
- **Day-specific attendance** is a separate query (distinct people within one IST day) and is
  **never summed** to produce the cumulative unique total — people who attend both days are
  counted once in the cumulative figure (2025: 1,430 + 1,345 raw day counts vs 2,050 unique —
  725 people attended both days).
- A check-in **row** is an admission attempt, not a visitor. The reconciliation
  (`checkinQuality()` / `explain_checkin_counts` tool) walks: raw rows → dedupe exact repeated
  `event_id` → filter to admitted+verified → exclude non-external → dedupe by person. 2025:
  3,390 raw rows → 3,370 stored (20 import-retry duplicates) → 2,050 unique verified visitors.

## Spend and budget

- `net_posted_spend` = `SUM(marketing_spend_inr)` over deduplicated `activity_id`, up to the
  cut-off. Debits minus credits, on the **posting date** — a credit reduces spend from the date it
  posts, never retroactively re-opening an earlier snapshot.
- `approved_budget` = `marketing_budget_inr` from the `targets` row with the latest
  `effective_at` strictly before the cut-off. The 2025 source has two versions (launch plan from
  15 Jan 09:00 IST, revised plan from 15 Mar 09:00 IST); the engine picks the one "in force."
- Budget ledger (`src/lib/metrics/budget.ts`) keeps **allocated**, **committed** and **spent**
  strictly separate. `reallocatable = max(0, allocated − committed − spent)`.

## Cost per attendee / CPA

- **Realized CPA** = `net_posted_spend / unique_verified_visitors`. Only computed once a verified
  visitor exists; otherwise `null` ("N/A"), never 0 or ∞.
- **Projected CPA** (pre-event, or any time no verified attendance exists yet) =
  `spend / (registrations × assumed_show_up_rate)`, default assumed rate 80%. Always labelled
  `projected`, never conflated with realized.
- **Marginal CPA** (for reallocation decisions) uses, in order of preference: a pilot-experiment
  read if one exists for that bet; else realized cost per first-touch attendee if any exist; else
  projected cost per registration; else the plan's own allocation ÷ goal. A saturation multiplier
  `1 + 0.8·utilisation²` is applied on top — explicitly illustrative, not a measured elasticity.

## Attribution

- **First-touch attribution**: `People.first_campaign_id`, fixed at first sight. Used for
  prospects, registration-conversion and attendee counts shown on the Command Center and Growth
  Lab campaign tables.
- **Recorded source**: `Registrations.campaign_id`, the acquisition source recorded at the moment
  of registration. Shown as a separate column.
- These are reported as **distinct dimensions** because the definitions are different. In the
  supplied 2025 workbook they happen to coincide for every external registrant and for every
  interaction row — a property of this synthetic dataset, verified directly
  (`tests/fixtures.test.ts` "documents that the two attribution dimensions coincide in this
  source"), not assumed.
- Attribution is a recorded relationship, **not a causal claim**. The product and the copilot say
  "attributed to," never "caused by" or "driven by."

## Anonymous platform events

`impressions`, `clicks`, `reported_reach`, `landing_page_sessions`, `registration_starts` are
summed as **events**, never treated as people. `CTR = clicks/impressions`. Summed `reported_reach`
is explicitly **not** globally unique reach — cross-day identity overlap is not in the source.

## Opt-outs

`opted_out` interactions are counted with `COUNT(DISTINCT person_id)`, not a raw row count (229
rows → 229 distinct people in 2025 — verified equal, not assumed equal). Opted-out people are
excluded from every modelled messaging segment.
