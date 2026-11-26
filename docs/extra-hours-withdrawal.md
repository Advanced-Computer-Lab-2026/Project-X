# FR96: withdraw an extra-hours request

The submitting Advisor can withdraw a request before the Coordinator decides it.
Approved, rejected, paid, deferred, or otherwise opened-for-settlement requests
cannot be withdrawn. No withdrawal note is required by this FR.

## Website flow

1. Sign in as the Advisor who submitted a Pending extra-hours request.
2. Open Advising students → Extra-hours requests → View details & decision.
3. Choose Withdraw request, then confirm. Keep request or Escape cancels the dialog.
4. The request displays Withdrawn. Its course/cost details and history remain visible.
5. Filter Review status by Withdrawn to find it later. Pending excludes withdrawn requests.
6. Submit a new request for the same student and term if needed; withdrawal does not block it.

Test Coordinator approval/rejection first on separate requests: neither should offer
withdrawal to the Advisor. Direct withdrawal calls must also return 409. Other Advisors,
students, Coordinators and Administrators cannot withdraw someone else's request.
In two sessions, race withdrawal against Coordinator approval: only one transition
can persist; the other session must reload. Repeated withdrawal clicks/retries must
create only one Withdrawn history event.

## Storage and API

POST `/api/advising-students/extra-hours-requests/:requestId/withdraw` is restricted
to active advising-system Advisors and derives their identity from authentication.
Ownership is the submitting Advisor stored on the request. Missing and foreign
requests return the same 404. Invalid IDs return 400; changed/protected requests
return 409; unexpected errors return a safe 500 with recovery guidance.

`withdrawnAt` and `withdrawnBy` are optional fields on the existing ExtraHoursRequest
model. The Coordinator decision remains Pending because no decision occurred;
display status is Withdrawn. No new collection or data migration is required:
legacy records without withdrawal fields remain supported.

Withdrawal, the append-only history event and conditional cleanup of the student's
Extra Hours pending marker run in one MongoDB transaction. Other pending requests
and unrelated workflow markers are preserved. Transaction support is required;
there is no non-atomic fallback. Courses, schedules, payments and wallet balances
are not changed by withdrawal.

Both withdrawal and Coordinator decisions use conditional writes against the
undecided/unwithdrawn request, so a stale review cannot approve a withdrawn request.
Approved requests continue to use the cancellation/refund flow.

## Automated checks

Run from server:

```
node --test test/extraHoursRequests.test.js test/extraHoursWithdrawal.test.js
```

The suite covers access control, safe errors, terminal/financial states, audit
history, retries, decision races, transaction rollback, filters, legacy records
and creation after withdrawal. Tests use fixtures and do not write to Atlas.
