# FR-109: Coordinator exit-exam decisions

The Excel comment requires approval to let the qualifying course be represented
by an exit exam in its graduation plan. Rejection grants no exemption: the Advisor
must place the course in a valid term before submitting the plan.

## Review and decision

Only authenticated Coordinators may use `/api/exit-exams`:

- `GET ?studentId=...` lists that student's requests.
- `GET /:requestId` reviews a request and checks current eligibility when pending.
- `POST /:requestId/decision` requires `Approved` or `Rejected` and a nonblank
  response note of at most 2,000 characters.

Approval reruns FR-108 against fresh academic data and the linked owned draft.
Missing evidence, a valid repeat placement, an unfinished search, or unverified
activated extra hours block approval. Legacy requests without a linked draft can
be rejected with an explanation, but cannot be approved.

The Coordinator receives request details and a public eligibility summary, not
private draft assignments, search evidence, plan revisions, or internal validation
snapshots. The review screen refreshes stale eligibility after rejected decision
attempts so the Coordinator can review the latest state.

## Atomicity and retries

Approval write-locks the checked draft with a guarded revision increment and writes
the request decision in the same MongoDB transaction. The guard checks student,
creating Advisor, academic year, Draft status and the checked `updatedAt` value.
Only `__v` is incremented: assignments, status and `updatedAt` stay unchanged.
Concurrent draft edits cannot slip between a read-only check and the approval.
If the request changed, the transaction aborts, including its draft revision write.

Rejection is a single atomic Pending-to-Rejected request update and does not access
or edit the draft. Both decisions record the authenticated Coordinator, response
note and decision time. Approval also records the checked eligibility evidence.

Identical retries by the same Coordinator return the persisted result. Another
decision, another Coordinator, or another note cannot overwrite a final decision.
Conflicts return HTTP 409 with reload guidance. Approval requires a replica set or
another transaction-capable MongoDB deployment; unsupported transactions return
HTTP 503 and never fall back to separate unsafe writes.

## Graduation-plan effect

The existing `approvedExitExamForPlan` reader recognizes only a decided, verified
approval for the same student, Advisor, plan, academic year and qualifying failed
course. FR-103/107 can then leave that course unassigned and represent it as an
approved exit exam. No grade or course-history status is changed to passed.

A pending or rejected request cannot satisfy the exception. An unassigned course
therefore blocks submission; a valid actual course placement can still submit
without an exit exam. Acceptance of the entire graduation plan is FR-113, and
student-specific request visibility is FR-115. These are implemented separately
in the graduation-plan decision and student exit-exam viewing modules.

## Verification

`server/test/exitExamDecision.test.js` covers authorization, input validation,
approval/rejection, private responses, missing linked plans, eligibility changes,
transaction rollback, racing edits/decisions, retries, transaction availability,
safe storage errors and the approval/rejection effects on real submission routes.
Tests use isolated model/session mocks and do not modify the shared database.
