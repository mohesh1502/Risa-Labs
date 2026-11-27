# Assumption registry

Full machine-readable registry: `src/lib/assumptions.ts` (27 entries), rendered live in
**Data Intelligence → Assumptions** and queryable by the copilot (`get_assumptions` tool). Each
entry is classified by **evidence class**:

| Class | Meaning |
|---|---|
| `source_data` | Read directly off the supplied workbook |
| `derived_from_source` | Computed from workbook rows by the metrics engine (verified in tests) |
| `planning_assumption` | A forward choice with no measurement behind it |
| `vendor_guidance` | Published vendor advice, not Chennai-specific |
| `community_anecdote` | Self-reported public discussion, not representative |
| `institutional_report` | Official institutional publication |

## The assumptions that matter most

1. **Show-up uplift, 68.75% → 80%** (`plan.show_up_uplift`, `planning_assumption`, **low**
   confidence) — the single largest lever in the base plan (+540 of the +1,950 incremental
   attendees) and entirely unproven. It is the primary randomized pilot (Attendance Recovery
   Engine), not a given.
2. **Registration conversion, 73.28%** (`plan.registration_conversion`, **medium**) — below the
   2025 observed 80% because the colder On Wheels/creator mix is expected to convert worse.
3. **Organic efficiency, 550 regs / ₹15,000** (`plan.organic_efficiency`, **low**) — requires
   ~2.4× the efficiency of the comparable 2025 lines (450 regs / ₹30,000). Flagged as a pilot
   assumption, explicitly not an established rate.
4. **Squad fan-out, 4 invitees/referrer** (`plan.squad_fanout`, **low**) — no prior data on this
   specific mechanic exists; it's a planning number, not an observation.
5. **20 partner campuses** (`plan.campus_network`, **low**) — an *activation goal* from the stated
   initial network of 20 *prospective* institutions, not 20 signed partnerships.
6. **Capacity (2,500 concurrent / 4,000 daily)** (`plan.capacity`, **low**) — illustrative
   planning figures. No venue is committed; feasibility is unknown and the product says so on
   every forecast screen rather than inferring it from check-in counts.
7. **All 2027 data is synthetic** (`plan.2027_data`, **high** confidence *that it is synthetic* —
   the generator itself is deterministic, seed `20270313`, see `scripts/seed-2027.ts`). No 2027
   outcome has ever been observed; every reading beyond the covered history is labelled `forecast`.

## What is NOT an assumption (derived_from_source, high confidence)

All seven historical fixture rows, the per-campaign prospect/registration/attendee/spend splits,
the 68.75%/77%/89.29% conversion rates, ₹133.6585/₹134.8780 cost-per-visitor, the 875-person
recovery pool breakdown (575/183/88/29), the 700 campaign-prospects-never-registered figure, and
the 229-distinct-opt-out count are all **recomputed independently from the workbook** in
`tests/fixtures.test.ts` and asserted equal to the published figures — they are read off the data,
not asserted by the plan.

## Research used as context, not evidence

Public vendor guidance (Eventbrite: free-event turnout "~50%"), an institutional report
(University of Warwick event evaluation: free-event no-shows/travel barriers), and two public
Reddit threads about Chennai campus-fest queueing/navigation are used only to **motivate the
mechanism** (why a recovery/Passport concept might matter) — never to set a numeric target. Each
is logged with its actual evidence class in the registry; see `docs/RESEARCH_SOURCES.md` for the
full citation list and how each source is or isn't used.
