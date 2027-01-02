import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../server/demo/api.js';
import { memoryStore } from '../server/demo/memory.js';
import { films, schedule, nextStatus } from '../server/src/domain/cinema.js';

const store = memoryStore();
const base = process.env.BOOKING_TEST_URL;
async function call(path, body, token) {
  const req = new Request((base || 'http://localhost') + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await (base ? fetch(req) : handle(req, store));
  const { data, message } = await res.json();
  if (res.status >= 500) assert.fail(path + ' ' + res.status + ' ' + message);
  return { code: res.status, data };
}
test('dates roll forward, including past midnight in India', () => {
  const dates = schedule(films[0], Date.parse('2027-01-01T23:59:59+05:30'));
  assert.equal(dates[0].shows.length, 12);
  assert.equal(dates[0].shows[0].show_time, '2027-01-02T04:30:00.000Z');
});
test('expired holds cannot be paid and cleanup cannot free confirmed tickets', () => {
  const pending = { status: 'pending', expires_at: '2025-01-01', show_time: '2030-01-01' };
  assert.equal(nextStatus(pending, 'confirm', Date.parse('2025-01-01')), 'failed');
  assert.equal(nextStatus({ ...pending, status: 'confirmed' }, 'expire'), 'confirmed');
});
test('two sessions compete, confirm once, cancel and recover availability', async () => {
  const accounts = await Promise.all(
    ['One', 'Two'].map(async (name) => {
      const email = crypto.randomUUID() + '@example.com',
        password = crypto.randomUUID() + '1Ab';
      const res = await call('auth/register', { name, email, password });
      assert.equal(res.code, 201);
      return { email, password, token: res.data.accessToken };
    }),
  );
  const { email, password } = accounts[0];
  assert.equal((await call('auth/login', { email, password })).code, 200);
  const movie = (await call('movies')).data.movies.find((m) => m.title === 'Neon Hour');
  const shows = (await call('movies/' + movie.id + '/shows')).data.venues[0].shows;
  const show_id = shows.at(-1).id;
  const load = async () =>
    Object.values((await call('shows/' + show_id + '/seats')).data.seat_map).flat();
  const ids = (await load())
    .filter((s) => s.status === 'available')
    .slice(-2)
    .map((s) => s.show_seat_id);
  assert.equal(ids.length, 2);
  const lock = (token, seats) => call('bookings/lock-seats', { show_id, show_seat_ids: seats }, token);
  assert.equal((await lock(accounts[0].token, [ids[0], ids[0]])).code, 400);
  const results = await Promise.all(accounts.map((a) => lock(a.token, ids)));
  assert.deepEqual(results.map((r) => r.code).sort(), [201, 409]);
  const winner = results.findIndex((r) => r.code === 201);
  const owner = accounts[winner].token,
    other = accounts[1 - winner].token;
  const { id } = results[winner].data.booking;
  const pay = { booking_id: id, payment_method: 'demo', idempotency_key: crypto.randomUUID() };
  assert.equal((await call('bookings/confirm', pay, owner)).data.booking.status, 'confirmed');
  assert.equal((await call('bookings/confirm', pay, owner)).code, 200);
  assert.equal((await call('bookings/my-bookings', null, owner)).data.bookings.length, 1);
  assert.equal((await call('bookings/my-bookings', null, other)).data.bookings.length, 0);
  assert.equal((await call('bookings/cancel/' + id, {}, owner)).code, 200);
  assert.ok(
    (await load()).filter((s) => ids.includes(s.show_seat_id)).every((s) => s.status === 'available'),
  );
});
test('a pending hold expires on read without an active worker', { skip: !!base }, async () => {
  const account = await call('auth/register', {
    name: 'Expiry',
    email: 'expiry@example.com',
    password: 'Sample123',
  });
  const show_id = schedule(films[0])[0].shows.at(-1).id;
  const result = await call(
    'bookings/lock-seats',
    { show_id, show_seat_ids: [1] },
    account.data.accessToken,
  );
  assert.equal(result.code, 201);
  const bookings = await store.get('reservations');
  bookings[0].expires_at = new Date(0).toISOString();
  await store.setJSON('reservations', bookings);
  const data = await call('shows/' + show_id + '/seats');
  assert.equal(data.data.seat_map.A[0].status, 'available');
});
