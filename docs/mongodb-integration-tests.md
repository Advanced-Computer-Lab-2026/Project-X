# MongoDB integration tests

The FR-119A and FR-121 integration tests use the existing application database
but create records with a fresh UUID for each test process. They never call
`dropDatabase()`, create indexes, or silently fall back to `MONGO_URI`.
`MONGO_URI` is read locally only to confirm the target Atlas host and determine
the application database name. `MONGO_TEST_URI` must be explicitly set and
target that same host and database; the user may set it to the existing
application URI in the current process. The fixtures verify the connected
database before writing.

Each fixture checks that its required unique indexes already exist and refuses
to create or alter indexes. Connection options disable Mongoose automatic
collection creation and index creation. If an index is absent, stop and arrange
the appropriate deployment setup separately; do not run a production migration
as part of these tests.

## Record-level isolation

Each run embeds its UUID into unique user/student email addresses, student IDs,
names, and the FR-121 term name. Related records use freshly generated ObjectId
references to those tagged users, students, and term. FR-119A activity events
also use UUID-prefixed idempotency keys. The fixtures preflight these identities
before inserting, scope FR-121 runner model adapters to the generated term,
users, student, and reminder records, and assert notification recipients and
references. Cleanup uses exact identity/reference filters for notifications,
activity events, reminders, schedules, students, users, and the term, and runs
from `finally` even when an assertion fails. Cleanup attempts all collections
and reports any failure; it never deletes by broad role/status or drops a
database.

These guards restrict the fixtures' own queries and cleanup filters to their
generated records. They do not create a MongoDB row-level security boundary:
the configured database user has the permissions granted by the application
URI and could access other records if test code were changed to issue broad
queries. Preserve the fixture scoping and review any changes before running
against the application database. Do not place the URI or credentials in
tracked files or logs.

The FR-119A test uses MongoDB transactions and requires a replica set or
`mongos`. FR-121 exercises concurrent runners and unique indexes and also
requires a replica set or `mongos`. Both tests inject mocked email delivery;
they never use SMTP.

## Running the tests

Set `MONGO_TEST_URI` explicitly in the current PowerShell process to the
existing application URI if using the existing credentials. Do not print the
URI or place credentials in `.env.example`, source files, or logs. The fixtures
parse MongoDB seed-list and SRV URIs without retaining credential fields, then
confirm the URI targets the configured application host and database.

From the `server` directory, run:

```powershell
node --test test/advisorAssignment.mongo.test.js test/advisorDeadlineReminders.mongo.test.js
```

Both tests can run together because their records have independent random run
identities. Remove the shell variable afterward. No migration is required or
run by this command.
