import { createServer } from 'node:http';
import { scheduleAll } from './cronScheduler.js';
import booking from './bookingWorker.js';
import cleanup from './cleanupWorker.js';
import report from './reportWorker.js';
import { relay } from '../services/outbox.js';
import { reconcile } from '../services/gateway.js';
import { log, provider, Gauge } from '../config/observability.js';
import pool, { query, replica } from '../config/db.js';
import redis from '../config/redis.js';
import { allQueues } from '../queues/all.js';
import { seed } from '../config/seed.js';
import { listMovies } from '../services/movieService.js';

const depth = new Gauge({
  name: 'showtime_queue_waiting',
  help: 'Waiting jobs',
  labelNames: ['queue'],
});
const metricsServer = createServer((req, res) => {
  if (req.url !== '/metrics') {
    res.writeHead(404);
    return res.end();
  }
  import('prom-client')
    .then(async ({ register }) => {
      res.setHeader('Content-Type', register.contentType);
      res.end(await register.metrics());
    })
    .catch(() => {
      res.writeHead(503);
      res.end();
    });
});
metricsServer.listen(9100);
await scheduleAll();
let cycle,
  stopping = false,
  lastMaintenance = 0,
  lastSeed = 0;
async function tick() {
  if (cycle || stopping) return;
  // A single in-flight cycle bounds timer work even if the broker is slow.
  cycle = (async () => {
    await relay();
    if (Date.now() - lastMaintenance > 10000) {
      await reconcile();
      for (const q of allQueues) depth.set({ queue: q.name }, await q.getWaitingCount());
      lastMaintenance = Date.now();
    }
    if (Date.now() - lastSeed > 3600000) {
      await query('DELETE FROM response_replays WHERE expires_at<=now()');
      await query('DELETE FROM used_refresh_tokens WHERE expires_at<now()');
      if (process.env.AUTO_SEED === 'true') {
        await seed();
        await listMovies({});
      }
      lastSeed = Date.now();
    }
  })();
  try {
    await cycle;
  } catch (e) {
    log.error({ code: e.code }, 'Worker maintenance failed');
  } finally {
    cycle = null;
  }
}
const timer = setInterval(tick, 1000);
tick();
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  metricsServer.close();
  setTimeout(() => process.exit(1), 25000).unref();
  await cycle?.catch(() => {});
  await Promise.all([booking, cleanup, report].map((w) => w.close()));
  await Promise.all(allQueues.map((q) => q.close()));
  await Promise.all([redis.quit(), pool.end(), replica?.end(), provider.shutdown()]);
  log.info('Worker drained');
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
