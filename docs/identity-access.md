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
actual Atlas accounts. Signup is excluded by FR-1.

## FR-2: Emailed OTP password reset

Login includes Forgot password, with request, code/new-password, and success
screens. Reset does not sign the user in automatically. Both endpoints are public
because users who cannot log in must be able to reset their password:

- `POST /api/auth/password-reset/request` accepts `{ email }`.
- `POST /api/auth/password-reset/confirm` accepts `{ email, otp, newPassword }`.

Email is normalized and must use the existing GUC domains. Only active accounts
with the appropriate staff/student role receive mail. Request acknowledgements
are identical for eligible, unknown, inactive and cooldown-limited accounts, and
do not claim delivery succeeded. If SMTP delivery fails, the challenge remains
unusable; the response stays generic to avoid revealing eligibility. A safe
server message instructs operators to check SMTP; no OTP, email body, SMTP
credentials or raw exception is logged. Missing reset configuration returns 503
for every request, without looking up an account. Database failures use the
existing error handler.

Nodemailer is the only new dependency, supplying SMTP delivery where no existing
mail service was present. Copy the SMTP placeholders from `server/.env.example`
to the private `server/.env`, then fill them using the provider's SMTP settings:

```env
OTP_SECRET=<independent random secret of at least 32 characters>
SMTP_HOST=<SMTP host>
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_USER=<SMTP username>
SMTP_PASSWORD=<SMTP password>
SMTP_FROM=<provider-authorized sender email>
```

For port 465, set SMTP_SECURE=true. For STARTTLS, normally port 587, leave it
false and keep SMTP_REQUIRE_TLS=true. An unauthenticated local development mail
sink may leave username/password empty and set SMTP_REQUIRE_TLS=false; never
use that setting for a production delivery service. No TLS certificate checks
are disabled. A provider sandbox captures email for development; real GUC inbox
delivery must be verified with a delivery-capable provider. Keep JWT_SECRET,
OTP_SECRET and all SMTP credentials private; never put them in client env files.

Each account stores a hidden `passwordReset` challenge: a random challenge ID,
keyed SHA-256 digest of email/challenge/OTP, requested/expiry times, attempt count,
delivery flag and consumption time. The six-digit OTP is cryptographically
random and is never stored in plaintext. It expires in ten minutes, allows five
verification attempts, and can be resent after sixty seconds. Resend replaces
the prior challenge. Successful confirmation atomically consumes the challenge,
sets the bcrypt password hash, and increments `authVersion` on the same account
document. Concurrent confirmations can only produce one successful change.
Passwords need at least twelve characters and at most 72 UTF-8 bytes (bcrypt's
input limit); whitespace is preserved rather than trimmed.

User/Student now share these credential fields without changing their academic
fields. Existing accounts and JWTs without authVersion use zero; new JWTs carry
the current version and requireAuth compares it with the database. Reset makes
all prior tokens unusable; there is no identity migration or existing-password
overwrite outside the user's successful reset. Other module routes must still
use requireAuth to enforce this contract.

Persistent `resetratelimits` counters permit five reset requests per normalized
email per hour, twenty per source IP per hour, and one hundred confirmation
requests per source IP per ten minutes. Keys are HMAC digests, not raw IPs or
emails. Windows are fixed and TTL-indexed; TTL cleanup timing cannot bypass a
limit. A 429 response includes Retry-After. req.ip uses Express's default direct
connection address; configure a trusted reverse proxy explicitly if deploying
behind one, rather than trusting arbitrary forwarded headers.

Verification from server:
`node --test test/authController.test.js test/authMiddleware.test.js test/logout.test.js test/profile.test.js test/passwordReset.test.js test/resetMailer.test.js`.
Reset tests use atomic in-memory account stubs and do not write shared Atlas.
SMTP tests use a disposable local sink with Nodemailer, no external recipients.
After building the client, `node scripts/testPasswordResetUi.js` from server with
PLAYWRIGHT_MODULE_PATH (and optionally BROWSER_EXECUTABLE_PATH) checks desktop
and mobile request, cooldown, invalid-code retry, success and return-to-login
screens against mocked API responses, without connecting to MongoDB or SMTP.
Before marking FR-2 verified end-to-end, configure SMTP, use a separate test
database, and check request, real email receipt, confirmation, old password/JWT
rejection and concurrent confirmations against MongoDB. Shared Atlas records
must remain unchanged during automated verification.

