// Three attempts means the first delivery plus two retries. Job IDs come from the SQL outbox.
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const bookingQueue = new Queue('booking-queue', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3, // Retry up to 3 times on failure
    backoff: { type: 'exponential', delay: 2000, jitter: 0.4 }, // randomized 2s and 4s backoff
    removeOnComplete: { count: 1000 }, // Keep last 1000 completed jobs
    removeOnFail: { count: 5000 }, // Keep last 5000 failed jobs (acts as DLQ)
  },
});
