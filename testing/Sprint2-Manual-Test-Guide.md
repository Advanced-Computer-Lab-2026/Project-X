# Sprint 2 manual test guide: Reqs 59, 62, 63, 70-74, 75-78, 79, 80-82, 90-95

Owners: Shoeib = 59, 62, 63, 70-74, 79, 90-95. Shenawy = 75-78, 80-82.
For each requirement: who you play, the steps, what a pass looks like, and one failure case to try.
Accounts and the fake card are in `Sign-in.md` (password = `SEED_INITIAL_PASSWORD` in `server/.env`).

## Spec facts to check against (from the course requirements .xlsx in the repo root)
- Marks: 59=3, 62=4, 63=2, 70=2, 71=4, 72=4, 73=2, 74=4, 75-78=4 each, 79=2, 80-82=4 each, 90-93=2 each, 94=2, 95=3.
- Req 59: roles are Advisor / Coordinator / **Administrator** (read-only view). Reqs 62-63, 70-82: **Advisor / Coordinator only**, so the Administrator not seeing the Draft schedule tab is correct.
- Req 62: preferences are shown while creating, but their absence must not block creation.
- Req 63: if mandatory courses use all allowed hours, nothing else may be added without approved extra hours.
- Req 80: "Ready for Student Review" only when every required course AND every lecture/tutorial/lab slot is assigned and nothing blocking remains. Req 81: after processing the student can view and download the schedule but cannot submit a new slot-change request.
- Req 91: the platform must never store card numbers, CVVs or gateway passwords.
- Req 95: the displayed status is one of Awaiting Payment Choice, Paid, Deferred to Next Installment, Failed, Cancelled, Refunded.
- The sheet gives allowances for semesters 3-4 (34), 5-6 (30), 7 (28), 8+ (24) only. The code also uses 34 for semesters 1-2, which the spec does not state; mention it if asked.
- Grading also covers UX/UI (information architecture, feedback, reversible navigation, design for errors...) and 1 mark lost per earlier requirement that no longer works, so finish with a quick Sprint 1 regression (login, profile, students list, transcript, scheduling preferences).

## 0. Setup (once)

1. `git branch --show-current` -> `Shoeib-Sprint2` (not `main`).
2. `server/.env` filled from `server/.env.example` (Mongo URI, JWT, `SEED_INITIAL_PASSWORD`; Paymob sandbox keys for Req 91/93 card tests).
3. Seed: `cd server`, then `node seed/seedAdvising.js` and `node seed/seedTuitionInstallments.js`.
4. Run `npm run server` in `server/` and `npm run dev` in `client/`; open http://localhost:5173.
5. You need an approved academic term (current Winter) with **Open** offerings that have lecture + tutorial slots with seats. If the Draft tab shows no eligible courses or "No published offering", fix this first (Admin/Coordinator: Course offerings, publish them).
6. Automated: from `server/` run each file on its own, for example `node --test test/req59to79AdvisingDraft.test.js`. Do not run `node --test test/` (it fails to find a file).

Roles: Advisor `noura.hassan@guc.edu.eg`; Coordinator `evaluation.coordinator@guc.edu.eg`; Administrator `evaluation.administrator@guc.edu.eg`; student `mira.salim@student.guc.edu.eg` (probation) and `youssef.test@student.guc.edu.eg` (good standing, extra-hours student).

Login as the Advisor, open Advising students, pick a student, and use the tabs: Advising overview, Draft schedule, Weekly schedule.

---

## Req 59: advising summary (reasons, allowance, schedule status, bachelor eligibility)
Play: Advisor, then Administrator.
1. Advisor -> Advising students -> open Mira Salim -> Advising overview, pick the term.
2. Check the card shows: advising reason(s) (Probation), allowed hours, schedule status, workflow status, bachelor-project eligibility, and any blocking step.
3. Allowance rules: sem 1-4 = 34 h, 5-6 = 30, 7 = 28, 8+ = 24. Probation (GPA >= 3.70) is reduced by 25% rounded up (26 / 23 / 21 / 18). Mira is sem 6 + GPA 3.82 so expect 23, not 30.
4. Compare a non-probation student (Hana Mostafa, sem 6, GPA 3.12) so you see the full 30.
5. Login as Administrator: the summary opens (read-only). Try Create draft / add course: must be refused (403) or not offered.
Fail case: change the term to an invalid/blank one (devtools: edit `academicTermId`): expect 400 with message + hint, never a stack trace.

