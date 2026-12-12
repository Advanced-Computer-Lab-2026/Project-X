# Scheduling: FR28–39 and FR49

The Coordinator opens **Scheduling** to create or edit a standard group, select a major/semester and one lecture/tutorial/lab slot and room per course component, publish it and assign or reassign a normal student. Course section labels do not control selections. The existing offering status `Open` is the schedulable published state; Draft, Cancelled and Closed offerings cannot be used for new templates/assignments.

Students see their own course credits, selected course components and seven-day weekly calendar. Normal students have **My schedule** and **Swap destination groups** views. After selecting a term, the swap view lists other published, complete standard groups whose course-code set exactly matches their registered subjects. Students select one or more destination groups to submit a request. The request stores a snapshot of the processed schedule and group. Each student may have one open request across terms. An eligible student sees a request only when their current group is one of its selected destinations, the term matches, and both students still have complete processed schedules with the same course-code set. The requester’s identity is omitted. Completing a request exchanges both complete group assignments and all selected course slots in one MongoDB transaction. Withdrawing is limited to the owner’s open request. Requests are persisted as `Expired` when a swap read or action observes that the term’s swap deadline has passed. The print button re-fetches the processed schedule before opening the browser print dialog. Choose **Save as PDF** to download. Advisors may inspect advising students. Coordinators and Administrators can inspect both student types. Only Coordinators mutate standard schedules.

## Manual FR34 test

1. Open `http://localhost:5175/` and sign in with an existing Normal Student test account that has a processed standard schedule.
2. Open **Scheduling** from the navigation menu, then select **Swap destination groups**.
3. Select the academic term for the test student's assignment. The term selector starts blank.
4. Check the current group and registered subjects against **My schedule**. Find a different published group in the same term with exactly those subjects.
5. Choose **View weekly schedule** for that group. Check the course codes, components, days, times and rooms in the calendar against the saved template selections.
6. The current group, draft groups, groups from other terms, groups with additional or missing subjects, and groups with incomplete or clashing timetables must not be listed. A term with no match shows an explicit empty state. A failed request shows an error and **Retry**.

The matching rule uses the student's saved subjects for the selected term. Coordinator edits may change which groups match.

## Whole-schedule swaps (FR35–39)

- `ScheduleSwapRequest` preserves the requester, term, source processed-schedule ID, current group snapshot, complete current course/slot snapshot, selected destination group snapshots and lifecycle timestamps.
- Lifecycle values are `Open`, `Completed`, `Withdrawn` and `Expired`. A partial unique index permits at most one `Open` request per requester.
- FR-35 accepts only current FR-34 destinations and always copies the current group and schedule from the student’s processed record; the client cannot supply or edit that snapshot.
- FR-36 filters by the viewer’s current group and term, and rechecks the requester’s current schedule before returning a request. Requester identity and student IDs are not part of this response.
- FR-37 revalidates the deadline, request state, desired-group membership, term, both processed schedules, exact course-code set and the stored source group. It then swaps the two `StudentSchedule` group/course snapshots and completes the request in one MongoDB transaction. Section seat counters remain unchanged because one student leaves each selected section as the other enters it. Selected offering/slot references are checked before commit. The conditional request-state update means only one completion can commit.
- FR-38 shows requests the student submitted and requests they completed, with the saved schedule, original group, desired groups, result group and status. Both participants can see a completed swap in their own history. History loads independently of the destination and eligible request lists.
- FR-39 changes only an owner’s `Open` request to `Withdrawn`. After the deadline, the request is persisted as `Expired` and withdrawal is rejected.
- The workbook lists FR-39 dependencies `16, 32, 79`. FR-16 supplies the deadline and FR-32 the student’s registered-course context. FR-79 concerns staff review of advising-draft validation issues and appears unrelated; confirm that dependency with the requirements owner.

### Manual FR35–39 walkthrough

Use existing Normal Student test accounts from the MongoDB database configured in `server/.env`. For the completion race, choose requester A and two potential completers B and C in a different published group. B and C can share a group. All three need complete processed schedules for the same term and the same registered course codes. Check that the term's swap deadline is still in the future. Sign in using separate browser profiles and open **Scheduling → Swap destination groups** for that term.

