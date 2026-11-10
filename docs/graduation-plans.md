# Graduation plans (FR106, FR104, FR105, FR107)

Active Advisors open an advising student and select **Graduation drafts**. They
can choose an academic year, leave any courses unassigned, save a private draft,
and reopen it using the saved-drafts selector. **Edit draft** enables changes to
the academic year and course placements. **Save changes** updates the same draft;
**Cancel** discards edits after confirmation. Saving a new draft creates a record.
**Delete draft** asks for confirmation and removes only your own unsubmitted draft.
Full approval integration for academic validation (FR103) remains a later step.

Authenticated API routes:

- `POST /api/graduation-plans/:studentId/drafts`: accepts `academicYear` (consecutive
  years, e.g. `2026-2027`) and `assignments` (`courseCode`, `term`: Winter, Spring,
  Summer, or null). Empty assignments are allowed. Returns `{ draft }` with 201.
- `GET /api/graduation-plans/:studentId/drafts`: returns `{ drafts }` without
  assignments, newest first, restricted to the current Advisor's private drafts.
- `GET /api/graduation-plans/:studentId/drafts/:draftId`: returns `{ draft }` only
  for the creating Advisor and matching student while the plan remains Draft.
- `PATCH /api/graduation-plans/:studentId/drafts/:draftId`: accepts the same data
  as POST, updates only the creating Advisor's Draft, and returns `{ draft }`.
  Ownership and Draft status are included in the atomic update filter, so a
  submitted plan cannot be changed. Missing, inaccessible, or locked plans return
  404 without exposing another Advisor's records.

Responses use the shared `success/data` or `success/error` envelope. Ownership and
status are server-controlled; request fields cannot override them. Non-Advisor
roles and removed Advisors are denied. A different Advisor receives 404 for a
direct draft lookup. No drafts are embedded in shared student details.

`DELETE /api/graduation-plans/:studentId/drafts/:draftId` returns 204 on deletion.
The atomic delete matches student, creator, and Draft status. Inaccessible,
submitted, missing, or already deleted records return 404; invalid IDs return 400.
Failed deletion leaves the selected draft available for retry in the UI.

Draft term choices are unfinished planning data, not proof of valid academic
placement. No credit limits, approvals, registration, payments, or scheduling
workflow statuses are changed. Use Check plan for the academic checks below.

## Academic checks (FR103 core)

## Submission (FR107)

Save changes before submitting. On a saved draft, Submit plan opens a centered
confirmation. The server reads the persisted plan, reloads current academic data,
and runs the same checks as Check plan. A valid plan is atomically marked Submitted
with submittedAt and a validation snapshot. An updatedAt comparison prevents
submitting a draft edited while validation was running. Retrying a successful
submission returns the existing submitted record without duplicating it.

- `GET /api/graduation-plans/:studentId/plans`: current Advisor's saved plans.
- `GET /api/graduation-plans/:studentId/plans/:planId`: own draft or submitted plan.
- `POST /api/graduation-plans/:studentId/plans/:planId/submit`: no placement payload;
  submits the saved record. 422 includes validation issues; 409 means the plan
  changed; inaccessible records return 404. All routes require active Advisor access.

The UI keeps submitted plans available in Saved plans, with Pending review status
and no edit/delete actions. Existing mutation APIs require Draft status. Coordinator
review and student visibility remain outside this step. No automatic submission
or database changes occur when this feature is installed.

Current academic-history responses always flag unresolved individual elective and
curriculum-exception mapping. Real submissions therefore remain blocked until
FR103's verified mapping and applicable approval integrations are completed.
Successful locking is tested with controlled service/browser fixtures; no production
approval bypass or seeded fake academic history is provided.

## Academic checks and UI behavior

Desktop UI review against the course UI/UX slides: draft edits and new-draft
placements are protected when switching drafts, resetting, or cancelling edits.
A centered discard dialog offers Keep editing / Discard changes. Browser refresh
uses the browser's required before-unload warning. The page-level tabs/navigation
do not yet intercept unsaved changes. Failed save/open/check actions have direct
retry; validation issues link to the affected course control. The action bar stays
visible while scrolling through long course lists. Empty states provide a next
step. Buttons and disclosure controls have visible keyboard focus.

**Check plan** calls `POST /api/graduation-plans/:studentId/validate` with the same
placement payload as saving. This Advisor-only, read-only endpoint reloads academic
history, catalogue metadata, and term configuration. It returns
`{ validation: { valid, issues, terms, planningWindow } }`. Business-rule issues
are a successful check response; malformed input returns 400. A check does not
save, submit, register courses, or change approvals. Saving incomplete drafts is
still allowed. UI results are cleared when placements or the year change.

Remaining courses follow the shared academic-history definition (passed and
currently registered courses are excluded). Prerequisites must already be passed
or planned in a strictly earlier term; current enrollment alone is not a pass.
Credit hours and offering seasons must exist in the database; contact hours are
never substituted for missing credits. Seasons support comma, slash, semicolon,
or pipe separated Winter/Spring/Summer values.

Student-specific curriculum matching uses Common or matching-major placements
before operational major fields. Catalogue electives are options, not automatic
requirements; failed/unattended student-specific electives remain obligations.
Approved removals are excluded, and a course passed in a later attempt is not
still failed. The eight shared English/German courses from the supplied curriculum
are required unless completed/current. Unclassified catalogue entries are not
treated as language requirements merely because their placements are empty.
Legacy required courses need both an explicit matching major and core/huma type.
Future required courses remain in graduation planning, regardless of the student's
current semester. Partial transcripts are never filled with assumed passes.

The database currently has no individual elective-selection/curriculum-exception
mapping. The academic-history response exposes `courseRecord.requirementWarnings`,
and graduation validation treats these as unresolved requirements. These need a
verified data source before a plan can be finalized; the planner does not invent
elective choices or silently declare the curriculum complete. Existing saved drafts
are preserved; use New draft for the recalculated course list.

The next occurrence of each season is taken from future academic terms, matching
the season in the term name and sorting by start date. Missing or ambiguous terms
block validation. The planning-year starting value is the calendar year of the
first upcoming term. The three terms must fall within one year.

Standard limits use FR59's current student semester allowance, reduced by 25%
(rounded up) for probation. Semesters 1–2 have no specified allowance and block
validation. No future semester/GPA progression is assumed.

FR103 is not fully integrated: the repository has no persisted extra-hours or
exit-exam approval modules. No client-provided approval or increased allowance is
trusted. Plans requiring either exception remain invalid until the owning modules
provide verified, term/course-specific records. Reuse the rules at submission in
FR107 and add those integrations before claiming full FR103 completion.
