# FR5: In-app notifications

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
decisions. The generic `AdvisingRequest` workflow still accepts its separate
`Graduation Plan` and `Exit Exam` request types, and existing records remain
unlinked from dedicated records. Whether those generic legacy/intake decisions
also need FR-117 notices remains a product decision; this stage does not change
generic request behavior. FR-117 refund notifications still depend on the
missing authoritative FR-102 refund/reversal workflow.

Offline tests verify decision outcomes, recipient identity and type, event
identity, retries, validation/concurrency behavior, and rollback when
notification persistence fails. They do not exercise MongoDB transaction
rollback or the installed unique indexes against a live database. Live database
verification remains pending and must use an explicitly approved isolated test
target; the shared application database is not used by these offline tests.

## Verification

From `server`: `node --test test/notifications.test.js`.
From `client`: `npm run build`.
From `server`: `node scripts/testNotificationsUi.js` with `PLAYWRIGHT_MODULE_PATH`
pointing to Playwright and optional `BROWSER_EXECUTABLE_PATH` pointing to Chrome.
This uses mocked HTTP and verifies all five roles without database writes.
Browser checks should cover empty/loading/error states, reading and reopening,
pagination, keyboard focus/Escape, and availability to every role.
