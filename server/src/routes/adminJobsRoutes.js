/**
 * Admin Jobs Routes — Dead Letter Queue Management (Section 6)
 *
 * All routes require admin authentication (verifyToken + authorize('admin')).
 *
 * Routes:
 *   GET    /api/admin/jobs/stats           → Queue health overview
 *   GET    /api/admin/jobs/failed          → List failed jobs (DLQ inspection)
 *   POST   /api/admin/jobs/:queue/:id/retry → Retry a specific failed job
 *   DELETE /api/admin/jobs/:queue/:id       → Remove a specific failed job
 */

import { Router } from 'express';
import {
  getFailedJobsHandler,
  getQueueStatsHandler,
  retryJobHandler,
  deleteJobHandler,
} from '../controllers/adminJobsController.js';
import { verifyToken, authorize } from '../middleware/auth.js';

const router = Router();

// ─── All admin job routes require authentication + admin role ───

/**
 * GET /api/admin/jobs/stats
 * Overview of all BullMQ queue health (waiting, active, failed counts)
 */
router.get('/stats', verifyToken, authorize('admin'), getQueueStatsHandler);

/**
 * GET /api/admin/jobs/failed
 * List all failed jobs across all queues (the DLQ)
 * Optional query: ?queue=booking-queue&limit=20
 */
router.get('/failed', verifyToken, authorize('admin'), getFailedJobsHandler);

/**
 * POST /api/admin/jobs/:queue/:id/retry
 * Retry a specific failed job
 * Params: :queue (e.g., "booking-queue"), :id (job ID)
 */
router.post('/:queue/:id/retry', verifyToken, authorize('admin'), retryJobHandler);

/**
 * DELETE /api/admin/jobs/:queue/:id
 * Permanently delete a failed job
 * Params: :queue, :id
 */
router.delete('/:queue/:id', verifyToken, authorize('admin'), deleteJobHandler);

import { query } from '../config/db.js';
import { bookingQueue } from '../queues/bookingQueue.js';
router.get('/dead', verifyToken, authorize('admin'), async (req, res, next) => {
  try {
    const { rows } = await query(
      'SELECT id,kind,reason,attempts,dead_at FROM outbox_events WHERE dead_at IS NOT NULL ORDER BY dead_at DESC LIMIT 100',
    );
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});
router.post('/dead/:id/replay', verifyToken, authorize('admin'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const found = await query(
      'SELECT 1 FROM outbox_events WHERE id::text=$1 AND dead_at IS NOT NULL',
      [id],
    );
    if (!found.rowCount) return res.sendStatus(404);
    const job = await bookingQueue.getJob(id);
    if (job && (await job.getState()) === 'failed') await job.remove();
    const result = await query(
      'UPDATE outbox_events SET dead_at=NULL,reason=NULL,attempts=0,next_attempt=now() WHERE id::text=$1 AND dead_at IS NOT NULL RETURNING id',
      [id],
    );
    res.status(result.rowCount ? 202 : 409).json({ data: result.rows });
  } catch (e) {
    next(e);
  }
});
export default router;
