/**
 * Cache Utility — Redis Caching Layer (Section 5)
 *
 * Implements the Cache-Aside (Lazy Loading) pattern:
 *
 *   ┌────────┐   1. GET key    ┌───────┐
 *   │ Client │ ───────────────▶│ Redis │
 *   └───┬────┘                 └───┬───┘
 *       │                          │
 *       │  2. Cache HIT? ◀────────┘
 *       │     → return data
 *       │
 *       │  3. Cache MISS?
 *       │     → query DB
 *       │     → store result in Redis (SETEX with TTL)
 *       │     → return data
 *
 * Cache Invalidation Strategy:
 *   - On WRITE (create/update/delete): delete relevant cache keys
 *   - Uses key patterns for bulk invalidation (e.g., all "movies:list:*" keys)
 *   - Short TTLs as a safety net (stale data self-expires)
 *
 * Key Design:
 *   - Hierarchical keys: `entity:sub:params` (e.g., `movies:list:1:2`)
 *   - Pattern-based invalidation: `movies:*` clears all movie caches
 *
 * Performance Impact:
 *   - Redis GET: ~0.1ms (in-memory, same machine)
 *   - PostgreSQL query: ~5-20ms (disk I/O, query parsing, etc.)
 *   - 50x-200x speedup on cache hits
 */

import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { events } from '../config/observability.js';
import redis from '../config/redis.js';

// ─── TTL Constants (in seconds) ───

export const CACHE_TTL = {
  MOVIE_LIST: 300, // 5 min  — movie lists change infrequently
  MOVIE_DETAIL: 600, // 10 min — individual movie details rarely change
  SHOW_LIST: 120, // 2 min  — new shows might be added
  SEAT_MAP: 30, // 30 sec — seats change frequently (locks/bookings)
  CITY_LIST: 3600, // 1 hour — cities almost never change
  VENUE_LIST: 300, // 5 min  — venues change infrequently
};

// ─── Cache Key Generators ───
// Centralized key generation prevents typos and ensures consistency

export const CACHE_KEYS = {
  /** Movie list: `movies:list:{page}:{limit}:{genre}:{language}:{search}:{sort}:{order}` */
  movieList: ({ page, limit, genre, language, search, sort, order }) =>
    `movies:list:${page || 1}:${limit || 10}:${genre || ''}:${language || ''}:${search || ''}:${sort || 'release_date'}:${order || 'desc'}`,

  /** Single movie: `movie:{id}` */
  movieDetail: (id) => `movie:${id}`,

  /** Shows for a movie: `shows:{movieId}:{cityId}:{date}` */
  showList: (movieId, { city_id, date } = {}) =>
    `shows:${movieId}:${city_id || 'all'}:${date || 'all'}`,

  /** Seat map for a show: `seats:{showId}` */
  seatMap: (showId) => `seats:${showId}`,

  /** City list: `cities:all` */
  cityList: () => 'cities:all',

  /** Venue list: `venues:list:{cityId}` */
  venueList: (cityId) => `venues:list:${cityId || 'all'}`,
};

// ─── Core Cache Operations ───

/**
 * Get a value from cache
 *
 * @param {string} key - Redis key
 * @returns {any|null} Parsed value or null on miss
 */
export const cacheGet = async (key) => {
  try {
    const cached = await redis.get(key);
    if (cached) {
      return JSON.parse(cached);
    }
    return null;
  } catch (err) {
    // Cache failures should NEVER break the app — log and return null
    console.warn(`⚠️  Cache GET failed for key "${key}":`, err.message);
    return null;
  }
};

/**
 * Set a value in cache with TTL
 *
 * Uses SETEX (SET + EXPIRE in one atomic command) to avoid
 * the race condition of SET followed by separate EXPIRE.
 *
 * @param {string} key - Redis key
 * @param {number} ttl - Time-to-live in seconds
 * @param {any} value - Value to cache (will be JSON-stringified)
 */
export const cacheSet = async (key, ttl, value) => {
  try {
    await redis.setex(key, ttl, JSON.stringify(value));
  } catch (err) {
    // Cache failures should NEVER break the app
    console.warn(`⚠️  Cache SET failed for key "${key}":`, err.message);
  }
};

/**
 * Delete a specific cache key
 *
 * @param {string} key - Redis key to delete
 */
export const cacheDel = async (key) => {
  try {
    await redis.del(key, 'refresh:' + key, 'stale:' + key);
  } catch (err) {
    console.warn(`⚠️  Cache DEL failed for key "${key}":`, err.message);
  }
};

