import 'dotenv/config';
import express from 'express';
import { connectDatabase } from './config/database.js';

const app = express();
const port = Number(process.env.PORT || 5000);

app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    data: { status: 'ok' },
  });
});

async function startServer() {
  await connectDatabase();

  app.listen(port, () => {
    console.log(`API listening on port ${port}`);
  });
}

startServer().catch(() => {
  console.error(
    'Startup failed. Check your .env, database credentials, and Atlas network access.',
  );
  process.exitCode = 1;
});