| Requirement | Test and expected result |
| --- | --- |
| FR-35 | As A, confirm the current group and every selected slot are read-only. Select the destination group for B and C. If they are in different groups, select both. Submit and confirm **My swap requests** shows `Open` with the selected destinations. A second submission should be rejected. |
| FR-36 | As B and C, check **Requests you can complete** for A's current group, every slot and the desired groups. The request omits A's name, email and student ID. A student in a group outside the selection or with a different registered course set should see no request. |
| FR-37 | Click **Complete whole-schedule swap** from B and C's sessions as close together as possible. Exactly one should succeed. Refresh **My schedule** for all three. A and the winner exchange groups and every slot and keep their registered subjects. The other student retains their group and slots. Compare each offering's and slot's `enrolledCount` before and after. |
| FR-38 | Refresh **My swap requests** for A and the winner. Both should see `Completed` with the original group, the desired groups and the group they moved into. **View saved schedule** shows A's original schedule after the exchange. The third student's history should omit that swap. |
| FR-39 | As A, submit a new request and click **Withdraw request**. Confirm `Withdrawn` appears in history, the button disappears and eligible students no longer see it after refresh. Use a disposable test term for expiry. Submit a request and set **Whole-schedule swap deadline** to a past date as an Administrator. Refresh to confirm `Expired`. Completion, withdrawal and new submissions should be rejected by the API after the deadline. |

## Database contract

- `scheduletemplates`: existing term/name/description plus `major`, `semester`, `groupNumber`, `published`, `revision`.
- `scheduletemplateofferings`: an offering reference plus `slotIds` selecting one slot and room per component.
- `studentschedules`: one record per student/term, containing selected course/slot snapshots, `status`, `complete`, `validationIssues`, optional standard `template`/`groupNumber` and `processedAt`.
- Course and slot enrollment counters move in the same MongoDB transaction as assignments. Atlas/replica-set transactions are required; there is no unsafe standalone fallback. Final-seat contention must be exercised against a test replica set before deployment.
- Assigned templates remain editable. Existing processed student schedules keep their snapshots until reassigned; new assignments use the edited template. Offering slots with enrolled students cannot change their schedule fields. Optimistic concurrency protects offering saves from overwriting concurrent seat claims.

## Three-student swap circles

Courses store `curriculumTiming` as `Fixed` (the default) or `Flexible`. Listed placements describe availability for flexible courses, so they are shown in curriculum options without being required in every group's semester timetable. Existing prerequisite checks still read `Course.prerequisites`; they are not bypassed by flexible timing. Flexible courses may be offered in any term, subject to a published offering. The confirmed progression is German 1 → 2 → 3 → 4 and AS → SM → CPS → RPW, with direct entry at AS. AE is excluded as requested. `node server/scripts/syncFlexibleCurriculum.js` previews metadata changes for the existing imported courses; add `--apply` to save only their timing and prerequisite fields transactionally. No timetable, credit hours, account, or course placement is changed by this command.

Normal students can open **Scheduling → Swap destination groups → Swap circles**. The existing swap screen also includes an **Explore swap circles** callout. Circles use the existing panels, tab styles, calendar, notifications, and term selector.

1. Each of three students submits an ordinary whole-schedule request and selects their desired destination groups. Every open request is automatically eligible for three-student circle matching; there is no opt-in switch.
2. The **Swap circles** page checks automatically every 20 seconds while open; a participant can also choose **Check for a circle now**. The server searches open requests for three distinct students/groups in the selected term with the same registered subjects and offerings, whose requested destinations form a closed cycle. Student accounts, groups, requests, and actual timetables come from MongoDB; no named participants or specific group numbers are coded into matching.
3. All three receive a notification. The circle shows anonymous group movements, each student's own destination timetable, and the shared confirmation count. Other students' identities and timetables are omitted from the response. Pending circles refresh every 15 seconds and have a manual refresh button.
4. Each participant reviews and accepts. Until all three accept, schedules remain unchanged. The final acceptance rotates all three complete schedule snapshots and closes all three requests in one MongoDB transaction; seat totals are preserved. Completion notifications open the circle's term automatically.
5. A proposal reserves its three requests for up to ten minutes, bounded by the term's existing swap deadline. Direct swaps cannot use reserved requests or move a reserved participant. A decline, withdrawal, changed timetable, inactive account, missing section, or expiry closes the proposal without exchanging schedules. Decline/timeout releases the original requests while the term remains open. To stop future matching, disable circles in **My requests**.

