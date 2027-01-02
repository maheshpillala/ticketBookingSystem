// Pipe into the test API container. The fixture emulates a lost response after
// an external capture, and an exhausted job that needs administrator replay.
import assert from 'node:assert/strict';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { setTimeout as pause } from 'node:timers/promises';
if (process.env.SHOWTIME_DISPOSABLE !== 'yes') throw Error('Use an isolated throwaway stack');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const {
    rows: [admin],
  } = await db.query(
    "INSERT INTO users(name,email,password_hash,role) VALUES('Test',gen_random_uuid()::text||'@example.com','disabled','admin') RETURNING id",
  );
  const token = jwt.sign({ id: admin.id }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const {
    rows: [booking],
  } = await db.query(
    `INSERT INTO bookings(user_id,show_id,status,total_amount,expires_at)
 SELECT $1,id,'failed',200,now()-interval '1 minute' FROM shows LIMIT 1 RETURNING id`,
    [admin.id],
  );
  await db.query(
    "INSERT INTO sandbox_charges VALUES($1,gen_random_uuid()::text,200,'captured',now())",
    [booking.id],
  );
  const {
    rows: [event],
  } = await db.query(
    "INSERT INTO outbox_events(booking_id,kind,dead_at,reason) VALUES($1,'send-cancellation',now(),'synthetic failure') RETURNING id",
    [booking.id],
  );
  const r = await fetch(
    'http://express-app-1:5000/api/v1/admin/jobs/dead/' + event.id + '/replay',
    { method: 'POST', headers: { authorization: 'Bearer ' + token } },
  );
  assert.equal(r.status, 202);
  for (let i = 0; i < 25; i++) {
    const {
      rows: [result],
    } = await db.query(
      'SELECT state,(SELECT count(*) FROM notification_inbox WHERE event_id=$2) AS deliveries FROM sandbox_charges WHERE booking_id=$1',
      [booking.id, event.id],
    );
    if (result.state === 'refunded' && result.deliveries === '1') break;
    if (i === 24) assert.fail('Recovery timed out');
    await pause(1000);
  }
  await assert.rejects(
    db.query('UPDATE audit_log SET action=$1 WHERE entity_id=$2', ['test', booking.id]),
    /append only/,
  );
  console.log('Orphaned capture refunded, dead letter replayed once, audit update rejected');
} finally {
  await db.end();
}
