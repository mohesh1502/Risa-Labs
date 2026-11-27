# Research sources

Every row here is also registered in `src/lib/assumptions.ts` with its evidence class, and
visible live in **Data Intelligence → Assumptions**. None of these numbers feed a target directly
— see `docs/ASSUMPTIONS.md` for which figures are actually used.

| Source | Date accessed | Evidence class | What it is used for |
|---|---|---|---|
| [RISA official site](https://www.risalabs.ai/) | — | institutional_report | Context for the transferable operating principles (auditable data, bottleneck diagnosis, constrained decisions, human-approved actions), not a numeric input. |
| [RISA Series A release](https://www.risalabs.ai/risa-labs-closes-11-1m-series-a-to-scale-ai-operating-system-for-oncology-nationwide) | — | institutional_report | Same — BOSS Console / end-to-end workflow framing. |
| [IIT Madras — Saarang 2026](https://www.iitm.ac.in/happenings/press-releases-and-coverages/saarang-returns-iit-madras-8-12-jan-2026-new-experiences) | 2026 | institutional_report | Chennai campus-festival scale context only (~80k footfall over 5 days). **Not comparable to unique attendees** and not used in any target — footfall counts repeat visits across a longer multi-day event. |
| [IIT Madras — Shaastra 2025](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-annual-tech-festival-shastra-be-held-3-7-jan) | 2025 | institutional_report | Same caveat (>70k over 5 days). |
| [Reddit r/iitmadras — Saarang/Shaastra queueing](https://www.reddit.com/r/iitmadras/comments/1qc0e4w/saarang_shastra/) | Jan 2026 | community_anecdote | Self-reported gate-queue and scheduling friction. Motivates the Experience Passport concept inside the Recovery bet; **not representative**, never used as a rate. |
| [Reddit — Open House navigation](https://www.reddit.com/r/iitmadras/comments/1q25kq6/visited_iit_madras_open_house_today_felt_totally/) | Jan 2026 | community_anecdote | Same category — self-reported navigation problem. |
| [The Fifth Estate — a different take on Saarang](https://www.t5eiitm.org/a-different-take-on-saarang/) | historical | community_anecdote | Historical opinion on proshow overemphasis — context on campus-fest culture, not a measurement. |
| [The Fifth Estate — online fests](https://www.t5eiitm.org/online-fests/) | historical | community_anecdote | Travel-constraint discussion in an online-fest context; not equivalent to physical attendance. |
| [Eventbrite — increase event attendance](https://www.eventbrite.com/blog/how-to-increase-event-attendance/) | — | vendor_guidance | Ballpark "~50% of registrations show up at free events," used only to sanity-check that the **downside scenario** (50% show-up) is a plausible floor, never as the plan's basis. |
| [University of Warwick — Resonate event evaluation](https://warwick.ac.uk/wie/events/resonate_final_report.pdf) | — | institutional_report | Documents free-event no-shows and travel barriers as a real mechanism. Different population and context — supports *why* a recovery engine might work, not *how much* it will move the rate. |

## What these sources explicitly do NOT establish

- No source here gives a Chennai-specific, free-admission, hybrid-format attendance rate.
- Footfall figures from Saarang/Shaastra are multi-day totals with repeat visits, not unique
  attendees — directly incompatible with this product's primary metric and never converted into
  one.
- The Reddit threads are anecdotes from named individuals on a public forum, not a survey; they
  appear in the product only as qualitative research leads, labelled `community_anecdote`.
