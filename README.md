# Project-X

## Frameworks and Technologies Used
- **Frontend:** React (built with Vite) for a fast and modern user interface.
- **Backend:** Node.js with Express.js for building the REST API.
- **Database:** MongoDB (via Mongoose) for the NoSQL database.

## How to Setup the Project (for the first time)

1. **Clone the repository** to your local machine.
2. **Install dependencies:**
   - Open a terminal in the `client` folder and run: `npm install`
   - Open another terminal in the `server` folder and run: `npm install`
3. **Environment Variables Setup:**
   - Navigate to the `server` directory.
   - You will see a file named `.env.example`. Make a copy of this file and rename it to `.env`.
   - Open your new `.env` file and replace the placeholder values with your actual configuration (such as your MongoDB Atlas connection string). 

## if you already have the project set up
 - please make sure to pull from the main first before creating your branch.
 - your feature branch should be based on the main branch
## Running the Project Locally

The project consists of two separate applications that need to be run concurrently in two different terminal windows.

### 1. Start the Server
Open a terminal in the `server` folder and run:
```bash
npm run server
```

**Why Nodemon?** 
The server uses **nodemon** instead of standard node. Nodemon is a utility that monitors your project directory for any file changes and automatically restarts the server. This makes development much faster since you don't have to manually stop and start the server every time you save a file!

### 2. Start the Client
Open a new terminal in the `client` folder and run:
```bash
npm run dev
```

The frontend will start running (typically on `http://localhost:5173`) and will automatically connect to your backend API.