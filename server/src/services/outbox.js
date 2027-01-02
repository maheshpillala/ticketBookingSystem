import { query } from '../config/db.js';
import { bookingQueue } from '../queues/bookingQueue.js';
import { carrier, events, log, span } from '../config/observability.js';

// The caller supplies its transaction. A rollback removes both rows.
export async function enqueueAfterCommit(db, id, kind) {
  await db.query('INSERT INTO outbox_events(booking_id,kind,trace) VALUES($1,$2,$3)', [
    id,
    kind,
    carrier(),
  ]);
}
// SKIP LOCKED divides work among relays. The lease expires even if a process
// dies after claiming a batch. Redis job IDs and the SQL inbox absorb repeats.
export async function relay() {
  const { rows } = await query(`WITH due AS (
 SELECT id FROM outbox_events WHERE delivered_at IS NULL AND dead_at IS NULL
 AND next_attempt<=now() ORDER BY next_attempt LIMIT 25 FOR UPDATE SKIP LOCKED)
 UPDATE outbox_events e SET next_attempt=now()+interval '60 seconds',attempts=attempts+1
 FROM due WHERE e.id=due.id RETURNING e.*`);
  for (const e of rows) {
    try {
      const job = await bookingQueue.add(
        e.kind,
        { eventId: e.id, trace: e.trace },
        { jobId: e.id },
      );
      if ((await job.getState()) === 'failed') await deadLetter(e.id, 'BullMQ attempts exhausted');
    } catch (error) {
      log.warn({ eventId: e.id, code: error.code }, 'Relay will retry');
      if (e.attempts >= 8) await deadLetter(e.id, 'Broker unavailable');
    }
  }
}
export async function deadLetter(id, reason) {
  await query(
    'UPDATE outbox_events SET dead_at=now(),reason=$2 WHERE id=$1 AND delivered_at IS NULL',
    [id, reason],
  );
  events.inc({ event: 'dead_letter' });
}
export async function deliver(job) {
  const { eventId, trace } = job.data;
  return span(
    'worker.notification',
    async () => {
      // The simulator's side effect is an inbox record. A real mail provider
      // would also need its own idempotency key for the same event.
      const result = await query(
        `WITH event AS (
 UPDATE outbox_events SET delivered_at=now() WHERE id=$1 AND delivered_at IS NULL AND dead_at IS NULL RETURNING id)
 INSERT INTO notification_inbox(event_id) SELECT id FROM event ON CONFLICT DO NOTHING`,
        [eventId],
      );
      if (result.rowCount) {
        log.info({ eventId, kind: job.name }, 'Demo notification delivered');
        events.inc({ event: 'notification' });
      }
    },
    trace,
  );
}
