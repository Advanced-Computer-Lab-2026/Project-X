# FR-110: view submitted graduation plans and statuses

The requirement's comment defines the access rules:

- An Advisor sees plans they submitted.
- A Coordinator sees all submitted plans.
- Private drafts remain visible only to their creating Advisor.

## Website flow

Advisors and Coordinators can choose **Submitted graduation plans** from the
advising-students heading to browse across students. The same read-only view is
available as a tab in a student's advising details, scoped to that student.
The Advisor's **Graduation drafts** tab remains the separate private editing flow.
Administrators and students do not receive this staff view.

The list shows student name/ID, submitting Advisor, planning year, stored status
and submission time. **View plan** opens the saved placements, submission-time
credit-hour totals and approved exit-exam representation. Catalogue course names
are display labels; they do not replace saved placements or validation totals.
Missing/deleted reference labels have explicit fallback text.

## API and authorization

The submitted-plan router is mounted at `/api/graduation-plans/submitted`, before the
Advisor-only editing routes:

- `GET /` lists visible submissions, 20 per page. `page` selects the page and an
  optional MongoDB `studentId` scopes a student's advising-details tab.
- `GET /:planId` reads a visible submission's saved details.

Both endpoints require an authenticated Advisor or Coordinator. Removed advising
memberships are blocked. Visibility is enforced in database queries, not only in
React. Queries allow only `Submitted` and `Accepted`; Advisors additionally
require `createdBy` to match their authenticated ID. This uses the submitting
Advisor, regardless of the student's currently assigned Advisor. Client-supplied
status, role, or creator parameters cannot broaden the query.

Direct reads of private drafts, another Advisor's submission, or missing plans
return the same 404. A draft is excluded even if it retains an old submission time.
Writes outside the Coordinator decision endpoint return 405. The original private-draft API
still permits only the creating Advisor to view/edit drafts. Responses use
`Cache-Control: no-store` and explicit output fields without internal validation
evidence or unrelated account data. Invalid IDs/pages have actionable 400 errors;
database failures have generic 500 errors without internal details.

The model supports Draft, Submitted and Accepted. Rejection returns a plan to
private Draft. Search is FR-112; Coordinator decisions are FR-113; student access
to accepted plans remains FR-114.

## FR-111: Coordinator filters

The list accepts Coordinator-only `status`, `advisorId`, `submittedFrom`, and
`submittedTo` query parameters, combined with AND and any student scope. Advisor
attempts to use these filters return 403; Advisors retain their own submissions.
Submitted and Accepted are public staff-review statuses. Draft and unsupported
statuses are rejected by the status filter.

Dates must be real `YYYY-MM-DD` calendar dates. Both selected days are included
in Africa/Cairo time, including DST transitions; internally the end boundary is
exclusive at the start of the next local day. Invalid or reversed ranges return
actionable 400 errors. Filtered totals and pagination use the same database query.

`GET /filter-options` is Coordinator-only and returns public status choices and
Advisors who actually submitted visible plans. Historical inactive submitters
remain selectable; draft-only creators are excluded. Deleted Advisors retain an
explicit unavailable-label fallback. Options honor an optional student scope.

The Coordinator list reuses the advising directory's filter toolbar, dropdowns,
date-control styling, active count, Clear all button and responsive filter bar.
Changes apply immediately, reset pagination, and preserve filters when returning
from plan details. Dates displayed in the table also use Cairo time. No new
schema, collection, seed data, or database migration is needed.

## FR-112: Coordinator search

Coordinators can search submitted plans using a student ID, submitting Advisor's
name, or GUC email through the list's optional `q` parameter. Matching is partial,
case-insensitive, and literal (regex characters are escaped). Leading/trailing
spaces are ignored. Searches are limited to 120 characters; duplicate parameters,
objects, and control characters receive actionable 400 errors. Advisor use is
rejected with 403, preserving the existing ownership-only Advisor list.

Student IDs match Student references; Advisor names/emails match submitting User
references, including historical inactive submitters. These alternatives are ORed,
then ANDed with public visibility, the student tab's scope, and FR-111 filters.
Counts and pagination operate on the combined query. Private drafts never become
searchable, even when their creator matches. No matching identities returns zero
plans, without returning unrelated students or staff in the response.

The UI reuses the advising directory's search input, icon, clear button and toolbar.
Typing waits 300 ms before requesting results, resets the page, cancels obsolete
requests and retains search when returning from plan details. Clear all resets
search and filters together; empty results offer a practical next step.

