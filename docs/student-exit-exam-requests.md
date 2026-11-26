# FR-115: student exit-exam request status and Coordinator response

Advising Students open **My academic record → Exit-exam requests**. The view uses
the existing tabs, panels, table, badges, buttons, empty states and feedback styles.
Requests are listed newest first with 20-per-page pagination. View request shows
the course, academic year, Pending/Approved/Rejected status, submission date,
Coordinator response and decision date (Cairo time). Pending requests say
"Awaiting Coordinator response." Refresh reloads the currently displayed view.

`GET /api/exit-exams/me` lists the signed-in student's requests;
`GET /api/exit-exams/me/:requestId` reads one with the same ownership condition.
Only authenticated, active Advising Students can use these endpoints. Identity
comes exclusively from authentication; supplied student, Advisor and status
parameters cannot alter scope. Requests from previous Advisors remain visible.
Another student's request and a missing request return the same 404 response.
Student write/decision/withdrawal attempts receive 405.

Explicit response fields exclude eligibility/decision evidence, linked private
graduation drafts, Advisor reasons and staff identifiers. Pending requests never
return stale response notes or decision dates. Responses use Cache-Control:
no-store; invalid IDs/pages and storage failures provide practical retry guidance
without exposing internal errors. Approval here remains distinct from acceptance
of the whole graduation plan under FR-113/114. Existing staff decision routes
retain their Coordinator-only authorization.

This feature reads the existing `exitexamrequests` collection and requires no
schema changes, migrations or seed records. `studentExitExamRequests.test.js`
covers ownership, roles, disabled accounts, tampering, all statuses, refreshed
responses, historical Advisors, pagination, safe fields/errors and no writes.
