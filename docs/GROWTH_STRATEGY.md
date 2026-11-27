# Growth strategy — CampusFest Chennai 2027

Implemented as data in `src/lib/plan.ts`, surfaced in Growth Lab and the `get_plan_strategy` /
`get_scenarios` copilot tools. This document is the narrative; the numbers below are exactly what
the product computes — nothing here is restated by hand.

## Why Chennai

Tier-1 city with one of India's densest student catchments (IIT Madras, Anna University and its
affiliated colleges, VIT Chennai, SRM, Loyola, MCC, Stella Maris and more) inside a single metro
transit footprint, an established festival culture (Saarang, Shaastra) that makes a hybrid
tech-culture-gaming format legible, and short intra-city travel distances — travel friction is one
of the few *documented* drivers of free-event no-shows (see `RESEARCH_SOURCES.md`).

## How high can we aim

| Scenario | Registrations | Show-up | Walk-ins | Unique attendees | Cost / attendee |
|---|---:|---:|---:|---:|---:|
| Downside | 3,750 | 50% | 125 | **2,000** | ₹150.00 |
| Historical-rate reference | 4,800 | 68.75% (2025 observed) | 160 | **3,460** | ₹86.71 |
| **Base target** | 4,800 | 80% | 160 | **4,000** | ₹75.00 |
| Stretch (conditional) | 6,800 | 85% | 220 | **6,000** | ₹50.00 |

Base acquisition plan (deduplicated prospects, assigned once):

| Line | Prospects | Regs | Budget | Attendees @80% |
|---|---:|---:|---:|---:|
| Campus Wars | 2,500 | 2,100 | ₹80,000 | 1,680 |
| Squad Unlock | 1,800 | 1,100 | ₹60,000 | 880 |
| CampusFest on Wheels | 1,000 | 700 | ₹55,000 | 560 |
| Creator Performance Network | 600 | 350 | ₹30,000 | 280 |
| Organic/community baseline | 650 | 550 | ₹15,000 | 440 |
| **Acquisition total** | **6,550** | **4,800** | **₹240,000** | **3,840** |
| Attendance Recovery Engine | — | — | ₹35,000 | *(cross-channel, see below)* |
| Controlled experiment reserve | — | — | ₹25,000 | — |
| **Grand total** | | | **₹300,000** | |

Registration conversion on the plan is **4,800/6,550 = 73.28%** — deliberately *below* the 2025
observed 80%, because the new mix pulls in colder field (On Wheels) and creator cohorts. +160
walk-ins land outside this conversion funnel entirely.

**Incremental accounting vs 2025 (2,050 actual attendees):**
+2,000 registrations at the 2025 show-up rate → +1,375; +11.25pp show-up uplift across 4,800
registrations → +540; +35 extra walk-ins → net +1,950 to reach 4,000. **The 540 show-up
contribution is cross-channel and is never added on top of the already-improved 3,840** — that
would double-count the recovery engine's own effect.

## Where we place the five bets (ranked)

Ranked by expected **incremental verified attendance** under execution constraints — not gross
attributed counts, and not a single numeric RICE score (RICE was used only as an informal sort,
documented, never presented as a scientific weighting).

1. **Attendance Recovery Engine** (₹35,000) — segment by latest status, consent-aware reminders,
   group reconfirmation, slot release, the Festival Experience Passport (a concept *inside* this
   flow, not a separate app). Target: 68.75% → 80% all-registered show-up = **+540 attendees** for
   the cheapest marginal rupee in the plan, because the registrations are already paid for.
2. **Campus Wars** (₹80,000) — 20 partner campuses (activation goal, not confirmed partnerships),
   40 ambassadors, college-normalized leaderboard, rewards tied to *verified* attendance.
3. **Squad Unlock** (₹60,000) — group registration with non-monetary rewards vesting only on
   verified attendance; 2025's referral channel was the cheapest at ₹69.09/attendee.
4. **CampusFest on Wheels** (₹55,000) — 10 mini-activations reaching students outside existing
   networks; entirely incremental (2025 baseline: zero).
5. **Creator Performance Network** (₹30,000) — 5 of up to 20 micro-creators, capped incentive tied
   to verified attendance; deliberately *not* scaled above 2025's registration count — the bet is
   on a better compensation model, not more spend.

**Deprioritised / rejected, explicitly:** broad paid social at 2025 scale (worst 2025 CPA at
₹273.53/attendee — buys impressions, not travel intent); a paid celebrity announcement (artist
fees are a separate unresolved dependency); cash referral bounties (distorts the metric we're
optimizing and creates unbounded liability); a standalone attendee app (install friction sits
directly in front of the show-up step we're trying to improve this cycle).

## How we'll know what's working

Every bet pre-declares (`src/lib/plan.ts` → `BETS`, enforced structurally in the `experiments`
table): duration (7–14 days), minimum sample (100 deduplicated prospects per arm for acquisition
pilots, ~236/arm for the recovery read under standard power assumptions, more for clustering),
primary metric, guardrails and scale/modify/stop thresholds in **projected CPA** terms (realized
CPA only exists after the event). The Decision Studio's budget ledger and the Growth Lab's
experiment cards surface the live band (scale/modify/pause) per bet, and reallocation always uses
**marginal**, not historical-average, cost. No peeking; reads happen at pre-declared points.

## Staged 90-day plan

D-90→D-75 setup (partner outreach, ambassador recruitment, tracking, consent plumbing) →
D-75 Campus Wars live → D-60 Squad Unlock + first two On Wheels activations → D-45 Creator codes +
remaining On Wheels → recovery intensifies from D-30 → reserve reviewed weekly on marginal cost.

## Guardrails

Illustrative max simultaneous occupancy 2,500 (including staff/artists — not 2,500 attendees);
daily admissions up to 4,000 is a planning assumption, not certified capacity; capacity feasibility
is **unknown** without an approved venue and cannot be inferred from check-ins alone. Free
admission makes show-up risk, not reach, the dominant uncertainty.
