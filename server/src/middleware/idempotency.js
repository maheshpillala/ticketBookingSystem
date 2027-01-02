import { createHash, randomUUID } from 'node:crypto';
import { query } from '../config/db.js';
import { log } from '../config/observability.js';
import redis from '../config/redis.js';
import AppError from '../utils/AppError.js';

// SET NX protects concurrent requests. The payment UNIQUE constraint and row
// lock remain authoritative even after a crash, timeout or Redis eviction.
export async function idempotencyMiddleware(req, res, next) {
  req.body ??= {};
  const key = req.get('Idempotency-Key') || req.body?.idempotency_key;
  if (
    !/^[\w-]{8,128}$/.test(key || '') ||
    typeof key !== 'string' ||
    (req.body.idempotency_key && req.body.idempotency_key !== key)
  )
    return next(new AppError('Provide one valid idempotency key.', 400));
  req.body.idempotency_key = key;
  const hash = (v) => createHash('sha256').update(v).digest('hex');
  const slot = 'idem:v2:' + hash(JSON.stringify([req.user.id, req.baseUrl, req.path, key]));
  const fingerprint = hash(
    JSON.stringify([
      req.body.booking_id,
      req.body.payment_method,
      req.body.amount,
      req.body.method,
    ]),
  );
  const pending = JSON.stringify({ owner: randomUUID(), fingerprint });
  try {
    if (!(await redis.set(slot, pending, 'EX', 30, 'NX'))) {
      const found = JSON.parse((await redis.get(slot)) || 'null');
      if (found && found.fingerprint !== fingerprint)
        return next(new AppError('Key reused with a different request.', 409));
      if (!found?.body)
        return res
          .set('Retry-After', '1')
          .status(409)
          .json({ status: 'fail', message: 'Request processing. Retry shortly.' });
      return res.set('Idempotent-Replayed', 'true').status(found.status).json(found.body);
    }
    // Cold cache after a Redis restart. Check durable receipts before calling
    // even the simulated provider. The same key cannot change amounts or seats.
    const prior = (
      await query(
        'SELECT fingerprint,status,body FROM response_replays WHERE slot=$1 AND expires_at>now()',
        [slot],
      )
    ).rows[0];
    if (prior) {
      await redis.eval(
        "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end",
        1,
        slot,
        pending,
      );
      if (prior.fingerprint !== fingerprint)
        return next(new AppError('Key reused with a different request.', 409));
      return res.set('Idempotent-Replayed', 'true').status(prior.status).json(prior.body);
    }
    // Compare the owner before replacing or deleting. A delayed response must
    // never overwrite the next caller's lease. Transient failures stay retryable.
    const send = res.json.bind(res);
    res.json = (body) => {
      const reply =
        res.statusCode < 300 ? JSON.stringify({ fingerprint, body, status: res.statusCode }) : '';
      const persist = reply
        ? query(
            'INSERT INTO response_replays(slot,fingerprint,status,body) VALUES ($1,$2,$3,$4) ON CONFLICT(slot) DO UPDATE SET fingerprint=excluded.fingerprint,status=excluded.status,body=excluded.body,expires_at=excluded.expires_at WHERE response_replays.expires_at<=now()',
            [slot, fingerprint, res.statusCode, body],
          )
        : Promise.resolve();
      persist
        .catch(() => log.warn('Replay store unavailable'))
        .then(() =>
          redis.eval(
            "if redis.call('GET',KEYS[1])==ARGV[1] then if ARGV[2]=='' then return redis.call('DEL',KEYS[1]) else return redis.call('SET',KEYS[1],ARGV[2],'EX',86400) end end",
            1,
            slot,
            pending,
            reply,
          ),
        )
        .catch(() => {})
        .finally(() => send(body));
      return res;
    };
    next();
  } catch {
    next(new AppError('Idempotency store unavailable.', 503));
  }
}
