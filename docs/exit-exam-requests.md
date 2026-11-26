# FR-108: exit-exam requests

An active advising-system Advisor opens a student's saved graduation draft, saves
the other course placements, and opens its **Exit exam** section. A request needs
exactly one remaining course whose latest recorded attempt is failed and has no
approved removal. An unattended course or a later passed retake does not qualify.

## Eligibility and placement checks

`checkExitExamPlacement` uses the same catalogue, term-window, prerequisite and
credit-limit rules as graduation submission. Academic history continues to come
from main's `attachAcademicHistory`; this feature does not rewrite the student's
curriculum, grades, current registrations, or assignments.

The server searches complete placements of **all** remaining courses across
Winter, Spring and Summer, once for each possible term of the failed course.
It respects offering seasons, strictly earlier prerequisites, and verified term
credit limits. It can move other courses to avoid falsely treating the current
draft's placement choices as proof that repeating is impossible.

- `CAN_SCHEDULE`: a complete valid placement exists. A suggested plan is displayed
  for the Advisor to review and enter manually; the saved draft is unchanged.
- `NEEDS_DATA`: course/term details, prerequisite evidence, or the prerequisite
  graph are incomplete or inconsistent. Missing data never establishes eligibility.
- `APPROVAL_CHECK_REQUIRED`: a placement could work with extra hours, but their
  activation has not been verified. This uses the finance adapter described in
  `graduation-submission.md`; approval alone does not activate an allowance.
- `SEARCH_LIMIT`: the bounded search could not finish. It does not qualify the
  student for an exit exam. The request remains blocked for review.
- `PLAN_NOT_READY`: the draft or its other placements must be corrected first.
- `ELIGIBLE`: the search exhausted all valid term arrangements without finding a
  repeat placement, and the saved plan is otherwise valid when only the failed
  course is replaced by an approved exit exam.

The search uses configured course offering seasons and graduation-plan term rules;
it does not invent future course offerings or solve lecture/tutorial room slots.
The combined search budget is 20,000 visited states. The limit fails inconclusively,
never as proof that no placement exists. Memoization keeps equivalent remaining
searches from being repeated.

## Request API

`GET /api/graduation-plans/:studentId/exit-exams?planId=...` checks the saved draft
and returns the requesting Advisor's latest request. Only the plan's owner can use
its draft for a request; Coordinator review is a separate FR-109 route.

`POST /api/graduation-plans/:studentId/exit-exams` accepts `planId`, `academicYear`,
`courseCode`, and a nonblank explanation of at most 2,000 characters. It reloads
eligibility on the server, verifies the draft's year/status/version, and records:

- The authenticated requesting Advisor and student.
- The qualifying course code/name and saved graduation plan.
- A trimmed explanation and `Pending` status.
- The checked plan version, timestamp, strategy and per-term placement evidence.

Client-provided eligibility, status, requester identity and approval claims are
ignored. One Pending/Approved request per student is enforced with both a precheck
and the model's unique partial index; duplicate-key races return HTTP 409.
Rejected requests may be resubmitted after fresh eligibility checks. Decisions
recheck the same eligibility function through FR-109.

Expected errors are actionable 400/404/409/422 responses. Unexpected storage
failures return a generic 500 response with a retry hint and no database details.

## Verification

`server/test/exitExamEligibility.test.js` covers rearrangement, prerequisite order,
genuine impossibility, missing evidence, latest attempts, unknown/activated extra
hours, the bounded-search result, and request authorization/validation/persistence.
Small generated curricula are also compared with full enumeration through the
graduation-plan validator. Tests use mocks and never seed the shared database.
