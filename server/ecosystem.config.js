/**
 * server/ecosystem.config.js — PM2 Cluster Mode Config (Section 7)
 *
 * PURPOSE
 * -------
 * Alternative to Docker multi-instance for LOCAL DEVELOPMENT without Docker.
 * PM2 uses Node.js cluster module to fork multiple processes, each listening
 * on the SAME port via the OS's SO_REUSEPORT mechanism (PM2 manages the
 * distribution transparently).
 *
 * APPS
 * ----
 *   ticket-api    — 3 instances of the Express server (cluster mode, port 5000)
 *   ticket-worker — 1 BullMQ worker process (fork mode, no HTTP)
 *
 * USAGE
 * -----
 *   npx pm2 start ecosystem.config.js   # Start all apps
 *   npx pm2 monit                        # Real-time CPU/memory dashboard
 *   npx pm2 logs                         # Tail all logs
 *   npx pm2 logs ticket-api              # Tail API logs only
 *   npx pm2 reload ticket-api            # Zero-downtime reload (restarts one at a time)
 *   npx pm2 stop all                     # Stop all apps
 *   npx pm2 delete all                   # Remove from PM2 process list
 *
 * HOW CLUSTER MODE WORKS
 * ----------------------
 * In cluster mode PM2 acts like Node's built-in `cluster` module:
 *   1. Master process binds to port 5000
 *   2. Forks N worker processes
 *   3. Each incoming connection is distributed to a worker in round-robin
 *   4. If a worker crashes, PM2 restarts it automatically
 *
 * DIFFERENCE FROM DOCKER MULTI-INSTANCE
 * --------------------------------------
 * Docker: 3 completely separate containers (different PIDs, different memory)
 *         → true isolation, better for production
 * PM2:    3 Node.js processes on the SAME machine sharing the OS
 *         → easier for local dev, no container overhead
 */

module.exports = {
  apps: [
    // ── Express API Server (3 instances) ──────────────────────────────────
    {
      name: 'ticket-api',
      script: 'src/app.js',
      instances: 3,                   // Fork 3 worker processes
      exec_mode: 'cluster',           // Use Node.js cluster module
      watch: false,                   // Don't watch files in cluster mode (use nodemon for single-instance dev)
      max_memory_restart: '400M',     // Auto-restart if a process leaks memory past 400 MB

      // Environment variables
      env: {
        NODE_ENV: 'development',
        PORT: 5000,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 5000,
      },

      // Log file paths
      out_file: './logs/api-out.log',
      error_file: './logs/api-error.log',
      merge_logs: true,               // Merge logs from all 3 instances into one file
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',

      // Auto-restart config
      autorestart: true,
      max_restarts: 10,               // Give up after 10 rapid restarts (crash loop guard)
      min_uptime: '5s',               // Must stay up 5s to count as a successful start
      restart_delay: 1000,            // Wait 1s between restarts
    },

    // ── BullMQ Worker (single process, fork mode) ─────────────────────────
    // Workers don't need cluster mode — they pull jobs from Redis, not HTTP.
    // Running multiple worker instances is fine but makes log tracing harder.
    {
      name: 'ticket-worker',
      script: 'src/jobs/worker.js',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '200M',

      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },

      out_file: './logs/worker-out.log',
      error_file: './logs/worker-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',

      autorestart: true,
      max_restarts: 10,
      min_uptime: '5s',
    },
  ],
};
