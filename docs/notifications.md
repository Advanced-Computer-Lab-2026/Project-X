# FR5: In-app notifications

## FR-117 requirement

> “Receive notifications about open or completed group-based schedule swaps,
> advising schedule review and slot-change decisions, schedule processing or
> reopening, extra-hours decisions, payments, deferred charges, refunds,
> graduation-plan decisions and exit-exam decisions.”

Business rule: “Only events relevant to the student's type and own requests are
sent.” Stakeholders are Normal Student / Advising Student; dependency FR-5;
Sprint 2; 4 marks.

All 12 event categories in the requirement are implemented for their current
authoritative workflows. Existing limitations are recorded below: historical
generic graduation/exit records are not linked to the dedicated formal
workflows, and live MongoDB transaction/index verification remains pending.

All five roles open Notifications from the workspace header. The inbox loads
20 records per page, newest first, and persists read status through the API.
No notifications are generated merely by logging in or opening the inbox.

## API

- `GET /api/notifications?page=1`: `{ notifications, page, hasMore }`.
- `PATCH /api/notifications/:id/read`: `{ notification }`.

Both require a Bearer login token. Ownership comes from `requireAuth`, including
the account collection (`User` or `Student`); client recipient parameters cannot
override it. Unknown and inaccessible records both return 404. Invalid page/ID
values return 400. The first read time is preserved on repeated/concurrent updates.

## Other module integration

Import `createNotification` from `server/services/notificationService.js` and supply
`recipientId`, `recipientModel` (`User` or `Student`), `type`, `title`, `message`,
and optional `relatedEntityId`. Pass `{ session }` as the second argument when the
source event and notification must commit in the same MongoDB transaction.
Determine recipients on the server and await creation; do not silently discard
delivery errors or retry the source action without considering duplicate events.
Create a separate record for each recipient. Never include credentials, OTPs,
private drafts, or another student's private details in messages.

For an event-backed notice, pass its persisted `sourceEventId`. In-app
notifications enforce uniqueness per `(sourceEventId, recipientModel,
recipientId)`, so retries return the original notice for that recipient while
allowing the same event to notify additional recipients. Legacy notices without
`sourceEventId` remain valid. The source event remains the durable
retry anchor; if writing its notice fails, report that partial result clearly
and retry the notice using the same event ID. `relatedEntityId` remains the
student or other related record shown to the notification consumer.

FR-119A advisor assignment uses `PATCH /api/coordinator/advisors/students/:id/advisor`
with `Idempotency-Key: <stable opaque request key>` and JSON fields
`advisorId` and `expectedAdvisorId` (both ObjectId strings or `null`). Keep the
same key and body for retries of the same user action. A new legitimate
reassignment must use a new key and the currently displayed advisor as
`expectedAdvisorId`. The server applies a compare-and-set transition and stores
the request identity on its activity event; replaying an earlier request after
a newer assignment returns `409` and cannot change the assignment. Reusing a key
with different values also returns `409`.

The assignment, activity event, and new advisor's in-app notification commit in
one MongoDB transaction. MongoDB must run as a replica set (MongoDB Atlas does
this); standalone MongoDB returns a clear `503` without saving the assignment.
Reassignments notify only the new advisor. Existing legacy `PENDING` delivery
events are retried only while their advisor remains assigned, and older pending
events are marked `SUPERSEDED` during reassignment. There is no background
worker: each explicit retry makes one bounded delivery attempt, using the same
request key and body to recover a notification write failure. New assignment
notifications cannot commit without their assignment and activity event.
Before deploying this change to a database where the earlier FR-119A build ran,
run `node server/scripts/migrateAdvisorAssignmentIndexes.js` once. It creates
the new recipient-scoped and request-identity indexes before dropping the old
global `sourceEventId` unique index, and is safe to rerun.

FR-119B sends an in-app notice to the currently assigned active Advisor when an
Advising Student successfully submits a slot-change request or withdraws a
Pending request. The current recipient comes from `Student.advisor`; Coordinators,
previous Advisors, and other users are not recipients. If there is no valid active
Advisor, the student action still succeeds and its activity event is retained
without a notification. Advisor decisions, schedule-slot edits, and course
offering changes do not generate FR-119B notices. Email is not sent.

