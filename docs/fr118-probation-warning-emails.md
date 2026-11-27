# FR-118 — Academic probation warning email

## Requirement and approved policies

The requirement states: **“Receive a warning email after remaining on probation for two consecutive semesters.”** Its business rule sends the message to the student's GUC email after the second consecutive probation semester and warns that, if the student does not leave probation in the following semester, the student may be exposed to termination. The stakeholder is an Advising Student; the stated dependency is FR-53.

The project-approved implementation policies are listed separately from that requirement:

- Only finalized official semester-standing records count. Existing current GPA, current standing, student semester level, and course grades are not used to reconstruct historical periods.
- Only Winter and Spring are qualifying periods. Summer and makeup periods are not represented as independent qualifying periods.
- GPA `>= 3.70` derives `Probation`; GPA `< 3.70` derives `Good Academic Standing`.
- The student must be an Advising Student with active academic enrollment and a valid `@student.guc.edu.eg` address. Login account status is independent; a disabled login does not disqualify a student with active enrollment.
- A finalized Good Academic Standing record ends the current probation episode. A missing Winter/Spring record does not imply recovery and cannot bridge a consecutive pair.
- A continuous probation episode generates at most one warning. Correcting an unsent warning's eligibility cancels it; sent/ambiguous delivery history remains preserved and records the correction.
- No authoritative historical standing records currently exist. No backfill is provided or inferred.

## Semester-standing records

`StudentSemesterStanding` stores the student, canonical academic year (`YYYY-YYYY`), Winter/Spring semester, `academicPeriodKey`, deterministic `periodSequence`, official GPA, derived standing, finalization time and Administrator, source reference, revision, and correction audit entries. Academic year endpoints must be consecutive calendar years. The deterministic sequence is `startYear * 2` for Winter and `startYear * 2 + 1` for Spring, so Winter 2025/2026 → Spring 2025/2026 → Winter 2026/2027 are adjacent. This does not map free-form `AcademicTerm.name` values to historical standing.

The model enforces a unique `{ student, academicPeriodKey }` index and a `{ student, periodSequence }` lookup index. The approved 3.70 threshold is used because that is the approved FR-118 rule and existing advising eligibility convention; the current `Student.gpa` schema does not define a maximum, so the new record accepts finite non-negative numeric GPA values and adds no unsupported upper limit.

## Administrator workflow

Only Administrators may use:

- `GET /api/admin/students/:studentId/semester-standing-history`
- `POST /api/admin/students/:studentId/semester-standing-history` with `academicYear`, `semester`, `officialGpa`, and optional `sourceReference`.
- `PATCH /api/admin/students/:studentId/semester-standing-history/:recordId` with a changed `officialGpa` and required correction `reason`.

Clients cannot submit `standing`; it is derived from GPA. A finalized period cannot be overwritten. Corrections require the revision currently displayed by the Administrator, increment it, and preserve the previous GPA/standing, correction reason, Administrator, and timestamp. A stale correction is rejected for reload/review instead of overwriting a newer correction. These operations do not update `Student.gpa` or `Student.standing`; those remain the current profile values and are not silently replaced by a historical period.

Finalization/correction, ActivityEvent audit entries, and warning-outbox reconciliation run in a MongoDB transaction. A per-student `workflowRevision` write fence serializes them with other existing student workflow writers. It is an internal concurrency fence, not a replacement for current academic GPA/standing. No non-transactional fallback is allowed; the target deployment must support transactions.

The Administrator drawer shows recorded history, the derived standing preview, correction audit, and high-level warning state. Empty history explicitly says that no finalized historical record exists and does not imply Good Academic Standing. Current profile GPA is not prefilled. Warning error codes, SMTP configuration, recipient addresses, and lease details are not returned to the UI.

## Eligibility and episode identity

Records are evaluated by `periodSequence`, never by MongoDB insertion order. Eligibility requires the latest finalized record to be Probation and a directly adjacent pair of finalized Probation periods after the most recent finalized Good Academic Standing record. A gap cannot supply the missing period. An out-of-order historical record may complete a pair, but a later Good record prevents a warning for an ended episode.

