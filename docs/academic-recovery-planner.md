# Intelligent Academic Recovery Planner

## Experience

An Advising Student opens **Recovery planner** from their academic record. The page summarizes failed, unattended, and other outstanding curriculum courses; shows outstanding prerequisite dependencies; compares three deterministic pathways; displays course placements by configured term and allowed hours; and offers a hypothetical standing check using the approved GPA threshold. Recommendations remain private until the student shares one with the currently assigned Advisor.

The Advisor opens **Recovery plan reviews** from an advising student record. The inbox includes only recommendations shared by students currently assigned to that Advisor. Coordinators can review the shared plans across the advising population. Review feedback is returned to the student's notification inbox.

## Planner rules

- Course completion and prerequisite logic follow the current graduation-history rule: any recorded passed attempt counts as completed.
- An outstanding course can be placed only in a configured future Winter, Spring, or Summer term with an Open course offering, remaining capacity, and a permitted curriculum season.
- Prerequisites must be complete already or placed in an earlier term.
- Each term's limit reuses the existing graduation planner's allowance from the student's current record. The planner does not assume how semester progression or future standing changes that limit.
- Search is deterministic and bounded to 12 configured terms and 30,000 candidate states per strategy. If a complete valid path is found before the bound, it can be shown and saved, but the UI marks its optimization as unconfirmed. If no path was found, a search-limit result is inconclusive and is never presented as proof that no path exists. A bounded search also reports a safe partial recommendation when it can place at least one course and explains each unresolved course.
- Fastest completion minimizes the number of configured terms first. Balanced recovery minimizes term count and then smooths loads. Lighter term loads prioritizes a lower maximum term load and may take longer. These are deterministic heuristics, not proof of a globally optimal pathway; none is a GPA optimization.
- Hypothetical standing uses the existing 3.70 rule against a GPA entered by the user. The system cannot derive a projected GPA from hypothetical course grades.
- A semester pathway does not reserve seats or validate schedule-slot clashes. Advisors must confirm live availability and timetable details before using a recommendation in formal planning.
- Courses already in a configured future schedule are displayed separately, consume that term's allowance, and are not assumed passed or assigned a second time. A prerequisite that is merely scheduled remains unresolved until a passing history record exists.
- Recommendations do not change transcripts, GPA, official standing, schedules, financial records, or submitted/accepted graduation plans. A saved recommendation records a fingerprint of the academic sources used; sharing is blocked if those sources have changed or cannot be verified. Only a student's own private Draft recommendation can be deleted.

## Data limitations

The project has no approved grade-to-point mapping, credit-weighted GPA formula, or repeated-course GPA policy. Until Academic Services supplies these rules, grade-based GPA projections and a GPA-maximizing strategy must remain unavailable. If a later failed/unattended attempt follows a passed attempt, the planner follows today's graduation rule and surfaces the mismatch for review.

Course placement, credit hours, prerequisites, term dates, eligibility, and offering status/capacity are read from the existing MongoDB collections. Missing course data, hours, prerequisites, or future terms are surfaced as limitations and block a confirmed path where needed.

## Persistence and authorization

`AcademicRecoveryPlan` persists a student's selected recommendation, its term assignments, source summary, explanations, share state, and advisor feedback. Mongoose creates the collection when the first recommendation is saved; no seed records or changes to existing academic documents are required.

- Students access their own planner and saved recommendations through `/api/advising-students/me/recovery-*`.
- Advisors see shared plans only for active Advising Students currently assigned to their active Advisor account. Coordinators may review all shared plans.
- A saved draft remains private. Sharing requires the currently assigned Advisor to be active and creates an in-app notification in the same MongoDB transaction as the share transition. Advisor feedback is transactionally persisted with its in-app notification; a client retry key prevents duplicate feedback and notices.
- Advisor access is rechecked against the current student assignment. API DTOs omit feedback retry keys and do not expose unrelated student records.

## Endpoints

