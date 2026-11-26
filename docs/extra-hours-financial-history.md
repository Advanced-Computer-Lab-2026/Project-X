# FR97: student extra-hours financial history

## Access and data

Sign in as an Advising Student, open Academic history, then choose
Extra-hours financial history beside the account status. This button remains
available when the updated portal hides the academic-record tabs. The page uses
the existing WorkspacePage, DataTable and pagination styles.

GET `/api/advising-students/me/extra-hours-financial-history?page=1` returns only
records for the authenticated student, newest first with a stable ID tie-breaker.
It returns at most 20 rows per page. Invalid page numbers return 400; large valid
page numbers clamp to the last page. Other roles are forbidden. Student IDs in
query parameters do not change ownership. Responses are not cached.

The existing ExtraHoursSettlement collection supplies each row. No new collection
or migration is needed. Every payment attempt or deferred charge remains a separate
record, including failed attempts followed by a successful retry. Settlement option
is derived from that record's immutable method, rather than the request's latest
choice. Wallet and gateway methods are Immediate Payment; NEXT_INSTALLMENT is
Next Installment. Outstanding deferred charges are never labelled Paid.

Rows show date, term, request ID, reference, amount, option, method, status and
installment/failure details where available. Request history opens the existing
student-owned history view. Internal gateway/session IDs and activation keys are
not returned. Reading the page never changes payments, charges, wallets or schedules.

The merged FR98–102 staff financial-records routes remain separate from this
student endpoint. Refunds and deferred cancellations use the same settlement
documents, so FR97 reads their current status and recorded reversal date. Advising
workspaces retain both Submitted graduation plans (Advisor/Coordinator) and
Financial records (Coordinator/Administrator), with wrapping tabs.

## Manual verification

1. As an advising student, open Academic history → Extra-hours financial history.
2. Without payment attempts or confirmed deferrals, verify the empty-state message.
   An approved request alone is not a payment record.
3. With records generated through the existing settlement flow, verify wallet and
   gateway payments show Immediate Payment and Paid after successful payment.
4. Verify failed/retried gateway attempts remain separate rows with their own statuses
   and references. A pending attempt must not show Paid.
5. Verify a confirmed deferral shows Next Installment and Outstanding, its reference,
   installment label and deadline; no payment is claimed.
6. Choose Request history and Back to return to the financial list.
7. With over 20 records, use Next and Previous. Refresh reloads the current page.
8. Log in as another student and verify their own records appear. Staff and normal
   students cannot call the endpoint, and the button is absent for them.

## Automated checks

From server:

```
node --test test/extraHoursFinancialHistory.test.js test/extraHoursRequests.test.js test/extraHoursWithdrawal.test.js
```

Tests use fixtures, not live Atlas data. They cover ownership, role restrictions,
pagination, empty history, financial statuses, safe errors, response field allowlisting,
read-only access and FR96 regression behavior.

From the repository root, `node --test testing/advising-workspaces.ssr.test.mjs`
checks the merged React workspace tabs and their role boundaries without live data.
