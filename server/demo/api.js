import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  films,
  rows,
  venues,
  schedule,
  validateSelection,
  nextStatus,
} from '../src/domain/cinema.js';
import AppError from '../src/utils/AppError.js';

const derive = promisify(scrypt);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (message, code = 400) => {
  throw new AppError(message, code);
};
const random = () => randomBytes(32).toString('hex');
const lifetime = 12 * 3600000;

async function authenticate(store, action, input) {
  const email = String(input.email || '')
    .trim()
    .toLowerCase();
  const { password } = input;
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    typeof password !== 'string' ||
    password.length > 128 ||
    password.length < 8
  )
    fail('Enter a valid email and password.');
  const key = 'users/' + digest(email);
  let account;
  if (action === 'register') {
    const name = String(input.name || '').trim();
    if (
      name.length < 2 ||
      name.length > 100 ||
      !/[a-z]/.test(password) ||
      !/[A-Z]/.test(password) ||
      !/\d/.test(password)
    )
      fail('Enter a name and use upper and lowercase letters and a number.');
    const salt = random();
    account = {
      id: randomUUID(),
      name,
      salt,
      hash: (await derive(password, salt, 64)).toString('hex'),
    };
    if (!(await store.setJSON(key, account, { onlyIfNew: true })).modified)
      fail('Email already registered. Sign in instead.', 409);
  } else {
    account = await store.get(key, { type: 'json' });
    const value = await derive(password, account?.salt || random(), 64);
    if (!account || !timingSafeEqual(Buffer.from(account.hash, 'hex'), value))
      fail('Incorrect email or password.', 401);
  }
  const accessToken = random();
  await store.setJSON('sessions/' + digest(accessToken), {
    id: account.id,
    expires: Date.now() + lifetime,
  });
  return { user: { name: account.name, id: account.id }, accessToken };
}

function getShow(id) {
  for (const movie of films) {
    for (const venue of schedule(movie)) {
      const show = venue.shows.find((s) => s.id === id);
      if (show)
        return {
          ...show,
          venue_name: venue.venue_name,
          city_name: venue.city_name,
          movie_title: movie.title,
          poster_url: movie.poster_url,
        };
    }
  }
  fail('Show unavailable. Pick another time.', 404);
}

function seatsFor(show, bookings) {
  const busy = new Map();
  for (const b of bookings) {
    if (b.show_id === show.id && ['pending', 'confirmed'].includes(b.status)) {
      for (const s of b.seats) busy.set(s.id, b.status === 'pending' ? 'locked' : 'booked');
    }
  }
  return Object.fromEntries(
    rows.map(({ row_label, seat_type }, i) => [
      row_label,
      Array.from({ length: 10 }, (_, j) => {
        const id = 10 * i + j + 1;
        return {
          show_seat_id: id,
          seat_type,
          seat_number: j + 1,
          status: busy.get(id) || 'available',
          label: row_label + (j + 1),
        };
      }),
    ]),
  );
}

// One bounded ledger makes a group of seats and its booking a single atomic write.
// Strong reads and ETag preconditions serialize changes across function instances.
async function ledger(store, write, run) {
  for (let n = 0; n < 8; n++) {
    const snapshot = await store.getWithMetadata('reservations', { type: 'json' });
    const now = Date.now();
    const bookings = (snapshot?.data || [])
      .filter((b) => Date.parse(b.show_time) > now - 7 * 86400000)
      .map((b) => ({ ...b, status: nextStatus(b, 'expire', now) }));
    const result = run(bookings);
    if (!write) return result;
    const condition = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    if ((await store.setJSON('reservations', bookings, condition)).modified) return result;
  }
  fail('Another booking just changed. Try again.', 409);
}

