# StudentHub reports

Current-state findings and work log for StudentHub (`GPA_Calculator` repo, `studenthub` branch). Written by Muse.

Boundary: `docs/` is the target blueprint (PRD, TRD, Schema, AppFlow, Plan, UI_Spec). `report/` is what the code and live app actually do today, plus a log of fixes. When a finding is fixed, it is logged here — the blueprint is not rewritten to match.

| File | Contents |
|---|---|
| [overview.md](./overview.md) | What exists, what works, priority fixes |
| [bugs.md](./bugs.md) | Reproducible bugs with code locations |
| [course-search.md](./course-search.md) | Course search by name, GPA and timetable |
| [mobile-ux.md](./mobile-ux.md) | Phone UX against UI_Spec |
| [database-code.md](./database-code.md) | Data model, migrations, code structure |
| [codebase-map.md](./codebase-map.md) | File map, API routes, data flow |
| [alignment.md](./alignment.md) | Docs target vs code reality, by Plan phase |
| [fix-plan.md](./fix-plan.md) | Small fix pieces, ordered, one commit each |
| [work-log.md](./work-log.md) | Dated log of Muse's work on this repo |

Basis: live exploration as guest + test account, and a full read of the `studenthub` branch source, both 12 Dec 2026. Remote D1 state was not queried; anything about live data is marked unverified.
