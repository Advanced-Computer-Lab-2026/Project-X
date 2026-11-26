# FR-107: graduation-plan submission

An active advising-system Advisor submits their own saved draft through
`POST /api/graduation-plans/:studentId/plans/:planId/submit`.
The body cannot override course placements, credit limits, or exit-exam approvals.

The server reloads graduation-specific academic requirements without changing
main's academic-record view. Every remaining course needs exactly one Winter, Spring, or Summer placement,
except the qualifying failed course with a verified, linked exit-exam approval.
The validator checks prerequisites, seasons, known credits, configured term dates,
standard allowances, and the 34-hour maximum. A planning window can include the
active Winter term, but cannot include ended terms or skip the next configured Winter.
The calendar must contain one unambiguous Winter/Spring/Summer window.

## Graduation-planning season policy

For FR-103 planning, an odd curriculum semester allows Winter or Summer, and an
even semester allows Spring or Summer. Summer is always an available planning
choice. For example MATH 401 belongs to semester 4, so its choices are Spring and
Summer. The server resolves the student's curriculum placement first, then the
recommended semester, then the semester prefix in a conventional course code
(401 means semester 4, 1001 means semester 10). Legacy codes without that metadata
retain configured normal seasons, plus Summer. This does not publish an actual
Summer CourseOffering or allocate seats in a weekly schedule.

The editor puts prerequisite courses above dependent courses without modifying
their stored placements. Each dependent course shows prerequisite completion or
the planned prerequisite term. Selecting a same/later term immediately shows that
the prerequisite must be completed first. Check plan and submission enforce the
same order server-side. Winter -> Spring -> Summer is valid; two dependent courses
in the same Summer are not. Completed prerequisites need no new placement. Missing
prerequisite records and curriculum cycles have explicit guidance.

The exit-exam placement search includes Summer too: a course which can follow its
prerequisite in Summer must not be declared impossible to repeat merely because
its normal Winter/Spring placement fails.

A valid draft is atomically changed to `Submitted` with `submittedAt` and a
`submissionValidation` snapshot. The update checks the draft's `updatedAt` to avoid
overwriting concurrent edits. Retries of a successful submission return the existing
submission, including when another submission request won the race. Submitted plans
cannot be edited or deleted through the draft routes.

Invalid plans return HTTP 422 `PLAN_NOT_READY`, detailed validation issues, and a
correction hint. Concurrent edits return HTTP 409 `PLAN_CHANGED`. Another Advisor's
plan returns HTTP 404 without exposing it. Roles other than Advisor cannot submit.

## Finance integration boundary

`server/services/graduationAllowances.js` is the explicit adapter for the finance team.
Its reader receives the database student and configured calendar. It must return:

```js
[{ termId: '<AcademicTerm _id>', verified: true, extraHours: 4 }]
```

`extraHours` means additional hours that are already activated for this student and
that exact term through successful payment or confirmed installment deferral.
It is not the total credit limit. Coordinator approval alone is insufficient.
`verified: true, extraHours: 0` confirms that there is no activated extra allowance.
An absent result means the activation state is unknown. Probation students cannot
use extra hours, and no allowance can raise the total above 34 hours.

The adapter reads ExtraHoursRequest for the student and exact AcademicTerm, requiring
Approved plus Settled/Deferred and a valid settledAt value. It aggregates distinct
requests, returns course-specific grants, and refuses inconsistent hours or overlapping
course grants. Only grants whose courses are assigned to their approved term increase
that term's allowance. Unpaid, pending, failed, cancelled and refunded requests grant
no hours. A successful empty lookup confirms zero; a storage failure or inconsistent
activation evidence is unknown and cannot enable an increased limit.

## FR-103 requirement calculation and manual checks

The Advisor-only `GET /api/graduation-plans/:studentId/planning-context` supplies
the Graduation drafts editor. Passed courses and explicit approved removals are
excluded. Required unpassed courses remain, including courses in Draft, Ready or
Processed schedules. Electives become obligations through recorded attempts or
explicit schedule selections; unselected catalogue options are excluded. Attempted
obligations survive major changes. Unknown outstanding catalogue entries and duplicate
normalized codes produce blocking requirement warnings. Transfers/substitutions
must have explicit authoritative records; this module never invents credit recognition
or an elective quota. Following the project's MET/DMET convention, an explicit
positive creditHours value is used when present; otherwise the catalogue's
contactHours.total (the Total Hours column) supplies the planning hours, matching
main's academic-record calculation. Totals are used directly, without dividing
by two. Missing, zero, negative or invalid values remain blocking data issues.