## FR-113: Coordinator acceptance and rejection

`POST /api/graduation-plans/submitted/:planId/decision` requires Coordinator
access and `{decision: "Accepted" | "Rejected", note, submissionVersion}`. The
trimmed note is required for rejection and optional for acceptance (up to 2,000 characters). The details response includes
the reviewed submission version; every draft submission increments that version.
Existing submissions without a version are reviewed as version zero.

Acceptance reloads academic history, curriculum, calendar, prerequisites, seasons,
credit limits, activated extra hours and verified exit-exam approvals through the
existing graduation validator. Missing/inconclusive data blocks acceptance with
422 and practical feedback. Term end dates must also confirm completion within
one calendar year of the planning window start. The graduation extra-hours adapter
now reads paid/deferred activations for the exact student, term and approved courses;
unpaid approvals and unverified activation evidence cannot increase the limit.

Rejection does not require eligibility. It atomically returns the plan to Draft,
clears the active submission time/validation, and stores the reviewed placements,
submission evidence, Coordinator, time and response note in decision history.
The draft immediately disappears from Coordinator list, search and direct reads.
The creating Advisor can read the response note, correct and resubmit the draft.
Accepted plans remain locked to draft edits, deletion and resubmission; they remain
visible in staff lists/search and the Accepted status filter. Student access is
not enabled by this change.

An atomic compare-and-set checks Submitted status, submission version and update
time, and writes status/history together in the same document. Competing decisions
return 409. Identical lost-response retries return the already-recorded decision
without a second write. An old review cannot decide a later resubmission. Neither
decision responses nor staff detail responses expose private audit snapshots.

The Coordinator's existing plan details now offer Accept/Reject dialogs using the
existing modal, buttons, typography and textarea styles. Rejection requires a
response note; acceptance permits an empty note. Errors retain the note for correction/retry. The owner
sees rejection notes in Graduation plans. Acceptance notes appear in accepted
staff details. Existing records need no backfill; new fields live in the existing
`graduationplans` collection. No live database records are changed by deployment.

## FR-114: student's accepted graduation plans

Advising Students have an **Accepted graduation plan** tab under **My academic
record**. The existing academic-record tabs, panels, tables, badges and buttons
are reused. Multiple accepted plans are listed newest acceptance first, with
20-per-page pagination and a View plan action. Details show the planning year,
acceptance date in Cairo time, optional acceptance note, courses grouped by term,
saved credit totals and approved exit-exam placement. Missing course labels or
legacy metadata are explicitly marked unavailable rather than invented.

`GET /api/graduation-plans/accepted` lists only the authenticated Advising Student's
Accepted plans; `GET /api/graduation-plans/accepted/:planId` reads one with the same
ownership/status conditions. Identity always comes from authentication. Client
student/status parameters cannot widen scope. Normal Students and staff receive
403; missing, pending, private and other students' plans share the same 404 detail
response. Write requests return 405, and responses use Cache-Control: no-store.

Explicit response fields exclude private drafts, rejection history, internal
validation evidence and Coordinator identifiers. Term totals/exit exam evidence
come from the current acceptance validation, with a saved submission fallback
for older records. This view never recalculates or edits accepted placements.
Before acceptance the empty state says no accepted plan is available yet, with
Advisor guidance; failures offer retry. No new schema or collection is needed.

## Verification

`server/test/submittedGraduationPlans.test.js` checks role access, ownership,
direct-ID access, draft privacy, spoofed query filters, cross-student Coordinator
visibility, pagination, no writes, safe response fields and errors, private-draft
access preservation, and revocation of visibility when a plan returns to Draft.
Tests use isolated model mocks and do not modify the shared database.

`server/test/graduationPlanDecision.test.js` and
`server/test/graduationPlanDecisionRoutes.test.js` cover schema validation,
fresh acceptance checks, one-year completion bounds, notes, permissions,
concurrent/stale/idempotent decisions, legacy versions, rejected-draft privacy,
accepted locking and correction/resubmission. They use isolated model mocks.

`server/test/acceptedGraduationPlans.test.js` covers student ownership/status
restrictions, role and inactive-account denial, identity tampering, acceptance
visibility transitions, safe response fields, optional notes, pagination, saved
details, missing catalogue labels, read-only enforcement and safe failures.
