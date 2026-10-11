# Scheduling audit: FR 28–34

Date: 11 October 2026. Branch: `test/Final-v1`.

**Assessment: the basic architecture and happy path work, but the module is not ready for acceptance with the current data and validation gaps.** No application code or existing database records were changed during this audit.

## Scope and method

The reference was the Functional Requirements sheet in `University Scheduling System Requirements.xlsx`. Reviewed React scheduling screens, Express routes/controllers, Mongoose schemas, shared scheduling rules, offering update safeguards, and authentication. Connected read-only to the database configured in `server/.env`, with automatic collection/index creation disabled. Checked actual collections, indexes, templates, offering selections, and assignment snapshots.

For writes, used the installed MongoDB 8.2 server as an isolated single-node replica set, a separate database, and synthetic accounts. Ran the real Express application and its real authentication, Mongoose models, transaction implementation, and HTTP endpoints. Model/database operations were not mocked in these flow tests. Configuration and credentials were kept in a separate private `.env` file.

Browser permission was declined, so the interactive React flow was **not** executed. Frontend conclusions are based on source review and a successful production build. No alternate browser mechanism was used.

## Verified behavior

| Requirement | Real API result | Frontend implementation |
| --- | --- | --- |
| FR 28: create standard templates by major, semester and group | Two published groups created, HTTP 201 | Coordinator group form, course inclusion, selected sections and weekly preview |
| FR 29: update templates | Unassigned group updated, HTTP 200; revision advanced | Edit action for unassigned groups; assigned groups shown as locked |
| FR 30: assign/reassign normal students | Assignment HTTP 201; reassignment HTTP 200 | Eligible-student search, group selector and assignment/reassignment controls |
| FR 31: weekly schedule | Own schedule HTTP 200, three selected components; administrator read HTTP 200 | Seven-day calendar, course names/codes, times, locations and days off |
| FR 32: course credit hours and total | HTTP 200, correct course and total credits for configured data | Registered-course table and total |
| FR 33: selected course component details | HTTP 200 | Course selection displays assigned components |
| FR 34: matching destination schedules | HTTP 200; one correctly configured alternative group returned | Expandable destination groups and weekly calendars |

Other successful checks:

- Reassignment released all three old-group slot seats and claimed all three new-group seats; offering enrollment remained one.
- Two simultaneous requests for one remaining seat returned HTTP 201 and 409. Exactly one assignment was saved; course and selected-slot enrollment counts were one.
- Editing an assigned template returned HTTP 409.
- Scheduling mutation routes enforce Coordinator access. Student ownership and draft visibility are covered by the HTTP/controller tests.
- Required unique indexes exist in the configured database: offering per course/term, template name per term, template group per term/major/semester, template offering, and student schedule per student/term.
- Frontend production build passed.

## Findings

### 1. P1 — Published templates can contain courses without credit hours, then assignment fails with HTTP 500

Locations: `server/services/schedulingRules.js:25`, `server/controllers/schedulingController.js:214`, `server/models/StudentSchedule.js:18`, `client/src/scheduling/TemplateManager.jsx:188`.

`selectCourseSlots` copies `course.creditHours` without requiring a positive value. Template creation and the frontend save blocker do not reject missing credits. However, `StudentSchedule.courses.creditHours` is required, so assigning such a published template fails at save time.

Reproduction against the isolated real database: create a course with `creditHours: null`, valid component slots and a published group. Template creation returned **201**; assigning an eligible normal student returned **500** with a generic hint about MongoDB connectivity/transactions. No assignment or seat increment persisted, so rollback worked, but the message described the wrong remedy.

The configured database has **60 of 66 courses without positive credit hours**. Imported contact hours are intentionally distinct from credits, so they must not be substituted or guessed. This makes the missing-credit check a practical blocker, not merely hypothetical.

Recommended fix: require verified positive credit hours before publication/assignment; return a specific 400/409 with the affected course codes and a practical correction; add the same blocker to the form. Keep draft/catalog imports possible without inventing credits.

### 2. P1 — Completion validation does not enforce required course components

Locations: `server/models/StudentSchedule.js:26`, `server/services/schedulingRules.js:62`, `server/controllers/schedulingController.js:290`.

The schema hook calls `assertCompleteCourses`, which checks nonempty course slots and timetable clashes, but does not load the offering/course to require every lecture/tutorial/lab component and every meeting of the selected group. The reader repeats that same limited validation.

Real reproduction: a course requires lecture, tutorial and lab contact hours. A schedule with **only the lecture**, `complete: true`, no validation issues and `status: 'Ready for Student Review'` passed Mongoose validation and saved. The advising student's authenticated `/my/schedule` request returned **200** and displayed only `Lecture`. This violates FR 31's requirement to hide incomplete drafts.