async function dispatch(store, request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/(?:v1\/)?/, '');
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') fail('Unsupported method.', 405);
  let input = {};
  if (post) {
    const raw = await request.text();
    if (raw.length > 4096) fail('Request too large.', 413);
    try {
      input = JSON.parse(raw || '{}');
    } catch {
      fail('Invalid request.');
    }
    if (!input || typeof input !== 'object') fail('Invalid request.');
  }
  if (post && ['auth/login', 'auth/register'].includes(path))
    return authenticate(store, path.split('/')[1], input);
  if (!post && path === 'movies') return { movies: films, transport: 'poll' };
  if (!post && path === 'cities') return { cities: venues.map((v) => ({ name: v.city_name })) };
  const list = path.match(/^movies\/(\d+)\/shows$/);
  if (!post && list) {
    const movie = films.find((f) => f.id === Number(list[1]));
    if (!movie) fail('Film unavailable.', 404);
    return { movie, venues: schedule(movie) };
  }
  const map = path.match(/^shows\/(\d+)\/seats$/);
  if (!post && map) {
    const show = getShow(Number(map[1]));
    return ledger(store, false, (bookings) => ({ show, seat_map: seatsFor(show, bookings) }));
  }
  const token = request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const session = token && (await store.get('sessions/' + digest(token), { type: 'json' }));
  if (!session || session.expires <= Date.now())
    fail('Session expired. Please sign in again.', 401);
  const owner = session.id;
  return ledger(store, post, (bookings) => {
    if (!post && path === 'bookings/my-bookings') {
      // Blobs holds a newest-first array. Use a stable booking ID as the
      // continuation token. Only the SQL backend gets indexed seeks.
      const mine = bookings.filter((b) => b.owner === owner);
      const cursor = url.searchParams.get('cursor');
      const limit = Math.min(
        50,
        Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 10),
      );
      const start = cursor ? mine.findIndex((b) => b.id === cursor) + 1 : 0;
      if (cursor && !start) fail('History changed. Refresh My tickets.', 400);
      const page = mine.slice(start, start + limit),
        more = start + limit < mine.length;
      return {
        bookings: page,
        pagination: { limit, hasNextPage: more, nextCursor: more ? page.at(-1).id : null },
      };
    }
    if (post && path === 'bookings/lock-seats') {
      const show = getShow(input.show_id);
      const ids = input.show_seat_ids;
      validateSelection(ids);
      const all = Object.values(seatsFor(show, bookings)).flat();
      const seats = ids.map((id) => {
        const s = all[id - 1];
        if (!s) fail('Invalid seat.');
        if (s.status !== 'available') fail('That seat is no longer available.', 409);
        return { id, label: s.label, type: s.seat_type, price: show.prices[s.seat_type] };
      });
      const now = Date.now();
      const booking = {
        ...show,
        show_id: show.id,
        id: randomUUID(),
        owner,
        seats,
        status: 'pending',
        booked_at: new Date(now).toISOString(),
        total_amount: seats.reduce((sum, s) => sum + s.price, 0),
        expires_at: new Date(Math.min(now + 300000, Date.parse(show.show_time))).toISOString(),
      };
      bookings.unshift(booking);
      return { booking };
    }
    const cancel = path.match(/^bookings\/cancel\/([\da-f-]+)$/);
    if (!post || (!cancel && path !== 'bookings/confirm')) fail('Route not found.', 404);
    const booking = bookings.find(
      (b) => b.id === (cancel ? cancel[1] : input.booking_id) && b.owner === owner,
    );
    if (!booking) fail('Booking not found.', 404);
    if (!cancel) {
      if (
        input.payment_method !== 'demo' ||
        typeof input.idempotency_key !== 'string' ||
        !/^[\w-]{8,128}$/.test(input.idempotency_key)
      )
        fail('Use demo payment with a valid request ID.');
      if (booking.status === 'confirmed' && booking.key === input.idempotency_key)
        return { booking, idempotent: true, payment: { status: 'success' } };
      if (
        bookings.some(
          (b) => b.owner === owner && b.id !== booking.id && b.key === input.idempotency_key,
        )
      )
        fail('Payment key already used.', 409);
      booking.key = input.idempotency_key;
    }
    booking.status = nextStatus(booking, cancel ? 'cancel' : 'confirm');
    if (booking.status === 'failed') fail('Your hold expired. Choose seats again.', 409);
    return { booking, payment: { status: cancel ? 'cancelled' : 'success' } };
  });
}

export async function handle(request, store) {
  // One identifier for support. Never log request bodies or bearer tokens.
  const traceId = randomBytes(16).toString('hex');
  const reply = (body, status) =>
    Response.json(body, {
      status,
      headers: { 'Cache-Control': 'private, no-store', 'X-Trace-Id': traceId },
    });
  try {
    const data = await dispatch(store, request);
    return reply(
      { status: 'success', data },
      /\/(register|lock-seats)$/.test(new URL(request.url).pathname) ? 201 : 200,
    );
  } catch (error) {
    if (error instanceof AppError)
      return reply({ status: 'fail', message: error.message }, error.statusCode);
    console.error('Booking storage error', traceId, error.name, error.status);
    return reply(
      { status: 'error', message: 'Booking service unavailable. Try again shortly.' },
      503,
    );
  }
}
