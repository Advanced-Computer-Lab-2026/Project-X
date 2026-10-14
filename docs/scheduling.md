# Scheduling: FR28–34 and FR49

The Coordinator opens **Scheduling** to create or edit a standard group, select a major/semester and one lecture/tutorial/lab slot and room per course component, publish it and assign or reassign a normal student. Course section labels do not control selections. The existing offering status `Open` is the schedulable published state; Draft, Cancelled and Closed offerings cannot be used for new templates/assignments.

Students see their own course credits, selected course components and seven-day weekly calendar. Normal students have **My schedule** and **Swap destination groups** views. After selecting a term, the destination view lists other published, complete standard groups whose course-code set exactly matches their registered subjects. It does not restrict matching groups to the student's major, require spare capacity merely to view a timetable, or execute a swap. Each group's **View weekly schedule** button opens its complete calendar and lecture/tutorial/lab table, including days, times and rooms. The print button re-fetches the processed schedule before opening the browser print dialog; choose Save as PDF to download. Advisors may inspect advising students. Coordinators and Administrators can inspect both student types; only Coordinators mutate standard schedules.

## Manual FR34 test

1. Open `http://localhost:5175/` and sign in as Normal Student `syn.cs.s7.n3@student.guc.edu.eg` (student ID `90-10703`) using that account's existing password.
2. Open **My schedule** from the navigation menu, then select **Swap destination groups**.
3. Select **TEST ONLY - FR28-34 Schedule Validation 2027**. No academic term is selected by default.
4. The student is currently assigned to Group 2. Group **3**, named **cs whatever**, is an eligible destination with the same five subjects: `CSEN701`, `CSEN702`, `CSEN703`, `CSEN704`, `DMET 502`.
5. Choose **View weekly schedule** for Group 3. Check its five-period weekly calendar and the complete component table (15 selected slots in the audited test data).
6. The current group, draft groups, groups from other terms, groups with additional or missing subjects, and groups with incomplete or clashing timetables must not be listed. A term with no match shows an explicit empty state. A failed request shows an error and **Retry**.

This test data was audited without changing accounts, assignments or database records. Later Coordinator edits may change which groups match; the matching rule uses the student's saved subjects for the selected term.

## Database contract

- `scheduletemplates`: existing term/name/description plus `major`, `semester`, `groupNumber`, `published`, `revision`.
- `scheduletemplateofferings`: an offering reference plus `slotIds` selecting one slot and room per component.
- `studentschedules`: one record per student/term, containing selected course/slot snapshots, `status`, `complete`, `validationIssues`, optional standard `template`/`groupNumber` and `processedAt`.
- Course and slot enrollment counters move in the same MongoDB transaction as assignments. Atlas/replica-set transactions are required; there is no unsafe standalone fallback. Final-seat contention must be exercised against a test replica set before deployment.
- Assigned templates remain editable. Existing processed student schedules keep their snapshots until reassigned; new assignments use the edited template. Offering slots with enrolled students cannot change their schedule fields. Optimistic concurrency protects offering saves from overwriting concurrent seat claims.

## Advising integration

The advising schedule writer must use the shared `StudentSchedule` model for the correct term. Fill `courses` with offering IDs, code, name, credits and selected slots (`slotId`, type, group, day, period, start/end times, location). Reuse `assertCompleteCourses` and `selectCourseSlots` in `server/services/schedulingRules.js` in addition to the advising module's academic/approval rules. Reserve/release seats transactionally in the owning advising workflow.

Set `complete: true` only after all mandatory courses/components and academic validations pass. Use `Draft`, `Ready for Student Review` or `Processed` on this read model. An incomplete draft is visible to staff but never the student. Review-ready schedules may be viewed but not printed. A processed schedule may be viewed and printed. The broader advising workflow/approvals remain owned by the advising module; these screens do not invent or bypass those approvals. A student's legacy `workflowStatus` string alone does not make a schedule visible.

## Existing data

Do not guess slot selections from legacy whole-offering references. Legacy templates appear as drafts needing major/semester/group/slot review. Legacy student assignments without selected snapshots cannot be displayed as processed or reassigned until their slot selections and counters are reconciled. Back up and audit those records, select the actual groups, populate snapshots and reconcile counters in a dedicated migration before setting complete/Processed. This implementation does not automatically rewrite existing Atlas data.

The new group index is unique on term/major/semester/group number and applies only to records with those fields. Review existing indexes and data before deployment. No secrets belong in this document or source code.

## Demo setup (not run automatically)

1. Restore MongoDB access. Use a test database first.
2. Set `SCHEDULING_DEMO_PASSWORD` (12+ characters) in `server/.env` along with `MONGO_URI`. Use an existing Coordinator account for administration.
3. From repository root: `node server/scripts/seedSchedulingDemo.js` prints the plan without connecting.
4. After reviewing it: `node server/scripts/seedSchedulingDemo.js --apply` creates an isolated named demo term, two demo courses, three groups and five synthetic student accounts in one transaction. It creates required indexes first. It does not delete or overwrite existing data; an existing demo term causes a no-op.
5. Select **Scheduling Demo - FR28-34-49** in the UI. Accounts are `scheduling.demo.normal1@student.guc.edu.eg`, `scheduling.demo.normal2@student.guc.edu.eg`, `scheduling.demo.advising-draft@student.guc.edu.eg`, `scheduling.demo.advising-review@student.guc.edu.eg`, and `scheduling.demo.advising-processed@student.guc.edu.eg`. Password is the value you set locally.

Groups 1/2 share subjects, group 3 has fewer subjects and must not appear as a swap destination. The advising examples demonstrate visibility only, not approval processing. Re-running does not reset demo actions. Do not use demo records as the official CS/DMET curriculum.

## Validation

Run `node --test "server/test/scheduling*.test.js"` and `npm --prefix client run build`. Mocked tests cover real HTTP authentication/authorization, ownership, visibility, selected slots, exact subject matching, assignment, capacity rejection and protection of assigned offering slots. They do not prove Atlas transactions or concurrent final-seat behavior. Before accepting the feature, exercise assignment/reassignment and a concurrent final-seat race in a separate test database, inspect saved counters, verify print layout, and confirm the advising writer supplies the contract above.

Implementation verification: 32 scheduling tests passed, production frontend build passed, and synthetic-data headless browser checks passed for desktop/mobile calendars, course selection, destination calendars and Coordinator template creation. Print CSS was visually inspected. The broader suite also exposed three failures in unchanged API-message/advisor-email tests. No Atlas records were written and the demo script was run in preview mode only.