Also, a processed snapshot with negative credit hours and no `processedAt` passed schema validation. Template assignment generates better records, but the shared schema/reader cannot safely rely on every future advising writer doing so.

Recommended fix: define one authoritative completion service that validates required courses/components against the correct term's offerings and selected groups before a schedule transitions to review-ready/processed. Use it across normal and advising writers; strengthen snapshot field validation. Verify mandatory academic courses through the owning advising rules rather than assuming any nonempty course list is complete.

### 3. P1 — Existing scheduling data does not satisfy the current reader/assignment contract

Locations: `server/controllers/schedulingController.js:36`, `server/controllers/schedulingController.js:275`, `docs/scheduling.md`.

Read-only checks of the configured database found:

- **Both stored student schedules lack `courses` snapshots** and explicit modern completion/status metadata. They cannot supply the processed schedule required by FR 31–33, and the reassignment safeguard prevents moving their seats without reconciliation.
- **Both published templates fail current selection rules.** One has group-3 metadata with incompatible selected section groups; the other has group-2 selection mismatches and lacks the two lab meetings required by the current CSEN704 validator.
- The third, legacy template has three offering links without selected slot IDs.
- **Five Open offerings have no usable complete start/end-time data or no slots.** Open status alone does not establish scheduling readiness.
- Two offerings have stored enrollment/slot counts that cannot be explained from the available course snapshots. Legacy enrollment may have another source; do not reset these counts to zero without investigating it.

These are data/migration problems in addition to code issues. The schema declarations and deployed unique indexes alone do not repair legacy documents or guarantee that published selections remain valid.

Recommended fix: back up and reconcile legacy assignments, actual selected slots and enrollment sources; populate snapshots and verified state only after validation. Revalidate the published templates and prevent invalid offerings/templates from being presented as ready. Do not guess existing selections or credit values.

### 4. P2 — Concurrent group creation bypasses the same-cohort course-set rule

Locations: `server/controllers/schedulingController.js:68`, `server/controllers/schedulingController.js:214`.

`assertSameCohortCourseSet` reads peer templates inside a transaction, but two concurrent creations write different documents. Neither writes a shared cohort record. Both transactions can observe no existing peer and commit incompatible course lists; the group uniqueness index does not prevent this.

Real reproduction: submit two groups for the same term/major/semester at the same time, selecting different courses. **Both returned 201 and persisted**, in three separate cohort trials.

Recommended fix: if this additional cohort invariant is intended, store the authoritative cohort course set on a shared document and update/validate it transactionally. A shared write is needed to serialize competing changes; another read-only peer check is insufficient.

### 5. P2 — FR 34 regression fixtures disagree with the current section-selection rule

Locations: `server/test/schedulingController.test.js:142`, `server/services/schedulingRules.js:38`.

Scheduling and profile tests: **41 passed, 3 failed, 44 total** after allowing localhost HTTP access. All remaining failures concern destination groups.

The fixtures reuse the group-1 lecture slot for templates labeled group 2 (and numerous other group numbers). The current validator requires matching section groups or universal `All` sections, so it silently excludes these invalid candidates. A correctly configured group-2 destination passed the isolated real API flow.

Recommended fix: confirm the intended group/section mapping, then align these fixtures with it. Preserve explicit cases for exact course-code equality, another major with common subjects, the current-group exclusion, missing slots and missing/extra courses. Do not remove valid selection checks just to make stale fixtures pass.

## Architecture assessment

The core follows the required MERN architecture: React sends HTTP/JSON through the shared API client; Express enforces authentication/authorization and validation; Mongoose accesses MongoDB. The frontend has no direct database access. Course offerings are referenced by templates, and student schedules hold selected snapshots. Transactions correctly protect the tested seat movement and final-seat race.

The remaining architectural weaknesses are the absent authoritative completion boundary for all schedule writers, missing serialization for the cross-document cohort invariant, and the gap between schema defaults and legacy data. The reader supports advising schedules, but no production advising schedule writer was found in the reviewed controllers; completing FR 31 for advising students depends on that integration supplying the validated shared schedule contract.

Additional design review: the frontend and backend infer meeting count as `contactHours / 2`. This does not validate the sum of actual meeting durations. Confirm the intended institutional period policy before treating this as a universal completeness rule.

## Acceptance recommendation

Resolve missing-credit feedback/validation and completion enforcement first, then reconcile the existing data, address cohort concurrency and update the regression fixtures. Re-run the real flow and complete a permitted browser test of Coordinator create/edit/assign/reassign and student calendar/course/destination views before acceptance.

Audit-only local services were stopped after testing. Existing app services were not stopped. Synthetic audit data and sanitized result files were retained outside the repository; no configured-database writes were performed.
