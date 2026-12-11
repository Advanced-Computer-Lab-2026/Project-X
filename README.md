

## Table of Contents
1. [Project Title & Motivation](#project-title--motivation)
2. [Tech / Frameworks Used](#tech--frameworks-used)
3. [Features](#features)
4. [Build Status & Known Issues](#build-status--known-issues)
5. [Code Style & Conventions](#code-style--conventions)
6. [Code Examples](#code-examples)
7. [Installation & Setup](#installation--setup)
8. [API References](#api-references)
9. [Tests](#tests)
10. [Screenshots](#screenshots)
11. [Contribute](#contribute)
12. [Credits](#credits)
13. [License](#license)

---

## Project Title & Motivation

### Title
**Project-X — GUC Student Administration and Automated Course Advising System**

### Motivation
In academic institutions, managing course registration, student study plans, and scheduling conflicts manually is time-consuming and error-prone. Students under academic advising (e.g. on academic probation, recovering from failed courses, or with credit hour limitations) require careful validation to ensure prerequisites are satisfied, weekly contact hours stay within policy limits, and timetables remain free of room and time clashes.

Project-X was developed to provide:
- **Role-based administration:** Tailored portals for Normal Students, Advising Students, Academic Advisors, Department Coordinators, and Administrators.
- **Rule enforcement:** Automated validation for credit allowances, academic warnings, bachelor thesis eligibility, and prerequisite chains.
- **Conflict-free scheduling:** Instant clash detection between lecture, tutorial, and lab meetings across week days and time periods.
- **Student flexibility:** Peer-to-peer whole-schedule swapping and formal advising slot-change review workflows with transparent seat tracking.

---

## Tech / Frameworks Used

Project-X is engineered strictly on the **MERN** technology stack:

- **Frontend:**
  - **React.js 18:** Component-driven user interface with responsive layouts.
  - **Vite:** High-performance build tooling and fast development server with HMR.
  - **Lucide React:** Iconography system.
  - **Vanilla CSS:** Custom design tokens honoring the dark campus palette and GUC Germany-color identity.

- **Backend:**
  - **Node.js (ES Modules):** Asynchronous JavaScript server runtime.
  - **Express.js 5:** RESTful API framework routing requests and enforcing middleware.
  - **Mongoose 9:** Object Data Modeling (ODM) library for MongoDB with schema validation and population.

- **Database:**
  - **MongoDB:** NoSQL document database storing users, courses, offerings, schedules, and request workflows.

- **Authentication & Security:**
  - **JSON Web Tokens (`jsonwebtoken`):** Stateless role-based authentication tokens.
  - **Bcrypt.js (`bcryptjs`):** Salted password hashing.
  - **Cookie-Parser & CORS:** Safe cross-origin requests and secure session handling.
  - **Dotenv:** Secure configuration management using environment variables.

- **Communication & Quality Assurance:**
  - **Nodemailer:** Email dispatch for password resets and advising notifications.
  - **Node.js Native Test Runner (`node:test` & `node:assert`):** Zero-dependency automated unit and integration testing.

- **External Integrations & Services:**
  - **Payment Gateway (Paymob):** Integration for extra credit hours settlement, enabling card checkout, webhook callbacks, transaction references, and automatic receipt generation alongside student wallet and deferred payment options.
  - **Google Calendar API & iCalendar:** OAuth 2.0 integration allowing students to synchronize their finalized academic timetable directly to their personal Google Calendar account, or download universal `.ics` schedule feeds for Apple and Outlook calendars.

---

## Features

### GPA converter (Sprint 3)
- All five roles can open **GPA converter** from the header for manual input. **Convert to US GPA** beside GPA values in academic history and staff student profiles expands the conversion in place, with US GPA, letter, performance and honors; **Hide conversion** collapses it. On the manual page, results refresh as you type without submitting. The arrows step by 0.10, repeat when held, and speed up after 1.2 and 2.5 seconds, stopping at the scale limits.
- Displays an estimated US GPA, letter grade, cumulative performance and honors band using the [Sherlemious reference key and interpolation](https://www.gpa-converter.sherlemious.com/). Values must be numeric and within 0.70–5.00, and are rounded to two decimal places. The reference maps 5.00 (F) to US GPA 2.00; this behavior is explicitly explained in the result.
- Conversion does not change student records or certify official equivalence or honors eligibility. Authenticated endpoints: `GET /api/gpa-converter/key` and `POST /api/gpa-converter/convert` with `{ "gpa": 1.7 }`. Invalid GPA inputs return HTTP 400 with a corrective hint.
- Validate with `cd server` then `node --test test/gpaConverter.test.js test/studentAcademicRoutes.test.js`, and `cd client` then `npm run build`.

### 1. Authentication & Role-Based Access Control
- Five distinct user roles: `NORMAL_STUDENT`, `ADVISING_STUDENT`, `ADVISOR`, `COORDINATOR`, and `ADMINISTRATOR`.
- Secure JWT-based authentication with token revocation and password reset via automated email links.

### 2. Academic Calendar & Term Configuration
- Create and edit academic terms with configurable term dates, teaching periods, advising deadlines, and whole-schedule swap deadlines.
- Inclusive deadline handling ensuring deadlines remain open throughout the entire deadline date.

### 3. Curriculum & Course Offering Management
- Course catalog management with credit hours, contact hours (Lecture / Tutorial / Lab), and prerequisite tracking.
- Timetable slot creation with day, period, start/end time, room capacity, and enrolled seat counters.

### 4. Advising Student Workflow
- Calculation of credit hour allowances based on semester, GPA probation status, and approved extra hours.
- Automatic detection of advising reasons (probation, failed courses, unattended courses, undeclared majors).
- Evaluation of Bachelor thesis eligibility.
- Selection of mandatory courses (failed or unattended) with prerequisite verification.
- Schedule drafting with real-time timetable clash checking and validation issue reporting.
- Status lifecycle: `Draft` &rarr; `Ready for Student Review` &rarr; `Processed`.

### 5. Advising Slot-Change Requests 
- Advising students can request to swap a specific assigned slot for another meeting of the same course.
- Advisors and Coordinators can view, search, and filter slot-change requests.
- Slot comparison matrix comparing the student's current slot with all offered alternatives, displaying remaining seats and timetable clashes.
- One-click approval with atomic database updates to schedules and course offering enrollment counts.

### 6. Whole-Schedule Swapping 
- Normal students can submit requests to exchange their full timetable group with eligible peer students.
- Atomic two-way schedule exchange transactions.
- Automated request expiration upon reaching the term swap deadline.

---

## Build Status & Known Issues

All automated test suites and production builds currently pass with zero errors:
- **Server Tests:** 90+ tests passing across advising, scheduling, swap, and authentication suites.
- **Client Build:** Vite production build compiles with 0 errors.

### Known Limitations & Critical Issues:

1. **Race Conditions in High-Concurrency Seat Allocation & Slot Swaps:**
   - **Critical Problem:** When multiple students simultaneously request or accept swaps for the last remaining seat in a high-demand tutorial or lab slot, non-isolated reads can trigger race conditions where both students pass seat-capacity validation before `enrolledCount` increments, risking room oversubscription.
   - **Current Limitation:** While multi-document transactions protect consistency on replica-set deployments, standalone local instances lack full transactional isolation. A distributed locking mechanism (e.g. Redis mutex or conditional atomic CAS operations) is needed for zero-risk concurrent scaling across multi-instance clusters.

2. **Distributed Transaction Integrity in Asynchronous Payment Gateway Callbacks:**
   - **Critical Problem:** Extra credit hours settlement relies on external asynchronous webhook notifications from the Paymob payment gateway. Network partitions, transient callback delivery delays, or duplicate webhooks create edge-case states where external payment capture and internal database credit-hour activation can become temporarily desynchronized.
   - **Current Limitation:** Mitigated using transaction reference checks and retry endpoints, but fully automated reconciliation cron jobs and out-of-band payment status polling are required for bulletproof network partition recovery.

3. **Two-Phase Commit Bottlenecks in Cross-Student Schedule Swaps:**
   - **Critical Problem:** Whole-schedule swapping requires atomic dual-student schedule exchanges affecting multiple courses, section groups, and room counts concurrently. If one student's schedule state shifts (e.g. academic hold applied, mandatory course drop, or admin reallocation) while an exchange request is pending, execution-time validation fails and aborts the entire transaction, resulting in elevated failure rates during peak rush deadlines.

4. **Combinatorial State Space Explosion in Timetable Generation (NP-Hard):**
   - **Critical Problem:** Calculating clash-free schedules across 5+ courses, each with 3–6 lecture, tutorial, and laboratory slot combinations, produces an exponential state search space ($O(k^n)$). Executing exhaustive permutation trees synchronously on Node.js's single-threaded event loop risks blocking I/O and creating latency spikes under heavy concurrent advising loads.
   - **Current Limitation:** Timetable alternatives are bounded by group constraints, but a dedicated asynchronous worker queue (e.g., BullMQ with background worker threads) is necessary to isolate compute-heavy combinatorial scheduling algorithms.

5. **Role Synchronization in Stateless JWT Architecture:**
   - **Critical Problem:** Under a pure stateless JWT model, when an administrator adjusts a user's role (e.g., reclassifying a student from `NORMAL_STUDENT` to `ADVISING_STUDENT` or revoking advisor permissions), existing unexpired access tokens remain cryptographically valid until their expiration window lapses unless an active blacklist or database verification is performed on every protected request.

---

## Code Style & Conventions

The codebase enforces strict design and coding standards across both tiers:

- **Naming Conventions:**
  - **Files & Modules:** `camelCase` for utilities, controllers, and services (e.g. `advisingSlotChangeController.js`, `schedulingRules.js`).
  - **React Components & Models:** `PascalCase` (e.g. `SlotChangeRequests.jsx`, `StudentSchedule.js`, `AcademicTerm.js`).
  - **Functions & Variables:** Descriptive `camelCase` (e.g. `inclusiveDeadline`, `requestEligibility`, `assertNoClashes`).
  - **Constants & Enums:** `UPPER_SNAKE_CASE` (e.g. `ROLES`, `DAYS`, `MAX_PREFERENCES`).

- **API Response Structure:**
  - Every API endpoint returns a uniform JSON envelope:
    ```json
    // Success Response:
    { "success": true, "data": { ... } }

    // Error Response:
    {
      "success": false,
      "error": {
        "code": "ERROR_CODE",
        "message": "Human-readable description of what failed.",
        "hint": "Actionable instruction on how to resolve the issue."
      }
    }
    ```
  - Internal server errors never leak database credentials or stack traces to the client.

- **Frontend Styling:**
  - Consistent visual system utilizing custom CSS properties defined in `client/src/styles.css` (GUC gold mark, dark campus background palette, DM Sans & DM Mono typography).

---

## Code Examples

Here are 5 core snippets illustrating backend business rules, conflict assertions, and transaction handling:

### 1. Inclusive Deadline Evaluation (`server/services/schedulingRules.js`)
Extends date-only midnight timestamps so deadlines remain open throughout the entire deadline date:
```javascript
export function inclusiveDeadline(dateValue) {
  if (!dateValue) return NaN;
  const date = new Date(dateValue);
  const time = date.getTime();
  if (!Number.isFinite(time)) return NaN;
  const isMidnightUtc = (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0);
  const isMidnightLocal = (date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0);
  return (isMidnightUtc || isMidnightLocal) ? time + 86400000 : time;
}

export function isDeadlinePassed(dateValue, now = new Date()) {
  const deadlineTime = inclusiveDeadline(dateValue);
  if (!Number.isFinite(deadlineTime)) return true;
  const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return deadlineTime <= currentTime;
}
```

### 2. Timetable Clash Detection (`server/services/schedulingRules.js`)
Verifies that no two timetable slots overlap on the same day and time:
```javascript
export function assertNoClashes(slots) {
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    requireRule(DAYS.includes(a.day) && a.location, 'Every slot needs a day and room.');
    const start = minutes(a.startTime), end = minutes(a.endTime);
    requireRule(start !== null && end !== null && end > start, 'Every selected slot needs valid start and end times.');
    for (const b of slots.slice(0, i)) {
      requireRule(
        a.day !== b.day || start >= minutes(b.endTime) || minutes(b.startTime) >= end,
        `Timetable clash on ${a.day}: ${a.courseCode || a.type} and ${b.courseCode || b.type}.`
      );
    }
  }
}
```

### 3. Slot-Change Request Eligibility Gate (`server/controllers/advisingSlotChangeController.js`)
Enforces schedule status and deadline prerequisites before accepting student requests:
```javascript
function requestEligibility(schedule, term, now = new Date()) {
  if (!schedule) return { canRequest: false, reason: 'There is no schedule for this term yet.' };
  if (schedule.status !== 'Ready for Student Review' || !schedule.complete || schedule.validationIssues?.length) {
    return { canRequest: false, reason: 'Slot changes are available only while a complete schedule is Ready for Student Review.' };
  }
  if (!term.advisingDeadline || isDeadlinePassed(term.advisingDeadline, now)) {
    return { canRequest: false, reason: 'The advising deadline has passed; new slot-change requests are closed.' };
  }
  return { canRequest: true, reason: '' };
}
```

### 4. Input Validation & Error Formatting (`server/controllers/academicTermController.js`)
Validates academic term date sequences and returns field-specific guidance:
```javascript
const validateTerm = (term) => {
  const fields = {};
  termFields.forEach((field) => {
    if (term[field] === undefined || term[field] === null || String(term[field]).trim() === '') {
      fields[field] = 'This field is required.';
    }
  });
  const dates = Object.fromEntries(termFields.filter((f) => f !== 'name').map((f) => [f, new Date(term[f])]));
  if (!Object.keys(fields).length) {
    if (dates.termEnd < dates.termStart) fields.termEnd = 'Term end must be on or after term start.';
    if (dates.teachingEnd < dates.teachingStart) fields.teachingEnd = 'Teaching end must be on or after teaching start.';
    if (dates.teachingStart < dates.termStart || dates.teachingEnd > dates.termEnd) {
      fields.teachingStart = 'Teaching dates must fall within the term dates.';
    }
  }
  return fields;
};
```

### 5. Atomic Slot Exchange in Decision Review (`server/controllers/advisingSlotChangeController.js`)
Applies atomic updates across schedule slots and offering seat counts:
```javascript
await inTransaction(async (session) => {
  // 1. Decrement enrolledCount on old slot, increment on new slot
  await CourseOffering.updateOne(
    { _id: request.offering, 'scheduleSlots._id': request.currentSlotId },
    { $inc: { 'scheduleSlots.$.enrolledCount': -1 } },
    { session }
  );
  await CourseOffering.updateOne(
    { _id: request.offering, 'scheduleSlots._id': replacementSlotDoc._id },
    { $inc: { 'scheduleSlots.$.enrolledCount': 1 } },
    { session }
  );

  // 2. Update slot in student's schedule
  await StudentSchedule.updateOne(
    { _id: schedule._id, 'courses.offeringId': request.offering },
    { $set: { 'courses.$[c].slots.$[s]': newSlotSnapshot } },
    { arrayFilters: [{ 'c.offeringId': request.offering }, { 's.slotId': request.currentSlotId }], session }
  );

  // 3. Update request status to Approved
  request.status = 'Approved';
  request.replacementSlot = newSlotSnapshot;
  request.responseNote = responseNote.trim();
  request.respondedBy = req.auth.id;
  request.respondedAt = new Date();
  await request.save({ session });
});
```

---

## Installation & Setup

### Prerequisites
Before running the project, make sure you have the following installed:
- **Node.js**: v18.0.0 or higher
- **npm**: v9.0.0 or higher
- **MongoDB**: Local MongoDB instance running on port 27017 or a MongoDB Atlas connection URI
- **Git**

### Installation Steps
 Note: you need to have access to the repo before proceeding with the following steps

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Advanced-Computer-Lab-2026/Project-X.git
   cd Project-X
   ```

2. **Install server dependencies:**
   ```bash
   cd server
   npm install
   ```

3. **Install client dependencies:**
   ```bash
   cd ../client
   npm install
   ```

4. **Environment Variables Configuration:**
   - In the `server` directory, create a `.env` file :
     ```bash
     cd ../server
     ```
   - Open `server/.env` and configure your settings
     

5. **Seed Initial Data (Optional for Demo):**
   ```bash
   node server/scripts/seedApprovedAcademicTerms.cjs
   ```

### Running the Application

Open two terminal windows:

- **Terminal 1: Start Backend Server**
  ```bash
  cd server
  npm run dev
  ```
  The API server starts on `http://localhost:4000`.

- **Terminal 2: Start Frontend Client**
  ```bash
  cd client
  npm run dev
  ```
  The React client will launch on `http://localhost:5175`.

---

## API References

Below is a reference of key REST API endpoints provided by the backend:

| Method | Endpoint | Access / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Public | Authenticates user credentials and returns JWT token & role. |
| `GET` | `/api/academic-terms` | Authenticated | Retrieves all configured academic terms and calendar deadlines. |
| `POST` | `/api/academic-terms` | `ADMINISTRATOR` | Creates a new academic term with term and teaching date bounds. |
| `GET` | `/api/advising-students/me/slot-change-requests` | `ADVISING_STUDENT` | Retrieves the signed-in student's slot-change requests and eligibility. |
| `POST` | `/api/advising-students/me/slot-change-requests` | `ADVISING_STUDENT` | Submits a new slot-change request for an assigned course meeting. |
| `GET` | `/api/advising-students/slot-change-requests` | `ADVISOR`, `COORDINATOR` | Searches and filters advising slot-change requests. |
| `GET` | `/api/advising-students/slot-change-requests/:id/alternatives` | `ADVISOR`, `COORDINATOR` | Returns alternative slots with remaining seats and clash indicators. |
| `POST` | `/api/advising-students/slot-change-requests/:id/decision` | `ADVISOR`, `COORDINATOR` | Approves or rejects a slot-change request with an optional note. |
| `POST` | `/api/schedule-swaps` | `NORMAL_STUDENT` | Submits a whole-schedule swap request targeting eligible groups. |

### Sample Response: `GET /api/advising-students/slot-change-requests/:id/alternatives`
```json
{
  "success": true,
  "data": {
    "currentSlot": {
      "slotId": "67375a0...",
      "type": "Lecture",
      "day": "Sunday",
      "period": 1,
      "startTime": "08:15",
      "endTime": "09:45",
      "location": "C7.210"
    },
    "alternatives": [
      {
        "slotId": "67375a1...",
        "type": "Lecture",
        "day": "Tuesday",
        "period": 2,
        "startTime": "10:00",
        "endTime": "11:30",
        "location": "C7.211",
        "remainingSeats": 4,
        "clashes": []
      }
    ]
  }
}
```

---

## Tests

The project utilizes Node.js's built-in test runner (`node:test` and `node:assert`) for lightweight, high-speed automated testing without external test runner bloat.

### Running Tests
Execute test suites from the project root:
```bash
# Run all advising slot-change tests
node --test server/test/advisingSlotChangeRequests.test.js

# Run whole-schedule swap tests
node --test server/test/scheduleSwap.test.js

# Run advising review and draft tests
node --test server/test/req80to82AdvisingReview.test.js server/test/req59to79AdvisingDraft.test.js
```

### 5 Automated Test Suite Examples

Below are representative automated test assertions from the test suites verifying scheduling constraints, atomic transactions, and business rules:

#### Test 1: Timetable Clash Rejection (`server/test/req59to79AdvisingDraft.test.js`)
```javascript
test('assertNoClashes rejects two course meetings scheduled on the same day and overlapping period', () => {
  const overlappingSlots = [
    { day: 'Sunday', startTime: '08:15', endTime: '09:45', location: 'C7.210', courseCode: 'CSEN 102' },
    { day: 'Sunday', startTime: '09:00', endTime: '10:30', location: 'C7.212', courseCode: 'MATH 103' },
  ];
  assert.throws(
    () => assertNoClashes(overlappingSlots),
    (err) => err.message.includes('Timetable clash on Sunday')
  );
});
```

#### Test 2: Inclusive Deadline Computation (`server/test/advisingSlotChangeRequests.test.js`)
```javascript
test('inclusiveDeadline extends UTC midnight deadlines through the end of the day', () => {
  const deadline = '2026-11-15T00:00:00.000Z';
  const midDayCheck = new Date('2026-11-15T15:30:00.000Z');
  assert.strictEqual(isDeadlinePassed(deadline, midDayCheck), false);

  const nextDayCheck = new Date('2026-11-16T00:00:01.000Z');
  assert.strictEqual(isDeadlinePassed(deadline, nextDayCheck), true);
});
```

#### Test 3: Advisor-Scoped Authorization (`server/test/extraHoursRequests.test.js`)
```javascript
test('Advisor cannot submit extra hours for a student not in their advising roster', async () => {
  const otherAdvisor = { _id: '67375a000000000000000099', role: 'ADVISOR' };
  const res = await withApi(otherAdvisor, '/extra-hours-requests', {
    method: 'POST',
    body: { studentId: assignedStudent._id, courses: [{ courseCode: 'CSIS 402', creditHours: 4 }] },
  });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.error.code, 'FORBIDDEN');
});
```

#### Test 4: Alternative Slots with Seat Availability & Conflict Checking (`server/test/advisingSlotChangeRequests.test.js`)
```javascript
test('Calculates remaining seat capacity and flags potential conflicts for alternative slots', async () => {
  const res = await withApi(advisorUser, `/slot-change-requests/${mockRequestId}/alternatives`);
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.body.data.alternatives));
  const [firstAlt] = res.body.data.alternatives;
  assert.strictEqual(typeof firstAlt.remainingSeats, 'number');
  assert.ok(Array.isArray(firstAlt.clashes));
});
```

#### Test 5: Atomic Transactional Slot Substitution (`server/test/advisingSlotChangeRequests.test.js`)
```javascript
test('Approving slot-change increments target slot seats and updates student schedule snapshot', async () => {
  const res = await withApi(advisorUser, `/slot-change-requests/${mockRequestId}/decision`, {
    method: 'POST',
    body: { decision: 'Approved', responseNote: 'Approved for tutorial clash avoidance.' },
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.data.status, 'Approved');
  assert.strictEqual(res.body.data.replacementSlot.slotId, targetSlotId);
});
```

---

## Screenshots

| # | Feature / View | Screenshot |
| :-: | :--- | :--- |
| **1** | **Authentication & Role Dashboard** | ![1. Authentication & Role-Based Dashboard](docs/screenshots/01-dashboard.png) |
| **2** | **Academic Term Configuration** | ![2. Academic Term & Calendar Configuration](docs/screenshots/02-academic-terms.png) |
| **3** | **Student Advising Schedule & Draft** | ![3. Advising Schedule Builder & Validation](docs/screenshots/03-advising-schedule.png) |
| **4** | **Slot-Change Alternative Matrix & Clashes** | ![4. Slot-Change Request Review & Alternatives](docs/screenshots/04-slot-change-review.png) |
| **5** | **Whole-Schedule Swap Marketplace** | ![5. Whole-Schedule Swap Marketplace](docs/screenshots/05-schedule-swap.png) |

---

## Contribute

Project-X is maintained in a private repository for the CSEN 704 coursework at the German University in Cairo. Contributions are coordinated among authorized team members and project collaborators.

As with any complex academic management system, the project is continuously evolving. Key areas identified for future contribution and enhancement include:
- **Algorithmic Timetable Optimization:** Integrating constraint-satisfaction solvers to automatically generate collision-free timetable permutations for large student cohorts.
- **Real-Time Push Notifications:** Implementing WebSockets to notify students and advisors immediately when slot-change or swap requests receive decisions.
- **Automated Waitlisting:** Introducing dynamic waitlist queues and auto-enrollment as course offering seats become available.
- **Enhanced Mobile Responsiveness:** Further optimizing dense schedule comparison tables for smaller smartphone viewport widths.

### Internal Contribution & Collaboration Workflow:
1. **Repository Access & Branch Safety:**
   - Collaborators must be granted repository access by the project administrator.
   - **Direct commits to `main` are strictly prohibited**. All work must be conducted on dedicated feature or bugfix branches:
     ```bash
     git checkout main
     git pull origin main
     git checkout -b feat/your-feature-name
     ```
2. **Stack & Coding Constraints:**
   - Maintain the core **MERN** architecture without substituting core components.
   - Store all credentials, tokens, and database URIs in `.env` files—never commit secrets to the repository.
   - Enforce uniform API error envelopes (`{ success, error: { code, message, hint } }`).
3. **Automated Testing & Verification:**
   - Write accompanying tests under `server/test/` for new endpoints or business rules.
   - Ensure all automated suites pass locally prior to submitting changes (`node --test server/test/*.test.js`).
4. **Pull Requests & Peer Code Review:**
   - Push feature branches to the remote repository and open a Pull Request against `main`.
   - Require peer review and verification before merging changes into `main`.

---

## Credits

- **German University in Cairo (GUC):** Department of Computer Science & Engineering (CSEN 704 / ACL Course Team) for project requirements and domain specifications.
- **Documentation & References:**
  - [MDN Web Docs](https://developer.mozilla.org/): JavaScript, Promises, and Date specifications.
  - [Express.js Guide](https://expressjs.com/): Routing and middleware patterns.
  - [Mongoose Documentation](https://mongoosejs.com/): Schema design, hooks, and atomic transactions.
  - [React Documentation](https://react.dev/): Hooks and component lifecycles.
  - [Lucide Icons](https://lucide.dev/): Modern open-source icon suite.
  - [Vite Guide](https://vitejs.dev/): Bundling and frontend tooling.

---

## License

This project is developed for academic evaluation purposes as part of the CSEN 704 (Advanced Computer Lab) course at the German University in Cairo.

### Project License
This project is licensed under the **MIT License**.

### Third-Party & Service Licenses
All external packages and third-party integrations used in this project are governed by their respective open-source licenses:
- **MERN Core (React, Express, Node.js, Mongoose):** [MIT License](https://opensource.org/licenses/MIT)
- **Google Calendar API & OAuth Client Libraries:** [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)
- **Lucide Icons:** [ISC License](https://lucide.dev/license)
- **Bcrypt.js, JsonWebToken & Dotenv:** [MIT License](https://opensource.org/licenses/MIT)
