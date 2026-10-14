# Academic branch UI integration

The identity/access workspace retains its existing Students, Advisors, Offerings,
authentication, scheduling and Notifications implementations. The supplied older
App.jsx contributes only the missing Overview view, direct Advising navigation,
and Academic configuration screens. Its demo student/advisor records and
localStorage workflows are not imported.

AcademicConfiguration.jsx contains academic term create/edit, course catalogue
search/details/create/edit/delete, and CSV validation/import. It uses the existing
API helpers, controllers, models and styles. After saving a term, the parent
directory reloads its term selector. Duplicate mutation submissions are blocked
while saving, and request/file errors are displayed with retry feedback.

Administrators can change terms/catalogue; Coordinators can view them. The existing
backend routes now require authentication and Administrator authorization for
writes. Existing controller business logic is unchanged. Overview and Academic
navigation are available to Administrators/Coordinators; direct Advising uses the
existing advising screen for staff roles.

Validation: client production build; server academicPermissions.test.js and
identity/profile/notification regression tests; mocked browser checks in
testAcademicUi.js and testNotificationsUi.js. Browser scripts use
PLAYWRIGHT_MODULE_PATH and optional BROWSER_EXECUTABLE_PATH. No real database
records or emails are used by these checks.

These changes are on feature/identity-and-access. They are not merged into main.
Staff directory and scheduling screens reuse existing APIs. The header wraps to retain account controls at mobile widths. Advisor membership remains Coordinator-only. Scheduling has no template-list API, so updates use the reference returned by template creation. Scheduling HTTP regression tests currently have three database/authentication failures; controller tests pass.