Each successful submit or withdrawal records a separate `ActivityEvent`. The
request/status change, event, and any recipient-scoped in-app notification are
committed in one MongoDB transaction. The notification uses that event's
`sourceEventId`, so the existing `(sourceEventId, recipientModel, recipientId)`
unique index deduplicates retries. A transaction or notification persistence
failure does not leave the request action committed without its event/notice;
MongoDB transaction support is required for these actions.

FR-117 Stage 1 adds student-only in-app notices at successful workflow
transitions: active Normal Students with a processed schedule in a requested
destination group and matching courses are notified when a swap opens, and both
students affected by a completed swap are notified; an
Advising Student is notified when their schedule becomes Ready for Student
Review, is Processed, or is Reopened; and the student is notified when their
slot-change request is approved or rejected. These notices use the existing
student inbox (`recipientModel: Student`) and do not send email. The owner of
each workflow selects its recipients from the persisted request/schedule and
current student records. Inactive or missing student accounts are skipped.

Each notice is anchored to a persisted `ActivityEvent` with a stable
transition-specific idempotency key. The workflow transition, event, and
notification are written in the same MongoDB transaction; a failed notice write
therefore prevents the workflow transition from committing. The existing
recipient-scoped `sourceEventId` unique index prevents duplicate notices while
allowing a completed swap event to notify both participants. Student-facing
messages contain only the action and, for slot-change decisions, the course
code; optional preference/response notes are not copied into notifications.

Stage 1 originally added group-swap, advising schedule review/processing/
reopening, and slot-change decision notices. It did not change the notification
contracts described below for later workflow stages.

FR-117 Stage 2 adds in-app notifications to the owning Advising Student for an
extra-hours request approval or rejection, a confirmed wallet or gateway payment,
and a confirmed deferral to the next tuition installment. Approval says the
student may choose a settlement method; it is not described as payment or
activation. Rejection messages do not copy the Coordinator's response note.
Payment notices are emitted only after persisted confirmation. A gateway payment
received while activation is pending is described as received and pending review;
a payment that could not be applied is directed to Student Affairs. Deferrals
identify the installment and are not called payments. Pending gateway attempts,
failed payments, settlement-choice selection, and unverified redirects do not
send success notices.

The decision controller and settlement service use the FR-117 extra-hours
notification adapter, which calls the existing `notifyStudentWorkflowTransition`
helper inside the same MongoDB transaction as the decision or settlement
transition. The helper rechecks that the recipient is an active Advising Student
and stores a recipient-specific ActivityEvent and Notification. Decision
idempotency is based on request ID and decision; payment and deferral idempotency
is based on the persisted settlement ID. Repeated callbacks therefore reuse the
same event and inbox notification. No email or frontend changes are part of this
stage.

Offline regressions cover decision notification recipients and content,
settlement message selection, inactive-recipient skipping, and repeated-event
deduplication. They do not exercise real MongoDB transaction rollback or live
payment-provider callbacks; those require separately approved integration
verification.

## FR-117 Stage 3: formal graduation and exit-exam decisions

The dedicated graduation-plan and exit-exam workflows are the authoritative
sources for these formal decision notices. An Advising Student receives an
in-app notification only after their own persisted graduation plan changes from
Submitted to Accepted or to a private Draft after rejection, or their own
`ExitExamRequest` changes from Pending to Approved or Rejected. The recipient is
the student ID stored on that plan or request; the common student transition
helper rechecks that the account is an active Advising Student. Missing,
inactive, or non-Advising student identities are skipped as with other FR-117
student workflow notices.

Messages say that the plan or request was accepted, rejected, or returned for
Advisor correction. They do not copy Coordinator notes, private Advisor notes,
or internal validation evidence. No email is sent.

Event identities are stable across retries: graduation decisions use the plan
ID, `submissionVersion`, and decision; exit-exam decisions use the request ID
and decision. A later resubmission increments the plan submission version and
therefore produces a distinct event identity for its subsequent decision. The
source event and student notification are written in the same MongoDB
transaction as the decision. A notification write failure aborts the decision;
transaction support is required and there is no non-transactional fallback.
The existing ActivityEvent idempotency key and Notification unique key on
`(sourceEventId, recipientModel, recipientId)` protect transaction retries and
repeated requests from creating duplicate notices.

