// Run on a freshly seeded, isolated Compose project. Never point at a public
// host. This creates synthetic customers, reservations and sandbox receipts.
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { io } = createRequire(new URL('../client/package.json', import.meta.url))(
  'socket.io-client',
);
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || 18091);
let token;
async function api(route, body, expected = 200, headers = {}) {
  const res = await fetch(base + '/api/v1/' + route, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  assert.equal(
    res.status,
    expected,
    route + ' ' + res.status + ' ' + (res.status >= 400 ? text.slice(0, 120) : ''),
  );
  assert.ok(res.headers.get('x-trace-id'));
  return { data: text.startsWith('{') ? JSON.parse(text).data : null, headers: res.headers };
}
const user = await api(
  'auth/register',
  {
    name: 'Integration',
    email: randomUUID() + '@example.com',
    password: 'Test' + randomUUID() + '1',
  },
  201,
);
token = user.data.accessToken;
assert.ok(user.headers.get('x-ratelimit-limit'));
await api('auth/refresh', { refreshToken: user.data.refreshToken });
await api('auth/refresh', { refreshToken: user.data.refreshToken }, 401);
await api('admin/jobs/dead', null, 403);
const show = (await api('movies/1/shows')).data.venues[0].shows.at(-1);
const socket = io(base, { transports: ['websocket'], reconnection: false });
const event = (name) => once(socket, name, { signal: AbortSignal.timeout(7000) });
try {
  await event('connect');
  const joined = event('joined');
  socket.emit('join-show', { showId: show.id });
  await joined;
  const seats = Object.values((await api('shows/' + show.id + '/seats')).data.seat_map)
    .flat()
    .filter((s) => s.status === 'available');
  const hold = async (n) =>
    (
      await api(
        'bookings/lock-seats',
        { show_id: show.id, show_seat_ids: [seats[n].show_seat_id] },
        201,
      )
    ).data.booking;
  const changed = event('seat-update');
  const first = await hold(0);
  assert.equal((await changed)[0].status, 'locked');
  const second = await hold(1);
  const page = (await api('bookings/my-bookings?limit=1')).data;
  assert.equal(page.bookings[0].id, second.id);
  const older = (await api('bookings/my-bookings?limit=1&cursor=' + page.pagination.nextCursor))
    .data;
  assert.equal(older.bookings[0].id, first.id);
  assert.equal(older.bookings[0].seat_count, 1);
  await api('bookings/my-bookings?cursor=bad', null, 400);
  const pay = { booking_id: first.id, idempotency_key: randomUUID(), payment_method: 'demo' };
  await api('bookings/confirm', pay);
  assert.equal((await api('bookings/confirm', pay)).headers.get('idempotent-replayed'), 'true');
  await api('bookings/confirm', { ...pay, booking_id: second.id }, 409);
  if (process.env.SANDBOX_WEBHOOK_SECRET) {
    const body = { type: 'capture.completed', id: randomUUID(), booking_id: first.id },
      time = String(Math.floor(Date.now() / 1000));
    const headers = {
      'x-sandbox-time': time,
      'x-sandbox-signature': createHmac('sha256', process.env.SANDBOX_WEBHOOK_SECRET)
        .update(time + '.' + JSON.stringify(body))
        .digest('hex'),
    };
    await api('webhooks/sandbox', body, 401);
    assert.equal((await api('webhooks/sandbox', body, 200, headers)).data.replayed, false);
    assert.equal((await api('webhooks/sandbox', body, 200, headers)).data.replayed, true);
  }
  for (const b of [first, second]) await api('bookings/cancel/' + b.id, {});
  console.log(
    'Passed: auth rotation, admin denial, socket seat update, cursor, payment replay, payload conflict, cancellation. Webhooks:',
    !!process.env.SANDBOX_WEBHOOK_SECRET,
  );
} finally {
  socket.close();
}
