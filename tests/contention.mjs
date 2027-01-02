// Feed to node --input-type=module inside a disposable API container.
// Standard JWTs for database fixtures avoid measuring registration throttles.
import pg from 'pg';
import jwt from 'jsonwebtoken';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
if (process.env.SHOWTIME_DISPOSABLE !== 'yes') throw Error('Disposable Compose stack required');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { rows: users } = await db.query(`INSERT INTO users(name,email,password_hash)
 SELECT 'Fixture',gen_random_uuid()::text||'@example.com','disabled'
 FROM generate_series(1,100) RETURNING id`);
  const {
    rows: [seat],
  } = await db.query(`SELECT ss.id,ss.show_id FROM show_seats ss JOIN shows sh ON sh.id=ss.show_id
 WHERE ss.status='available' AND sh.show_time>now()+interval '10 minutes' ORDER BY sh.show_time DESC,ss.id LIMIT 1`);
  const clients = users.map(({ id }, i) => async (path, body) => {
    const res = await fetch(
      'http://express-app-' + (1 + (i % 3)) + ':5000/api/v1/bookings/' + path,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '2m' }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      },
    );
    return { status: res.status, data: (await res.json()).data };
  });
  const result = await Promise.all(
    clients.map((post) => post('lock-seats', { show_id: seat.show_id, show_seat_ids: [seat.id] })),
  );
  assert.equal(result.filter((r) => r.status === 201).length, 1);
  assert.equal(result.filter((r) => r.status === 409).length, 99);
  const winner = result.findIndex((r) => r.status === 201),
    post = clients[winner],
    id = result[winner].data.booking.id;
  const pay = { booking_id: id, idempotency_key: randomUUID(), payment_method: 'demo' };
  const retries = await Promise.all(Array.from({ length: 5 }, () => post('confirm', pay)));
  assert.ok(retries.some((r) => r.status === 200));
  assert.ok(retries.every((r) => [200, 409].includes(r.status)));
  assert.equal((await post('confirm', pay)).status, 200);
  assert.equal(
    (await db.query("SELECT id FROM payments WHERE booking_id=$1 AND status='success'", [id]))
      .rowCount,
    1,
  );
  assert.equal((await post('cancel/' + id, {})).status, 200);
  console.log(
    '100 customers across 3 API instances, 1 hold, 99 conflicts, 1 successful payment row, cancellation OK',
  );
} finally {
  await db.end();
}
