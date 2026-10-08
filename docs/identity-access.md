# FR-1: Login and authentication

Login uses pre-existing Atlas accounts: staff in `users`, students in `students`.
The React frontend sends email/password to Express. The controller uses Mongoose
and bcrypt to verify the account, rejects inactive accounts, and returns a JWT.
React stores the token in localStorage, matching the course reference repository.
On reload it calls `/api/auth/me` to verify the token and restore current identity.

## Run locally

From `server`, run `npm run dev`. From `client`, run `npm run dev` in another terminal.
The default API URL is `http://localhost:5000/api`; the frontend normally uses
`http://localhost:5173`. If different ports are used, configure server `PORT` and
`ALLOWED_ORIGINS`, and client `VITE_API_URL` in their local `.env` files.
Keep passwords, JWT_SECRET, and MONGO_URI private. Only placeholders belong in Git.

Administrators and Coordinators enter the existing registry screens. Advisors
and both student roles enter an authenticated welcome screen until their modules
provide their workspaces. Registry demo data is separate from login, which reads
actual Atlas accounts. Signup, logout, OTP reset and complete profiles are not
implemented by this FR-1 change.

## Files and responsibilities

| File | Responsibility |
| --- | --- |
| `server/src/models/User.js` | Staff identity and credentials schema |
| `server/src/models/Student.js` | Student identity, credentials and academic schema |
| `server/src/constants/identity.js` | Canonical roles and account statuses |
| `server/src/utils/password.js` | Shared bcrypt hashing and comparison |
| `server/config/db.js` | Server-side MongoDB connection |
| `server/config/jwt.js` | Read and validate JWT environment settings |
| `server/src/controllers/authController.js` | Validate credentials, enforce restrictions, sign tokens, return safe identity |
| `server/src/routes/auth.js` | Map HTTP methods/paths to login and current-user handlers |
| `server/src/middleware/auth.js` | Verify tokens, load current account, enforce active status and set req.user |
| `server/src/middleware/errorHandler.js` | Safe JSON error responses |
| `server/server.js` | Configure Express, mount routes and start after configuration/database checks |
| `server/scripts/populateIdentity.js` | Explicit evaluation data provisioning/migration; not run during login |
| `client/src/api.js` | Send HTTP requests with Bearer token and expose API errors |
| `client/src/context/AuthContext.jsx` | Login state, token storage and identity restoration |
| `client/src/hooks/useAuth.js` | Access authentication context from components |
| `client/src/components/ProtectedRoute.jsx` | Hide authenticated screens until identity is verified |
| `client/src/components/BrandMark.jsx` | Shared existing GUC mark |
| `client/src/components/AuthLayout.jsx` | Identity screen layout using the existing visual system |
| `client/src/pages/LoginPage.jsx` | Login form, submission state and error feedback |
| `client/src/pages/SignedInPage.jsx` | Authenticated landing for Advisor and student roles |
| `client/src/auth.css` | Scoped identity styling |
| `client/src/App.jsx` | Choose an authenticated workspace based on the verified role |
| `client/src/main.jsx` | Wrap the application in AuthProvider |

These are functions, React components and Mongoose models, rather than JavaScript classes.
Frontend guards improve navigation; backend requireAuth is the actual access check
for every protected API. Other modules must mount it on their protected routes.

## Test using Postman

1. Start the backend. Create a local Postman environment with `baseUrl` set to
   `http://localhost:5000/api`. Do not publish credentials or tokens.
2. Send **GET `{{baseUrl}}/health`**. Expect 200 and status `ok`.
3. Send **POST `{{baseUrl}}/auth/login`**, with Authorization set to No Auth and
   Body set to raw / JSON:

```json
{
  "email": "evaluation.coordinator@guc.edu.eg",
  "password": "<your evaluation password>"
}
```

Use the actual value of `SEED_INITIAL_PASSWORD` from your private server `.env`
if the account password has not changed. Expect 200 and `{ token, user }`.
Only `id`, `fullName`, `email`, and `role` appear in `user`.

4. Copy `token`. Send **GET `{{baseUrl}}/auth/me`**. In Authorization choose
   Bearer Token and paste the token. Expect 200 and the same current identity.
   Postman adds `Authorization: Bearer <token>` automatically.
5. Repeat login for these existing examples to cover all roles:

| Role | Email |
| --- | --- |
| Administrator | evaluation.administrator@guc.edu.eg |
| Coordinator | evaluation.coordinator@guc.edu.eg |
| Advisor | noura.hassan@guc.edu.eg |
| Advising Student | mira.salim@student.guc.edu.eg |
| Normal Student | other30@student.guc.edu.eg |

Negative checks:

| Request | Expected |
| --- | --- |
| Login with wrong password or nonexistent GUC email | 401, same invalid-credentials message |
| Login without email/password, non-GUC domain or malformed JSON | 400 with corrective message |
| Login as l.nabil@student.guc.edu.eg with valid credentials | 403: account is inactive |
| `/auth/me` without token, altered token or expired token | 401 |
| `/auth/me` after the account is deactivated | 403 |

Do not change shared Atlas statuses solely for testing. The integration check uses
the existing inactive account, and unit tests cover other status changes.

## Automated verification

- From `server`: `node --test test/authController.test.js test/authMiddleware.test.js`.
- From `client`: `node --test test/api.test.js`, then `npm run build`.
- From `server`: `node scripts/testIdentityIntegration.js` with
  `PLAYWRIGHT_MODULE_PATH` pointing to your available Playwright module.
  If Playwright's bundled browser is unavailable, set `BROWSER_EXECUTABLE_PATH`
  to an installed Chrome/Chromium executable.
  This explicit check starts temporary local servers and a headless browser,
  reads existing evaluation accounts, and confirms Atlas records are unchanged.
  It requires `MONGO_URI`, JWT settings, and `SEED_INITIAL_PASSWORD` locally.
