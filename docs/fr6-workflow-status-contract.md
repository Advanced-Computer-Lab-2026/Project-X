# FR-6 workflow-status integration contract

**Purpose:** keep the Sprint 1 student directory owned by the User/Advisor team while allowing Scheduling, Advising, and Wallet modules to own the actions and records that determine a student's current workflow status.

## Ownership

- The directory API is a read-only projection. It displays `workflowStatus`, `blockingStep`, and `workflowUpdatedAt`; it does not let an Advisor or Coordinator edit these values directly.
- The module that performs a workflow action owns and persists that action and its timestamp. It must not ask the directory to write a status string back to the student record.
- A shared status service derives the current status from the owning modules' persisted state. `Student.workflowStatus` must not remain the authoritative source once those modules are integrated.
- Account activation/deactivation timestamps and unrelated profile edits must not be treated as workflow transitions.

## Sprint boundary

FR-6 is a Sprint 1 directory requirement. Its current status values also rely on actions delivered by other requirements:

- Sprint 1 sources include normal schedule-group assignment (FR-30) and advising draft/preference work (FR-57/58). The advising-student directory in FR-50/52 explicitly shows schedule status, blocking step, and last update time in Sprint 1.
- Sprint 2 adds normal swap transitions (FR-35–39), review-ready and processing/reopening transitions (FR-80–82), and approval/settlement transitions (FR-87–95). FR-59 explicitly says workflow status is calculated automatically from draft, approvals, settlement, and processing.
- For the current Sprint 1 implementation, do not implement or require the FR-35–39 swap transitions. Derive `Schedule Assigned` from the Sprint 1 assignment record and keep the directory ready to consume swap state when Sprint 2 is implemented.
- Establish the shared read contract now and calculate statuses from the Sprint 1 source records that exist. The FR-6 owner should not implement other modules' workflow actions.

## State supplied by each module

### Normal scheduling (Koks)

For each normal student, expose the current schedule assignment and latest swap state:

```js
{
  studentId,
  assignedSchedule: { groupId, status, updatedAt } | null,
  latestSwap: { status, createdAt, updatedAt, expiresAt } | null
}
```

Use persisted schedule/request records as the source. Map an assigned schedule to `Schedule Assigned`; map swap request states to `Swap Request Open`, `Swap Completed`, `Swap Withdrawn`, or `Swap Expired`. A completed/withdrawn/expired request must not be reported as open. The scheduling module must define and persist when expiry occurs (for example, a deadline job or an expiry check on reads); the directory must not infer expiry from a missing value.

### Current academic term selection

For FR-6, the user explicitly selects a target `academicTermId`. The Directory uses that ID to look up `StudentSchedule` for each student, matching both student ID and academic term. It does not infer a term from `termStart`/`termEnd`, and it does not fall back to the newest or first term. If no target is selected, the directory still shows the student list and independent type, Advisor, major, semester, standing, and account-status filters. Advising workflow status and its timestamp are omitted and the row asks for a target term. Workflow-status/blocker filters return `TARGET_TERM_REQUIRED`, because AcademicTerm has no authoritative current/active marker and stored student-wide values may be stale. The advising-student list endpoint rejects a missing or invalid selection.

FR-30 already accepts an explicit `academicTermId` and allows assignment before the term starts. Its assignment screen and the Directory must use the same shared client resolver and persisted selection key so the same explicit target is active in both places. No `StudentSchedule` schema change is needed for this selection rule.

### Advising schedule (Sho3eib and Shennawy)

For each advising student, expose:

```js
{
  studentId,
  schedule: { state, isComplete, hasBlockingValidationIssue, updatedAt } | null,
  pendingSlotChangeCount,
  approval: { state, updatedAt } | null,
  settlement: { state, updatedAt } | null,
  blockingStep
}
```

The module that accepts a draft, validates it, marks it review-ready, processes it, or reopens it owns the schedule state and action history. Slot-change requests and required approvals must be read from their own persisted records.

### Academic/payment decisions (Farid and the relevant request owner)

Expose the approval and settlement state of any requirement that blocks processing. A payment choice is `Awaiting Payment Choice` only after approval and before a payment/defer decision. A confirmed deferral is `Deferred to Next Installment`; a paid or confirmed deferred obligation is no longer awaiting a choice.

## Implemented advising derivation

`server/services/advisingWorkflowReadiness.js` is the shared read-only calculation used by the FR-6 term views, FR-81 processing guard, and FR-122 dashboard. It reads the selected term's schedule, pending slot changes, relevant approval records, and extra-hours settlement records, and reuses the FR-79 validation service. `Student.workflowStatus` is a legacy projection only; it is not evidence of current readiness or an unresolved request.

