/**
 * Booking Service — Business Logic Layer (Section 4 + Section 5 Cache Invalidation)
 *
 * Handles the core booking flow:
 *   1. Lock seats   — Redis SETNX (primary) + DB optimistic locking (fallback)
 *   2. Create booking — ACID transaction (pending state)
 *   3. Confirm booking — Payment simulation + idempotency keys
 *   4. Cancel booking — Release locks, update status
 *   5. Auto-expiry  — TTL on Redis keys + expires_at on bookings
 *
 * Concurrency Strategy (two layers):
 *   Layer 1: Redis distributed lock (SETNX with TTL)
 *     - Key:  seat_lock:{show_id}:{seat_id}
 *     - Value: {user_id}
 *     - TTL:  300s (5 minutes)
 *     - Fast, prevents most double-locks at the edge
 *
 *   Layer 2: PostgreSQL optimistic locking (version column)
 *     - UPDATE show_seats SET status='locked', version=version+1
 *       WHERE id=? AND version=? AND status='available'
 *     - If rowCount === 0, someone else locked it between our check and write
 *     - This is the safety net: even if Redis fails, the DB won't allow conflicts
 *
 * Booking State Machine:
 *   PENDING → CONFIRMED  (payment success)
 *   PENDING → FAILED     (payment failed or timeout)
 *   CONFIRMED → CANCELLED (user cancels)
 *   FAILED → (seats released back to available)
 */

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

// ─── 4.1  Lock Seats ───

/**
 * Lock selected seats for a user (Step 1 of booking flow)
 *
 * Flow:
 *   1. Validate show exists and is active
 *   2. Validate all seat IDs belong to this show
 *   3. Attempt Redis SETNX lock on each seat (atomic, fast)
 *   4. Attempt DB optimistic lock (version check, safety net)
 *   5. Create a pending booking with expires_at
 *   6. Return booking ID + locked seats for the payment step
 *
 * If ANY seat is already locked/booked → 409 Conflict (no partial locks)
 *
 * @param {string} userId - UUID of the authenticated user
 * @param {number} showId - Show ID
 * @param {number[]} showSeatIds - Array of show_seat IDs to lock
 * @returns {object} { booking, locked_seats, expires_at }
 * @throws {AppError} 404 if show not found
 * @throws {AppError} 400 if invalid seat IDs
 * @throws {AppError} 409 if any seat is already locked/booked
 */
