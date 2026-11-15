# AI Agent Rules

This file is used to store context and rules that the AI agent should follow automatically in this workspace.
# Version control rules (Extremely important)
 - before starting to change anything, you have to make check the branch you are working on, if it is the main branch; please notify the user that he is changing directly on the main branch
 
# API rules
 - whenever you implement an API, make sure you take care of the error handling and the feedback given to the user on what went wrong and how to avoid this error again

# security rules
 - never put a key (encryption key, api key, JWT secret, db uri) on the server directly or on the client server; ALWAYS USE .env FILES

## Technology Stack Constraint — MERN

This project MUST use the MERN stack as its core technology stack:

- **MongoDB** — primary database.
- **Express.js** — backend web/API framework.
- **React.js** — frontend UI library.
- **Node.js** — backend JavaScript runtime.
- **Mongoose** — use as the ODM for defining schemas/models and interacting with MongoDB.

### Rules

1. Do NOT replace any MERN component with an alternative technology.
   - Do not replace MongoDB with PostgreSQL, MySQL, SQL Server, Firebase, etc.
   - Do not replace Express with Django, Flask, Spring Boot, ASP.NET, etc.
   - Do not replace React with Angular, Vue, Svelte, etc.
   - Do not replace Node.js with another backend runtime.

2. Additional technologies and libraries may be used only if they complement the MERN stack rather than replace any MERN component.

3. JavaScript or TypeScript may be used throughout the project.

4. The required application architecture should follow:

   React Frontend
        ↓
   HTTP / JSON API
        ↓
   Node.js + Express Backend
        ↓
   Mongoose
        ↓
   MongoDB

5. React must communicate with the database through the Express/Node API. The frontend must never access MongoDB directly.

6. Backend business logic, authentication, authorization, validation, and database access must be handled on the server side.

7. When generating or modifying code, always preserve the MERN architecture unless explicitly instructed otherwise.

8. Before introducing a new framework, database, ORM/ODM, backend runtime, or frontend framework, verify that it does not replace or bypass any required MERN component.
## Additional team workflow rules

### Branch safety
- Before editing files or running commands that change the repository, check the current Git branch and working tree.
- If the current branch is `main`, tell the user they are on `main` before making changes there.
- Keep feature work on its feature branch and use pull requests to merge it into `main`.

### API errors and user feedback
- Every API must validate input and handle expected and unexpected errors.
- Return a clear, consistent error response with an appropriate HTTP status; never expose secrets or stack traces to the client.
- Show users what failed and a practical next step to correct or retry the action.


## UI Consistency

All frontend work must preserve the existing Project-X visual system in `client/src/App.jsx` and `client/src/styles.css`.

Reuse the current GUC Germany-color mark, dark campus-inspired palette, typography, spacing, buttons, tables, dialogs, and responsive patterns. Reuse existing components/styles where practical. Do not redesign shared pages or introduce a separate visual system.

Keep UI changes scoped to the assigned module. Avoid modifying shared navigation or global styles unless necessary, and coordinate with the team before changing shared UI files.
