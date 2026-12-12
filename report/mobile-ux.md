# StudentHub — mobile UX

Judged as a phone-first app, 12 Dec 2026. Desktop layout not counted. Companion: [[overview]], [[bugs]].

## What feels right

- Clean layout, readable text, large tap targets.
- Bottom tab bar (Today / Timetable / Explore / You) is sensible for one-handed use.
- Guests can use almost everything without an account — good for trying it out.

## Issues at phone width

- GPA Theory/Lab marks columns sit side by side and get cramped. Stack them, or make Theory/Lab a toggle.
- Small grey secondary text is hard to read outdoors / at low brightness.
- Teacher and course lines truncate with no wrap — long names and consultation hours get cut. Allow two lines before truncating.
- Bottom nav covers form content while scrolling in GPA. Add bottom padding (nav height + safe area) to scrollable forms.
- Settings / Teacher info / Visible courses drop the bottom nav entirely, so navigation patterns change mid-app. Keep the tab bar, or make the back path obvious and consistent.
- Today tab is sparse: classes plus one GPA card. Room for the next deadline, today's remaining classes summary, or a quick-add.
- Explore tab is hidden by design until it is ready (Jim, 12 Dec 2026) — not a UX issue.
- Multi-second loading states in the programme picker with only text feedback. Skeleton rows would feel faster; cache the programme/semester/section lists after first load.
- Bare spinner on first load. A simple branded splash or skeleton of the Today tab would feel more finished.