## Req 62: create the draft schedule from the student's preferences
Play: Advisor.
1. Draft schedule tab -> choose term -> "Create draft".
2. Pass: draft is created (201), "Submitted preferences" lists the student's preferences in priority order (empty list is fine), workflow status becomes Draft.
3. Click Create draft again / reload: no second draft; a clear 409 "draft already exists" message, not a duplicate.
4. Try a term where the schedule is already Processed: refused with a clear message.

## Req 63: select mandatory courses (Step 1)
Play: Advisor.
1. Step 1 shows candidates = courses the student failed or never attended, minus ones whose removal was approved or later passed.
2. Tick one and "Add selected", then "Add all". Pass: rows show "In draft", hours counter goes up, offering seat is taken.
3. A candidate with no published offering must be un-selectable/flagged (409 NO_PUBLISHED_OFFERING).
4. Select more hours than the allowance: refused (CREDIT_HOURS_EXCEEDED) with a hint.
5. Repeating the add is harmless (idempotent).

## Req 70: list other eligible courses (Step 2)
1. Step 2 table: only courses that are not completed, prerequisites met, not from a later semester, offered in this season, published, and not already mandatory.
2. Pass: a course with an unmet prerequisite or from the wrong season is absent or disabled with the reason as tooltip.

## Req 71: add an eligible course
1. Before Step 1 is done: Add is disabled / 409 MANDATORY_COURSES_PENDING.
2. After mandatory courses: Add a course -> appears under "Courses in the draft" as "Added by advisor"; seat count +1.
3. Fail cases: add past the allowance (CREDIT_HOURS_EXCEEDED); add a full offering (OFFERING_FULL, no seat taken); add same course twice (COURSE_ALREADY_IN_DRAFT).

