# FR5: In-app notifications

All five roles open Notifications from the workspace header. The inbox loads
20 records per page, newest first, and persists read status through the API.
No notifications are generated merely by logging in or opening the inbox.

## API

- `GET /api/notifications?page=1`: `{ notifications, page, hasMore }`.
- `PATCH /api/notifications/:id/read`: `{ notification }`.

Both require a Bearer login token. Ownership comes from `requireAuth`, including
the account collection (`User` or `Student`); client recipient parameters cannot
override it. Unknown and inaccessible records both return 404. Invalid page/ID
values return 400. The first read time is preserved on repeated/concurrent updates.

## Other module integration

Import `createNotification` from `server/services/notificationService.js` and supply
`recipientId`, `recipientModel` (`User` or `Student`), `type`, `title`, `message`,
and optional `relatedEntityId`. Pass `{ session }` as the second argument when the
source event and notification must commit in the same MongoDB transaction.
Determine recipients on the server and await creation; do not silently discard
delivery errors or retry the source action without considering duplicate events.
Create a separate record for each recipient. Never include credentials, OTPs,
private drafts, or another student's private details in messages.

FR117–121 event generation belongs to the owning scheduling, advising, finance,
graduation and reminder modules. This change supplies FR5 infrastructure only;
email delivery and real-time push are separate. An empty inbox is valid until an
owning module creates notifications.

## Verification

From `server`: `node --test test/notifications.test.js`.
From `client`: `npm run build`.
From `server`: `node scripts/testNotificationsUi.js` with `PLAYWRIGHT_MODULE_PATH`
pointing to Playwright and optional `BROWSER_EXECUTABLE_PATH` pointing to Chrome.
This uses mocked HTTP and verifies all five roles without database writes.
Browser checks should cover empty/loading/error states, reading and reopening,
pagination, keyboard focus/Escape, and availability to every role.
