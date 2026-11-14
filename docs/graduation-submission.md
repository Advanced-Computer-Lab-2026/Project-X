# FR-107: graduation-plan submission

An active advising-system Advisor submits their own saved draft through
`POST /api/graduation-plans/:studentId/plans/:planId/submit`.
The body cannot override course placements, credit limits, or exit-exam approvals.

The server reloads the student's academic history using the existing main-branch
logic. Every remaining course needs exactly one Winter, Spring, or Summer placement,
except the qualifying failed course with a verified, linked exit-exam approval.
The validator checks prerequisites, seasons, known credits, configured term dates,
standard allowances, and the 34-hour maximum. A planning window can include the
active Winter term, but cannot include ended terms or skip the next configured Winter.
The calendar must contain one unambiguous Winter/Spring/Summer window.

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

The current adapter returns an empty result because no authoritative finance model
or service is implemented on this branch. Standard-limit plans can submit. Plans
needing additional hours are blocked with `EXTRA_HOURS_UNVERIFIED`; do not substitute
an approved request, wallet balance, browser value, or fabricated approval.

## Verification

`server/test/graduationSubmission.test.js` covers completeness, normalization,
term windows, prerequisites, missing data, linked exit-exam approvals, allowance
activation, ownership, submission races, retries, and post-submission locks.
Tests use isolated mocks and do not modify the shared database.

This change does not implement FR-110's Coordinator review screen. The related
FR-108 request and placement checks are documented in `exit-exam-requests.md`.
