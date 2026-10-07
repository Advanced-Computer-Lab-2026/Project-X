# AI Agent Rules

This file is used to store context and rules that the AI agent should follow automatically in this workspace.

# API rules
 - whenever you implement an API, make sure you take care of the error handling and the feedback given to the user on what went wrong and how to avoid this error again

# security rules
 - never put a key (encryption key, api key, JWT secret, db uri) on the server directly or on the client server; ALWAYS USE .env FILES