Storage: `ScheduleSwapRequest` stores reservation and completed-circle references. `ScheduleSwapCircle` stores participants, original/destination snapshots, fingerprints, individual confirmations and lifecycle history. Existing open requests are eligible even if they contain a legacy opt-in field. APIs remain authenticated, restricted to Normal Students, and participant scoped.

For a presentation, use three existing accounts with complete schedules in three different groups, with the same subjects. Set desired destinations to form a circle (A wants B's group, B wants C's, C wants A's). Open **Swap circles** to have the page check for a compatible proposal while it remains open, or choose **Check for a circle now**. All three students must accept before the schedules move. You can log out and back in sequentially on one laptop; all confirmations persist in MongoDB. Check **My schedule** for each account afterward. This requires actual eligible requests; no demonstration exchange is preloaded.

Automated validation: `node --test server/test/scheduleSwapCircles.test.js testing/notification-navigation.test.cjs`; with Playwright, also `node --test testing/swap-circles.browser.test.cjs`. The MongoDB lifecycle suite is `server/test/scheduleSwapCircles.mongo.test.js`. It runs only with `MONGO_CIRCLES_TEST_URI` and a uniquely generated `MONGO_CIRCLES_TEST_DATABASE` matching `px_circles_test_` followed by 16 random hexadecimal characters. It explicitly selects and removes only that disposable database. It covers simultaneous proposal/acceptance, authorization, exact schedule rotation, unchanged seats, decline/withdrawal, direct-swap exclusion, changed timetables, expiry, and rollback when MongoDB rejects the second of three schedule assignments. This requires a transaction-capable MongoDB deployment and permission to create the disposable database.

## Advising integration

The advising schedule writer must use the shared `StudentSchedule` model for the correct term. Fill `courses` with offering IDs, code, name, credits and selected slots (`slotId`, type, group, day, period, start/end times, location). Reuse `assertCompleteCourses` and `selectCourseSlots` in `server/services/schedulingRules.js` in addition to the advising module's academic/approval rules. Reserve/release seats transactionally in the owning advising workflow.

Set `complete: true` only after all mandatory courses/components and academic validations pass. Use `Draft`, `Ready for Student Review` or `Processed` on this read model. An incomplete draft is visible to staff but never the student. Review-ready schedules may be viewed but not printed. A processed schedule may be viewed and printed. The broader advising workflow/approvals remain owned by the advising module; these screens do not invent or bypass those approvals. A student's legacy `workflowStatus` string alone does not make a schedule visible.

## Schedule processing history (FR-123)

The shared `StudentSchedule.workflowHistory` records review-ready, processing and reopening actions. FR-123 versions are separate from Mongoose `__v`: the first tracked processing is version 1, reopening records the currently processed version, and the next successful processing advances it. The schedule version and history entry are written in the same MongoDB transaction as the status change. A retry that observes a schedule already processed or reopened is rejected by the existing state checks.

`GET /api/advising-schedule-history?page=1&pageSize=25` returns a paginated global history of advising-student processing and reopening actions. `GET /api/advising-schedule-history/students/:studentId?page=1&pageSize=25` returns the same history for one advising student. Both require an authenticated Coordinator or Administrator. Legacy history is not rewritten; an action's version is derived from its ordered process/reopen history only when unambiguous, otherwise the API returns `scheduleVersion: null` and the UI displays “Not recorded.”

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

Run `node --test "server/test/scheduling*.test.js" server/test/scheduleSwap.test.js server/test/profile*.test.js` and `npm --prefix client run build`. The server tests cover HTTP role restrictions, destination matching, swap submission, anonymity, the exchanged slot snapshots, history, withdrawal, expiry and the profile status labels. With Playwright installed, run `node --test testing/swap-destinations.browser.test.cjs` for the browser walkthrough with a fixture API. Set `PROJECT_X_PLAYWRIGHT_PATH` if Playwright is installed outside the project and `PROJECT_X_BROWSER_CHANNEL=chrome` to use an installed Chrome. Use the live test above to verify MongoDB's transaction behavior under simultaneous completions.

The focused scheduling tests, production frontend build and Chrome swap walkthrough passed. The Chrome test uses a fixture API. The demo script ran in preview mode, so concurrent completion against a MongoDB replica set remains a manual verification step.