`Ready to Process` means the FR-81 processing gates currently pass. It is derived; it is not persisted as a schedule state or triggered by a new student confirmation action. The underlying `StudentSchedule.status` remains `Ready for Student Review` until processing succeeds, preserving student visibility and slot-change access.

The deterministic primary-status precedence is:

1. A persisted `Processed` schedule → `Processed`.
2. Pending slot changes on a review-ready schedule → `Change Request Pending`.
3. A required, schedule-dependent approval → `Pending Approval`.
4. A required, schedule-dependent extra-hours choice in `Unsettled`, `Pending`, `Failed`, or `Cancelled` state → `Awaiting Payment Choice`.
5. A Draft whose latest history action is reopening → `Reopened`; otherwise a Draft → `Draft`.
6. No term schedule → `Not Started`.
7. A review-ready schedule with current validation issues/incompleteness → `Ready for Student Review`, with those issues in its blocker details.
8. A complete, currently valid review-ready schedule with no required blockers → `Ready to Process`.

All applicable blockers are retained in `blockingReasons` and summarized in `blockingStep`; the primary status does not discard simultaneous blockers. A confirmed `Deferred` choice is resolved for FR-81 and its hours are active under FR-92. The deferred charge remains visible as an informational settlement/request record and is not described as a processing blocker.

An approval is considered required only where the current schedule depends on it: a pending mandatory-course removal matching a missing mandatory course, or an extra-hours request explicitly referenced by selected courses / matching selected courses that require hours beyond the student's allowance. Unrelated pending requests remain visible to FR-122 but do not automatically block processing. Legacy extra-hours records without a reliable course/schedule relationship are not guessed to be required; normal validation still blocks schedules exceeding currently active allowance.

FR-81 rechecks this same calculation inside its existing MongoDB transaction. Schedule review/process/reopen, generic advising-request create/withdraw/decision, slot-change submit/withdraw/decision, extra-hours create/decision, extra-hours settlement activation, and FR-102 extra-hours revocation/refund or deferred-charge cancellation increment the same internal `Student.workflowRevision` write fence in their transactions. Reversal increments once even if the visible workflow status is unchanged or owned by another workflow. A schedule-linked pending slot-change record whose student or term disagrees with its schedule is surfaced as an integrity blocker, not silently treated as unrelated. These writes cause overlapping transactions to conflict and retry/re-read rather than relying on snapshot reads alone. `$inc` initializes the field for legacy students; the field is a concurrency token, not a new business status.

## Specification items to resolve

1. FR-6 lists `Reopened`, while FR-82 stores the schedule itself as `Draft`. The displayed state is `Reopened` while the latest workflow history action is reopening, until the schedule is marked ready again.
2. FR-6 lists five Normal-student states but no initial state before a schedule is assigned. Decide whether the directory should show `Not Started` for that case or whether every Normal student must already have a schedule.
3. FR-38 lists `Expired`, but confirm how and when the swap request is persisted as expired after its deadline.
4. The deferred settlement decision remains visible on the extra-hours request record; when all FR-81 gates pass, the primary schedule status is `Ready to Process` and the future charge is informational rather than a processing blocker.

## Verification limits

Offline tests exercise readiness decisions and transactional write-fence behavior through mocks. The transaction retry/write-conflict behavior and query/index performance still require verification on an isolated replica-set integration target; no shared Atlas database was contacted for this change.

## Directory API contract

The `GET /api/admin/students` and `GET /api/admin/students/:id` responses require the selected `academicTermId` and should continue providing:

```js
{
  workflowStatus,  // derived; one of the FR-6 values
  blockingStep,    // current action/wait reason, or empty when none
  workflowUpdatedAt // latest relevant workflow transition time
}
```

The filters and facets must use the same derived values returned in the rows. Student details should include the same derived status and the underlying workflow action history. Search, filters, pagination, and student account status must not change workflow state.

## Test-data plan

- Do not edit the shared Atlas database to manufacture status cases.
- Use a dedicated local/test database or mocked repository snapshots and deterministic fixture data.
- For Sprint 1, include a Normal student with an assigned schedule and one with no assignment if that state is allowed, plus Advising students with no draft and an existing draft. Include only later workflow states after the owning Sprint 2 modules have landed.
- In Sprint 2, add Normal-student swap fixtures for Open, Completed, Withdrawn, and Expired, and Advising fixtures for review, pending requests/approvals, settlement, reopened, ready-to-process, and processed states.
- Assert that a saved workflow action changes the derived directory status, blocker, and workflow timestamp; assert that unrelated account/profile updates do not.
- Re-run the same tests against the real module persistence after the module branches are integrated.
