import Redis from 'ioredis';
import dotenv from 'dotenv';

dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

/**
 * Main Redis client for caching and general use
 */
const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 1,
  commandTimeout: 1800,
  retryStrategy(times) {
    const delay = Math.floor(100 + Math.random() * Math.min(200 * 2 ** Math.min(times, 5), 4900)); // bounded exponential jitter
    console.warn(`🔄 Redis reconnecting... attempt ${times}, delay ${delay}ms`);
    return delay;
  },
  lazyConnect: false,
});

redis.on('connect', () => {
  console.log('✅ Redis connected');
});

redis.on('error', (err) => {
  console.error('❌ Redis error:', err.message);
});

redis.on('close', () => {
  console.warn('⚠️  Redis connection closed');
});

/**
 * Redis connection config for BullMQ (requires separate connection)
 * BullMQ needs its own connection, not a shared one
 */
export const redisConnection = {
  username: decodeURIComponent(new URL(redisUrl).username) || undefined,
  password: decodeURIComponent(new URL(redisUrl).password) || undefined,
  tls: redisUrl.startsWith('rediss:') ? {} : undefined,
  db: Number(new URL(redisUrl).pathname.slice(1)) || 0,
  host: new URL(redisUrl).hostname || 'localhost',
  port: parseInt(new URL(redisUrl).port) || 6379,
  maxRetriesPerRequest: null, // Required by BullMQ
};

/**
 * Test Redis connection
 * @returns {Promise<boolean>}
 */
export const testRedisConnection = async () => {
  try {
    const pong = await redis.ping();

    return true;
  } catch (err) {
    console.error('❌ Redis connection failed:', err.message);
    return false;
  }
};

export default redis;
