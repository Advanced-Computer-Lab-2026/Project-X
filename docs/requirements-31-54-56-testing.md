# Testing Req 31 and Req 54–56

Seed script: `server/scripts/seedRequirementsDemo.js`. It needs `MONGO_URI` in `server/.env`. The accounts below sign in with `SEED_INITIAL_PASSWORD` (see `Sign-in.md`).

```bash
node server/scripts/seedRequirementsDemo.js            # read-only plan, writes nothing
node server/scripts/seedRequirementsDemo.js --apply    # create the test data (one transaction)
node server/scripts/seedRequirementsDemo.js --remove   # delete what --apply created
```

Everything goes into the existing **Winter 2026** term. No term or offering is created. Existing students, courses, passwords and the Normal student's schedule are never edited. The only change to existing offerings is the seat counters, which go up by one per student, as a real assignment would do. `--apply` refuses to run if an advising student already has a schedule in Winter 2026, and `--remove` returns the seats. Note that `--remove` deletes every advising student's schedule in Winter 2026, so don't run it after real advising work has started.

## What it creates

- **Schedules** for all 10 advising students in Winter 2026 (Req 31). Each is built from the term's existing Open offerings for the student's major and semester, in a Group 1 or 2 timetable without clashes. Winter only offers semesters 1, 3, 5, 7 and 9, so a student in another semester gets the nearest offered one (shown in the table). Statuses cycle through the three visibility states:

| Status | Students (semester timetable used) | Who may see it |
|---|---|---|
| Processed | 61-07420 t.emad (DMET 9), 62-09914 youssef.adel (DMET 7), 64-10988 hana.mostafa (CS 7), 65-09034 omar.tarek (DMET 5) | Student, Advisor, Coordinator, Admin (read-only) |
| Ready for Student Review | 62-03177 adam.hany (DMET 5), 63-05570 salma.wael (CS 7), 64-12345 mira.salim (CS 7) | Student, Advisor, Coordinator, Admin (read-only) |
| Draft, incomplete | 62-04291 l.nabil (CS 5), 64-06741 k.samirt (CS 7), 65-03321 ziad.fathy (DMET 3) | Staff only. The student gets "not available yet" |

A Draft is the same timetable with one lecture, tutorial or lab slot missing. Its validation issue names the course and slot type.

- **Course records** for 2024-2025 (Req 55): every advising student gets one Summer, one First-Makeup and one Second-Makeup result. No such terms existed in the data before.

Because Winter 2026 is the running term, the schedules also appear as **current courses** on the Academic history tab (Req 54), with no term selection needed.

## Checklist

**Req 31, signed in as Advisor** (`noura.hassan@guc.edu.eg`)
1. Go to Advising and open `mira.salim`, then the Weekly schedule tab. The page opens on Winter 2026 and shows the calendar with course codes and names, lecture/tutorial/lab times and rooms, and any day off.
2. Open `k.samirt`. The draft appears with its validation issue.
3. Go to Scheduling, choose Winter 2026 and enter any student ID from the table. You see the same view.
4. Look up a Normal student. The Advisor is refused with a clear message.

**Req 31, signed in as a student**
- mira.salim (Ready for Student Review) sees her schedule.
- k.samirt (Draft) does not see his.

**Req 54–56, signed in as Coordinator** (`evaluation.coordinator@guc.edu.eg`)
1. Go to Students and open mira.salim, then Open academic record. The Advising tab works too.
2. Academic history shows the advisor, major, GPA, completed hours and semester. It lists completed courses with grades, current courses (from the Winter 2026 schedule) and remaining courses with credit hours, prerequisites and season.
3. In Transcript, choose 2024-2025. It shows Winter, Spring, Summer, First-Makeup and Second-Makeup.
4. Download PDF. The print dialog contains only the transcript, headed with the student's name, ID and year.
5. Repeat as Advisor, and as mira.salim for her own record. A student can't open other students' records.

## Known data gaps (not changed by the seed)

The course catalogue imported from the curriculum workbook has empty `creditHours` and `offeringSeason`. Remaining courses therefore show credit hours as "Not provided". The season is derived from the curriculum semester: odd semesters are Winter, even semesters are Spring.