Check plan refreshes this context, then re-reads history and activations server-side.
It uses main's shared GPA-based allowance/probation rules, blocks missing GPA or
invalid semesters, and checks term identity, sequence, overlap, end dates and seasons.
Incomplete drafts may still be saved (FR106); they cannot be confirmed/submitted as
valid. The approved exit-exam exception remains verified through the linked request.

Manual flow: sign in as Advisor, open Advising students, select an advising student,
then Graduation drafts. Select the current/next academic year and use Check plan.
Leave one required course unassigned (must report it), assign a course to an unsupported
season (must report it), and put a prerequisite in the same/later term (must report it).
Correct the placements so every course fits its season and prerequisite order, and
confirm that the displayed totals stay within each term's limit. Save private draft,
reopen it and check the same placements. Saving an unfinished draft is allowed.

For a semester-8 non-probation student, use remaining courses totaling more than 24
but at most 34 hours in Winter. Request the necessary extra hours through the existing
advising-summary action, approve them as Coordinator, then Check plan as Advisor:
approval alone must leave the standard limit unchanged. Settle as the student (wallet/
sandbox payment or confirmed next-installment deferral), return to Graduation drafts,
and Check plan again. The Winter limit increases only for the activated requests whose
courses are placed in Winter. Other terms do not inherit it. Refund/cancellation or
moving the approved courses out of Winter removes the usable increase.

Repeat with probation GPA >=3.70: rounded reduced standard limits apply and extra
hours cannot increase them. Test an approved removal, an unselected elective, and a
course in an incomplete schedule: only the first two should disappear from obligations.
Missing credits/seasons, invalid calendar or incomplete requirement records must show
corrective feedback rather than a valid result. An approved linked exit exam can excuse
only its one qualifying failed course; pending/rejected/another plan's approval cannot.

## Verification

## Feasibility before draft creation

The Advisor's Graduation drafts editor has **Check feasibility** next to the
selected academic year. `GET /api/graduation-plans/:studentId/feasibility?academicYear=YYYY-YYYY`
loads the student's own remaining-course calculation, calendar and activated
allowances and searches all course placements (bounded to 20,000 states). It
creates no draft and changes no academic records. A supplied saved planId must
belong to the signed-in Advisor and selected student/year; only its verified
linked exit-exam approval can supply an exception. Browser claims of eligibility
or extra hours are ignored.

- FEASIBLE returns a fully validated suggestion with term totals. **Use suggested
  placements** fills the editor, after confirming discard of any unsaved work.
  The Advisor still checks, saves and submits the draft normally.
- NOT_FEASIBLE means no placement fits current constraints, with a prerequisite
  blocking chain or credit-capacity explanation where available.
- NEEDS_DATA identifies missing academic data, invalid calendars or cycles.
- SEARCH_LIMIT is inconclusive, not proof of impossibility.
- APPROVAL_CHECK_REQUIRED means a placement might work with additional hours but
  the activated allowance could not be verified.

The profile **Ahmed Hany**, ID **99-10301**, email
`ahmed.hany@student.guc.edu.eg`, is a synthetic graduation test student in the
connected database. The seeder uses the existing SEED_INITIAL_PASSWORD and
creates only his account and completed-course history in a transaction. It
does not overwrite existing identities, change course data, create a saved
graduation draft or accept/publish a plan. Preview with
`node scripts/seedGraduationStudent.js`; apply with `--apply`. It refuses a
duplicate identity. The seed chooses outstanding courses and keeps their
dependents outstanding, so it never records a passed dependent whose prerequisite
is still remaining. It validates the suggestion both before writing and after
reading the saved profile from MongoDB.

Ahmed is assigned to Dr. Ahmed El-Sayed and has CSEN 903 (4 hours, Winter 2026),
CSEN 601 (6 hours, Spring 2027) and CSEN 702 (5 hours, Summer 2027) remaining.
His 43 other required courses are synthetic passed-history records. Each term
stays within his standard 24-hour allowance. To test, open him as Advisor, select
2026–2027, Check feasibility, Use suggested placements, Check plan, Save private
draft, then Submit plan. A Coordinator can review and accept it through the
existing flow; acceptance makes it visible in his student account.

## Automated verification

`server/test/graduationSubmission.test.js` covers completeness, normalization,
term windows, prerequisites, missing data, linked exit-exam approvals, allowance
activation, ownership, submission races, retries, and post-submission locks.
Tests use isolated mocks and do not modify the shared database.

`server/test/graduation103.test.js` adds production history/activation adapter cases,
exact student/term/course scope, payment/deferral/refund states, missing evidence,
duplicate grants, credit-data safety, shared allowances and calendar edge cases.

This change does not implement FR-110's Coordinator review screen. The related
FR-108 request and placement checks are documented in `exit-exam-requests.md`.