/**
 * Delete all cache keys matching a pattern
 *
 * Uses Redis SCAN (not KEYS) to avoid blocking the server.
 * KEYS blocks Redis for O(N) time — deadly in production.
 * SCAN is incremental: it returns a cursor and a batch of keys.
 *
 * Example: invalidatePattern('movies:*') clears all movie caches
 *
 * @param {string} pattern - Redis key pattern (e.g., 'movies:*')
 * @returns {number} Number of keys deleted
 */
export const invalidatePattern = async (pattern) => {
  const [count] = await Promise.all(
    [pattern, 'refresh:' + pattern, 'stale:' + pattern].map(scanDelete),
  );
  return count;
};
const scanDelete = async (pattern) => {
  try {
    let cursor = '0';
    let deletedCount = 0;

    do {
      // SCAN returns [newCursor, [key1, key2, ...]]
      const [newCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = newCursor;

      if (keys.length > 0) {
        await redis.del(...keys);
        deletedCount += keys.length;
      }
    } while (cursor !== '0');

    if (deletedCount > 0) {
      console.log(`🗑️  Cache invalidated: ${deletedCount} keys matching "${pattern}"`);
    }

    return deletedCount;
  } catch (err) {
    console.warn(`⚠️  Cache pattern invalidation failed for "${pattern}":`, err.message);
    return 0;
  }
};

/**
 * Cache-Aside wrapper — the main pattern used throughout the app
 *
 * Usage:
 *   const data = await cacheAside('movie:42', 600, () => db.query('SELECT ...'));
 *
 * Flow:
 *   1. Check Redis for key
 *   2. If HIT → return cached data (skip DB entirely)
 *   3. If MISS → call fetchFn() to get data from DB
 *   4. Store result in Redis with TTL
 *   5. Return data
 *
 * @param {string} key - Redis cache key
 * @param {number} ttl - TTL in seconds
 * @param {Function} fetchFn - Async function that fetches data from the source (DB)
 * @returns {any} The data (from cache or freshly fetched)
 */
// Coalesce misses inside a process, then across replicas. The short lease
// bounds waiting if the refresher crashes. Only film metadata can be stale.
const flights = new Map();
async function refresh(key, ttl, load, stale) {
  const owner = randomUUID(),
    lock = 'refresh:' + key;
  let held = false;
  try {
    held = await redis.set(lock, owner, 'PX', 5000, 'NX').catch(() => false);
    if (!held) {
      if (stale) return { ...stale, _fromCache: true };
      for (let i = 0; i < 6 && redis.status === 'ready'; i++) {
        await wait(30 * (i + 1));
        const item = await cacheGet(key);
        if (item) return { ...item, _fromCache: true };
      }
    }
    const data = await load();
    // Invalidation deletes the lease too. A slow read then cannot repopulate
    // an entry after an admin edit or a concurrent seat update.
    if (held)
      await redis
        .eval(
          "if redis.call('get',KEYS[1])==ARGV[1] then redis.call('setex',KEYS[2],ARGV[2],ARGV[3]); if ARGV[4]=='1' then redis.call('setex',KEYS[3],ARGV[2]+60,ARGV[3]) end end",
          3,
          lock,
          key,
          'stale:' + key,
          owner,
          Math.max(1, Math.floor(ttl * (0.9 + 0.1 * Math.random()))),
          JSON.stringify(data),
          key.startsWith('movie') ? '1' : '0',
        )
        .catch(() => {});
    return { ...data, _fromCache: false };
  } finally {
    if (held)
      await redis
        .eval(
          "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end",
          1,
          lock,
          owner,
        )
        .catch(() => {});
  }
}
export async function cacheAside(key, ttl, load) {
  const cached = await cacheGet(key);
  if (cached !== null) {
    events.inc({ event: 'cache_hit' });
    return { ...cached, _fromCache: true };
  }
  events.inc({ event: 'cache_miss' });
  const stale = key.startsWith('movie') ? await cacheGet('stale:' + key) : null;
  if (!flights.has(key))
    flights.set(
      key,
      refresh(key, ttl, load, stale).finally(() => flights.delete(key)),
    );
  const promise = flights.get(key);
  if (stale) {
    promise.catch(() => {});
    return { ...stale, _fromCache: true };
  }
  return promise;
}

export const getCacheStats = async () => {
  try {
    const info = await redis.info('memory');
    const keyCount = await redis.dbsize();

    // Parse used_memory_human from INFO output
    const memoryMatch = info.match(/used_memory_human:(.+)/);
    const usedMemory = memoryMatch ? memoryMatch[1].trim() : 'unknown';

    return {
      total_keys: keyCount,
      used_memory: usedMemory,
      status: 'connected',
    };
  } catch (err) {
    return {
      total_keys: 0,
      used_memory: 'unknown',
      status: 'error',
      error: err.message,
    };
  }
};
