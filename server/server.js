import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import connectDB from './config/db.js';
import authRoutes from './src/routes/authRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import advisorRoutes from './src/routes/advisorRoutes.js';
import studentRoutes from './src/routes/studentRoutes.js';
import advisingStudentRoutes from './routes/advisingStudentRoutes.js';

const app = express();
const port = Number(process.env.PORT || 5000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean);

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({
    success: connected,
    data: { status: connected ? 'ok' : 'database-unavailable' },
    ...(!connected ? { error: { code: 'DATABASE_UNAVAILABLE', message: 'The database connection is not ready.', hint: 'Check the server connection and try again.' } } : {}),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/coordinator/advisors', advisorRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/advising-students', advisingStudentRoutes);

app.use((_req, res) => res.status(404).json({
  success: false,
  error: { code: 'ROUTE_NOT_FOUND', message: 'That API route does not exist.', hint: 'Check the route URL and try again.' },
}));

app.use((error, _req, res, _next) => {
  if (error?.code === 11000) return res.status(409).json({ success: false, error: { code: 'DUPLICATE_RECORD', message: 'A record with this value already exists.', hint: 'Check the email or student ID and try again.' } });
  if (error?.name === 'ValidationError') return res.status(400).json({ success: false, error: { code: 'VALIDATION_FAILED', message: 'Some submitted information is invalid.', hint: 'Review the highlighted values and try again.' } });
  if (error?.name === 'CastError') return res.status(400).json({ success: false, error: { code: 'INVALID_ID', message: 'The selected record ID is invalid.', hint: 'Refresh the page and select the record again.' } });
  console.error('API request failed:', error?.name || 'UnknownError', error?.code || 'NO_CODE');
  return res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.', hint: 'Try again. If the problem continues, contact the system administrator.' } });
});

export { app };

async function startServer() {
  await connectDB();
  app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((error) => {
    console.error('Startup failed:', error.name);
    console.error('Error code:', error.code ?? 'Not provided');
    console.error('Check MONGO_URI, database credentials, and Atlas network access.');
    process.exitCode = 1;
  });
}
