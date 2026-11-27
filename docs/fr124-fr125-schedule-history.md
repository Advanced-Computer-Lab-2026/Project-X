# FR-124 and FR-125: Schedule History Filters and Search

The existing FR-123 global history page and selected-advising-student history
view accept the same optional query parameters:

| Parameter | Meaning |
| --- | --- |
| `action` | `Processed` or `Reopened`; omit it or use `All` for both. |
| `startDate` | Inclusive start calendar date in `YYYY-MM-DD`. |
| `endDate` | Inclusive end calendar date in `YYYY-MM-DD`. |
| `search` | Partial student ID, historical staff full name, or historical staff GUC email. |
| `page`, `pageSize` | Existing pagination parameters. |

Date boundaries use `Africa/Cairo`. The backend converts a selected start date
to the beginning of that Cairo calendar day and an end date to the beginning of
the following Cairo day, exclusive. This includes the entire selected end date
and handles timezone offset changes. Either date boundary may be supplied by
itself. Invalid dates, unsupported actions, repeated query values, and reversed
ranges return HTTP 400 with a field-level correction hint.

Filtering and search happen before pagination and total counting. Search uses
escaped, case-insensitive partial matching. Student IDs remain strings, and
staff matches use the `byName` and `byEmail` snapshots stored in each history
entry, so staff renames, removal, or deactivation do not erase old matches.
Global and selected-student endpoints retain their existing Coordinator and
Administrator authorization. No current User lookup is used to search past
staff history.

The implementation extends the existing `ScheduleHistory` page. Its current
table, pagination, loading/error states, selected-student return navigation,
and visual styles remain in place.

## FR-123 automatic extra-hours reopening (implementation interpretation)

The incoming extra-hours activation workflow can return a schedule from Ready
for Student Review to Draft after approved extra-hours courses are activated.
This system-initiated transition is represented as a `Reopened` history event.
That representation is an implementation interpretation for the incoming
workflow; it is not an additional rule stated in the official requirements.

The event records the actor name `System` and role `System`; it has no staff
GUC email, so the history view and CSV show `Not applicable`. When an applicable
processed version exists under the established FR-123 versioning rules, that
version is recorded. If no processing has ever succeeded, the version remains
absent and the view/export say `Not yet processed`. No version zero is stored,
and the next successful processing still receives version 1. Legacy events
whose information is genuinely missing keep the existing `Not recorded`
behavior. The persisted timestamp and automatic reopening reason remain
visible. System attribution is searchable by name, but `Not applicable` is not
stored or searched as an email address.
