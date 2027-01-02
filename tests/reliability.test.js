import test from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, withTimeout } from '../server/src/utils/retry.js';
import { memoryStore } from '../server/demo/memory.js';
import { handle } from '../server/demo/api.js';
import { films, schedule } from '../server/src/domain/cinema.js';

test('timeouts abort the operation and retries distinguish transient errors', async () => {
  let attempts = 0;
  await assert.rejects(
    withTimeout(
      (signal) =>
        new Promise((resolve) => signal.addEventListener('abort', () => setImmediate(resolve))),
      15,
    ),
    { code: 'ETIMEDOUT' },
  );
  assert.equal(
    await withRetry(
      async () => {
        if (++attempts < 3) throw Object.assign(Error(), { code: 'ECONNRESET' });
        return 1;
      },
      { base: 1 },
    ),
    1,
  );
  await assert.rejects(
    withRetry(async () => {
      attempts++;
      throw Error('permanent');
    }),
    /permanent/,
  );
  assert.equal(attempts, 4);
});
test('Netlify v1 traces, cursor boundaries and payment key reuse', async () => {
  const store = memoryStore();
  let token;
  async function request(path, body, status = 200) {
    const r = await handle(
      new Request('http://localhost/api/v1/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token },
        body: body ? JSON.stringify(body) : undefined,
      }),
      store,
    );
    assert.equal(r.status, status);
    assert.match(r.headers.get('x-trace-id'), /^[a-f0-9]{32}$/);
    return (await r.json()).data;
  }
  token = (
    await request(
      'auth/register',
      { name: 'Test', email: 'test@example.com', password: 'Example123' },
      201,
    )
  ).accessToken;
  const hold = async (n) =>
    (
      await request(
        'bookings/lock-seats',
        { show_id: schedule(films[0])[0].shows.at(-1).id, show_seat_ids: [n] },
        201,
      )
    ).booking;
  const first = await hold(1),
    second = await hold(2);
  const page = await request('bookings/my-bookings?limit=1');
  assert.equal(page.bookings[0].id, second.id);
  await hold(3);
  const older = await request('bookings/my-bookings?limit=1&cursor=' + page.pagination.nextCursor);
  assert.equal(older.bookings[0].id, first.id);
  assert.equal(older.pagination.nextCursor, null);
  await request('bookings/my-bookings?cursor=bad', null, 400);
  const pay = { payment_method: 'demo', idempotency_key: crypto.randomUUID() };
  await request('bookings/confirm', { ...pay, booking_id: first.id });
  await request('bookings/confirm', { ...pay, booking_id: second.id }, 409);
});
