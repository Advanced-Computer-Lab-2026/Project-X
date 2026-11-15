# FR-121 Advising Deadline Reminders

The one-shot server job sends one summarized reminder per currently assigned
advisor with an active user account, and per active Coordinator and academic
term. It runs only on the configured target calendar date, exactly the
configured number of calendar days before
`AcademicTerm.advisingDeadline`. The default lead time is seven days and the
default IANA timezone is `Africa/Cairo`.

Eligible records are `StudentSchedule` entries for Advising students whose
status is `Draft` or `Ready for Student Review`. `Processed` schedules are
excluded. Advisor recipients are resolved only from the student's current
`advisor` reference and must have an active user account. An advisor's
`advisingStatus` does not exclude them if students still reference that account.
The existing advisor-removal workflow can mark membership `REMOVED` without
clearing student assignments; this leaves a removed-but-still-assigned data
inconsistency. FR-121 follows the current `Student.advisor` reference and does
not infer historical ownership or rewrite assignments. Each active Coordinator
receives the aggregate count of all eligible advising schedules for the term.
No schedule-level coordinator ownership is inferred. Messages include counts,
term and deadline only, never student names, IDs or academic details.

## Delivery and retries

`AdvisorDeadlineReminder` stores one record per `(academicTerm, recipientId)`.
The unique index prevents duplicate recipient-term reminders from overlapping
or repeated runs. In-app and email delivery have independent statuses. The
existing `createNotification` service receives the reminder document ID as its
`sourceEventId`, reusing the inbox's recipient-scoped unique index.

Email attempts use an atomic two-minute claim. Failures known to occur before
SMTP acceptance are retried with bounded exponential backoff. If SMTP acceptance
is ambiguous, or a worker stops while a claim is active, the email state becomes
`UNKNOWN`; the runner never resends it automatically. SMTP does not provide an
exactly-once guarantee. Review `UNKNOWN` deliveries manually before taking any
action.

Before each pending channel attempt, the runner reloads the term, recipient and
eligible schedule count. If the deadline changes before a channel is sent, the
reminder follows the new target date. A target date in the future is checked on
every poll and waits until that exact local date; a changed target date already
missed is skipped.
Already sent channels are never sent a second time. If no qualifying schedules
remain or the recipient is no longer active, pending channels are skipped.

## Configuration

Set these values in the private `server/.env`:

```text
FR121_REMINDER_LEAD_DAYS=7
FR121_TIME_ZONE=Africa/Cairo
```

The lead time must be a whole number from 1 to 365. The timezone must be a
valid IANA timezone. The runner also requires the existing SMTP settings
(`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, and
both or neither of `SMTP_USER` and `SMTP_PASSWORD`). It does not print
configuration values or provider errors.

## Index setup and scheduling

Before enabling the job, verify that the recipient-scoped notification index
from FR-119A is installed. If needed, run its existing setup from `server`:

```powershell
node scripts/migrateAdvisorAssignmentIndexes.js
```

Then run the FR-121 index setup against the intended application database:

```powershell
cd server
node scripts/migrateAdvisorDeadlineReminderIndexes.js
```

This creates indexes for the new reminder collection. The one-shot runner also
checks that the recipient-scoped notification index installed for FR-119A is
present before sending. If it is missing, apply the existing FR-119A index
setup as a separate, reviewed deployment step. Run index setup only after
reviewing `MONGO_URI`; it is not run by the API or reminder job.

The one-shot runner connects with Mongoose automatic collection and index
creation disabled. It only reads the installed indexes and fails with the
manual setup command when a required index is missing. Index creation belongs
to the explicit setup commands above.

Configure an external scheduler to invoke the one-shot runner periodically
during each local target-date window. For example, a task every 15 minutes
allows known delivery failures to retry without creating a second reminder.
The runner calculates the window using `FR121_TIME_ZONE`, independent of the
host timezone:

```powershell
cd server
npm run reminders:fr121
```

The runner disconnects from MongoDB before exiting. Exit code `0` means no
delivery failures or unknown outcomes; `2` means a channel failed or needs
manual review; `1` means configuration, database, or index setup failed. The
external scheduler should alert on nonzero exit codes. It must not run the
index setup command as part of each scheduled invocation.

If a target-date window is missed before any reminder record is created, no late
initial reminder is sent. Delivery retries belong to the original persisted
reminder and do not create a second reminder.
