# FR127: export filtered extra-hours financial records

Coordinator and Administrator: open Advising students → Financial records, choose
search/date/settlement-option/status filters, wait for the table to finish loading,
then choose Export CSV above the filters. The download includes all matching
records, not just the current DataTable page. Students and Advisors cannot export.

The button waits for the currently displayed filters and debounced search to finish
loading. It is disabled during export, after list errors, and when no records match.
The endpoint itself supports an empty result as a header-only CSV.

GET `/api/advising-students/extra-hours-financial-records/export` accepts the same
filters as the staff list and calls its existing listFinancialRecords service. The
route precedes the record-ID route. It has the same Coordinator/Administrator role
guard and returns an attachment with text/csv, UTF-8 BOM and no-store headers.

Columns: student ID, name, GUC email, request ID, academic term, amount, currency,
settlement option, status, transaction/deferred reference, record reference and
relevant date (ISO timestamp). Gateway/session secrets and internal evidence are
excluded. CSV fields are quoted, embedded quotes are doubled, and formula-like
text is prefixed with an apostrophe. The export only reads existing MongoDB data.

The shared API client supports Blob downloads while retaining its existing JSON
error handling, authentication and expired-session handling. CSV download failures
show safe messages and practical retry guidance.

## Manual checks

1. As Coordinator or Administrator, export the full financial-record list.
2. Search for a student or reference, then export. Verify only matching rows appear.
3. Combine dates, option and status filters; compare the CSV against all table pages.
4. Verify deferred OUTSTANDING rows are not represented as successful payments.
5. Verify names with commas/quotes/Unicode open correctly in a spreadsheet.
6. During loading or typing a new search, export must remain disabled until results
   match those controls. Empty/error results must not offer a misleading download.
7. Students, Advisors and unauthenticated calls must not access the endpoint.

From server:

```
node --test test/extraHoursFinancialExport.test.js test/financialExportClient.test.js test/extraHoursFinancialRecords.test.js
```

Tests use fixtures; no shared database records or payments are changed.
