# AI Agent Rules

This file is used to store context and rules that the AI agent should follow automatically in this workspace.
# Version control rules (Extremely important)
 - before starting to change anything, you have to make check the branch you are working on, if it is the main branch; please notify the user that he is changing directly on the main branch
 
# API rules
 - whenever you implement an API, make sure you take care of the error handling and the feedback given to the user on what went wrong and how to avoid this error again

# security rules
 - never put a key (encryption key, api key, JWT secret, db uri) on the server directly or on the client server; ALWAYS USE .env FILES