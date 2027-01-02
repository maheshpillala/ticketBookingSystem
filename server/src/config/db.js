import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

import { Gauge, span, requestActor, traceId } from './observability.js';
const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Connection pool settings
  statement_timeout: 5000,
  lock_timeout: 1500,
  idle_in_transaction_session_timeout: 10000,
  max: 15, // Leave room for the other processes on the primary
  min: 5, // Minimum number of connections
  idleTimeoutMillis: 30000, // Close idle connections after 30s
  connectionTimeoutMillis: 5000, // Fail if connection takes > 5s
});

// Log pool events for observability
pool.on('error', (err) => {
  console.error('❌ Unexpected error on idle PostgreSQL client:', err.message);
  // pg discards this idle connection and reconnects on demand.
});

/**
 * Execute a SQL query with parameterized values
 * @param {string} text - SQL query string
 * @param {Array} params - Query parameters
 * @returns {Promise<pg.QueryResult>}
 */
export const query = async (text, params) => {
  const start = Date.now();
  const result = await span('postgres.query', () => pool.query(text, params));
  const duration = Date.now() - start;

  // Log slow queries (> 100ms) for performance monitoring
  if (duration > 100) {
    console.warn(`⚠️  Slow query (${duration}ms):`, text);
  }

  return result;
};

/**
 * Get a client from the pool for transactions
 * @returns {Promise<pg.PoolClient>}
 */
export const getClient = async () => {
  const client = await pool.connect();
  return client;
};

/**
 * Test database connection
 * @returns {Promise<boolean>}
 */
export const testConnection = async () => {
  try {
    const result = await query('SELECT NOW() AS current_time');

    return true;
  } catch (err) {
    console.error('❌ PostgreSQL connection failed:', err.message);
    return false;
  }
};

export default pool;

// Analytics may tolerate replica lag. Reservations must always read primary.
export const replica = process.env.READ_DATABASE_URL
  ? new Pool({
      connectionString: process.env.READ_DATABASE_URL,
      max: 3,
      statement_timeout: 8000,
      connectionTimeoutMillis: 1500,
    })
  : null;
replica?.on('error', () => console.warn('Reporting replica disconnected'));
export async function reportQuery(sql, args) {
  if (replica)
    try {
      return await replica.query(sql, args);
    } catch {
      console.warn('Reporting from primary');
    }
  return query(sql, args);
}
new Gauge({
  name: 'showtime_pool_busy',
  help: 'Checked out primary connections',
  collect() {
    this.set(pool.totalCount - pool.idleCount);
  },
});

// The trigger reads transaction-local actor metadata. It vanishes at COMMIT
// so the next caller borrowing this connection cannot inherit another user.
export async function auditedWrite(sql, args) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(
      "SELECT set_config('showtime.actor',$1,true),set_config('showtime.trace',$2,true)",
      [requestActor.getStore()?.get('id') || 'system', traceId() || ''],
    );
    const result = await db.query(sql, args);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
