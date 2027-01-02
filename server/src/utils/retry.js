import { setTimeout as sleep } from 'node:timers/promises';

// Deadlines bound the caller's wait. The operation must also honor the signal
// (e.g. fetch) or have its own server-side timeout (e.g. PostgreSQL).
export async function withTimeout(work, ms) {
  const ctl = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => work(ctl.signal)),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = Object.assign(Error('Deadline exceeded'), { code: 'ETIMEDOUT' });
          ctl.abort(error);
          reject(error);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
// Retry only transient errors and only safe, idempotent operations.
// Full jitter spreads clients across the backoff interval after an outage.
export async function withRetry(
  work,
  { attempts = 3, base = 80, deadline = 4000, timeout = 1100 } = {},
) {
  const end = Date.now() + deadline;
  for (let i = 0; i < attempts; i++) {
    try {
      return await withTimeout(work, Math.min(timeout, Math.max(1, end - Date.now())));
    } catch (err) {
      const wait = Math.floor(Math.random() * base * 2 ** i);
      if (
        !['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', '40001', '40P01', '55P03'].includes(err.code) ||
        i + 1 === attempts ||
        Date.now() + wait >= end
      )
        throw err;
      await sleep(wait);
    }
  }
}
