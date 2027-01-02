import { createHmac, timingSafeEqual } from 'node:crypto';
import { query } from '../config/db.js';
import AppError from '../utils/AppError.js';
import { paymentBreaker } from './circuitBreaker.js';
import { withRetry } from '../utils/retry.js';
import { events, span } from '../config/observability.js';

// This is a local, money-free provider sandbox. A capture has a separate commit
// from confirmation. Never trust a browser-supplied amount or a webhook alone.
export async function capture(user, id, key) {
  const {
    rows: [b],
  } = await query(
    'SELECT status, expires_at, total_amount FROM bookings WHERE id=$1 AND user_id=$2',
    [id, user],
  );
  if (!b) throw new AppError('Booking not found.', 404);
  if (b.status === 'confirmed') return; // The locked transition checks the original key.
  if (b.status !== 'pending' || +b.expires_at <= Date.now())
    throw new AppError('Hold unavailable.', 409);
  const result = await span('gateway.capture', () =>
    withRetry(async (signal) => {
      const reply = await paymentBreaker.fire({
        bookingId: id,
        amount: b.total_amount,
        method: 'demo',
        signal,
      });
      if (reply.status !== 'success')
        throw Object.assign(Error('Provider unavailable'), { code: 'ETIMEDOUT' });
      return reply;
    }).catch(() => null),
  );
  if (!result) {
    events.inc({ event: 'payment_unavailable' });
    throw new AppError('Payment sandbox unavailable. Retry with the same key.', 503);
  }
  // A lost response must not create a second charge. Reuse is valid only for
  // this exact reservation, key and amount. Concurrent cancellations are
  // rechecked when the booking row is locked for the local commit.
  const charge = await query(
    `INSERT INTO sandbox_charges(booking_id,request_key,amount,state)
 VALUES ($1,$2,$3,'captured') ON CONFLICT DO NOTHING RETURNING booking_id`,
    [id, key, b.total_amount],
  );
  if (!charge.rowCount) {
    const existing = await query(
      "SELECT 1 FROM sandbox_charges WHERE booking_id=$1 AND request_key=$2 AND state='captured' AND amount=$3",
      [id, key, b.total_amount],
    );
    if (!existing.rowCount) throw new AppError('Charge conflict.', 409);
  }
}
// Compensation cannot be one giant database transaction with a remote bank.
// Record intent, then issue an idempotent simulated refund. The periodic sweep
// recovers crashes between these two steps, including abandoned captures.
export async function reconcile() {
  await query(`WITH abandoned AS (SELECT b.id FROM bookings b JOIN sandbox_charges s ON s.booking_id=b.id
 WHERE s.state='captured' AND (b.status IN ('cancelled','failed') OR (b.status='pending' AND b.expires_at<=now()))
 FOR UPDATE OF b SKIP LOCKED)
 UPDATE sandbox_charges c SET state='refund_pending',updated_at=now()
 FROM abandoned b WHERE c.booking_id=b.id AND c.state='captured'`);
  const refunded = await query(
    "UPDATE sandbox_charges SET state='refunded',updated_at=now() WHERE state='refund_pending' RETURNING booking_id",
  );
  if (refunded.rowCount) events.inc({ event: 'compensated' }, refunded.rowCount);
  return refunded.rowCount;
}
// Only an authenticated provider event can request reconciliation. Replays
// are acknowledged without letting an event create a new booking or payment.
export async function webhook(req, res, next) {
  try {
    const secret = process.env.SANDBOX_WEBHOOK_SECRET,
      stamp = req.get('x-sandbox-time'),
      signature = req.get('x-sandbox-signature') || '';
    if (!secret) return res.sendStatus(404);
    if (
      !/^\d{10}$/.test(stamp) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
      !/^\w{64}$/.test(signature)
    )
      return res.sendStatus(401);
    const expected = createHmac('sha256', secret)
      .update(stamp + '.')
      .update(req.body)
      .digest('hex');
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return res.sendStatus(401);
    let event;
    try {
      event = JSON.parse(req.body);
    } catch {
      return res.sendStatus(400);
    }
    const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (event?.type !== 'capture.completed' || !uuid.test(event.id) || !uuid.test(event.booking_id))
      return res.sendStatus(400);
    const receipt = await query(
      `INSERT INTO gateway_receipts(event_id,booking_id)
 SELECT $1,booking_id FROM sandbox_charges WHERE booking_id=$2
 ON CONFLICT DO NOTHING RETURNING event_id`,
      [event.id, event.booking_id],
    );
    if (
      !receipt.rowCount &&
      !(
        await query('SELECT 1 FROM gateway_receipts WHERE event_id=$1 AND booking_id=$2', [
          event.id,
          event.booking_id,
        ])
      ).rowCount
    )
      return res.sendStatus(409);
    await reconcile();
    res.json({ data: { accepted: true, replayed: !receipt.rowCount } });
  } catch (err) {
    next(err);
  }
}
