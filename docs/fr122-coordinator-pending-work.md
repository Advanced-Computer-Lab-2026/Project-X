# FR-122: Coordinator Pending-Work Dashboard

## Requirement scope

The official workbook defines FR-122 as a Coordinator view of every student's
workflow status, blocking step, and requests awaiting action, grouped by student
type, request type, and assigned Advisor. The dashboard status is system-derived
and cannot be manually overwritten by an Advisor. The FR-6 vocabulary includes
Normal-student schedule/swap states and Advising-student draft, review,
change-request, approval, settlement, and processing states.

## API

`GET /api/admin/pending-work?academicTermId=<id>&groupBy=studentType|requestType|advisor&page=1&pageSize=25`

The term is required because schedules and workflow requests are term-scoped.
`groupBy` defaults to `studentType`; page size is limited to 100. Only
Coordinator and Administrator roles may use this endpoint. It reads workflow
records and persists overdue swap expiry using the existing swap workflow.
Invalid
terms, groupings, and pagination return a structured error with a next step.

The response includes the selected term, a paginated set of grouped student
rows, full-result group counts, total student count, and total currently
actionable/request-state records. For `requestType` grouping, a student appears
in each applicable request-type group, while group counts count distinct
students and requests separately. Pagination is over the unique student result
set; grouping counts are calculated before pagination.

## Authoritative sources and status derivation

| Student type / state | Persisted source | Dashboard status and blocker |
| --- | --- | --- |
| Normal, open swap | `ScheduleSwapRequest` for the selected term, requester | `Swap Request Open`; waiting for an eligible student to complete the swap; open request is listed until the request itself is closed. |
| Normal, completed swap | `ScheduleSwapRequest`, requester and `completedBy` | `Swap Completed` for both participants, unless a later schedule update supersedes it. |
| Normal, withdrawn/expired swap | `ScheduleSwapRequest`, requester | `Swap Withdrawn` / `Swap Expired`, unless a later schedule assignment supersedes it. |
| Normal, schedule assigned | `StudentSchedule` for the selected term | `Schedule Assigned`. |
| Normal, no schedule or swap | No term schedule/swap record | `Not Started`; blocker says the term schedule is awaiting assignment. |
| Advising, draft/review/processed/reopened | `StudentSchedule` plus `workflowHistory`, through existing `deriveStudentWorkflow` | Existing FR-59/FR-80–82 derivation; draft blocker uses course/validation state; review waits for processing; processed has no blocker; reopened uses the recorded transition. |
| Advising, slot change pending | `AdvisingSlotChangeRequest` | `Change Request Pending` when the schedule is ready for review; blocker includes the pending count. Each request is listed. |
| Advising, approval pending | Pending `AdvisingRequest` and `ExtraHoursRequest` decision records | `Pending Approval`; blocker names every pending approval category. Multiple requests remain individually visible. |
| Advising, settlement choice/pending payment | Approved `ExtraHoursRequest` with `Unsettled`, `Pending`, `Failed`, or `Cancelled` settlement state | `Awaiting Payment Choice`; blocker describes the student's payment/deferral step. |
| Advising, confirmed deferral | Approved `ExtraHoursRequest` with `Deferred` state | `Deferred to Next Installment`; blocker describes the next installment. |
| Advising, ready to process | No authoritative transition is currently persisted. `Ready to Process` appears in the Student enum and demo seed only; no workflow action records a student's completion of review. | Unsupported until the FR-80/FR-81 workflow owner defines and persists the review-complete/ready-to-process transition. The dashboard must not infer it from a stale `Student.workflowStatus`. |
| Advising, no term schedule/request | No qualifying term records | `Not Started`; blocker says to create the draft schedule. |

The controller loads students once, then performs a fixed set of batched reads
for the selected term's schedules, swaps, slot-change requests, advising
requests, extra-hours requests, and referenced Advisors. It does not expose GPA,
standing, private notes, response notes, or payment details. Student name,
GUC email, ID, type, major, semester, current Advisor, status, blocker, pending
request type/status, and last update are shown for the FR-6 dashboard.

## Request categories included

- Open whole-schedule group swaps; completed, withdrawn, and expired swap
  states remain reflected in Normal-student statuses.
- Pending slot-change requests.
- Pending mandatory-course-removal, extra-hours, exit-exam, and graduation-plan
  requests recorded by the existing advising-request workflow.
- Pending Coordinator extra-hours decisions and approved extra-hours settlement
  choices, including confirmed deferrals.

The current branch has no separate financial-reversal request model or pending
reversal workflow. FR-122's business rule names approval and settlement states,
not a reversal-request state; the existing refund/cancel settlement values are
terminal outcomes, not requests awaiting action. FR-120 separately requires a
financial-reversal request that needs Coordinator action. If that workflow is
added, it must be surfaced here as an awaiting-action category using its own
authoritative record; the dashboard does not invent that record or treat a
completed `Refunded` value as pending work.

FR-6 also names `Ready to Process`, but the current schedule workflow persists
only `Ready for Student Review`, `Processed`, and `Reopened` transitions. Its
process operation checks that the schedule is review-ready, has no pending
slot-change request, has no recognized unresolved `Student.workflowStatus`,
and passes validation. It does not persist a student review-completion action,
and its unresolved-status check does not query the generic `AdvisingRequest`
or `ExtraHoursRequest` records directly. Therefore those checks are not enough
to prove that a student completed review or that every authoritative request
has been resolved. The dashboard does not promote a schedule to `Ready to
Process` based on them. The FR-80/FR-81 owner must define and persist the
missing transition and align processing eligibility with the authoritative
request records before this status can be represented accurately.

Graduation-plan and exit-exam rows on this branch come from actual pending
`AdvisingRequest` records created by the existing generic advising-request
controller. The dedicated `GraduationPlan` and `ExitExamRequest` workflows
available on `origin/graduation-plans` are separate sources and are not queried
by this branch's dashboard; that branch must be integrated before its dedicated
request records can be included.

Before returning dashboard rows, the endpoint invokes the scheduling module's
shared persisted swap-expiry service for the selected term. The GET therefore
has this bounded domain-state side effect: expired requests are marked
`Expired` using the same deadline rule as the swap routes. The dashboard does
not calculate or persist a competing expiry rule itself.

## Verification limits

Offline tests cover state derivation, Normal swap participants, Advising
statuses and blockers, multiple requests, unassigned Advisors, grouping totals,
pagination, term filters, and route authorization. No live MongoDB integration
test is run as part of this feature verification; persistence behavior is read
only and uses the existing models. The shared project database was not
contacted.
