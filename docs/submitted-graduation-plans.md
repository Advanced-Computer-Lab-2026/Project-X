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

The read-only router is mounted at `/api/graduation-plans/submitted`, before the
Advisor-only editing routes:

- `GET /` lists visible submissions, 20 per page. `page` selects the page and an
  optional MongoDB `studentId` scopes a student's advising-details tab.
- `GET /:planId` reads a visible submission's saved details.

Both endpoints require an authenticated Advisor or Coordinator. Removed advising
memberships are blocked. Visibility is enforced in database queries, not only in
React. The queries always require `status: Submitted`; Advisors additionally
require `createdBy` to match their authenticated ID. This uses the submitting
Advisor, regardless of the student's currently assigned Advisor. Client-supplied
status, role, or creator parameters cannot broaden the query.

Direct reads of private drafts, another Advisor's submission, or missing plans
return the same 404. A draft is excluded even if it retains an old submission time.
All write methods on this viewing API return 405. The original private-draft API
still permits only the creating Advisor to view/edit drafts. Responses use
`Cache-Control: no-store` and explicit output fields without internal validation
evidence or unrelated account data. Invalid IDs/pages have actionable 400 errors;
database failures have generic 500 errors without internal details.

The model currently supports Draft and Submitted. Coordinator acceptance/rejection
and any corresponding additional submitted statuses belong to FR-113. Their future
integration must update this view's status scope while continuing to exclude
rejected plans returned to private Draft. Search/filter controls are FR-111/112;
student access to accepted plans is FR-114.

## Verification

`server/test/submittedGraduationPlans.test.js` checks role access, ownership,
direct-ID access, draft privacy, spoofed query filters, cross-student Coordinator
visibility, pagination, no writes, safe response fields and errors, private-draft
access preservation, and revocation of visibility when a plan returns to Draft.
Tests use isolated model mocks and do not modify the shared database.
