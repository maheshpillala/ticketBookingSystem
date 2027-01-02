import { query, getClient } from '../config/db.js';
import redis from '../config/redis.js';
import AppError from '../utils/AppError.js';
import { cacheDel, invalidatePattern, CACHE_KEYS } from '../utils/cache.js';

// ─── Section 6 imports ───
import { emitSeatUpdate } from './socketService.js';
import { addConfirmationJob, addCancellationJob } from '../queues/bookingQueue.js';

// ─── Constants ───

const SEAT_LOCK_TTL = parseInt(process.env.SEAT_LOCK_TTL_SECONDS) || 300; // 5 minutes
const BOOKING_EXPIRY_MINUTES = parseInt(process.env.BOOKING_EXPIRY_MINUTES) || 5;

/**
 * Generate Redis key for a seat lock
 * @param {number} showId
 * @param {number} seatId
 * @returns {string} e.g. "seat_lock:42:101"
 */
const seatLockKey = (showId, seatId) => `seat_lock:${showId}:${seatId}`;

import { randomUUID } from 'node:crypto';
import { nextStatus, validateSelection } from '../domain/cinema.js';

async function transaction(work) {
  const db = await getClient();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    if (error.code === '23505') throw new AppError('Payment key already used.', 409);
    throw error;
  } finally {
    db.release();
  }
}

// Only the holder of a specific reservation can remove its Redis lock.
// A delayed retry must never delete a later customer's hold.
async function unlock(keys, owner) {
  await Promise.allSettled(
    keys.map((key) =>
      redis.eval(
        "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",
        1,
        key,
        owner,
      ),
    ),
  );
}

async function publish(showId, seats, status) {
  await Promise.allSettled([cacheDel(CACHE_KEYS.seatMap(showId)), invalidatePattern('shows:*')]);
  for (const seat of seats) emitSeatUpdate(showId, seat.show_seat_id, status);
}

export async function lockSeats(userId, showId, ids) {
  validateSelection(ids);
  const bookingId = randomUUID();
  const keys = [];
  let result;
  try {
    result = await transaction(async (db) => {
      const {
        rows: [show],
      } = await db.query(
        `SELECT sh.*, m.title movie_title, sc.name screen_name,
        v.name venue_name FROM shows sh JOIN movies m ON m.id=sh.movie_id
        JOIN screens sc ON sc.id=sh.screen_id JOIN venues v ON v.id=sc.venue_id
        WHERE sh.id=$1 AND sh.is_active AND m.is_active AND sh.show_time>NOW()`,
        [showId],
      );
      if (!show) throw new AppError('This show is no longer available.', 404);

      const { rows: seats } = await db.query(
        `SELECT ss.id show_seat_id, ss.seat_id, ss.status, ss.version,
        s.row_label, s.seat_number, s.seat_type FROM show_seats ss JOIN seats s ON s.id=ss.seat_id
        WHERE ss.show_id=$1 AND ss.id=ANY($2) ORDER BY ss.id`,
        [showId, ids],
      );
      if (seats.length !== ids.length) throw new AppError('Invalid seats for this show.', 400);
      let total = 0;
      for (const seat of seats) {
        const key = seatLockKey(showId, seat.seat_id);
        if (
          seat.status !== 'available' ||
          !(await redis.set(key, bookingId, 'EX', SEAT_LOCK_TTL, 'NX'))
        ) {
          throw new AppError('A selected seat is no longer available.', 409);
        }
        keys.push(key);
        const change = await db.query(
          `UPDATE show_seats SET status='locked',locked_at=NOW(),
          locked_by=$1,version=version+1 WHERE id=$2 AND version=$3 AND status='available'`,
          [userId, seat.show_seat_id, seat.version],
        );
        if (!change.rowCount) throw new AppError('A seat just changed. Select again.', 409);
        seat.price = Number(show['price_' + seat.seat_type]);
        total += seat.price;
      }
      const expires = new Date(Math.min(Date.now() + BOOKING_EXPIRY_MINUTES * 60000, +show.show_time));
      const {
        rows: [booking],
      } = await db.query(
        `INSERT INTO bookings(id,user_id,show_id,total_amount,expires_at)
        VALUES ($1,$2,$3,$4,$5) RETURNING id,status,total_amount,booked_at,expires_at`,
        [bookingId, userId, showId, total, expires],
      );
      for (const seat of seats) {
        await db.query('INSERT INTO booking_seats (booking_id,show_seat_id,price) VALUES ($1,$2,$3)', [
          bookingId,
          seat.show_seat_id,
          seat.price,
        ]);
      }
      return { booking, show, locked_seats: seats, expires_at: expires };
    });
  } catch (error) {
    await unlock(keys, bookingId);
    throw error;
  }
  await publish(showId, result.locked_seats, 'locked');
  return result;
}

