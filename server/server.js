import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import connectDB from './config/db.js';
import academicTermRoutes from './routes/academicTermRoutes.js'
import courseRoutes from './routes/courseRoutes.js'
import { getAuthConfig } from './config/jwt.js';
import authRoutes from './routes/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import advisingStudentRoutes from './routes/advisingStudentRoutes.js';
import schedulingRoutes from './routes/schedulingRoutes.js';
import courseOfferingRoutes from './routes/courseOfferingRoutes.js';
import academicMetaRoutes from './routes/academicMetaRoutes.js';

const app = express();
const port = Number(process.env.PORT || 5000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean);

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok' } });
});

app.use('/api/auth', authRoutes);
app.use('/api/advising-students', advisingStudentRoutes);
app.use('/api/scheduling', schedulingRoutes);
app.use('/api/offerings', courseOfferingRoutes);
app.use('/api/academic-meta', academicMetaRoutes);
app.use('/api/academic-terms', academicTermRoutes);
app.use('/api/courses', courseRoutes);
app.use(errorHandler);

async function startServer() {
  getAuthConfig();
  await connectDB();
  app.listen(port, () => {
    console.log(`Server is listening on port ${port}`);
  });
}

startServer().catch((error) => {
  console.error('Startup failed:', error.name);
  if (error.name === 'JWTConfigurationError') {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  console.error('Error code:', error.code ?? 'Not provided');
  console.error('Check MONGO_URI, database credentials, and Atlas network access.');
  process.exitCode = 1;
});
