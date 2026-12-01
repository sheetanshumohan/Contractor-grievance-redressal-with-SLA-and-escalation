import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { connectDb, disconnectDb } from './db/connection.js';
import { seedDatabase } from './db/seed.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';

async function main(): Promise<void> {
  const env = getEnv();
  await connectDb(env.MONGO_URI);
  await seedDatabase();
  startScheduler();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(
      JSON.stringify({
        event: 'server_started',
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        tz: env.TZ,
      }),
    );
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(JSON.stringify({ event: 'shutdown_initiated', signal }));
    stopScheduler();
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