// Serialize payment, cancellation and cleanup against the same booking row.
// Do network side effects only after committing the booking and its seats.
async function transition(userId, id, action, method, key) {
  const result = await transaction(async (db) => {
    const {
      rows: [b],
    } = await db.query(
      `SELECT b.*, sh.show_time, m.title movie_title, v.name venue_name,
      u.email, u.name FROM bookings b JOIN users u ON b.user_id=u.id JOIN shows sh ON b.show_id=sh.id
      JOIN movies m ON sh.movie_id=m.id JOIN screens sc ON sh.screen_id=sc.id JOIN venues v ON v.id=sc.venue_id
      WHERE b.id=$1 FOR UPDATE OF b`,
      [id],
    );
    if (!b || (action !== 'expire' && b.user_id !== userId))
      throw new AppError('Booking not found.', 404);
    if (action === 'confirm' && b.status === 'confirmed') {
      const {
        rows: [payment],
      } = await db.query('SELECT * FROM payments WHERE booking_id=$1 AND idempotency_key=$2', [id, key]);
      if (payment)
        return {
          booking: { id, status: b.status, total_amount: b.total_amount },
          payment,
          message: 'Booking already confirmed.',
          idempotent: true,
        };
    }
    const status = nextStatus(b, action);
    if (status === b.status) return null;
    const confirm = status === 'confirmed';
    const refund = status === 'cancelled' && b.status === 'confirmed';
    let payment;
    if (confirm || refund) {
      // Demo payments are deterministic. No card numbers or transfers.
      const charges = await db.query(
        `INSERT INTO payments(booking_id,amount,status,payment_method,idempotency_key)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [
          id,
          b.total_amount,
          confirm ? 'success' : 'refunded',
          confirm ? method : 'demo',
          confirm ? key : null,
        ],
      );
      payment = charges.rows[0];
    }
    const {
      rows: [booking],
    } = await db.query(
      `UPDATE bookings SET status=$1,payment_id=COALESCE($2,payment_id)
      WHERE id=$3 RETURNING id,status,show_id,total_amount,payment_id,booked_at`,
      [status, confirm ? payment.id : null, id],
    );
    const { rows: seats } = await db.query(
      `UPDATE show_seats ss SET status=$1, locked_by=NULL,
      locked_at=NULL, version=version+1 FROM booking_seats bs, seats s
      WHERE bs.booking_id=$2 AND bs.show_seat_id=ss.id AND ss.seat_id=s.id
      AND (ss.status='locked' AND ss.locked_by=$3 OR ss.status='booked' AND $4)
      RETURNING ss.id show_seat_id, ss.seat_id, s.row_label, s.seat_number`,
      [confirm ? 'booked' : 'available', id, b.user_id, refund],
    );
    const count = await db.query('SELECT count(*) FROM booking_seats WHERE booking_id=$1', [id]);
    if (seats.length !== Number(count.rows[0].count)) throw new AppError('Seat hold has changed.', 409);
    return {
      booking: { ...booking, previous_status: b.status, new_status: status },
      payment: confirm ? payment : undefined,
      refund: refund ? payment : null,
      seats,
      b,
      message: confirm
        ? 'Booking confirmed.'
        : refund
          ? 'Booking cancelled and demo payment refunded.'
          : 'Hold released.',
    };
  });
  if (!result || result.idempotent) return result;
  const { seats, b, ...response } = result;
  await unlock(
    seats.map((s) => seatLockKey(b.show_id, s.seat_id)),
    id,
  );
  await publish(b.show_id, seats, response.booking.status === 'confirmed' ? 'booked' : 'available');
  if (response.booking.status === 'failed') {
    if (action !== 'expire') throw new AppError('Your hold expired. Choose seats again.', 409);
    return response;
  }
  const enqueue = action === 'confirm' ? addConfirmationJob : addCancellationJob;
  enqueue({
    bookingId: id,
    userEmail: b.email,
    userName: b.name,
    movieTitle: b.movie_title,
    showTime: b.show_time,
    venueName: b.venue_name,
    totalAmount: b.total_amount,
    refundAmount: Number(response.refund?.amount || 0),
    seats: seats.map((s) => s.row_label + s.seat_number),
  }).catch((err) => console.error('Notification failed', err.message));
  return response;
}

export const confirmBooking = (user, id, method, key) => transition(user, id, 'confirm', method, key);
export const cancelBooking = (user, id) => transition(user, id, 'cancel');
export async function expirePendingBookings() {
  const { rows } = await query(
    "SELECT id FROM bookings WHERE status='pending' AND expires_at<=NOW() LIMIT 200",
  );
  let expired = 0;
  for (const { id } of rows) if (await transition(null, id, 'expire')) expired++;
  return { expired };
}
export const expireStaleLocks = expirePendingBookings;

export const getUserBookings = async (userId, { page = 1, limit = 10 } = {}) => {
  const offset = (page - 1) * limit;

  // Count total bookings for pagination
  const countResult = await query('SELECT COUNT(*) FROM bookings WHERE user_id = $1', [userId]);
  const totalCount = parseInt(countResult.rows[0].count);

  // Fetch bookings with show + movie details
  const bookingsResult = await query(
    `SELECT b.id, b.show_id, b.total_amount, b.status, b.payment_id, b.booked_at, b.expires_at,
            sh.show_time,
            m.title AS movie_title, m.poster_url, m.duration_minutes,
            sc.name AS screen_name,
            v.name AS venue_name,
            c.name AS city_name
     FROM bookings b
     JOIN shows sh ON sh.id = b.show_id
     JOIN movies m ON m.id = sh.movie_id
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN venues v ON v.id = sc.venue_id
     JOIN cities c ON c.id = v.city_id
     WHERE b.user_id = $1
     ORDER BY b.booked_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );

  // For each booking, fetch its seats
  const bookings = [];
  for (const booking of bookingsResult.rows) {
    const seatsResult = await query(
      `SELECT bs.price,
              s.row_label, s.seat_number, s.seat_type
       FROM booking_seats bs
       JOIN show_seats ss ON ss.id = bs.show_seat_id
       JOIN seats s ON s.id = ss.seat_id
       WHERE bs.booking_id = $1
       ORDER BY s.row_label, s.seat_number`,
      [booking.id],
    );

    bookings.push({
      ...booking,
      seats: seatsResult.rows.map((seat) => ({
        label: `${seat.row_label}${seat.seat_number}`,
        type: seat.seat_type,
        price: seat.price,
      })),
      seat_count: seatsResult.rows.length,
    });
  }

  return {
    bookings,
    pagination: {
      page,
      limit,
      total: totalCount,
      total_pages: Math.ceil(totalCount / limit),
    },
  };
};

// ─── 4.5  Get Booking Details ───

/**
 * Get detailed information about a specific booking
 *
 * @param {string} userId - UUID of the authenticated user
 * @param {string} bookingId - UUID of the booking
 * @returns {object} Full booking details with seats and payment info
 * @throws {AppError} 404 if booking not found
 * @throws {AppError} 403 if booking doesn't belong to user
 */
export const getBookingDetails = async (userId, bookingId) => {
  const bookingResult = await query(
    `SELECT b.id, b.user_id, b.show_id, b.total_amount, b.status,
            b.payment_id, b.booked_at, b.expires_at,
            sh.show_time,
            m.id AS movie_id, m.title AS movie_title, m.poster_url,
            m.duration_minutes, m.genre, m.language, m.rating,
            sc.name AS screen_name,
            v.name AS venue_name, v.address AS venue_address,
            c.name AS city_name
     FROM bookings b
     JOIN shows sh ON sh.id = b.show_id
     JOIN movies m ON m.id = sh.movie_id
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN venues v ON v.id = sc.venue_id
     JOIN cities c ON c.id = v.city_id
     WHERE b.id = $1`,
    [bookingId],
  );

  if (bookingResult.rows.length === 0) {
    throw new AppError('Booking not found.', 404);
  }

  const booking = bookingResult.rows[0];

  if (booking.user_id !== userId) {
    throw new AppError('This booking does not belong to you.', 403);
  }

  // Fetch seats
  const seatsResult = await query(
    `SELECT bs.price,
            s.row_label, s.seat_number, s.seat_type
     FROM booking_seats bs
     JOIN show_seats ss ON ss.id = bs.show_seat_id
     JOIN seats s ON s.id = ss.seat_id
     WHERE bs.booking_id = $1
     ORDER BY s.row_label, s.seat_number`,
    [bookingId],
  );

  // Fetch payment history
  const paymentsResult = await query(
    `SELECT id, amount, status, payment_method, idempotency_key, created_at
     FROM payments
     WHERE booking_id = $1
     ORDER BY created_at ASC`,
    [bookingId],
  );

  return {
    booking: {
      id: booking.id,
      status: booking.status,
      total_amount: booking.total_amount,
      payment_id: booking.payment_id,
      booked_at: booking.booked_at,
      expires_at: booking.expires_at,
    },
    show: {
      show_time: booking.show_time,
      screen_name: booking.screen_name,
      venue_name: booking.venue_name,
      venue_address: booking.venue_address,
      city_name: booking.city_name,
    },
    movie: {
      id: booking.movie_id,
      title: booking.movie_title,
      poster_url: booking.poster_url,
      duration_minutes: booking.duration_minutes,
      genre: booking.genre,
      language: booking.language,
      rating: booking.rating,
    },
    seats: seatsResult.rows.map((seat) => ({
      label: `${seat.row_label}${seat.seat_number}`,
      type: seat.seat_type,
      price: seat.price,
    })),
    seat_count: seatsResult.rows.length,
    payments: paymentsResult.rows,
  };
};
