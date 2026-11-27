# Mandatory course removal: behavior and manual checks

Implemented on `UI-TEST-ingie-hicham`. Automated checks use fixtures; they do not create or approve requests in the live database.

## Find and submit a request

1. Sign in as an Advisor. Open the side menu, expand **Students**, choose **Advising students**, then select the **Course removal requests** tab.
2. Select **Request course removal**. The same action appears when the request list is empty.
3. Enter an assigned advising student's ID and select **Find student**. No student directory is displayed automatically.
4. Choose a mandatory course, an academic term, a reason category and an academic justification. Review completed hours, failed-course count and makeup history.
5. Submit for Coordinator review. The request appears as Pending. Submission alone leaves the mandatory list and schedules unchanged.
6. The existing **Request removal** action beside a student's mandatory course opens this same page with the student, course and current record term prefilled.

An unassigned student returns an explanatory access error. Pending requests disable duplicate course choices. Unavailable reasons explain why they do not apply. The new standalone form starts without an academic term selected.

## Review and confirm the result

1. Sign in as Coordinator and open **Students → Advising students → Course removal requests**. Search and filter the queue, then select a request.
2. Review the student, Advisor justification, academic facts saved at submission and unprocessed draft impact.
3. Enter a response note and approve or reject. Advisors and students cannot make this decision.
4. On approval, reload the student's record and draft schedules. The course leaves the mandatory candidate list and all unprocessed drafts. Offering and selected-slot seats are released. Invalid Ready-for-Student-Review schedules return to Draft with validation feedback.
5. In **Academic history → Remaining courses**, expand **Mandatory removal approved** beside the unpassed course to see its reason, request term, date and Coordinator response. A course still registered in an untouched processed schedule remains in Registered courses until the usual schedule workflow changes it.
6. Rejection leaves the course mandatory and leaves drafts unchanged.

Grades, transcript results, GPA, earned credits and processed schedules do not change. A mandatory scheduling removal does not complete a course or permanently waive its graduation requirement. It can be added again through ordinary eligible-course selection if season, prerequisites, curriculum and published-offering rules permit it. Financial settlement and refund records are not automatically rewritten.

## Requirement checks

Source: `requirements.xlsx`, **Functional Requirements** sheet (worksheet row = requirement number + 1).

| Requirements | Behavior covered |
| --- | --- |
| 54, 103, 107 | An unpassed deferred course remains a graduation obligation. The profile includes the approval explanation. |
| 61, 63 | One current mandatory candidate per normalized course code; later passes and approved removals are excluded. |
| 64 | Advisor submission with justification and server-calculated facts. Deferral requires strictly more than 157 completed hours; second makeup requires one or two failed subjects. Approved removals do not erase failed results for this count. First makeup has no failed-subject-count restriction. |
| 65–69 | Coordinator queue, search, filters, details and decision; approval removes the mandatory course from every unprocessed draft, rejection leaves it mandatory. Approval revalidates current academic facts. |
| 70–71 | Approved removal does not permanently block ordinary eligibility; prerequisites, season and published offerings still apply. |
| 73, 81–82 | Draft credit totals derive from the remaining entries; processed schedules require their existing controlled workflow. |

The workbook mentions restricted CS/Math/Physics pairs without supplying the actual course-code pairs. The form asks for both codes and explicitly directs Coordinator verification against official academic rules. No pair list or expiry period is invented.

## Automated checks

```powershell
node --test server/test/mandatoryRemoval.test.js server/test/req64to69AdvisingRequests.test.js server/test/studentAcademicRoutes.test.js server/test/graduation103.test.js server/test/exitExamEligibility.test.js
```

`testing/mandatory-removal.browser.test.cjs` covers the new Advisor entry point, exact ID lookup, forbidden and empty results, term selection, reason restrictions, submission, the existing student-record shortcut, Coordinator decisions, approval details and mobile overflow. Set `PROJECT_X_PLAYWRIGHT_PATH` to the installed Playwright package and use Chrome with the frontend running at `http://localhost:5175`. API calls are intercepted with fixtures.
