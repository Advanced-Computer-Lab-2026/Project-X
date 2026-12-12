import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import connectDB from './config/db.js';
import { getAuthConfig } from './config/jwt.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import advisorRoutes from './src/routes/advisorRoutes.js';
import studentRoutes from './src/routes/studentRoutes.js';
import advisingStudentRoutes from './routes/advisingStudentRoutes.js';
import advisingScheduleHistoryRoutes from './routes/advisingScheduleHistoryRoutes.js';
import extraHoursSettlementRoutes from './routes/extraHoursSettlementRoutes.js';
import advisingScheduleRoutes from './routes/advisingScheduleRoutes.js';
import schedulingRoutes from './routes/schedulingRoutes.js';
import courseOfferingRoutes from './routes/courseOfferingRoutes.js';
import courseOfferingRequestRoutes from './routes/courseOfferingRequestRoutes.js';
import academicMetaRoutes from './routes/academicMetaRoutes.js';
import academicTermRoutes from './routes/academicTermRoutes.js';
import courseRoutes from './routes/courseRoutes.js';
import calendarRoutes from './routes/calendarRoutes.js';
import graduationPlanRoutes from './routes/graduationPlanRoutes.js';
import exitExamRoutes from './routes/exitExamRoutes.js';
import gpaConverterRoutes from './routes/gpaConverterRoutes.js';
import roomReservationRoutes from './routes/roomReservationRoutes.js';
import libraryRoutes from './routes/libraryRoutes.js';
import { startLibraryScheduler } from './services/libraryScheduler.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();
const port = Number(process.env.PORT || 4000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5175')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use('/api/room-reservations', express.json({ limit: '4mb' }), roomReservationRoutes);
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({
    success: connected,
    data: { status: connected ? 'ok' : 'database-unavailable' },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/coordinator/advisors', advisorRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/advising-students', extraHoursSettlementRoutes); // Reqs 90-95; must precede advisingStudentRoutes (its staff-only guard)
app.use('/api/advising-students', advisingStudentRoutes);
app.use('/api/advising-schedule-history', advisingScheduleHistoryRoutes);
app.use('/api/advising-schedules', advisingScheduleRoutes);
app.use('/api/scheduling', schedulingRoutes);
app.use('/api/offerings', courseOfferingRoutes);
app.use('/api/course-offering-requests', courseOfferingRequestRoutes);
app.use('/api/academic-meta', academicMetaRoutes);
app.use('/api/academic-terms', academicTermRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/graduation-plans', graduationPlanRoutes);
app.use('/api/exit-exams', exitExamRoutes);
app.use('/api/gpa-converter', gpaConverterRoutes);
app.use('/api/library', libraryRoutes);
app.use(errorHandler);
app.use((_req, res) => res.status(404).json({
  success: false,
  error: {
    code: 'ROUTE_NOT_FOUND',
    message: 'That API route does not exist.',
    hint: 'Check the route URL and try again.',
  },
}));

export { app };

async function startServer() {
  getAuthConfig();
  await connectDB();
  await new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log('API listening on http://localhost:' + port);
      startLibraryScheduler();
      resolve();
    });
    server.once('error', reject);
  });
}

const entryFile = process.argv[1];
if (entryFile && import.meta.url === new URL('file://' + entryFile.replaceAll('\\', '/')).href) {
  startServer().catch((error) => {
    console.error('Startup failed:', error.name);
    console.error(error.message || 'Check MONGO_URI, database credentials, and Atlas network access.');
    process.exitCode = 1;
  });
}
