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

For FR-6, the user explicitly selects a target `academicTermId`. The Directory uses that ID to look up `StudentSchedule` for each student, matching both student ID and academic term. It does not infer a term from `termStart`/`termEnd`, and it does not fall back to the newest or first term. If no target is selected, the UI prompts the user to choose one and the API rejects a missing or invalid selection.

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

## Suggested advising derivation

This is an integration proposal to confirm with the module owners; source requirements remain the authority:

1. No schedule/draft yet → `Not Started`.
2. Incomplete draft or blocking validation issue → `Draft`.
3. Reopened schedule → see the open specification issue below.
4. One or more pending slot-change requests → `Change Request Pending`.
5. A required approval is pending → `Pending Approval`.
6. Approved extra-hours request still needs a pay/defer choice → `Awaiting Payment Choice`.
7. A newly confirmed defer decision → `Deferred to Next Installment` until the next workflow action makes the schedule processable.
8. A complete, valid schedule with all changes, approvals, and settlement decisions resolved → `Ready to Process`.
9. A completed valid schedule explicitly made visible to the student for review → `Ready for Student Review`.
10. Final processing action → `Processed`.

The owners must agree the transition ordering for simultaneous conditions and whether `Ready for Student Review` remains the displayed status while an approved extra-hours decision is being settled. They should also supply the exact `blockingStep` and timestamp for the active blocker/state.

## Specification items to resolve

1. FR-6 lists `Reopened`, but FR-82 says reopening returns the schedule to `Draft`. Decide whether `Reopened` is a temporary displayed state or an audit action while the current status is immediately `Draft`.
   **Implemented (FR-82 owner, Nov 2026):** both. The schedule's own `status` becomes `Draft` (FR-82), and the displayed workflow status is `Reopened` while that Draft's latest `workflowHistory` action is `Reopened`, until it is marked Ready for Student Review again (FR-6). The blocking step is the normal Draft one. It is derived per term in `server/services/advisingStatus.js`; a stored `Student.workflowStatus` of `Reopened` or `Change Request Pending` is ignored (the latter is derived from Pending `AdvisingSlotChangeRequest` records). Approval and payment statuses still come from the stored value until their modules (FR-64–69, FR-83–95) persist their own records.
2. FR-6 lists five Normal-student states but no initial state before a schedule is assigned. Decide whether the directory should show `Not Started` for that case or whether every Normal student must already have a schedule.
3. FR-38 lists `Expired`, but confirm how and when the swap request is persisted as expired after its deadline.
4. Confirm whether `Deferred to Next Installment` is displayed until the schedule is processed or only until the defer action completes.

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