These notices cover formal dedicated GraduationPlan and ExitExamRequest
decisions. Current student submission routes use those dedicated workflows;
the generic staff workflow is limited to mandatory-course removal. Legacy
generic records, if present, are not migrated or linked to dedicated records.
They do not produce formal graduation/exit decision notices through these
dedicated transitions.

Offline tests verify decision outcomes, recipient identity and type, event
identity, retries, validation/concurrency behavior, and rollback when
notification persistence fails. They do not exercise MongoDB transaction
rollback or the installed unique indexes against a live database. Live database
verification remains pending and must use an explicitly approved isolated test
target; the shared application database is not used by these offline tests.

## FR-117 Stage 4: extra-hours refund

After a paid extra-hours settlement is conditionally changed to `REFUNDED`, the
refund is credited to the owning Advising Student's wallet, and the refund
wallet transaction is linked, the service records an `EXTRA_HOURS_REFUNDED`
ActivityEvent and an in-app notification for that same eligible active Advising
Student. The message is: “Your extra-hours payment has been refunded to your
wallet.” It contains no staff note, gateway detail, or amount. A direct
Coordinator/Administrator reversal and execution of a pending student
reversal request both use the same authoritative `reverseFinancialRecord`
transition.

The event identity is settlement-based: `extra-hours-refund:<settlementId>`
(scoped to the student in the ActivityEvent idempotency key). The event and
recipient-scoped inbox notification use the existing student workflow
notification service and `(sourceEventId, recipientModel, recipientId)` unique
index. The settlement claim, schedule/allowance revocation, capacity release,
workflow revision increment, wallet ledger credit, refund reference, event, and
notification all use the same MongoDB transaction. A failed notification write
aborts the reversal; there is no non-transactional fallback. Repeated or
concurrent reversal attempts cannot claim the same settlement twice. Pending
request submission, request rejection, unpaid deferred-charge cancellation,
failed reversals, and rolled-back transactions do not produce a refund notice.

FR-117 coverage audit (12 listed categories): open group swaps, completed group
swaps, advising schedule review, slot-change decisions, schedule processing,
schedule reopening, extra-hours decisions, confirmed payments, confirmed
deferrals, successful paid refunds, formal graduation-plan decisions, and
formal exit-exam decisions are implemented as student in-app notices. Existing
generic legacy graduation/exit request records are not linked to the dedicated
formal workflows and are not notified by their transitions; current submission
routes use the dedicated workflows and generic staff decisions cover mandatory
course removal only. If product owners require notices for historical generic
graduation/exit records, that compatibility scope remains a separate decision.
No email notifications are added by FR-117.

Offline tests verify service transaction/session propagation, conditional
reversal, wallet linkage, notification identity, rollback behavior, and
workflow-revision increments. Mocked tests cannot establish MongoDB's actual
transaction retry/write-conflict behavior or installed-index enforcement.
Those checks require an explicitly isolated replica-set integration target;
live database verification remains pending.

The opt-in test is `server/test/fr117ExtraHoursRefund.mongo.test.js`. From the
`server` directory, run it only after `MONGO_TEST_URI` explicitly targets the
separate `projectx_fr117_refund_test` database on the configured MongoDB
deployment and `MONGO_URI` identifies the application database. It never falls
back to `MONGO_URI`; it connects with `autoIndex: false` and `autoCreate: false`,
requires a replica set or compatible sharded deployment, and fails before
fixture writes if its collections or required unique/partial indexes are not
already installed. The required unique constraints include student email and
student ID, settlement reference/attempt/active key, wallet owner, wallet
source event, ActivityEvent idempotency key, and recipient-scoped notification
source event. The fixture uses random run-specific identity fields, records its
generated IDs, and deletes only those records in `finally`; it verifies
zero fixture-linked leftovers. No migration or index setup is performed by the
test. It has not been executed as part of this change.

## FR-120: Coordinator action notifications

An in-app notice is created for every active account whose role is exactly
`COORDINATOR` when one of these persisted transitions commits:

