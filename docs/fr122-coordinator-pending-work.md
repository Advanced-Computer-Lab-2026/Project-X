# FR-122: Coordinator Pending-Work Dashboard

## Exact requirement

> View a pending-work dashboard showing every student's workflow status,
> blocking step and requests awaiting action, grouped by student type, request
> type and Advisor.

Business rule: “Statuses are system-derived from completed actions and cannot
be manually overwritten by an Advisor. The dashboard includes open and
completed normal-student group swaps and advising-student draft, review,
change-request, approval, settlement and processing states.”

Stakeholder: Coordinator. Dependency: FR-1. Sprint: 2. Marks: 2.

## Dashboard sections and APIs

The existing **Pending work** section remains term-scoped:

`GET /api/admin/pending-work?academicTermId=<id>&groupBy=studentType|requestType|advisor&page=1&pageSize=25`

It requires a valid academic term because schedule, swap, approval, and
settlement readiness is term-scoped. It includes every Normal and Advising
student, including students without a schedule, requests, or assigned Advisor.
Normal-student open/completed/withdrawn/expired swap states and all advising
schedule states continue to use their existing persisted workflows and the
shared authoritative readiness calculation. The controller continues to use
the existing swap-expiry service so overdue open swaps are persisted as
expired according to the same rule used by swap routes.

**Formal academic-year requests** is a separate section and endpoint:

`GET /api/admin/pending-work/formal-requests?academicYear=<YYYY-YYYY>&groupBy=studentType|requestType|advisor&page=1&pageSize=25`

Omitting `academicYear` selects all stored academic years. This section loads
without an academic-term selection and never maps an academic year to a term.
Its rows are formal submitted GraduationPlan records and pending
ExitExamRequest records only. It uses each record's persisted academicYear and
the student's current `Student.advisor` assignment. Missing student/Advisor
references are displayed as unavailable or unassigned, never inferred from
historical submitters. Draft or accepted plans and approved or rejected exit
exam requests are excluded. Private plan contents, reasons, eligibility
evidence, decisions and response notes are not selected or returned.

**Legacy requests for reconciliation** is a third, independent section:

`GET /api/admin/pending-work/legacy-reconciliation?groupBy=studentType|requestType|advisor&page=1&pageSize=25`

It shows pending generic Graduation Plan, Exit Exam, and Extra Hours
`AdvisingRequest` records that have no academic-term link. These records cannot
be assigned to a term or academic year without inventing a mapping, so they
appear once in this unscoped section instead of being repeated in term or
formal-year results. They are clearly marked as requiring administrative
reconciliation and are excluded from actionable request totals. Pending
generic requests with a real academic-term reference appear in the selected
term's separate legacy list. No historical record is mutated or guessed to be
a duplicate of a formal record.

All three endpoints allow only Coordinator and Administrator roles, following
the project's staff authorization conventions. Advisor and student roles are
denied. Filters are applied in database queries before totals and pagination.
Each section has independent filters, loading, error/retry, empty state,
pagination and totals. All support grouping by student type, request type and
current assigned Advisor, including an Unassigned Advisor group. Pagination
is applied to student rows in the term section and request rows in the two
reconciliation sections. Group totals are calculated over the full filtered
result before pagination. A student with multiple requests contributes once
to a group's distinct-student count and once per request to its request count.

## Term-scoped authoritative sources

| Data | Source and treatment |
| --- | --- |
| Normal-student swaps | `ScheduleSwapRequest` for the selected term; statuses remain governed by the swap workflow. Completed swaps are reflected for both participants. |
| Advising schedule state | `StudentSchedule`, workflow history, and the shared `advisingWorkflowReadiness` calculation used by schedule processing. Stored `Student.workflowStatus` is not trusted as authoritative. |
| Slot changes | Pending `AdvisingSlotChangeRequest` records scoped by student and term; each is actionable and listed. |
| Mandatory-course removal | Pending generic `AdvisingRequest` records of this type. These remain the only generic advising requests treated as actionable because the current staff decision route supports them. The shared readiness service decides whether a removal approval blocks processing. |
| Extra-hours decision and settlement | Dedicated `ExtraHoursRequest` records. Pending Coordinator decisions and required student payment choices are listed. Confirmed deferrals are informational and are not blockers. |
| Financial reversal | `ExtraHoursSettlement.reversalRequest.status: PENDING`, joined in batches to its associated `ExtraHoursRequest`. Settlement and request must agree on student and selected term. The row includes the settlement identity, request version, and request timestamp, but no payment details. It is a Coordinator action item and is not itself a schedule-processing blocker. Rejected, completed, non-active, or unlinked settlements are excluded. A rejected request resubmitted on the same settlement appears once with its current persisted requestVersion; old attempts are not presented as active requests. |

The financial-reversal query uses the persisted request state, not a paid,
deferred, refunded, or cancelled settlement status alone. It does not alter
FR-102 reversal behavior, FR-117 refund notifications, or FR-120 request
notifications.

The term response separates actionable `totalPendingRequests` from
`totalLegacyRecords`. Pending generic Graduation Plan, Exit Exam, and Extra
Hours records left by the older workflow are displayed as **Legacy records ·
administrative reconciliation** on the associated student row. They are not
presented as actionable requests and do not inflate actionable request counts.
Resolved generic records are not shown in that legacy-pending list. No records
are deleted, mutated, automatically deduplicated, or migrated. The dashboard
does not guess that a generic row duplicates a formal plan, exit-exam request,
or dedicated extra-hours request. A separate product/data-owner decision is
still needed for reconciling any old records and deciding whether to migrate
or close them. The existing shared FR-81 readiness guard may still treat a
term-linked legacy generic Extra Hours request as a blocker when its existing
course/allowance conditions match. It remains labeled as legacy reconciliation
here; this dashboard does not invent or expose an unsupported decision action.

## Readiness and privacy

`Ready to Process` is derived from the same complete schedule snapshot and
authoritative FR-81 checks used by the processing path. These include current
validation, relevant pending slot changes, required mandatory-removal and
extra-hours approvals, and unresolved payment choices. Confirmed deferral is
resolved. Unrelated requests and other-term records do not become blockers.
The dashboard does not introduce a student confirmation action or editable
status. The persisted schedule remains `Ready for Student Review` until the
existing processing transition succeeds.

Request projections contain only identifiers, request type/status, timestamps,
and fields needed to associate records. The formal section excludes private
plan assignment snapshots, exit-exam reasons/evidence, response notes, and
financial provider or wallet details. Existing student directory fields and
navigation behavior in the term section are unchanged.

## Verification limits

Offline tests cover the term dashboard, formal request selection and grouping,
financial-reversal association, term-linked and unscoped legacy visibility and
count separation, authorization, filters, pagination, safe projections, and
independent UI states. They use mocks and do not prove live MongoDB read performance,
transaction topology, deployed index availability, or production-data
consistency. No database connection or migration is part of this feature
change. Complete live verification only against an explicitly approved,
isolated disposable database; the shared application database must not be
used for integration fixtures.
