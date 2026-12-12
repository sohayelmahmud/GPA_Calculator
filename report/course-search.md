# StudentHub — course search by name

Tested 12 Dec 2026 on the test account (BCS, Semester 2, BCS-2A). There are two different course searches, and they behave very differently. Companion: [[overview]], [[bugs]].

Known trade-off (Jim, 12 Dec 2026): the catalogue is incomplete — many courses are not listed yet, so search not finding a course is expected. The useful fix is a manual "add custom course" path (name + credits) when search finds nothing, instead of the current silent failure.

## GPA → Add Course (works, with gaps)

- Searching "Object Oriented Programming" instantly returned one result: "CSC241 · Object Oriented Programming · 4(3+1) credit hours".
- Partial search works: "Discrete" returned CSC102.
- Selecting a result auto-fills name, credits and the lab flag. Adding works.
- ==Duplicate allowed== — it added a second copy of a course already in Semester 2 with no warning, inflating total credits. (Deleted after the test.)
- No fuzzy matching: "Discete Structurs" returned nothing, with no "no results" message.
- Free-typed course names not picked from the suggestions silently fail on Add — no error shown.

Fixes:

- Block or warn on a course already in the semester (unique check on semester + course code).
- Show a "No courses match …" empty state.
- If the name is not a picked suggestion, say so instead of failing silently.
- Consider simple fuzzy matching (contains on code + name, ignoring case and extra spaces) so small typos still find the course.

## Timetable → Add a course (effectively dead)

- Because choosing a programme auto-adds every course, this search always says: "No course options configured for your program and semester yet."
- Searching "Object Oriented Programming" or "Discrete Structures" found nothing.
- Even after dropping Discrete Structures in Visible courses, it did not appear here. Dropped courses can only come back via Restore in Visible courses.
- The message is misleading: options exist, they are just all added or dropped.

Fixes:

- Search should cover all catalogue courses for the programme/semester, marking each as Added / Dropped / Not added, and let the user add or restore from here.
- Correct empty message, e.g. "All courses for BCS Semester 2 are already in your timetable."
- One search component shared by GPA and Timetable, so behaviour stays consistent.