- An Advisor submits a graduation plan (`Draft` to `Submitted`).
- A dedicated exit-exam request is created as `Pending`.
- An Advisor submits a mandatory-course removal request as `Pending`.
- An extra-hours request is created with Coordinator decision `Pending`.
- An Advising Student submits a financial-reversal request as `PENDING`.

The notice points to the student and the persisted plan/request/settlement. It
includes the student's student ID and an actionable record reference, and
does not include private reasons, Advisor notes, or payment credentials/details.
A Coordinator-created extra-hours request is also notified when it remains
Pending. Inactive Coordinators and all other roles are excluded. No ownership
relationship is inferred and there is no fallback recipient. If there are no
active Coordinators at submission time, the source ActivityEvent is committed
with `notificationStatus: NO_RECIPIENTS`; a safe aggregate log entry is written.
That event is not retroactively delivered if a Coordinator is activated later.

Each event is written in the same MongoDB transaction as its source transition
and its recipient-scoped inbox records. Any event or Notification persistence
failure aborts the source transaction; there is no non-transactional fallback.
The existing recipient-scoped `sourceEventId` unique index deduplicates inbox
records. Event idempotency keys use the persisted request identity; graduation
plan submissions include `submissionVersion`, and financial-reversal
submissions include a persisted `requestVersion`, so legitimate resubmissions
produce distinct events while retries of one transition do not.

For financial reversals, this notice means a request is awaiting Coordinator
review. It does not mean a refund or cancellation has happened. FR-117's
student-facing successful refund notice remains tied to a completed paid refund
and wallet credit; an unpaid deferred-charge cancellation does not generate a
refund notice. Graduation-plan and exit-exam notifications apply to the
dedicated formal workflows. The generic legacy AdvisingRequest workflow remains
unchanged and is not treated as a second source for these formal submissions.

FR-120's offline tests use mocked transaction sessions and notification writes;
they do not verify MongoDB transaction retries or installed unique indexes
against a live database. No live integration test was run as part of this
implementation. A replica-set integration run must use a separately approved,
isolated disposable database, not the shared application database.

## FR-118: academic probation warning email

The FR-118 requirement is to receive an email after remaining on probation for two consecutive semesters. The message goes to the Advising Student's valid GUC student email after the second consecutive probation semester and says that failure to leave probation in the following semester may expose the student to termination. This is email delivery; an in-app notice is not used as a substitute.

The approved support policies, finalization workflow, Winter/Spring academic-period sequencing, 3.70 threshold, durable outbox, retry/UNKNOWN handling, and deployment prerequisites are documented in [the FR-118 implementation guide](fr118-probation-warning-emails.md). Only finalized records count; existing profile GPA/standing and course grades are not backfilled. Academic enrollment must be active; login-account status does not determine eligibility. An external one-shot scheduler must invoke the runner after indexes, official history records, and SMTP configuration are prepared.

Offline tests use synthetic records and mocked SMTP/transaction sessions only. Isolated replica-set transaction/index verification, SMTP acceptance verification, production scheduler setup, and official historical-data preparation remain pending. FR-118 is implemented in code, with deployment verification outstanding.

## Verification

From `server`: `node --test test/notifications.test.js`.
From `client`: `npm run build`.
From `server`: `node scripts/testNotificationsUi.js` with `PLAYWRIGHT_MODULE_PATH`
pointing to Playwright and optional `BROWSER_EXECUTABLE_PATH` pointing to Chrome.
This uses mocked HTTP and verifies all five roles without database writes.
Browser checks should cover empty/loading/error states, reading and reopening,
pagination, keyboard focus/Escape, and availability to every role.

When approved extra-hours activation returns a schedule from Ready for Student
Review to Draft, FR-117 also sends the active owning Advising Student a separate
schedule-reopened notification. It is emitted only after the status-conditional
reopening succeeds, in the same settlement transaction as activation and the
payment or deferral notification. Its stable identity includes the schedule and
extra-hours request; a failed notification aborts that transaction. The
workflow-history actor is recorded as System rather than a staff member. This
system-generated history representation is an implementation interpretation;
version and identity display details are documented with the FR-123–126 history
views.
