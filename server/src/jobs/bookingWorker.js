import { Worker } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { deliver, deadLetter } from '../services/outbox.js';
import { log } from '../config/observability.js';

// Dead letters live in PostgreSQL so Redis eviction cannot destroy the replay
// record. The relay also detects terminal jobs if this listener loses its DB.
const worker = new Worker('booking-queue', deliver, {
  connection: redisConnection,
  concurrency: 5,
});
worker.on('failed', (job, error) => {
  if (job?.attemptsMade >= job?.opts.attempts)
    deadLetter(job.data.eventId, error.name).catch(() => log.warn('Deferred dead letter'));
});
worker.on('error', (error) => log.error({ code: error.code }, 'Worker transport error'));
export default worker;