## Req 72: remove a non-mandatory course
1. Remove on a non-mandatory row -> confirm dialog -> course disappears, slots released, seat returned (check the offering's enrolled count before/after).
2. Mandatory course has no Remove (API 409 MANDATORY_COURSE_CANNOT_BE_REMOVED).
3. A course locked by extra hours (Req 91/92) cannot be removed: 409 EXTRA_HOURS_COURSE_LOCKED.

## Req 73: hours summary
1. Credit-hours strip shows allowed, selected, approved extra, remaining (remaining = allowed + extra - selected).
2. Add / remove a course and confirm the numbers update immediately.
3. Probation student: approved extra hours must show 0 (they never raise a probation allowance).
4. A course with unknown credit hours counts 0 and produces a validation issue naming it.

## Req 74: save and reopen the draft
1. Add a course, press Save, leave the page, come back (or log out/in): the draft, preferences and courses are restored.
2. No draft yet -> 404 with hint "create the draft".
3. Saving recomputes the validation issues.
4. Once the schedule is Ready for Student Review or Processed, edits are blocked (SCHEDULE_NOT_EDITABLE).

## Req 79: validation of the draft
1. "Validation issues" panel lists problems grouped with counts and a fix hint each: missing mandatory course, missing slot component, prerequisite problem, unpublished offering, no capacity, unknown hours, timetable clash, hours above allowance.
2. Create each problem (for example add two courses with overlapping slots, or assign nothing) and confirm the issue appears; fix it and confirm it disappears.
3. Pass: every message says what is wrong and what to do.

---

## Shenawy's reqs: slots, review, process, reopen (75-78, 80-82)
Play: Coordinator (or any Advisor; the routes do not check which Advisor owns the student). Open Advising students, pick the student, Draft schedule tab, term **Winter 2026**.
Seed data seen on 27 Nov 2026 (re-check, it changes as you test):
- **Tarek Emad (61-07420)**: Draft, CSEN 502 (mandatory) and ELCT 301, each with 0 of 3 meetings assigned. Best student for 75, 76, 77.
- **Adam Hany (62-03177)**: Draft, CSEN 503 with 0 of 2 meetings assigned. Second student for 76.
- **Omar Tarek (65-09034)**: Draft, ELCT 301 with 3 of 3 assigned ("Complete"). Good for 77 and 78.
- **Mira Salim (64-12345)**: Ready for Student Review with every slot assigned, but her stored status is Awaiting Payment Choice. Good for 80 and the blocked case of 81.
- No advising student has a Processed schedule, so 82 needs one first (see Req 82).

**Req 75: view a course's slots with remaining capacity**
1. Login as Coordinator, open Tarek Emad, Draft schedule tab, term Winter 2026.
2. In the table "Draft schedule - Winter 2026" (columns COURSE, ASSIGNED SLOTS, STILL MISSING) find CSEN 502 and press **Choose slots**.
3. Pass: a panel "CSEN 502 slots" lists SLOT, GROUP, DAY AND TIME, LOCATION and REMAINING SEATS ("remaining / capacity") for every lecture, tutorial and lab, sorted by type and group.
4. Pass: a full group, an already assigned slot, or one that clashes shows the reason in text instead of an Assign button.
5. Failure case: a course with no slots in its offering shows "No slots in this offering" with a hint, and an unpublished offering is refused with a message.

**Req 76: assign lecture, tutorial and lab slots**
1. In the CSEN 502 panel press **Assign** on one lecture group.
2. Pass: toast "<Lecture> of CSEN 502 assigned to group N"; the row shows Assigned; its remaining seats drop by 1; the "STILL MISSING" cell lists only the meetings left (for example Tutorial 1, Lab 1).
3. Assign a tutorial and a lab. Pass: STILL MISSING becomes the green "Complete" label.
4. Failure cases: (a) a second slot of a meeting that already has one is not offered / refused; (b) a group with 0 seats is refused with a hint to pick another group; (c) a slot overlapping another assigned course is refused with the clash named.
5. Seat check: note the remaining seats before and after (and in Course offerings as Administrator); each assigned slot takes exactly one.
6. Capacity race (spec: two users must not take the last seat): with two browser windows on the same last seat, assign in both; only the first succeeds.

**Req 77: change an assigned slot**
1. Use Omar Tarek (ELCT 301, complete) or the slot you just assigned. Press **Choose slots**.
2. A group of a meeting that already has a slot shows the button **Switch to this**. Press it.
3. Pass: toast "... changed to group N"; the old group's seats go back +1 and the new group's go -1 in one step; the course stays Complete.
4. Failure cases: a different meeting is not a valid replacement; a full target group is refused and the old seat is kept; a target that clashes with another course is refused; choosing the group already assigned is refused.

**Req 78: remove an assigned slot**
1. In the ASSIGNED SLOTS column press the trash icon next to one slot.
2. Pass: the slot disappears, STILL MISSING lists it again, its seat is returned (+1), and the course loses "Complete".
3. Failure cases: removing the same slot twice (refresh in another tab and retry) must not give a second seat back; seat counts never go below 0; a Ready for Student Review or Processed schedule shows "View slots" and no trash icons.

**Req 80: mark a complete, valid draft Ready for Student Review**
1. Negative first: Tarek Emad (slots missing). Scroll to **Review and processing**. Pass: the button "Mark ready for student review" is disabled or refused with the reason (missing slots / missing mandatory course such as CSEN 603 with no offering); nothing is saved.
2. Also check the validation list in the same tab (Req 79) names the same problems.
3. Positive: Mira Salim is already Ready for Student Review. Check the panel shows that status and the history table lists "Ready for Student Review" with who and when.
4. Log in as `mira.salim@student.guc.edu.eg`: the weekly schedule is visible read-only, and "request a slot change" is available (Req 40).
5. A normal Draft with hidden state: logged in as the student, an incomplete draft (Tarek's) must NOT be visible.
6. Positive path with a clean student does not exist in the seed (every other student has a mandatory course without a Winter 2026 offering); ask for it to be prepared if you need to see the button succeed on a fresh draft.

**Req 81: process a valid schedule**
1. Login as Coordinator, open Mira Salim, Draft schedule tab, Review and processing, press **Process schedule**, confirm.
2. Expected on the current data: refused, because her workflow status is Awaiting Payment Choice (an approval or payment choice is unresolved). Pass = clear message with a hint, nothing saved.
3. Other blocks to try: a Pending slot-change request on the schedule (student submits one, Req 40); a Draft schedule (must be marked ready first); an already Processed schedule (cannot be processed twice).
4. Positive: once nothing blocks, **Process schedule** gives status Processed, toast "Schedule processed. It is now final." and the history gets a "Processed" row.
5. Student side after processing: the schedule can be viewed and downloaded/printed, and the slot-change request action is gone (Req 40 only allowed while Ready for Student Review).

**Req 82: reopen a processed schedule with a reason**
1. Needs a Processed advising schedule (none in the seed; process one first, see Req 81).
2. Press **Reopen schedule**. Pass: the dialog requires a reason; empty or over 500 characters is refused.
3. Enter a reason and confirm. Pass: status goes back to Draft, toast "Schedule reopened as a Draft...", a banner "Reopened <date> by <name>: <reason>" appears, courses, slots and seats are kept.
4. Student side: the schedule is hidden again until it is completed, validated and marked ready.
5. Full cycle: mark ready, process, reopen, mark ready again; the history table (ACTION, BY, DATE, REASON) lists the actions in order.
6. A Draft or Ready schedule cannot be reopened (only a Processed one).

---

## Req 90-95: settle an approved extra-hours request
Preparation (one request to test against):
1. Advisor (Noura) -> Extra hours requests -> create a request for `youssef.test` (Req 83). Coordinator -> approve it (Req 87). Student `youssef.test` is now "Awaiting Payment Choice".
2. Student view must have an open Draft (or none) for the term, offerings Open. Check the Wallet tab balance first.
3. Login as the student -> Advising requests -> the request card (Req 88) -> "Settle".

**Req 90 choose pay now or next installment**
- Step 1 "Choose option": pick Pay now, go Next, then Back, pick Defer. The status must stay Awaiting Payment Choice until you confirm in the last step. Cancel closes without effect.

**Req 91 pay now (wallet or Paymob)**
- Wallet: balance must be shown; with too little balance the option is disabled with the reason, and the API gives 409 INSUFFICIENT_WALLET_BALANCE. With enough balance confirm: wallet drops by exactly the total, request becomes Paid, hours + courses appear in the Draft (see below). Double-click must not charge twice.
- Card: choose Card via Paymob -> redirected to the Paymob page -> enter test card 4111 1111 1111 1111, 01/39, CVV 123 -> redirected back; app confirms on the server and shows success. Card details are never typed in our app.
- Hours and courses activate **only after success**. While PENDING/FAILED/CANCELLED the allowance in the advising summary (Req 73) does not change.

**Req 92 add to the next installment**
- Choose Defer: the dialog must show which installment (label + deadline) it goes to before you confirm: Oct 13, Dec 9, Mar 8, Jun 14 (next one whose deadline has not passed). Confirm: status "Deferred to Next Installment", no wallet debit, hours + courses activate at once.
- Try Pay now afterwards: blocked (ALREADY_SETTLED). If no installment is seeded: 409 with hint (test by running without the seed on a spare DB).

**Req 93 retry a failed or cancelled payment**
- On the Paymob page use a declined card or close/cancel the page -> back in the app a Failed/Cancelled message with Retry. Retry creates a new attempt (attempt 2); the first stays in history. Retry is refused after success.

**Req 94 receipt / confirmation**
- Paid: "View receipt" shows method (Wallet or Card) and transaction reference; "Print / Save as PDF" works.
- Deferred: titled "Deferred-payment confirmation" with installment label, deadline, amount due, confirmation date, and **never the word "Receipt"** or any payment fields.
- Before settling there is no receipt (clear message); another student's request id gives 404.

**Req 95 status and decision history**
- Student: History on the card shows the Coordinator decision and the timeline; status label is one of Awaiting Payment Choice, Paid, Deferred to Next Installment, Failed, Cancelled, Refunded.
- Advisor: sees history only for their own students (403 for another advisor's). Coordinator: any request. A student only sees their own requests; no gateway ids shown.

**Cross-checks for 90-95 (schedule lock)**
- Advisor -> Draft schedule: the paid/deferred courses are present, marked with the lock badge, Remove is hidden/disabled with a tooltip; API remove gives 409 EXTRA_HOURS_COURSE_LOCKED.
- Reopen/lock: if the schedule is Ready or Processed when the student tries to pay or defer, the app must refuse **before** taking money, telling the student to ask the Advisor to reopen it.
- Security: grep the repo for card number / CVV fields (there must be none) and check `server/.env` is git-ignored.

---

## Final sweep
- Errors everywhere have the shape `{ success:false, error:{ code, message, hint } }`, no stack traces.
- Every endpoint rejects no-token (401) and wrong-role (403) requests.
- UI uses the existing Project-X styles only; check at a narrow width too.
- Run: `req59to79AdvisingDraft`, `req75to78AdvisingSlots`, `req80to82AdvisingReview`, `req90to95ExtraHoursSettlement`, `extraHoursRequests`, `wallet` tests.