### Step 3 file inventory

| Files | Change and purpose |
| --- | --- |
| `server/config/passwordReset.js`, `server/.env.example` | Validate and document private OTP/SMTP configuration. |
| `server/models/passwordResetFields.js`, `server/models/User.js`, `server/models/Student.js` | Embed hidden challenges and credential versions in existing accounts; exclude them from public JSON. |
| `server/models/ResetRateLimit.js` | Persist request limits independently of application restarts. |
| `server/controllers/passwordResetController.js`, `server/routes/auth.js` | Request/confirm endpoints, attempt reservations and atomic credential update. |
| `server/services/resetMailer.js`, `server/package.json`, `server/package-lock.json` | Add Nodemailer and SMTP delivery. |
| `server/controllers/authController.js`, `server/middleware/auth.js` | Include and enforce authVersion while supporting older version-zero tokens. |
| `server/middleware/errorHandler.js` | Generalize malformed-JSON feedback for both login and reset inputs. |
| `client/src/pages/PasswordResetPage.jsx`, `client/src/pages/LoginPage.jsx`, `client/src/auth.css` | Request/code/success flow and scoped styling. |
| `server/test/passwordReset.test.js`, `server/test/resetMailer.test.js`, `server/scripts/testPasswordResetUi.js` | Reset logic, SMTP transport and desktop/mobile browser checks. |
| `server/test/authMiddleware.test.js`, `server/test/profile.test.js` | Update regression stubs for the added authVersion projection. |
| `docs/identity-access.md` | Explain contracts, configuration, limits and verification boundaries. |

## FR-4: Own profile

Every role has a read-only My profile dialog. Each opening fetches authenticated
`GET /api/auth/profile`, returning `{ user }`. The endpoint uses only the verified
account ID; query parameters cannot select another user's profile. `/auth/me`
keeps its existing lightweight identity response.

Staff receive `id`, `fullName`, `email`, and `role`. Students additionally receive
`studentId`, `type`, `major`, `semester`, `standing`, `advisor` (name and email,
or null), and `workflowStatus`. Schedule workflow status is read from the existing
Student record; Identity does not calculate or overwrite scheduling state.
Only explicit public fields are returned; passwords and unrelated academic data
are excluded. Responses use `Cache-Control: no-store`.

The dialog supports loading, error/retry, missing advisor, Escape to close,
keyboard focus containment and return to the triggering button. No profile
editing or arbitrary-account profile route is provided.

Verification: `node --test test/profile.test.js` from server. Tests cover all five
roles, authentication, self-only access, safe output, current academic values,
missing advisor/account and database failures, with database operations stubbed.
Live database and browser verification remain separate integration checks.

## FR-3: Logout

Every role has a Log out button. It sends authenticated `POST /api/auth/logout`.
The backend stores a revocation identifier and the JWT expiry in `revokedtokens`,
then returns 204. New JWTs have a unique `jti`; older JWTs use a SHA-256 digest
instead. Raw tokens are not stored. The TTL index removes expired revocations;
authentication also checks expiry, independently of when MongoDB runs cleanup.

After confirmation, React removes the login token and account-specific registry
caches, clears identity, and returns to login. Other tabs observe the token removal
through the storage event and sign out too. The user's theme preference is retained.
If logout fails due to connectivity or a database error, the user stays signed in
and receives a retry message. A 401 means the token is already unusable and allows
the browser to clear the session. A different session started during logout is
not erased by the older request.

Logout affects the current token only. Other devices keep their own valid tokens.
Revocation is enforced on APIs using `requireAuth`; the other module owners still
need to attach authentication and their role/ownership checks to their routes.

Verification command from `server`:
`node --test test/authController.test.js test/authMiddleware.test.js test/logout.test.js`.
Logout tests replace database operations with isolated in-memory stubs, and do not
write shared Atlas records. Browser checks should cover all role landing pages,
reload after logout, two open tabs, replaying a logged-out token, and a failed
logout request followed by retry.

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