- `GET /api/advising-students/me/recovery-planner`
- `GET /api/advising-students/me/recovery-plans`
- `POST /api/advising-students/me/recovery-plans` with `{ "strategy": "fastest" | "balanced" | "lighter-load" }`
- `GET /api/advising-students/me/recovery-plans/:planId`
- `POST /api/advising-students/me/recovery-plans/:planId/share`
- `GET /api/advising-students/recovery-plans` (Advisor/Coordinator)
- `GET /api/advising-students/recovery-plans/:planId` (Advisor/Coordinator)
- `POST /api/advising-students/recovery-plans/:planId/feedback` with `{ "note": "..." }` (Advisor/Coordinator)
- `DELETE /api/advising-students/me/recovery-plans/:planId` (owner's private Draft only)

## Demonstration flow

1. Sign in as an Advising Student with outstanding courses and open **Recovery planner**.
2. Review the academic summary and open the prerequisite map to show a blocking dependency.
3. Compare Fastest completion, Balanced recovery, and Lighter term loads; inspect each term's courses and credit limit. Options can coincide when actual offerings and prerequisites leave only one valid arrangement.
4. Enter a hypothetical official GPA and show the resulting standing classification, clarifying that the system does not derive the GPA from course grades.
5. Save a recommendation and share it with the assigned Advisor.
6. Sign in as that Advisor, open **Recovery plan reviews**, inspect the explanation and add feedback. Show the resulting notification to the student.

## TA demo fixture and step-by-step test

The demo and cohort scripts are restricted to a dedicated database named `projectx_recovery_planner_test_<unique-suffix>`. They reject the shared `projectx_m2test_koks` database, even though its name contains `m2test`, as well as system, production, shared, and ambiguous targets. Do not use the shared project database for fixtures. The scripts never fall back to `MONGO_URI`.

The scripts require `MONGO_TEST_URI` and an exact matching `RECOVERY_PLANNER_TEST_DB_NAME`; they fail before connecting if either is absent or the URI targets anything except the dedicated naming pattern. They check the connected database identity before reading application collections. Preview is read-only. Before `--apply`, the operator must also set `RECOVERY_PLANNER_SEED_CONFIRM` to `I_CONFIRM_RECOVERY_PLANNER_TEST_FIXTURES`. Apply uses transactions and refuses existing matching student identities. The cohort script also changes only its explicitly named, pre-existing course offerings from Draft to Open; preview identifies those changes. Use a disposable local replica set or a separately provisioned, isolated test database. Never copy connection credentials into source files or documentation. These seed paths were not run during the offline verification.

The demo fixture is intended to create this synthetic Advising Student only in the isolated database:

- **Name:** Recovery Planner Demo Student
- **Student ID:** `99-77881`
- **Student sign-in:** `recovery.planner.demo@student.guc.edu.eg`
- **Password:** the value of `SEED_INITIAL_PASSWORD` in `server/.env` (the script never prints it)
- **Major / semester:** CS / 9
- **GPA / standing:** 3.82 / Probation; the current semester-9 allowance is 18 credit hours under the existing rules.
- **Assigned Advisor:** Dr. Noura Hassan (`noura.hassan@guc.edu.eg`)

The fixture supplies a synthetic passed history for the other required CS and Common curriculum courses so the demonstration stays focused. Its outstanding set is intentionally small and uses the live catalogue:

| Course | Hours | Demo state | Why it is useful |
| --- | ---: | --- | --- |
| CSEN 301 · Data Structures and Algorithms | 6 | Failed | Prerequisites CSEN 102 and CSEN 202 are already passed. |
| CSEN 503 · Introduction to Communication Networks | 4 | Remaining | Requires CSEN 301, so the graph explains why it must follow CSEN 301. |
| CSEN 605 · Digital System Design | 4 | Failed | Independent course that can be balanced against the prerequisite chain. |
| CSEN 903 · Advanced Computer Lab | 4 | Unattended | Independent course with an additional Summer offering. |

The demo script refuses an existing matching student identity and never overwrites it. Preview reads the isolated database but makes no writes. `--apply` creates the synthetic student and course records in a transaction after the explicit confirmation above. It does not seed recovery plans, notifications, terms, or offerings.

```powershell
cd <Project-X checkout>\server
# Set these only in a shell that points to a disposable, isolated replica set.
$env:MONGO_TEST_URI = '<URI whose database path is projectx_recovery_planner_test_<unique-suffix> >'
$env:RECOVERY_PLANNER_TEST_DB_NAME = 'projectx_recovery_planner_test_<unique-suffix>'
npm run recovery-planner:demo
# After reviewing the preview and confirming the isolated database identity:
$env:RECOVERY_PLANNER_SEED_CONFIRM = 'I_CONFIRM_RECOVERY_PLANNER_TEST_FIXTURES'
$env:SEED_INITIAL_PASSWORD = '<private test-only password>'
npm run recovery-planner:demo -- --apply
```

### Student and Advisor demonstration

1. Start the API and client from this branch. Open the app and sign in as `recovery.planner.demo@student.guc.edu.eg` using the `SEED_INITIAL_PASSWORD` value from `server/.env`.
2. Open **Recovery planner** from the student sidebar or the Overview dashboard shortcut.
3. Confirm the summary shows **2 failed**, **1 unattended**, **4 remaining**, and **1 blocked** course. The course list should show CSEN 301 and CSEN 605 as failed, CSEN 903 as unattended, and CSEN 503 as remaining.
4. In **What unlocks what**, point out that CSEN 503 requires CSEN 301 and is marked blocked until CSEN 301 is completed.
5. Review the three strategies and credit-hour cards. The isolated seed preview prints actual placements from the current offerings; use that preview instead of assuming a particular term sequence. Confirm every placement uses an Open offering with capacity, respects prerequisites, and stays within the displayed allowance. If search reaches its bound, treat the result as inconclusive rather than optimal.
6. In **Standing scenario**, enter `3.65` and confirm **Good Academic Standing**; enter `3.82` and confirm **Probation**. This is a hypothetical threshold check, not a GPA calculation or record update.
7. Save a recommendation, then select **Share with assigned advisor**. Sharing should create an in-app notification for Dr. Noura Hassan.
8. Sign out and sign in as `noura.hassan@guc.edu.eg` using the same seeded-password convention. Open **Advising students**, select Recovery Planner Demo Student, then select **Recovery plan reviews**. Confirm the shared path and its assumptions are visible to the assigned Advisor.
9. Add concise feedback and send it. Sign back in as the demo student and verify the Advisor feedback appears on the saved recommendation and the feedback notification is in the inbox.
10. Reopen **Academic history** and the official schedule/profile details. Confirm the planner, save, share, and feedback have not changed the student's course records, GPA, standing, schedules, financial records, or graduation plans.

The seed command is intentionally one-time for this identity: if the ID or email already exists, it stops without overwriting it. Saving/sharing during the demo creates a draft/shared recommendation in `academicrecoveryplans`; this is expected feature data, separate from official academic records. Keep the shell variables private and clear them when testing is finished.

## Four-student TA cohort

Four additional Advising Students can be seeded in the isolated test database to show different recovery cases. They all use the explicitly supplied `SEED_INITIAL_PASSWORD` value and are assigned to the configured Advisor fixture so the Advisor handoff can be demonstrated from one account.

| Student | ID | GPA snapshot / standing | Scenario |
| --- | --- | --- | --- |
| Pavel Rami | `99-77882` | 3.82 · Probation | CSEN 301 blocks CSEN 503; also failed CSEN 605 and unattended CSEN 903. |
| Peter Rashed | `99-77883` | 3.65 · Good Academic Standing | Failed 8-hour MATH 301 and MATH 501, unattended CSEN 503; includes a failed-then-passed MATH 203 history. |
| Priya Rashed | `99-77884` | 3.91 · Probation | DMET 502 blocks DMET 702 and DMET 901; includes unattended DMET 706 and a 21-hour recovery set against an 18-hour term limit. |
| Paula Rami | `99-77885` | 3.69 · Good Academic Standing | CSEN 601 must precede CSEN 702; also failed CSEN 703 and MATH 501 and missed CSEN 704. |

Together the cohort adds synthetic course-history records across the curriculum. The seed previews the analyses and checks prerequisites and per-term limits before inserting student/history records in a transaction. It also changes only the explicitly listed demo offerings from Draft to Open in that same transaction. Existing student identities cause the seed to stop rather than overwrite them. All of these writes are allowed only in the dedicated, explicitly authorized Recovery Planner test database.

```powershell
cd <Project-X checkout>\server
# Use the same dedicated MONGO_TEST_URI and RECOVERY_PLANNER_TEST_DB_NAME as above.
npm run recovery-planner:cohort
# After reviewing the preview and explicitly authorizing fixture writes:
$env:RECOVERY_PLANNER_SEED_CONFIRM = 'I_CONFIRM_RECOVERY_PLANNER_TEST_FIXTURES'
$env:SEED_INITIAL_PASSWORD = '<private test-only password>'
npm run recovery-planner:cohort -- --apply
```

### Suggested TA walk-through

1. Sign in as `pavel.rami@student.guc.edu.eg` and open **Recovery planner**. Show the course summary and the CSEN 301 → CSEN 503 dependency. Compare Fastest against Balanced using placements emitted by the isolated seed preview; actual offering calendars may change.
2. Sign in as `peter.rashed@student.guc.edu.eg`. Open Academic history to show the earlier failed and later passed MATH 203 attempts. Then open Recovery planner and point out the 8-hour MATH 301 retake recommendation alongside the other outstanding courses.
3. Explain accurately that the shown GPA (`3.65`) is a profile snapshot; the planner does not calculate a GPA change from MATH 203 or MATH 301 grades. The system has no approved grade-point mapping or repeated-course GPA rule. Use **Standing scenario** to demonstrate the separate 3.70 threshold (enter 3.69 and 3.70).
4. Sign in as `priya.rashed@student.guc.edu.eg`. Show the two prerequisite edges from DMET 502 and explain that the 21 hours cannot fit in the 18-hour probation allowance in one term.
5. Sign in as `paula.rami@student.guc.edu.eg`. Show CSEN 601 scheduled in Spring 2027 before CSEN 702 in Winter 2029; compare the faster and balanced distribution of the independent courses.
6. Optionally save and share one student's recommendation, sign in as Dr. Noura Hassan, open **Advising students** → that student's record → **Recovery plan reviews**, and send feedback. Return to the student account to show the feedback notification.

The database labels MATH 203 “Mathematics I” and stores 8 total contact hours, but currently has no open MATH 203 offering in the configured future terms. It is therefore represented only as prior failed-then-passed history for Peter; it is not recommended again. MATH 301 is the available 8-hour math retake used in his recovery path. Neither example claims a calculated GPA improvement. The planner follows the current rule that any passed attempt counts as completed, and the repeated-course GPA policy remains unimplemented pending an official rule.