The episode identity is anchored to the first known probation period after the latest finalized Good record. `ProbationWarning` has unique `{ student, episodeKey }` and `{ student, episodeId }` indexes. A warning stores the qualifying record IDs and trigger period. Reconciliation compares current eligibility to those persisted identities: unsent invalidated records become `CANCELLED`; sent or unknown records remain in history. A correction that defines a new episode can produce a new episode key. A missing semester is not treated as a reset.

## Durable email delivery

The warning is inserted in the same transaction that establishes eligibility. SMTP runs only after commit, through the existing SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, and optional paired `SMTP_USER`/`SMTP_PASSWORD`). The message uses the approved subject and text and does not include GPA or private academic records. A sanitized single-line student name is used; the email is plain text.

The one-shot worker atomically claims due warnings with a lease, rechecks active enrollment, student type, recipient address, and current history under the same student write fence, and persists a dispatch-start marker before contacting SMTP. Known non-acceptance is retried with exponential delay, capped at six hours and five attempts. Other exhausted known failures are `PERMANENT_FAILURE`. Ambiguous SMTP results and a lost post-acceptance state write become `UNKNOWN`, require manual review, and are never automatically resent. This does not claim exactly-once SMTP delivery.

If a correction commits before the worker's transactional dispatch-start marker, the warning is cancelled and SMTP is not called. Once that marker commits, dispatch is considered started; a correction immediately afterward cannot reliably retract an email already in flight. This unavoidable race is preserved in the warning reconciliation history.

## Deployment and index setup

The runner is a one-shot process, not an API-server interval. Configure `MONGO_URI` and existing SMTP settings in the server runtime environment. Provision indexes explicitly, with the approved database change procedure, from `server`:

```powershell
npm run probation:fr118:indexes
```

The script provisions the two `StudentSemesterStanding` indexes, the three `ProbationWarning` indexes, and the ActivityEvent idempotency index required by the existing model. It does not drop collections/indexes or modify documents. It has **not** been run by this implementation task.

Before scheduling, verify those indexes through read-only inspection. The runner uses `autoIndex: false` and `autoCreate: false` and fails with a sanitized instruction when an index is missing. Invoke it from `server` as an external scheduler task, for example:

```powershell
npm run probation:fr118
```

An operations owner should choose and configure the production cadence. No production scheduler is configured or claimed here. The runner closes its connection and returns nonzero status for failed/unknown delivery states. Required database permissions include normal transactional reads/writes for the application and explicit `createIndexes` permission only during the separately approved index setup.

## Verification and completion audit

Offline tests use synthetic records and mocked SMTP/transaction sessions. They do not prove Atlas transaction retry behavior, installed indexes, SMTP acceptance, production scheduler configuration, or real email delivery. Isolated replica-set integration and SMTP acceptance verification remain deployment tasks. Historical source data must be prepared by an authorized Administrator from official finalized GPA records; there is no automatic backfill.

| FR-118 clause | Implementation | Assessment |
|---|---|---|
| Warning email after two consecutive probation semesters | Winter/Spring finalized record sequencing, approved threshold, and durable warning eligibility | Implemented offline; isolated replica-set verification pending |
| Send to the student's GUC email after second consecutive probation semester | Active Advising enrollment and `@student.guc.edu.eg` validation; dedicated text mailer | Implemented offline; SMTP acceptance verification pending |
| Warn that not leaving probation next semester may expose student to termination | Approved, non-absolute language in message body | Implemented |
| FR-53 finalized semester standing dependency | Administrator-only finalization/correction record workflow provides authoritative history; no fabricated prior data | Supporting workflow implemented; official historical data entry remains operational preparation |

FR-118 is implemented in code and offline tests. Production deployment still requires the explicit index setup, official standing record preparation, a transaction-capable deployment, SMTP configuration/verification, and an externally configured scheduler. Live database and SMTP verification remain pending.
