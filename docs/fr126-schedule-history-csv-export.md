# FR-126 — Schedule activity history export

FR-126 asks Coordinators and Administrators to export the schedule activity
history currently displayed in the FR-123/124/125 history views. The supported
format is CSV, as approved by the project owner. PDF and XLSX are not included.

## Behavior

- `GET /api/advising-schedule-history/export` exports the global advising
  schedule history.
- `GET /api/advising-schedule-history/students/:studentId/export` exports the
  selected Advising student's history. Student identifiers are resolved on the
  server and cannot be replaced by client-supplied history rows.
- Both routes use the same Coordinator/Administrator authentication and role
  guard as the existing history endpoints.
- The export applies the same action, date-range and student ID/staff name/GUC
  email search filters as the visible history view, including combined filters.
  Date boundaries use the existing inclusive Africa/Cairo calendar-day rules.
- Results retain the history view's descending event-time ordering and are
  streamed from the authoritative persisted schedule history across all pages;
  page and page-size parameters do not truncate the export.
- An empty match returns a valid CSV containing its header row.

The CSV columns are Student ID, Action, Schedule Version, Staff Full Name,
Staff GUC Email, Staff Role, Date and Time, and Reopening Reason. Historical
staff snapshot fields are exported as stored. The date/time column is formatted
in Africa/Cairo. Unknown legacy versions are labeled `Not recorded` and the
reopening reason is blank for non-reopening actions.

## CSV safety

Rows use standard quoted CSV escaping for quotes, commas and line breaks. A
UTF-8 BOM supports Unicode and Arabic in common spreadsheet applications.
Formula-leading cells are prefixed with an apostrophe to reduce spreadsheet
formula injection risk. Student IDs are written as their original string
values, including leading zeros; spreadsheet software may still apply its own
type conversion when a CSV is opened directly, so import the Student ID column
as text when preserving numeric-only identifiers in a spreadsheet is required.
The export uses fixed filenames, attachment headers and `Cache-Control: no-store`.

CSV as the selected format and exporting all matching pages are approved
implementation decisions; the FR-126 wording itself only says “Export the
displayed schedule activity history.”

## Manual verification

1. Sign in as a Coordinator or Administrator and open global Schedule Activity
   History.
2. Apply an action, date range and search (individually and in combination),
   then export. Compare rows with the filtered results and verify the export
   includes results beyond the current page.
3. Repeat from a selected Advising student's history and verify the file is
   limited to that student.
4. Verify unauthorized roles receive an authorization error, and check empty
   results, Arabic names, commas/quotes/newlines, formula-leading text and
   leading-zero student identifiers.
5. Confirm the file retains filters and pagination in the page after export.

Automated coverage uses mocked records and local HTTP only. It does not connect
to MongoDB or verify deployment data volume, browser-specific spreadsheet
behavior, or live database performance.
