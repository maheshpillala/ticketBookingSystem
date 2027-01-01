/**
 * Admin Jobs Controller — Dead Letter Queue Management (Section 6)
 *
 * Provides admin API endpoints to inspect and manage failed BullMQ jobs.
 *
 * In production systems, jobs fail due to:
 *   - Temporary network failures (SMTP down, DB overloaded)
 *   - Bugs in job processors
 *   - External API rate limits
 *   - Data issues (malformed job data)
 *
 * After 3 failed attempts, BullMQ moves jobs to the "failed" state.
 * This acts as a Dead Letter Queue (DLQ) — a holding zone where failed
 * jobs wait for manual inspection and retry (or deletion).
 *
 * Endpoints:
 *   GET    /api/admin/jobs/failed          → List failed jobs across all queues
 *   GET    /api/admin/jobs/stats           → Queue health overview
 *   POST   /api/admin/jobs/:queue/:id/retry → Retry a specific failed job
 *   DELETE /api/admin/jobs/:queue/:id       → Remove a specific failed job
 *
 * Security note:
 *   All endpoints are protected by verifyToken + authorize('admin') middleware.
 *   Only users with role='admin' can access these endpoints.
 */

import { bookingQueue } from '../queues/bookingQueue.js';
import { cleanupQueue } from '../queues/cleanupQueue.js';
import { reportQueue } from '../queues/reportQueue.js';
import { sendSuccess } from '../utils/responseHelper.js';
import AppError from '../utils/AppError.js';

// Map queue name string → Queue instance
const queueMap = {
  'booking-queue': bookingQueue,
  'cleanup-queue': cleanupQueue,
  'report-queue': reportQueue,
};

// ─── Helper: Get a queue by name or throw 404 ───────────────────────────────

const getQueueOrThrow = (queueName) => {
  const q = queueMap[queueName];
  if (!q) {
    throw new AppError(`Queue "${queueName}" not found. Valid: ${Object.keys(queueMap).join(', ')}`, 404);
  }
  return q;
};

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * GET /api/admin/jobs/failed
 *
 * List all failed jobs across all queues.
 * Useful for inspecting jobs in the DLQ.
 *
 * Query params:
 *   ?queue=booking-queue  — filter by queue (optional)
 *   ?limit=20             — max jobs to return (default 20)
 */
export const getFailedJobsHandler = async (req, res, next) => {
  try {
    const { queue: queueFilter, limit = 20 } = req.query;
    const queuestoCheck = queueFilter
      ? { [queueFilter]: getQueueOrThrow(queueFilter) }
      : queueMap;

    const result = {};

    for (const [name, queue] of Object.entries(queuestoCheck)) {
      const failedJobs = await queue.getFailed(0, parseInt(limit) - 1);
      result[name] = failedJobs.map((job) => ({
        id: job.id,
        name: job.name,
        data: job.data,
        failedReason: job.failedReason,
        attemptsMade: job.attemptsMade,
        timestamp: new Date(job.timestamp).toISOString(),
        processedOn: job.processedOn ? new Date(job.processedOn).toISOString() : null,
        finishedOn: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
        stacktrace: job.stacktrace,
      }));
    }

    sendSuccess(res, 200, 'Failed jobs retrieved', {
      queues: result,
      totalFailed: Object.values(result).reduce((sum, jobs) => sum + jobs.length, 0),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/jobs/stats
 *
 * Overview of all queue health metrics:
 *   - waiting: jobs queued, not yet picked up
 *   - active:  jobs currently being processed
 *   - completed: successfully processed jobs
 *   - failed: jobs that exhausted all retries
 *   - delayed: jobs scheduled for the future
 */
export const getQueueStatsHandler = async (req, res, next) => {
  try {
    const stats = {};

    for (const [name, queue] of Object.entries(queueMap)) {
      const counts = await queue.getJobCounts(
        'waiting', 'active', 'completed', 'failed', 'delayed', 'paused'
      );
      stats[name] = counts;
    }

    sendSuccess(res, 200, 'Queue stats retrieved', { queues: stats });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/admin/jobs/:queue/:id/retry
 *
 * Retry a specific failed job by its ID.
 * The job is moved back to the 'waiting' state and re-processed.
 *
 * Params:
 *   :queue — e.g., "booking-queue"
 *   :id    — job ID (string)
 */
export const retryJobHandler = async (req, res, next) => {
  try {
    const { queue: queueName, id: jobId } = req.params;
    const queue = getQueueOrThrow(queueName);

    const job = await queue.getJob(jobId);
    if (!job) {
      throw new AppError(`Job "${jobId}" not found in queue "${queueName}"`, 404);
    }

    const currentState = await job.getState();
    if (currentState !== 'failed') {
      throw new AppError(`Job "${jobId}" is not in failed state (current: ${currentState})`, 400);
    }

    await job.retry();

    sendSuccess(res, 200, `Job "${jobId}" moved back to queue for retry`, {
      jobId,
      queue: queueName,
      jobName: job.name,
      retriedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/admin/jobs/:queue/:id
 *
 * Permanently remove a failed job (after inspection).
 * Use this when a job is permanently unretryable (e.g., corrupt data).
 *
 * Params:
 *   :queue — queue name
 *   :id    — job ID
 */
export const deleteJobHandler = async (req, res, next) => {
  try {
    const { queue: queueName, id: jobId } = req.params;
    const queue = getQueueOrThrow(queueName);

    const job = await queue.getJob(jobId);
    if (!job) {
      throw new AppError(`Job "${jobId}" not found in queue "${queueName}"`, 404);
    }

    await job.remove();

    sendSuccess(res, 200, `Job "${jobId}" removed from queue "${queueName}"`, {
      jobId,
      queue: queueName,
      removedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};