export const lockSeats = async (userId, showId, showSeatIds) => {
  // ── 1. Validate show ──
  const showResult = await query(
    `SELECT sh.id, sh.show_time, sh.price_regular, sh.price_premium, sh.price_vip,
            m.title AS movie_title, sc.name AS screen_name, v.name AS venue_name
     FROM shows sh
     JOIN movies m ON m.id = sh.movie_id
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN venues v ON v.id = sc.venue_id
     WHERE sh.id = $1 AND sh.is_active = true`,
    [showId]
  );

  if (showResult.rows.length === 0) {
    throw new AppError('Show not found or is no longer active.', 404);
  }

  const show = showResult.rows[0];

  // Check show hasn't already started
  // if (new Date(show.show_time) < new Date()) {
  //   throw new AppError('Cannot book seats for a show that has already started.', 400);
  // }

  // ── 2. Validate seat IDs ──
  if (!showSeatIds || showSeatIds.length === 0) {
    throw new AppError('At least one seat must be selected.', 400);
  }

  if (showSeatIds.length > 10) {
    throw new AppError('Cannot lock more than 10 seats at a time.', 400);
  }

  // Fetch the show_seats with their seat details (for price calculation)
  const seatsResult = await query(
    `SELECT ss.id AS show_seat_id, ss.seat_id, ss.status, ss.version,
            s.row_label, s.seat_number, s.seat_type
     FROM show_seats ss
     JOIN seats s ON s.id = ss.seat_id
     WHERE ss.id = ANY($1) AND ss.show_id = $2`,
    [showSeatIds, showId]
  );

  if (seatsResult.rows.length !== showSeatIds.length) {
    throw new AppError(
      `Some seat IDs are invalid or don't belong to this show. ` +
      `Requested: ${showSeatIds.length}, Found: ${seatsResult.rows.length}`,
      400
    );
  }

  // ── 3. Check availability + Redis lock ──
  const lockedRedisKeys = []; // Track which keys we locked (for rollback)

  try {
    for (const seat of seatsResult.rows) {
      // Quick pre-check: is the seat already locked/booked in DB?
      if (seat.status !== 'available') {
        throw new AppError(
          `Seat ${seat.row_label}${seat.seat_number} is already ${seat.status}.`,
          409
        );
      }

      // Redis SETNX — Set-if-Not-eXists (atomic lock acquisition)
      // Returns 'OK' if key was set (lock acquired), null if already exists (conflict)
      const key = seatLockKey(showId, seat.seat_id);
      const lockResult = await redis.set(key, userId, 'EX', SEAT_LOCK_TTL, 'NX');

      if (!lockResult) {
        // Someone else locked this seat between our DB check and now
        throw new AppError(
          `Seat ${seat.row_label}${seat.seat_number} was just locked by another user.`,
          409
        );
      }

      lockedRedisKeys.push(key);
    }

    // ── 4. DB transaction: optimistic lock + create booking ──
    const client = await getClient();

    try {
      await client.query('BEGIN');

      // Optimistic lock: update each seat's status with version check
      const lockedSeatDetails = [];
      for (const seat of seatsResult.rows) {
        const updateResult = await client.query(
          `UPDATE show_seats
           SET status = 'locked',
               locked_at = NOW(),
               locked_by = $1,
               version = version + 1
           WHERE id = $2 AND version = $3 AND status = 'available'
           RETURNING id, seat_id, status, version`,
          [userId, seat.show_seat_id, seat.version]
        );

        if (updateResult.rowCount === 0) {
          // Optimistic lock failed — another transaction beat us
          throw new AppError(
            `Seat ${seat.row_label}${seat.seat_number} was modified by another transaction (optimistic lock conflict).`,
            409
          );
        }

        lockedSeatDetails.push({
          show_seat_id: seat.show_seat_id,
          seat_id: seat.seat_id,
          row_label: seat.row_label,
          seat_number: seat.seat_number,
          seat_type: seat.seat_type,
        });
      }

      // Calculate total amount based on seat types
      let totalAmount = 0;
      for (const seat of seatsResult.rows) {
        switch (seat.seat_type) {
          case 'vip':
            totalAmount += parseFloat(show.price_vip);
            break;
          case 'premium':
            totalAmount += parseFloat(show.price_premium);
            break;
          default:
            totalAmount += parseFloat(show.price_regular);
        }
      }

      // Create pending booking with expiry time
      const expiresAt = new Date(Date.now() + BOOKING_EXPIRY_MINUTES * 60 * 1000);

      const bookingResult = await client.query(
        `INSERT INTO bookings (user_id, show_id, total_amount, status, expires_at)
         VALUES ($1, $2, $3, 'pending', $4)
         RETURNING id, user_id, show_id, total_amount, status, booked_at, expires_at`,
        [userId, showId, totalAmount.toFixed(2), expiresAt]
      );

      const booking = bookingResult.rows[0];

      // Insert booking_seats junction rows
      for (const seat of lockedSeatDetails) {
        const seatType = seatsResult.rows.find(s => s.seat_id === seat.seat_id).seat_type;
        let price;
        switch (seatType) {
          case 'vip':
            price = show.price_vip;
            break;
          case 'premium':
            price = show.price_premium;
            break;
          default:
            price = show.price_regular;
        }

        await client.query(
          `INSERT INTO booking_seats (booking_id, show_seat_id, price)
           VALUES ($1, $2, $3)`,
          [booking.id, seat.show_seat_id, price]
        );
      }

      await client.query('COMMIT');

      // ─── Section 5: Invalidate seat map cache (seats just locked) ───
      await cacheDel(CACHE_KEYS.seatMap(showId));
      // Invalidate show list caches (available_seats count changed)
      const movieForCache = await query('SELECT movie_id FROM shows WHERE id = $1', [showId]);
      if (movieForCache.rows.length > 0) {
        await invalidatePattern(`shows:${movieForCache.rows[0].movie_id}:*`);
      }

      // ─── Section 6: Emit real-time seat-update events (locked) ───
      for (const seat of lockedSeatDetails) {
        emitSeatUpdate(showId, seat.show_seat_id, 'locked', userId);
      }

      return {
        booking: {
          id: booking.id,
          status: booking.status,
          total_amount: booking.total_amount,
          booked_at: booking.booked_at,
          expires_at: booking.expires_at,
        },
        show: {
          id: show.id,
          movie_title: show.movie_title,
          screen_name: show.screen_name,
          venue_name: show.venue_name,
          show_time: show.show_time,
        },
        locked_seats: lockedSeatDetails.map(seat => ({
          ...seat,
          seat_label: `${seat.row_label}${seat.seat_number}`,
        })),
        lock_ttl_seconds: SEAT_LOCK_TTL,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      // If DB transaction failed, release Redis locks
      for (const key of lockedRedisKeys) {
        await redis.del(key);
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    // If we failed DURING Redis locking, release any keys we already acquired
    if (!err.statusCode || err.statusCode >= 500) {
      for (const key of lockedRedisKeys) {
        await redis.del(key);
      }
    } else if (err.statusCode === 409) {
      // Conflict — roll back all Redis locks we successfully acquired
      for (const key of lockedRedisKeys) {
        await redis.del(key);
      }
    }
    throw err;
  }
};

// ─── 4.2  Confirm Booking (Payment) ───

/**
 * Confirm a booking after successful payment
 *
 * Implements idempotency: if the same idempotency_key is sent twice,
 * the second call returns the existing payment instead of charging again.
 *
 * Flow:
 *   1. Validate booking exists, belongs to user, and is pending
 *   2. Check booking hasn't expired
 *   3. Check idempotency_key uniqueness (prevent double-charge)
 *   4. Simulate payment processing
 *   5. On success: mark booking confirmed, seats booked, create payment record
 *   6. On failure: mark booking failed, release seats
 *
 * @param {string} userId - UUID of the authenticated user
 * @param {string} bookingId - UUID of the booking to confirm
 * @param {string} paymentMethod - Payment method (e.g., 'credit_card', 'upi', 'debit_card')
 * @param {string} idempotencyKey - Unique key to prevent duplicate payments
 * @returns {object} { booking, payment }
 * @throws {AppError} 404 if booking not found
 * @throws {AppError} 400 if booking expired or already processed
 */
export const confirmBooking = async (userId, bookingId, paymentMethod, idempotencyKey) => {
  // ── 1. Fetch booking with validation ──
  const bookingResult = await query(
    `SELECT b.id, b.user_id, b.show_id, b.total_amount, b.status, b.expires_at,
            sh.show_time, m.title AS movie_title
     FROM bookings b
     JOIN shows sh ON sh.id = b.show_id
     JOIN movies m ON m.id = sh.movie_id
     WHERE b.id = $1`,
    [bookingId]
  );

  if (bookingResult.rows.length === 0) {
    throw new AppError('Booking not found.', 404);
  }

  const booking = bookingResult.rows[0];

  // Verify ownership
  if (booking.user_id !== userId) {
    throw new AppError('This booking does not belong to you.', 403);
  }

  // Check status
  if (booking.status === 'confirmed') {
    throw new AppError('This booking is already confirmed.', 400);
  }

  if (booking.status !== 'pending') {
    throw new AppError(`Cannot confirm a booking with status '${booking.status}'.`, 400);
  }

  // Check expiry
  if (new Date(booking.expires_at) < new Date()) {
    // Auto-fail expired booking
    await failBooking(bookingId, booking.show_id);
    throw new AppError(
      'Booking has expired. Your locked seats have been released. Please try again.',
      400
    );
  }

  // ── 2. Idempotency check ──
  if (idempotencyKey) {
    const existingPayment = await query(
      `SELECT id, booking_id, amount, status, payment_method
       FROM payments WHERE idempotency_key = $1`,
      [idempotencyKey]
    );

    if (existingPayment.rows.length > 0) {
      // Same idempotency key → return existing result (no double-charge)
      const existing = existingPayment.rows[0];
      const existingBookingResult = await query(
        'SELECT id, status, total_amount, booked_at FROM bookings WHERE id = $1',
        [existing.booking_id]
      );
      return {
        booking: existingBookingResult.rows[0],
        payment: existing,
        idempotent: true,
        message: 'Payment already processed (idempotent response)',
      };
    }
  }

  // ── 3. Simulate payment processing ──
  // In production, this would call Razorpay/Stripe API
  const paymentSuccess = simulatePayment(booking.total_amount, paymentMethod);

  const client = await getClient();

  try {
    await client.query('BEGIN');

    if (paymentSuccess) {
      // ── Payment SUCCESS ──

      // 3a. Update booking status → confirmed
      await client.query(
        `UPDATE bookings SET status = 'confirmed', payment_id = $1
         WHERE id = $2`,
        [`PAY-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`, bookingId]
      );

      // 3b. Update all locked seats → booked
      await client.query(
        `UPDATE show_seats SET status = 'booked'
         WHERE id IN (
           SELECT show_seat_id FROM booking_seats WHERE booking_id = $1
         )`,
        [bookingId]
      );

      // 3c. Create payment record
      const paymentResult = await client.query(
        `INSERT INTO payments (booking_id, amount, status, payment_method, idempotency_key)
         VALUES ($1, $2, 'success', $3, $4)
         RETURNING id, booking_id, amount, status, payment_method, created_at`,
        [bookingId, booking.total_amount, paymentMethod, idempotencyKey]
      );

      // 3d. Remove Redis locks (seats are now permanently booked)
      const lockedSeats = await query(
        `SELECT ss.seat_id FROM show_seats ss
         JOIN booking_seats bs ON bs.show_seat_id = ss.id
         WHERE bs.booking_id = $1`,
        [bookingId]
      );
      for (const seat of lockedSeats.rows) {
        await redis.del(seatLockKey(booking.show_id, seat.seat_id));
      }

      await client.query('COMMIT');

      // ─── Section 5: Invalidate seat map cache (seats moved to booked) ───
      await cacheDel(CACHE_KEYS.seatMap(booking.show_id));
      await invalidatePattern(`shows:*`);

      // ─── Section 6: Emit real-time seat-update events (booked) ───
      for (const seat of lockedSeats.rows) {
        emitSeatUpdate(booking.show_id, seat.seat_id, 'booked');
      }

      // Fetch confirmed booking for response
      const confirmedBooking = await query(
        `SELECT id, user_id, show_id, total_amount, status, payment_id, booked_at
         FROM bookings WHERE id = $1`,
        [bookingId]
      );

      // ─── Section 6: Enqueue confirmation email job (async, non-blocking) ───
      await addConfirmationJob({
        bookingId,
        userEmail: userId,         // userId placeholder — in prod, join users table
        userName: 'Valued Customer',
        movieTitle: booking.movie_title,
        showTime: booking.show_time,
        venueName: null,
        totalAmount: booking.total_amount,
        seats: lockedSeats.rows.map(s => `Seat-${s.seat_id}`),
      });

      return {
        booking: confirmedBooking.rows[0],
        payment: paymentResult.rows[0],
        message: 'Booking confirmed successfully! 🎬',
      };
    } else {
      // ── Payment FAILED ──

      // Create failed payment record
      const paymentResult = await client.query(
        `INSERT INTO payments (booking_id, amount, status, payment_method, idempotency_key)
         VALUES ($1, $2, 'failed', $3, $4)
         RETURNING id, booking_id, amount, status, payment_method, created_at`,
        [bookingId, booking.total_amount, paymentMethod, idempotencyKey]
      );

      // Update booking status → failed
      await client.query(
        `UPDATE bookings SET status = 'failed' WHERE id = $1`,
        [bookingId]
      );

      // Release locked seats → available
      await client.query(
        `UPDATE show_seats SET status = 'available', locked_at = NULL, locked_by = NULL, version = version + 1
         WHERE id IN (
           SELECT show_seat_id FROM booking_seats WHERE booking_id = $1
         )`,
        [bookingId]
      );

      // Remove Redis locks
      const lockedSeats = await query(
        `SELECT ss.seat_id FROM show_seats ss
         JOIN booking_seats bs ON bs.show_seat_id = ss.id
         WHERE bs.booking_id = $1`,
        [bookingId]
      );
      for (const seat of lockedSeats.rows) {
        await redis.del(seatLockKey(booking.show_id, seat.seat_id));
      }

      await client.query('COMMIT');

      // ─── Section 5: Invalidate seat map cache (seats released on failure) ───
      await cacheDel(CACHE_KEYS.seatMap(booking.show_id));
      await invalidatePattern(`shows:*`);

      return {
        booking: { id: bookingId, status: 'failed' },
        payment: paymentResult.rows[0],
        message: 'Payment failed. Seats have been released.',
      };
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

// ─── 4.3  Cancel Booking ───

/**
 * Cancel a confirmed or pending booking
 *
 * For confirmed bookings:  refund payment, release seats
 * For pending bookings:    release locks, cancel booking
 *
 * @param {string} userId - UUID of the authenticated user
 * @param {string} bookingId - UUID of the booking to cancel
 * @returns {object} { booking, refund }
 * @throws {AppError} 404 if booking not found
 * @throws {AppError} 400 if already cancelled/failed
 */
export const cancelBooking = async (userId, bookingId) => {
  const bookingResult = await query(
    `SELECT b.id, b.user_id, b.show_id, b.total_amount, b.status,
            sh.show_time
     FROM bookings b
     JOIN shows sh ON sh.id = b.show_id
     WHERE b.id = $1`,
    [bookingId]
  );

  if (bookingResult.rows.length === 0) {
    throw new AppError('Booking not found.', 404);
  }

  const booking = bookingResult.rows[0];

  // Verify ownership
  if (booking.user_id !== userId) {
    throw new AppError('This booking does not belong to you.', 403);
  }

  if (booking.status === 'cancelled') {
    throw new AppError('This booking is already cancelled.', 400);
  }

  if (booking.status === 'failed') {
    throw new AppError('Cannot cancel a failed booking.', 400);
  }

  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Update booking status → cancelled
    await client.query(
      `UPDATE bookings SET status = 'cancelled' WHERE id = $1`,
      [bookingId]
    );

    // Release seats → available
    await client.query(
      `UPDATE show_seats SET status = 'available', locked_at = NULL, locked_by = NULL, version = version + 1
       WHERE id IN (
         SELECT show_seat_id FROM booking_seats WHERE booking_id = $1
       )`,
      [bookingId]
    );

    // Remove Redis locks
    const lockedSeats = await query(
      `SELECT ss.seat_id FROM show_seats ss
       JOIN booking_seats bs ON bs.show_seat_id = ss.id
       WHERE bs.booking_id = $1`,
      [bookingId]
    );
    for (const seat of lockedSeats.rows) {
      await redis.del(seatLockKey(booking.show_id, seat.seat_id));
    }

    // If booking was confirmed, create a refund payment record
    let refund = null;
    if (booking.status === 'confirmed') {
      const refundResult = await client.query(
        `INSERT INTO payments (booking_id, amount, status, payment_method)
         VALUES ($1, $2, 'refunded', 'refund')
         RETURNING id, booking_id, amount, status, created_at`,
        [bookingId, booking.total_amount]
      );
      refund = refundResult.rows[0];

      // Also mark the original payment as refunded
      await client.query(
        `UPDATE payments SET status = 'refunded', updated_at = NOW()
         WHERE booking_id = $1 AND status = 'success'`,
        [bookingId]
      );
    }

    await client.query('COMMIT');

    // ─── Section 5: Invalidate seat map cache (seats released on cancel) ───
    await cacheDel(CACHE_KEYS.seatMap(booking.show_id));
    await invalidatePattern(`shows:*`);

    // ─── Section 6: Emit real-time seat-update events (available) ───
    for (const seat of lockedSeats.rows) {
      emitSeatUpdate(booking.show_id, seat.seat_id, 'available');
    }

    // ─── Section 6: Enqueue cancellation email job (async, non-blocking) ───
    await addCancellationJob({
      bookingId,
      userEmail: userId,          // userId placeholder — in prod, join users table
      userName: 'Valued Customer',
      movieTitle: '(Movie)',       // In prod, JOIN movies table here
      refundAmount: refund ? parseFloat(booking.total_amount) : 0,
    });

    return {
      booking: {
        id: bookingId,
        previous_status: booking.status,
        new_status: 'cancelled',
        total_amount: booking.total_amount,
      },
      refund,
      message: booking.status === 'confirmed'
        ? 'Booking cancelled. Refund initiated.'
        : 'Booking cancelled. Locked seats have been released.',
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

// ─── 4.4  Get User Bookings ───

/**
 * Get booking history for the authenticated user
 *
 * Returns all bookings with show and movie details, ordered by most recent.
 * Includes seat details for each booking.
 *
 * @param {string} userId - UUID of the authenticated user
 * @param {object} options - Pagination options
 * @param {number} options.page - Page number (default: 1)
 * @param {number} options.limit - Results per page (default: 10)
 * @returns {object} { bookings, pagination }
 */
export const getUserBookings = async (userId, { page = 1, limit = 10 } = {}) => {
  const offset = (page - 1) * limit;

  // Count total bookings for pagination
  const countResult = await query(
    'SELECT COUNT(*) FROM bookings WHERE user_id = $1',
    [userId]
  );
  const totalCount = parseInt(countResult.rows[0].count);

  // Fetch bookings with show + movie details
  const bookingsResult = await query(
    `SELECT b.id, b.total_amount, b.status, b.payment_id, b.booked_at, b.expires_at,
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
    [userId, limit, offset]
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
      [booking.id]
    );

    bookings.push({
      ...booking,
      seats: seatsResult.rows.map(seat => ({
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
    [bookingId]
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
    [bookingId]
  );

  // Fetch payment history
  const paymentsResult = await query(
    `SELECT id, amount, status, payment_method, idempotency_key, created_at
     FROM payments
     WHERE booking_id = $1
     ORDER BY created_at ASC`,
    [bookingId]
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
    seats: seatsResult.rows.map(seat => ({
      label: `${seat.row_label}${seat.seat_number}`,
      type: seat.seat_type,
      price: seat.price,
    })),
    seat_count: seatsResult.rows.length,
    payments: paymentsResult.rows,
  };
};

// ─── 4.6  Auto-Expiry (Internal Helpers) ───

/**
 * Fail a booking and release its seats (used by expiry and payment failure)
 *
 * @param {string} bookingId - UUID of the booking to fail
 * @param {number} showId - Show ID (for Redis key construction)
 */
const failBooking = async (bookingId, showId) => {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Update booking → failed
    await client.query(
      `UPDATE bookings SET status = 'failed' WHERE id = $1 AND status = 'pending'`,
      [bookingId]
    );

    // Release seats
    const seatsResult = await client.query(
      `UPDATE show_seats SET status = 'available', locked_at = NULL, locked_by = NULL, version = version + 1
       WHERE id IN (
         SELECT show_seat_id FROM booking_seats WHERE booking_id = $1
       ) AND status = 'locked'
       RETURNING seat_id`,
      [bookingId]
    );

    // Remove Redis locks
    for (const seat of seatsResult.rows) {
      await redis.del(seatLockKey(showId, seat.seat_id));
    }

    await client.query('COMMIT');

    // ─── Section 5: Invalidate seat map cache (stale locks released) ───
    await cacheDel(CACHE_KEYS.seatMap(showId));
    await invalidatePattern(`shows:*`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`❌ Failed to expire booking ${bookingId}:`, err.message);
  } finally {
    client.release();
  }
};

/**
 * Expire all stale locked seats (locks older than TTL)
 *
 * This is called by the cleanup cron job (Section 6).
 * Finds show_seats that have been 'locked' for longer than the TTL
 * and releases them back to 'available'.
 *
 * @returns {number} Number of seats released
 */
export const expireStaleLocks = async () => {
  const lockTtlInterval = `${SEAT_LOCK_TTL} seconds`;

  const result = await query(
    `UPDATE show_seats
     SET status = 'available', locked_at = NULL, locked_by = NULL, version = version + 1
     WHERE status = 'locked'
       AND locked_at < NOW() - INTERVAL '${lockTtlInterval}'
     RETURNING show_id, seat_id`,
  );

  // Clean up Redis keys for expired seats
  for (const seat of result.rows) {
    await redis.del(seatLockKey(seat.show_id, seat.seat_id));
  }

  if (result.rowCount > 0) {
    console.log(`🔓 Released ${result.rowCount} stale seat locks`);
  }

  return result.rowCount;
};

/**
 * Expire all pending bookings past their expires_at timestamp
 *
 * This is called by the cleanup cron job (Section 6).
 * Finds bookings in 'pending' status that have passed their expiry time,
 * fails them, and releases their locked seats.
 *
 * @returns {number} Number of bookings expired
 */
export const expirePendingBookings = async () => {
  // Find expired pending bookings
  const expiredResult = await query(
    `SELECT id, show_id FROM bookings
     WHERE status = 'pending' AND expires_at < NOW()`
  );

  let count = 0;
  for (const booking of expiredResult.rows) {
    await failBooking(booking.id, booking.show_id);
    count++;
  }

  if (count > 0) {
    console.log(`⏰ Expired ${count} pending bookings`);
  }

  return count;
};

// ─── 4.7  Payment Simulation ───

/**
 * Simulate a payment gateway call
 *
 * In production this would call Razorpay, Stripe, or PayTM.
 * For this project, we simulate with a 90% success rate.
 *
 * @param {number} amount - Payment amount
 * @param {string} method - Payment method
 * @returns {boolean} true if payment succeeded
 */
const simulatePayment = (amount, method) => {
  // Simulate network delay (in production, this is where you'd await the gateway)
  console.log(`💳 Processing payment: ₹${amount} via ${method}`);

  // 90% success rate for simulation
  const success = Math.random() < 0.9;

  console.log(`💳 Payment result: ${success ? '✅ SUCCESS' : '❌ FAILED'}`);
  return success;
};
