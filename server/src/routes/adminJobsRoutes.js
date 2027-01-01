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

export default router;
